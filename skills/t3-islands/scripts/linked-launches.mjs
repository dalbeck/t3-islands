import { threadID } from './families.mjs'
import { IN_FLIGHT_GROUP } from './in-flight.mjs'
import { PINNED_GROUP } from './pinned.mjs'

// T3 records who launched a thread only on the Mac that owns it, and its lists
// omit that. The Captain's own completed tool call is the local proof. A title,
// a time or a later read of the thread is not.
const tool = /^(?:mcp__t3-code__|t3-code\.)t3_thread_launch$/
// The two Macs' clocks can differ.
const skew = 300000
const maxAttempts = 3

// Return "environment:thread" for each thread this Captain launched there.
export function linkedLaunches(captain, projection, environmentId) {
  if (projection?.thread?.id !== captain) return []
  const keys = []
  for (const item of projection.turnItems ?? []) {
    const id = item.output?.threadId
    if (
      item.type === 'dynamic_tool' &&
      item.status === 'completed' &&
      item.threadId === captain &&
      tool.test(item.toolName) &&
      item.input?.environmentId === environmentId &&
      threadID.test(id) &&
      typeof item.output.link === 'string' &&
      item.output.link.endsWith(`](t3-thread://v2/${environmentId}/${id})`)
    )
      keys.push(environmentId + ':' + id)
  }
  return keys
}

// Captains with a linked child that is still in In Flight.
export function linkedCaptains(rows, parents) {
  const held = new Set()
  for (const { environmentId, threadId, group } of rows) {
    const captain = parents[environmentId + ':' + threadId]
    if (captain && group === IN_FLIGHT_GROUP.id) held.add(captain)
  }
  return held
}

// Mark a Captain and a linked child inline unless In Flight or Pinned joins them.
export function linkedSignals(signals, threads, rows, parents, families = []) {
  const captains = new Set(signals.captains)
  const children = new Set(signals.children)
  const shielded = new Set(families.map((f) => f.parent))
  const joined = new Set()
  const split = new Set()
  for (const { environmentId, threadId, group } of rows) {
    const key = environmentId + ':' + threadId
    const captain = threads.get(parents[key])
    if (
      !captain ||
      (captain.excluded && !captain.pinned) ||
      captain.child ||
      captain.closed
    )
      continue
    if (
      group === captain.group?.id &&
      (group === IN_FLIGHT_GROUP.id || group === PINNED_GROUP.id)
    )
      joined.add(captain.id)
    else {
      children.add(key)
      split.add(captain.id)
    }
  }
  for (const id of split)
    if (!shielded.has(id) && !joined.has(id)) captains.add(id)
  return {
    ...signals,
    captains: [...captains].sort(),
    children: [...children].filter((id) => !captains.has(id)).sort(),
  }
}

// Read a possible Captain once per attempt and discard its content right away.
// Save only proven links. A linked thread can also come from an agent on its own
// Mac, so stop looking after a few complete attempts until the next connection.
export function linkedLaunchTracker({
  environmentId,
  threads,
  parents,
  lookup,
  changed,
}) {
  const attempts = new Map()
  let pending
  let stopped = false

  async function run(rows, now) {
    const open = new Map()
    for (const row of rows) {
      const key = row.environmentId + ':' + row.threadId
      const prior = attempts.get(key)
      if (
        row.environmentId === environmentId &&
        Number.isFinite(row.launchedAt) &&
        !Object.hasOwn(parents, key) &&
        !(prior && (prior.count >= maxAttempts || prior.after > now))
      )
        open.set(key, row.launchedAt)
    }
    if (!open.size) return
    const failed = new Set()
    let found = false
    for (const t of [...threads.values()]) {
      const wanted = [...open].filter(
        ([key, at]) =>
          !Object.hasOwn(parents, key) &&
          t.created <= at + skew &&
          (t.busy || !(t.activity < at - skew)),
      )
      if (!wanted.length || t.child || t.closed || !threadID.test(t.id)) continue
      try {
        const keys = linkedLaunches(t.id, await lookup(t.id), environmentId)
        if (stopped) return
        for (const key of keys) {
          if (!open.has(key) || Object.hasOwn(parents, key)) continue
          parents[key] = t.id
          found = true
        }
      } catch {
        if (stopped) return
        for (const [key] of wanted) failed.add(key)
      }
    }
    for (const key of open.keys()) {
      if (Object.hasOwn(parents, key)) {
        attempts.delete(key)
        continue
      }
      const { count = 0, delay = 30000 } = attempts.get(key) ?? {}
      const next = Math.min(300000, delay * 2)
      attempts.set(key, {
        count: count + (failed.has(key) ? 0 : 1),
        delay: next,
        after: now + next,
      })
    }
    if (found) changed()
  }

  return {
    refresh(rows, now = Date.now()) {
      if (!stopped && !pending)
        pending = run(rows, now).finally(() => {
          pending = undefined
        })
      return pending
    },
    stop() {
      stopped = true
    },
  }
}
