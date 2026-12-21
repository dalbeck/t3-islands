import { createHash } from 'node:crypto'
import { groupID, threadID } from './families.mjs'
import { sameGroup } from './working.mjs'

const reviewIdCache = new Map()
const CONFLICT = Symbol('conflict')

// Stable UUIDv8 derived only from the shared native group ID. Linked Macs
// can independently recreate the same disclosure without sharing a journal.
export function reviewGroup(group) {
  let id = reviewIdCache.get(group.id)
  if (id === undefined) {
    if (!groupID.test(group.id)) throw Error('Invalid owner ID')
    const hex = createHash('sha256')
      .update('islands/review/' + group.id)
      .digest('hex')
    id = [
      hex.slice(0, 8),
      hex.slice(8, 12),
      '8' + hex.slice(13, 16),
      'a' + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join('-')
    if (reviewIdCache.size >= 2048) reviewIdCache.clear()
    reviewIdCache.set(group.id, id)
  }
  return { ...group, id }
}

export function reviewOwners(env, groups) {
  const prefix = env + '/'
  const quietKey = env + '/quiet'
  const attentionKey = env + '/attention'
  const inFlightKey = env + '/in-flight'
  const out = []
  for (const [key, owner] of Object.entries(groups)) {
    if (
      key.startsWith(prefix) &&
      key !== quietKey &&
      key !== attentionKey &&
      key !== inFlightKey
    )
      out.push({ owner, review: reviewGroup(owner) })
  }
  return out
}

export function buildPairLookup(env, groups) {
  const pairByOwnerId = new Map()
  for (const pair of reviewOwners(env, groups)) {
    const prev = pairByOwnerId.get(pair.owner.id)
    if (prev === undefined) pairByOwnerId.set(pair.owner.id, pair)
    else if (Array.isArray(prev)) prev.push(pair)
    else pairByOwnerId.set(pair.owner.id, [prev, pair])
  }
  return (owner) => {
    if (!owner) return null
    const entry = pairByOwnerId.get(owner.id)
    if (!entry) return null
    return Array.isArray(entry)
      ? (entry.find((p) => sameGroup(p.owner, owner)) ?? null)
      : sameGroup(entry.owner, owner)
        ? entry
        : null
  }
}

// Shared guard used by both reviewChanges (Working -> Review) and
// attentionChanges (Attention -> Review) so cross-ledger handoffs share
// identical eligibility, owner-match, conflict and skip checks.
export function reviewDestination(
  env,
  groups,
  t,
  owner,
  reviewRecords,
  conflict,
  findPair = buildPairLookup(env, groups),
) {
  if (!owner || !threadID.test(t.id)) return null
  if (
    t.excluded ||
    t.child ||
    !t.unread ||
    t.request ||
    t.status !== 'completed'
  )
    return null
  const existing = reviewRecords?.[t.id]
  if (existing?.skip && existing.run === t.run) return null
  const pair = findPair(owner)
  if (!pair || conflict(pair.owner) || conflict(pair.review)) return null
  return pair
}

// Resolve active Review accordions, Quiet and In Flight presence in one pass.
export function activeLayoutGroups(
  env,
  groups,
  threads,
  linkedRows = [],
  quiet,
  inFlight,
) {
  const byGroupId = new Map()
  for (const t of threads.values()) {
    const g = t.group
    if (!g) continue
    const prev = byGroupId.get(g.id)
    if (prev === undefined) byGroupId.set(g.id, g)
    else if (Array.isArray(prev)) {
      if (!prev.some((x) => sameGroup(x, g))) prev.push(g)
    } else if (!sameGroup(prev, g)) {
      byGroupId.set(g.id, [prev, g])
    }
  }
  const hasThreadGroup = (target) => {
    const entry = byGroupId.get(target.id)
    if (entry === undefined) return false
    return Array.isArray(entry)
      ? entry.some((g) => sameGroup(g, target))
      : sameGroup(entry, target)
  }
  const linkedGroupIds = linkedRows.length
    ? new Set(linkedRows.map((r) => r.group))
    : null
  const layoutGroups = { ...groups }
  const activeReviewOwners = {}
  for (const { owner, review } of reviewOwners(env, groups)) {
    if (!hasThreadGroup(review) && !linkedGroupIds?.has(review.id)) continue
    activeReviewOwners[owner.id] = review.id
    layoutGroups[env + '/review/' + owner.id] = review
  }
  let activeQuiet
  if (quiet && hasThreadGroup(quiet)) {
    layoutGroups[env + '/quiet'] = quiet
    activeQuiet = quiet.id
  }
  let activeInFlight
  if (inFlight && (hasThreadGroup(inFlight) || linkedGroupIds?.has(inFlight.id))) {
    layoutGroups[env + '/in-flight'] = inFlight
    activeInFlight = inFlight.id
  }
  return {
    layoutGroups,
    reviewOwners: activeReviewOwners,
    quiet: activeQuiet,
    inFlight: activeInFlight,
  }
}

export function reviewPlan({
  env,
  groups,
  threads,
  records,
  workingRecords,
  awaitingEcho,
  reservedIds,
  mode = 'bands',
  drain = false,
}) {
  const reviewEnabled = !drain && mode === 'bands'
  const findPair = buildPairLookup(env, groups)
  const byGroupId = new Map()
  for (const t of threads.values()) {
    const g = t.group
    if (!g) continue
    const prev = byGroupId.get(g.id)
    if (prev === undefined) byGroupId.set(g.id, g)
    else if (prev !== CONFLICT && !sameGroup(prev, g))
      byGroupId.set(g.id, CONFLICT)
  }
  const conflict = (group) => {
    const seen = byGroupId.get(group.id)
    return seen !== undefined && (seen === CONFLICT || !sameGroup(seen, group))
  }
  const moves = []

  for (const t of threads.values()) {
    if (!threadID.test(t.id)) continue
    if (awaitingEcho?.has(t.id) || reservedIds?.has(t.id)) continue
    const saved = records[t.id]
    const ready =
      reviewEnabled && !t.excluded && !t.child && t.unread && !t.request

    if (saved?.skip) {
      if (ready && saved.run === t.run) continue
      delete records[t.id]
    } else if (saved) {
      const review = reviewGroup(saved.group)
      if (sameGroup(t.group, review)) {
        saved.placed = true
        delete saved.via
        if (ready) {
          saved.run = t.run
          continue
        }
        if (!conflict(saved.group))
          moves.push({
            id: t.id,
            before: review,
            after: saved.group,
            enter: false,
          })
        continue
      }
      // Symmetric crash-before-RPC recovery for Working -> Review handoffs.
      if (!saved.placed && saved.via === 'working' && !t.group) {
        if (ready && !conflict(saved.group) && !conflict(review)) {
          moves.push({
            id: t.id,
            before: null,
            after: review,
            enter: true,
          })
        } else if (!conflict(saved.group)) {
          moves.push({
            id: t.id,
            before: null,
            after: saved.group,
            enter: false,
          })
        }
        continue
      }
      if (saved.placed || !sameGroup(t.group, saved.group)) {
        // A manual move, ungroup or custom icon wins for this completion.
        if (ready) records[t.id] = { skip: true, run: t.run }
        else delete records[t.id]
        continue
      }
      if (!ready) {
        delete records[t.id]
      }
    }

    if (!ready) continue

    // Direct 1-hop Working -> Review handoff (no Active flash).
    if (!t.group) {
      const w = workingRecords?.[t.id]
      if (!w || w.skip || !w.released || w.family) continue
      const pair = reviewDestination(
        env,
        groups,
        t,
        w.group,
        records,
        conflict,
        findPair,
      )
      if (!pair) continue
      delete workingRecords[t.id]
      records[t.id] = {
        group: pair.owner,
        placed: false,
        run: t.run,
        via: 'working',
      }
      moves.push({ id: t.id, before: null, after: pair.review, enter: true })
      continue
    }

    const pair = findPair(t.group)
    if (!pair || conflict(pair.owner) || conflict(pair.review)) continue
    records[t.id] = { group: t.group, placed: false, run: t.run }
    moves.push({ id: t.id, before: t.group, after: pair.review, enter: true })
  }

  return { moves }
}

export function reviewChanges(env, groups, threads, records, drain = false) {
  return reviewPlan({ env, groups, threads, records, drain }).moves
}
