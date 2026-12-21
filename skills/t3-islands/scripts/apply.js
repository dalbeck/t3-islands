// Evaluate in functions.exec after reviewing a fresh plan. Pass a journal name to undo.
;async (tools, undo) => {
  const directory = 'cd "$HOME/.local/share/t3-islands" && '
  async function shell(command) {
    const result = await tools.exec_command({
      cmd: 'umask 077; ' + directory + command,
      max_output_tokens: 100000,
    })
    if (result.exit_code !== 0) throw Error('Could not access private journal')
    return result.output.trim()
  }
  if (undo && !/^sync-[0-9-]+\.json$/.test(undo))
    throw Error('Expected journal filename')
  const file = undo ? 'history/' + undo : 'plan.json'
  const { env, changes } = JSON.parse(await shell('cat ' + file))
  if (
    !env ||
    env !==
      (await tools.mcp__t3_code__t3_environment_read({})).structuredContent
        .environmentId
  )
    throw Error('Wrong T3 environment')
  const icons = (await shell('pwd -P')) + '/icons/'
  const journal = undo || 'sync-' + Date.now() + '.json'
  if (!undo)
    await shell('mkdir -p history && cp -n plan.json history/' + journal)
  const sameGroup = (a, b) =>
    a?.id === b?.id &&
    a?.name === b?.name &&
    a?.icon?.kind === b?.icon?.kind &&
    a?.icon?.name === b?.icon?.name &&
    a?.icon?.color === b?.icon?.color &&
    a?.icon?.emoji === b?.icon?.emoji &&
    a?.icon?.text === b?.icon?.text
  const threads = new Map()
  let cursor, current
  do {
    const page = (
      await tools.mcp__t3_code__t3_thread_list({
        allProjects: true,
        archived: false,
        settled: false,
        includeSubagents: true,
        cursor,
        limit: 100,
      })
    ).structuredContent
    current = page.currentThreadId || current
    for (const t of page.threads) threads.set(t.threadId, t)
    cursor = page.nextCursor
  } while (cursor != null)
  const result = {
    journal,
    icon: 0,
    group: 0,
    qb: 0,
    skipped: 0,
    manualIconResets: 0,
    failed: [],
  }
  const successes = undo
    ? new Set((await shell('cat history/' + journal + '.applied')).split('\n'))
    : null
  for (const [i, c] of changes.entries()) {
    if (successes && !successes.has(String(i))) continue
    const t = threads.get(c.id)
    let response
    if (c.type === 'icon') {
      const p = (await tools.mcp__t3_code__t3_project_read({ projectId: c.id }))
        .structuredContent
      if (
        !p ||
        p.archivedAt ||
        p.deletedAt ||
        p.projectIcon ||
        (p.faviconPath || null) !== (undo ? c.after : null) ||
        !c.after.startsWith(icons) ||
        !/^[a-f0-9]{24}\.png$/.test(c.after.slice(icons.length))
      ) {
        result.skipped++
        continue
      }
      if (undo) {
        result.manualIconResets++
        continue
      }
      await shell('test -s icons/' + c.after.slice(icons.length))
      response = await tools.mcp__t3_code__t3_project_update({
        projectId: c.id,
        faviconPath: c.after,
      })
    } else if (
      !t ||
      !current ||
      (t.threadId === current &&
        !(
          c.type === 'group' &&
          c.currentOther &&
          !c.before &&
          c.after?.name === 'Other'
        )) ||
      t.archivedAt ||
      t.pinned ||
      t.snoozed ||
      t.delegatedFrom ||
      t.relationshipToParent === 'subagent'
    ) {
      result.skipped++
      continue
    } else if (
      c.type === 'group' &&
      sameGroup(t.group, undo ? c.after : c.before)
    ) {
      const from = undo ? c.after : c.before
      const to = undo ? c.before : c.after
      const assign = (group) =>
        tools.mcp__t3_code__t3_thread_group({
          threadId: c.id,
          ...(group ? { action: 'group', group } : { action: 'ungroup' }),
        })
      // T3 requires removing the previous membership before changing groups.
      if (from && to) {
        const removed = await assign(null)
        if (removed.isError || !removed.structuredContent) {
          result.failed.push(i)
          continue
        }
        try {
          response = await assign(to)
        } catch {
          response = { isError: true }
        }
        if (response.isError || !response.structuredContent) {
          const restored = await assign(from)
          if (restored.isError || !restored.structuredContent)
            throw Error(
              'Check failed membership restore for journal entry ' + i,
            )
        }
      } else response = await assign(to)
    } else if (
      undo &&
      c.type === 'qb' &&
      t.title === c.after &&
      c.after === '[QB] ' + c.before
    ) {
      response = await tools.mcp__t3_code__t3_thread_update({
        threadId: c.id,
        action: 'rename',
        title: c.before,
      })
    } else {
      result.skipped++
      continue
    }
    if (response.isError || !response.structuredContent) {
      result.failed.push(i)
      continue
    }
    result[c.type]++
    if (!undo) await shell('echo ' + i + ' >> history/' + journal + '.applied')
  }
  return result
}
