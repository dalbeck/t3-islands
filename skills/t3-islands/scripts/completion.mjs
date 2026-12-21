import { isDirectLaunch, threadID } from './families.mjs'

// A completed run still awaits triage. Only T3 settlement finishes a child.
// An explicit settle can preserve a previous unsettledAt on a reordered row.
export function completionState(t) {
  if (!t || !isDirectLaunch(t)) return
  if (t.settledOverride === 'settled') return 'done'
  if (t.settledOverride === 'active' || t.unsettledAt) return 'open'
  if (t.settledOverride != null) return
  if (t.settledAt === null) return 'open'
  if (
    typeof t.settledAt === 'string' &&
    Number.isFinite(Date.parse(t.settledAt))
  )
    return 'done'
}

// Only persisted first-run links are candidates. The active shell omits
// older settlements, so on each connection verify missing IDs afresh.
// Keep those results separate from rows eligible for grouping and markers.
export function completionTracker(threads, parents) {
  const missing = new Map()
  const pending = new Map()
  const expired = new Set()

  function* links() {
    for (const [id, parent] of Object.entries(parents)) {
      const row = threads.get(parent)
      if (
        id !== parent &&
        threadID.test(id) &&
        threadID.test(parent) &&
        row &&
        !row.child &&
        !row.closed &&
        !row.excluded
      )
        yield [id, parent]
    }
  }

  function progress() {
    const result = {}
    const unresolved = new Set()
    for (const [id, parent] of links()) {
      const row = threads.get(id)
      const state = row ? row.completion : missing.get(id)?.state
      if (row?.child) continue
      if (!state) {
        unresolved.add(parent)
        continue
      }
      const entry = (result[parent] ??= { done: 0, total: 0 })
      entry.total++
      if (state === 'done') entry.done++
    }
    // A slow or failed metadata read must never announce All complete.
    for (const parent of unresolved)
      if (result[parent] && result[parent].done === result[parent].total)
        delete result[parent]
    return result
  }

  function retry(entry, now) {
    if (entry.attempt < 3) entry.retryAt = now + 30000 * entry.attempt
  }

  // Protocol v2 always returns the thread record. An explicit empty fields
  // array skips the transcript, runs, turn items and other projection data.
  function refresh(send, now = Date.now()) {
    // A stalled optional read must not delay other children or grouping.
    for (const [request, entry] of pending) {
      if (now < entry.deadline) continue
      pending.delete(request)
      expired.add(request)
      retry(entry, now)
    }
    for (const [id] of links()) {
      if (pending.size >= 4) break
      if (threads.has(id)) continue
      const prior = missing.get(id)
      if (prior && (prior.retryAt == null || prior.retryAt > now)) continue
      const entry = {
        id,
        attempt: (prior?.attempt ?? 0) + 1,
        deadline: now + 20000,
      }
      missing.set(id, entry)
      const request = send('orchestration.getThreadProjection', {
        threadId: id,
        fields: [],
      })
      pending.set(request, entry)
    }
  }

  function receive(message, now = Date.now()) {
    if (message._tag !== 'Exit') return false
    if (expired.delete(message.requestId)) return true
    const entry = pending.get(message.requestId)
    if (!entry) return false
    pending.delete(message.requestId)
    // A live update or removal supersedes any outstanding read.
    if (missing.get(entry.id) !== entry) return true
    if (message.exit?._tag === 'Success') {
      const row = message.exit.value?.thread
      if (row?.id === entry.id) entry.state = completionState(row)
    } else retry(entry, now)
    return true
  }

  return { progress, refresh, receive, invalidate: (id) => missing.delete(id) }
}
