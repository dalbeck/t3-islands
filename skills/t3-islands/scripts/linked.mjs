import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { groupID, threadID } from './families.mjs'
import { IN_FLIGHT_GROUP } from './in-flight.mjs'
import { PINNED_GROUP } from './pinned.mjs'
import { repositoryName } from './repositories.mjs'

const shelves = [IN_FLIGHT_GROUP.id, PINNED_GROUP.id]

const ownerSegment = /^[a-z0-9_.-]{1,255}$/i
const validOwner = (s) =>
  typeof s === 'string' && ownerSegment.test(s) && s !== '.' && s !== '..'

// T3's shell subscription is local. Its loopback MCP endpoint can forward
// read-only list calls through an existing link. Never persist a credential.
export async function linkedClient(origin) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error()
  let session
  async function post(path, data, headers = {}) {
    const form = data instanceof URLSearchParams
    const r = await fetch(origin + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        'content-type': form
          ? 'application/x-www-form-urlencoded'
          : 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: form ? data : JSON.stringify(data),
    })
    session = r.headers.get('mcp-session-id') || session
    const txt = await r.text()
    if (!r.ok) {
      throw Object.assign(Error('MCP request failed'), { status: r.status })
    }
    if (!txt) return {}
    return JSON.parse(txt.startsWith('event:') ? txt.split('data:')[1] : txt)
  }
  const redirect_uri = 'http://127.0.0.1:48371/callback'
  const { client_id } = await post('/oauth/mcp/register', {
    client_name: 'T3 Islands repository headings',
    redirect_uris: [redirect_uri],
  })
  const code_verifier = randomBytes(32).toString('base64url'),
    state = randomBytes(16).toString('hex'),
    resource = origin + '/mcp'
  const pair = JSON.parse(
    execFileSync(
      't3',
      [
        'auth',
        'pairing',
        'create',
        '--scope',
        'orchestration:read',
        '--ttl',
        '1m',
        '--label',
        'Islands repository headings',
        '--json',
      ],
      { timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] },
    ),
  )

  const { redirectTo } = await post('/oauth/mcp/decision', {
    authorization: {
      client_id,
      redirect_uri,
      state,
      resource,
      response_type: 'code',
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256')
        .update(code_verifier)
        .digest('base64url'),
    },
    decision: {
      _tag: 'pairing-code',
      access: 'read-only',
      code: pair.credential,
    },
  })
  const params = new URL(redirectTo).searchParams
  if (params.get('state') !== state || !params.has('code'))
    throw Error('approval')
  const { access_token, scope } = await post(
    '/oauth/mcp/token',
    new URLSearchParams({
      code: params.get('code'),
      client_id,
      redirect_uri,
      resource,
      grant_type: 'authorization_code',
      code_verifier,
    }),
  )
  const close = () =>
    post(
      '/oauth/mcp/revoke',
      new URLSearchParams({ token: access_token }),
    ).catch(() => {})
  let serial = 0
  const request = async (method, params) => {
    const response = await post(
      '/mcp',
      {
        jsonrpc: '2.0',
        ...(method.startsWith('notifications/') ? {} : { id: ++serial }),
        method,
        params,
      },
      {
        authorization: 'Bearer ' + access_token,
        ...(session ? { 'mcp-session-id': session } : {}),
      },
    )
    if (response.error || response.result?.isError)
      throw Error('Linked request failed')
    return response.result
  }
  try {
    if (scope !== 'orchestration:read') throw Error('Unexpected MCP scope')
    await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'Islands', version: '1' },
    })
    await request('notifications/initialized', {})
    return {
      close,
      async list(kind, args) {
        if (!['thread', 'project'].includes(kind))
          throw Error('Unexpected list')
        const result = await request('tools/call', {
          name: 't3_' + kind + '_list',
          arguments: args,
        })
        return result.structuredContent
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}

export async function linkedRows(list, environmentId, groups, localEnv) {
  async function pages(kind, args) {
    const rows = new Map()
    let cursor
    do {
      const page = await list(kind, {
        environmentId,
        ...args,
        cursor,
        limit: 100,
      })
      if (
        !Array.isArray(page?.[kind + 's']) ||
        (page.nextCursor !== null &&
          (!Number.isSafeInteger(page.nextCursor) ||
            page.nextCursor <= (cursor ?? 0)))
      )
        throw Error('Incomplete linked list')
      for (const row of page[kind + 's']) rows.set(row.threadId || row.id, row)
      cursor = page.nextCursor
    } while (cursor !== null)
    return rows
  }
  const threads = await pages('thread', {
    allProjects: true,
    includeSubagents: true,
    excludeLocalSubagents: true,
    archived: false,
    settled: false,
    snoozed: false,
  })
  const active = [...threads.values()].filter(
    (t) =>
      (t.delegatedFrom?.claimId != null || groups.has(t.group?.id)) &&
      !t.archivedAt &&
      (t.delegatedFrom?.claimId != null || !t.pinned || shelves.includes(t.group?.id)) &&
      !t.snoozed &&
      !t.settled &&
      threadID.test(t.threadId),
  )
  if (!active.length) return []
  const projects = active.some((t) => t.delegatedFrom?.claimId == null)
    ? await pages('project', {}) : new Map()
  const rows = []
  for (const t of active) {
    const from = t.delegatedFrom
    if (from?.claimId != null) {
      if ((!localEnv || from.environmentId === localEnv) &&
          groupID.test(from.environmentId) && threadID.test(from.threadId))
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
    const identity = projects.get(t.projectId)?.repositoryIdentity
    const gitHost = ['github', 'gitlab'].includes(identity?.provider)
    const label = gitHost ? repositoryName(identity) : undefined
    const owner = gitHost && validOwner(identity?.owner) ? identity.owner : undefined
    // Lets the helper look for a Captain on this Mac. See linked-launches.mjs.
    const launchedAt =
      t.createdBy === 'agent' && t.creationSource === 'mcp' && !t.parentThreadId
        ? Date.parse(t.createdAt)
        : NaN
    const launched = {
      ...(Number.isFinite(launchedAt) && { launchedAt }),
      // This Mac can't move the thread, and T3 moves its whole group for a pin.
      ...(t.pinned && t.group.id === IN_FLIGHT_GROUP.id && { pinned: true }),
    }
    if (label) {
      rows.push({
        environmentId,
        threadId: t.threadId,
        group: t.group.id,
        label,
        ...(owner ? { owner } : {}),
        ...launched,
      })
    } else if (shelves.includes(t.group.id)) {
      // Retain repo-less remote In Flight and Pinned rows so they receive a stable slot.
      rows.push({
        environmentId,
        threadId: t.threadId,
        group: t.group.id,
        ...launched,
      })
    }
  }
  return rows.sort((a, b) => a.threadId.localeCompare(b.threadId))
}

// Moving a thread to another Mac leaves a copy behind. T3 hides that copy once
// it lists the thread it continues as. Give hidden copies no slot or heading.
export function withoutMovedCopies(threads, linked) {
  const keyOf = (r) => r.environmentId + ':' + r.threadId
  const remote = new Set(linked.map(keyOf))
  const copies = new Set()
  for (const t of threads.values()) {
    // T3 lists settled threads, but not archived or deleted ones.
    const listed = !t.child && (!t.closed || t.settled)
    if (listed && t.movedFrom) copies.add(t.movedFrom)
  }
  return {
    threads: new Map([...threads].filter(([, t]) => !remote.has(t.movedTo))),
    linked: linked.filter((r) => !copies.has(keyOf(r))),
  }
}

// Only replace this peer's rows after both lists complete. An offline Mac
// must not erase headings or delay local grouping.
export function linkedRefresh({
  origin,
  localEnv,
  environmentId,
  groups,
  read,
  save,
  changed,
  open = linkedClient,
}) {
  if (!groupID.test(environmentId)) throw Error('Invalid linked environment')
  let client,
    pending,
    stopped = false
  const status = { state: 'waiting' }
  async function refresh() {
    try {
      client ??= await open(origin)
      if (stopped) return
      const rows = await linkedRows(client.list, environmentId, groups(), localEnv)
      if (stopped) return
      const prior = read('linked-repositories', [])
      const next = [
        ...prior.filter((r) => r.environmentId !== environmentId),
        ...rows,
      ]
      const dirty = JSON.stringify(next) !== JSON.stringify(prior)
      const reconnected = status.state !== 'current' && rows.some((r) => r.captainId)
      if (dirty) save('linked-repositories', next)
      Object.assign(status, {
        state: 'current',
        rows: rows.length,
        at: new Date().toISOString(),
      })
      if (dirty || reconnected) changed()
    } catch (error) {
      status.state = 'retry'
      // Keep the local session while the linked Mac is offline.
      if ([401, 404].includes(error.status)) {
        await client?.close()
        client = undefined
      }
    }
  }
  return {
    status,
    tick() {
      if (!stopped && !pending)
        pending = refresh().finally(() => {
          pending = undefined
        })
      return pending
    },
    async close() {
      stopped = true
      await pending
      await client?.close()
    },
  }
}
