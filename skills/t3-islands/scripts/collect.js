// Evaluated in the agent's functions.exec sandbox. No access to thread messages.
;async (tools) => {
  const env = (await tools.mcp__t3_code__t3_environment_read({}))
    .structuredContent.environmentId
  async function pages(kind, args, stop = () => false) {
    const records = new Map()
    let cursor, current
    do {
      const page = (
        await tools['mcp__t3_code__t3_' + kind + '_list']({
          ...args,
          cursor,
          limit: 100,
        })
      ).structuredContent
      if (!page) throw Error('Could not list ' + kind)
      if (page.currentThreadId) current = page.currentThreadId
      const items = page[kind + 's']
      for (const item of items) {
        if (kind === 'thread' && item.archivedAt) continue
        records.set(item.threadId || item.id, item)
      }
      cursor = page.nextCursor
      if (stop(items, records.size)) break
    } while (cursor != null)
    return { rows: [...records.values()], current }
  }
  // A parent folder may have a confirmed owner but no Git remote of its own.
  const local = await tools.exec_command({
    cmd: 'file="$HOME/.local/share/t3-islands/owner-overrides.json"; if test -f "$file"; then cat "$file"; fi',
  })
  if (local.exit_code !== 0) throw Error('Cannot read owner overrides')
  const overrides = JSON.parse(local.output.trim() || '{}')
  const projects = (await pages('project', {})).rows
    .filter((p) => !p.deletedAt && !p.archivedAt)
    .map((p) => {
      const r = p.repositoryIdentity
      const fallback = !r && overrides[env + '/' + p.id]
      if (fallback && ['gitlab', 'github'].includes(fallback.provider)) {
        const { provider, host, owner } = fallback
        return {
          id: p.id,
          title: p.title,
          provider,
          host,
          owner,
          namespace: owner,
          custom: !!p.projectIcon,
          faviconPath: p.faviconPath || null,
        }
      }
      const parts = (r?.canonicalKey || '').split('/')
      return {
        id: p.id,
        title: p.title,
        provider: r?.provider || null,
        host: parts[0],
        namespace: parts.slice(1, -1).join('/'),
        owner: r?.owner || null,
        custom: !!p.projectIcon,
        faviconPath: p.faviconPath || null,
      }
    })
  const args = { allProjects: true, archived: false, includeSubagents: true }
  const active = await pages('thread', { ...args, settled: false })
  const now = (await tools.clock__curr_time({})).current_time
  const cutoff = new Date(
    Date.parse(now.replace(' UTC', 'Z').replace(' ', 'T')) - 7 * 86400000,
  ).toISOString()
  const history = await pages(
    'thread',
    { ...args, settled: true },
    (items, n) => n >= 1200 || items.at(-1)?.updatedAt < cutoff,
  )
  const open = new Set(active.rows.map((t) => t.threadId))
  const recent = history.rows.filter(
    (t) => t.updatedAt >= cutoff && !open.has(t.threadId),
  )
  const threads = [...active.rows, ...recent].map((t) => {
    const parent =
      t.relationshipToParent === 'subagent'
        ? t.parentThreadId
        : t.delegatedFrom?.environmentId === env &&
            t.relationshipToParent !== 'fork'
          ? t.delegatedFrom.threadId
          : null
    const pending = (t.pendingBackgroundTasks || [])
      .filter((a) => a.kind === 'subagent' && a.childThreadId)
      .map((a) => a.childThreadId)
    return {
      id: t.threadId,
      title: t.title,
      link: t.link,
      project: t.projectId,
      status: t.status,
      updated: t.updatedAt,
      parent,
      delegated: !!t.delegatedFrom,
      kind: t.relationshipToParent,
      pending,
      settled: t.settled,
      pinned: t.pinned,
      group: t.group || null,
      snoozed: t.snoozed,
      input: t.waitingForInput,
      needsUserAction: t.pendingBackgroundTasks?.some(
        (task) => task.needsUserAction === true,
      ),
      blocked: t.blockedOnThreadWait,
      prs: t.openPullRequestCount || 0,
    }
  })
  const data = {
    env,
    now,
    cutoff,
    limited:
      history.rows.length >= 1200 && history.rows.at(-1)?.updatedAt >= cutoff,
    current: active.current,
    projects,
    threads,
  }
  const owners = [
    ...new Map(
      projects
        .filter((p) => p.owner && p.namespace)
        .map(({ provider, host, namespace }) => [
          host + '/' + namespace,
          { provider, host, namespace },
        ]),
    ).values(),
  ]
  // Keep only the dashboard fields. No remotes, transcripts or authentication data.
  for (const [file, value] of [
    ['snapshot', data],
    ['owners', owners],
  ]) {
    const json = JSON.stringify(value)
    for (let i = 0; i < json.length;) {
      let end = Math.min(i + 30000, json.length)
      if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1])) end--
      const chunk = json.slice(i, end).replaceAll("'", "'\\''")
      const cmd =
        'umask 077; mkdir -p "$HOME/.local/share/t3-islands" && cd "$HOME/.local/share/t3-islands" && printf %s ' +
        "'" +
        chunk +
        "' " +
        (i ? '>>' : '>') +
        file +
        '.tmp' +
        (end >= json.length ? ' && mv ' + file + '.tmp ' + file + '.json' : '')
      i = end
      const result = await tools.exec_command({ cmd })
      if (result.exit_code !== 0) throw Error('Cannot save private snapshot')
    }
  }
  return {
    projects: projects.length,
    unsettled: active.rows.length,
    recent: recent.length,
    now,
  }
}
