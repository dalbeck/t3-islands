// functions.exec bridge. Refresh only the requested T3 Connect environment.
;async (tools, environmentId) => {
  const dir = 'cd "$HOME/.local/share/t3-islands"'
  const read = async (file) => {
    const r = await tools.exec_command({ cmd: dir + ' && cat ' + file + '.json', max_output_tokens: 100000 })
    if (r.exit_code) throw Error('Cannot read ' + file)
    return JSON.parse(r.output)
  }
  const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
  const threadID = new RegExp(
    `^(?:(?:mcp:)?${uuid}|mcp:[a-z0-9_-]{1,24}:[a-f0-9]{64}|thread:project:${uuid}:${uuid})$`,
    'i',
  )
  const groupID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
  if (typeof environmentId !== 'string' || !groupID.test(environmentId)) throw Error('Invalid environment')
  const links = (await tools.mcp__t3_code__t3_environment_links({})).structuredContent
  if (!links.links.some(l => l.environmentId === environmentId && l.status === 'reachable'))
    throw Error('Linked environment unavailable')
  const IN_FLIGHT_ID = 'f392db99-e301-8bc2-a265-72a6d178da98'
  const groups = new Set([
    ...Object.entries(await read('groups'))
      .filter(([key]) => key.startsWith(links.environmentId + '/'))
      .map(([, group]) => group.id),
    IN_FLIGHT_ID,
  ])
  async function list(kind, args) {
    const rows = new Map()
    let cursor
    do {
      const page = (await tools['mcp__t3_code__t3_' + kind + '_list']({
        environmentId, ...args, cursor, limit: 100,
      })).structuredContent
      if (!page) throw Error('Incomplete linked ' + kind + ' list')
      for (const row of page[kind + 's']) rows.set(row.threadId || row.id, row)
      cursor = page.nextCursor
    } while (cursor != null)
    return rows
  }
  const projects = await list('project', {})
  const threads = await list('thread', { allProjects: true, includeSubagents: true, excludeLocalSubagents: true, archived: false, settled: false, snoozed: false })
  const seg = /^[a-z0-9_.-]{1,255}$/i
  const validSeg = s => typeof s === 'string' && seg.test(s) && s !== '.' && s !== '..'
  const rows = []
  for (const t of threads.values()) {
    const from = t.delegatedFrom
    if (from?.claimId != null) {
      if (from.environmentId === links.environmentId && groupID.test(from.environmentId) && threadID.test(from.threadId) &&
          threadID.test(t.threadId) && !t.archivedAt && !t.settled && !t.snoozed)
        rows.push({
          environmentId, threadId: t.threadId,
          captainEnv: from.environmentId, captainId: from.threadId,
          status: t.waitingForInput ? 'waiting' :
            ['running', 'queued', 'starting', 'preparing', 'waiting', 'completed',
              'failed', 'interrupted', 'cancelled', 'rolled_back'].includes(t.status)
              ? t.status : 'idle',
        })
      continue
    }
    const group = t.group?.id
    if (typeof t.threadId !== 'string' || !threadID.test(t.threadId) || !groupID.test(group)) continue
    if (!groups.has(group) || t.archivedAt || t.pinned || t.snoozed || t.settled) continue
    const identity = projects.get(t.projectId)?.repositoryIdentity
    let label, owner
    if (['github', 'gitlab'].includes(identity?.provider)) {
      const parts = identity.canonicalKey?.split('/')
      if (parts && parts.length >= 3 && parts.every(p => seg.test(p))) {
        const name = parts.at(-1).replace(/\.git$/i, '')
        if (name && name !== '.' && name !== '..') label = name
      }
      if (validSeg(identity.owner)) owner = identity.owner
    }
    if (label)
      rows.push({ environmentId, threadId: t.threadId, group, label, ...(owner ? { owner } : {}) })
    else if (group === IN_FLIGHT_ID)
      rows.push({ environmentId, threadId: t.threadId, group })
  }
  const file = 'linked-repositories'
  const exists = await tools.exec_command({ cmd: dir + ' && test -f ' + file + '.json' })
  const prior = exists.exit_code === 0 ? await read(file) : []
  const json = JSON.stringify([...prior.filter(r => r.environmentId !== environmentId), ...rows])
  const result = await tools.exec_command({
    cmd: dir + " && umask 077 && printf %s '" + json.replaceAll("'", "'\\''") +
      "' > linked-repositories.tmp && mv linked-repositories.tmp linked-repositories.json",
  })
  if (result.exit_code) throw Error('Cannot save linked repository snapshot')
  return { rows: rows.length, repositories: new Set(rows.map(r => r.label).filter(Boolean)).size }
}
