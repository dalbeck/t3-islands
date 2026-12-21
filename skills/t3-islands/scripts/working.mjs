import { createHash } from 'node:crypto'
import { ownerKey } from './model.mjs'

export function groupNameHash(env, groupId, name) {
  return createHash('sha256')
    .update(env + '\0' + groupId + '\0' + (name ?? ''))
    .digest('hex')
}

// Nightly only puts ungrouped rows on the Working shelf. Keep a write-ahead
// record until the original membership is visible again (including on restart).
export function sameGroup(a, b) {
  return (
    !!a &&
    !!b &&
    a.id === b.id &&
    a.name === b.name &&
    a.icon?.kind === b.icon?.kind &&
    a.icon?.name === b.icon?.name &&
    a.icon?.color === b.icon?.color
  )
}

export const ECHO_TIMEOUT_MS = 10000

export function sameGroupOrNull(a, b) {
  return (!a && !b) || sameGroup(a, b)
}

// Track confirmed RPC exits until the shell snapshot echoes the target group,
// preventing stale snapshots from triggering false manual-move skips.
export function recordEchoOnExit(
  awaitingEcho,
  threads,
  id,
  entry,
  now = Date.now(),
) {
  const t = threads.get(id)
  if (!t) {
    if (!entry.enter && entry.ledger?.[id]) {
      delete entry.ledger[id]
      return { dirty: true, awaiting: false, deadline: null }
    }
    return { dirty: false, awaiting: false, deadline: null }
  }
  // Fast-path when the shell echo arrived before the RPC Exit frame.
  if (sameGroupOrNull(t.group, entry.expected)) {
    let dirty = false
    if (entry.enter && entry.ledger?.[id]) {
      if (entry.kind === 'working') entry.ledger[id].released = true
      else entry.ledger[id].placed = true
      delete entry.ledger[id].via
      dirty = true
    } else if (!entry.enter && entry.ledger?.[id]) {
      delete entry.ledger[id]
      dirty = true
    }
    awaitingEcho.delete(id)
    return { dirty, awaiting: false, deadline: null }
  }
  awaitingEcho.set(id, { ...entry, at: now })
  return { dirty: false, awaiting: true, deadline: now + ECHO_TIMEOUT_MS }
}

export function reconcileAwaitingEcho(
  awaitingEcho,
  threads,
  now = Date.now(),
  timeoutMs = ECHO_TIMEOUT_MS,
) {
  let dirty = false
  let timedOut = false
  let nextDeadline = null
  for (const [id, entry] of [...awaitingEcho.entries()]) {
    const t = threads.get(id)
    if (!t) {
      if (!entry.enter && entry.ledger?.[id]) {
        delete entry.ledger[id]
        dirty = true
      }
      awaitingEcho.delete(id)
      continue
    }
    if (sameGroupOrNull(t.group, entry.expected)) {
      if (entry.enter && entry.ledger?.[id]) {
        if (entry.kind === 'working') entry.ledger[id].released = true
        else entry.ledger[id].placed = true
        delete entry.ledger[id].via
        dirty = true
      } else if (!entry.enter && entry.ledger?.[id]) {
        delete entry.ledger[id]
        dirty = true
      }
      awaitingEcho.delete(id)
      continue
    }
    if (sameGroupOrNull(t.group, entry.before)) {
      if (now - entry.at >= timeoutMs) {
        timedOut = true
      } else {
        const exp = entry.at + timeoutMs
        if (nextDeadline === null || exp < nextDeadline) nextDeadline = exp
      }
      continue
    }
    // Thread moved to an unrelated group while echo was in flight.
    awaitingEcho.delete(id)
  }
  return { dirty, timedOut, nextDeadline }
}

// Finalize Working releases observed in the shell snapshot before planner
// precedence runs, so simultaneous release + completion hands off cleanly.
export function finalizeWorkingReleases(threads, records, awaitingEcho) {
  let changed = false
  for (const [id, saved] of Object.entries(records)) {
    if (!saved || saved.skip || saved.released || awaitingEcho?.has(id))
      continue
    const t = threads.get(id)
    if (t && !t.group) {
      saved.released = true
      changed = true
    }
  }
  return changed
}

const CONFLICT = Symbol('conflict')

function indexGroupMap(list) {
  const map = new Map()
  for (const g of list) {
    const prev = map.get(g.id)
    if (prev === undefined) map.set(g.id, g)
    else if (Array.isArray(prev)) prev.push(g)
    else map.set(g.id, [prev, g])
  }
  return map
}

function hasMatchingGroup(map, group) {
  const entry = map.get(group.id)
  if (entry === undefined) return false
  return Array.isArray(entry)
    ? entry.some((g) => sameGroup(g, group))
    : sameGroup(entry, group)
}

// T3 creates an unadorned group named for the launching thread. The shell
// has no origin flag. Require a verified direct relationship for every other
// member, including siblings temporarily loose on the Working shelf.
export function liveLaunchFamily(group, members, parents, records) {
  if (!group || group.icon || !parents || !members || members.length < 2)
    return null
  const membership = (row) => row.group || records?.[row.id]?.group
  for (const captain of members) {
    if (captain.child || captain.excluded) continue
    if (!sameGroup(group, membership(captain))) continue
    if (!(captain.group ? captain.namedFamily : records?.[captain.id]?.family))
      continue
    let ok = true
    for (const t of members) {
      if (t.id === captain.id) continue
      if (
        t.child ||
        t.excluded ||
        !sameGroup(group, membership(t)) ||
        parents[t.id] !== captain.id
      ) {
        ok = false
        break
      }
    }
    if (ok) return { group, captain: captain.id, members }
  }
  return null
}

// Resolve a single managed owner destination for a verified launch group
// (live family or witnessed orphan). Returns null if any member is blocked,
// missing a project, or spans multiple owners.
export function launchDestination({
  env,
  group,
  members,
  groups,
  projects,
  records,
  conflict,
  awaitingEcho,
  reservedIds,
  temporaryLedgers,
  exemptInFlightIds,
}) {
  if (!projects || !group || !members?.length || conflict?.(group)) return null
  const prefix = env + '/'
  const keys = new Set()
  const { review, attention, quiet, inFlight } = temporaryLedgers || {}
  for (const t of members) {
    if (t.excluded || t.child) return null
    if (records?.[t.id]?.skip) return null
    if (awaitingEcho?.has(t.id) || reservedIds?.has(t.id)) return null
    if (
      (review?.[t.id] && !review[t.id].skip) ||
      (attention?.[t.id] && !attention[t.id].skip) ||
      (quiet?.[t.id] && !quiet[t.id].skip)
    )
      return null
    if (
      inFlight?.[t.id] &&
      !inFlight[t.id].skip &&
      !exemptInFlightIds?.has(t.id)
    )
      return null
    if (!projects.has(t.project)) return null
    keys.add(ownerKey(projects.get(t.project)) || 'other')
  }
  if (keys.size !== 1) return null
  const [key] = keys
  const owner = groups[prefix + key]
  if (!owner || group.id === owner.id || conflict?.(owner)) return null
  return owner
}

function launchGroups(threads, parents, records, byEffectiveGroup) {
  const result = []
  if (!parents) return result
  const seen = new Set()
  const membership = (row) => row.group || records?.[row.id]?.group
  for (const [groupId, members] of byEffectiveGroup) {
    if (seen.has(groupId)) continue
    seen.add(groupId)
    const group = membership(members[0])
    const found = liveLaunchFamily(group, members, parents, records)
    if (found) result.push(found)
  }
  return result
}

export function workingChanges(
  env,
  threads,
  groups,
  records,
  drain = false,
  parents,
  projects,
  {
    evictWorking = !drain,
    awaitingEcho,
    launchWitnesses,
    reservedIds,
    temporaryLedgers,
    inFlightGroup,
  } = {},
) {
  const prefix = env + '/'
  const owners = []
  for (const [key, g] of Object.entries(groups)) {
    if (
      key.startsWith(prefix) &&
      key !== env + '/quiet' &&
      key !== env + '/attention' &&
      key !== env + '/in-flight'
    )
      owners.push(g)
  }
  const byGroupId = new Map()
  const byEffectiveGroup = parents ? new Map() : null
  for (const t of threads.values()) {
    if (t.closed) continue
    const g = t.group
    if (g) {
      const prev = byGroupId.get(g.id)
      if (prev === undefined) byGroupId.set(g.id, g)
      else if (prev !== CONFLICT && !sameGroup(prev, g))
        byGroupId.set(g.id, CONFLICT)
    }
    if (byEffectiveGroup) {
      const eff = g || records[t.id]?.group
      if (eff) {
        let list = byEffectiveGroup.get(eff.id)
        if (!list) {
          list = []
          byEffectiveGroup.set(eff.id, list)
        }
        list.push(t)
      }
    }
  }
  const conflict = (group) => {
    const seen = byGroupId.get(group.id)
    return seen !== undefined && (seen === CONFLICT || !sameGroup(seen, group))
  }
  const liveFamilies = byEffectiveGroup
    ? launchGroups(threads, parents, records, byEffectiveGroup)
    : []
  const liveIds = new Set(liveFamilies.map((f) => f.group.id))
  if (launchWitnesses && !drain) {
    for (const family of liveFamilies) {
      const hash = groupNameHash(env, family.group.id, family.group.name)
      const prev = launchWitnesses[family.group.id]
      if (
        !prev ||
        prev.rejected ||
        prev.captain !== family.captain ||
        prev.hash !== hash
      ) {
        launchWitnesses[family.group.id] = { captain: family.captain, hash }
      }
    }
  }
  // Separately identify witnessed orphaned launch groups (Captain settled or
  // placed in In Flight, leaving 1+ verified children in the icon-less group).
  const orphanCandidates = []
  if (byEffectiveGroup && launchWitnesses && !drain) {
    const membership = (row) => row.group || records?.[row.id]?.group
    for (const [groupId, members] of byEffectiveGroup) {
      if (liveIds.has(groupId) || !members.length) continue
      const witness = launchWitnesses[groupId]
      if (!witness || witness.rejected || !witness.captain || !witness.hash)
        continue
      const group = membership(members[0])
      if (!group || group.icon || group.id !== groupId) continue
      if (groupNameHash(env, group.id, group.name) !== witness.hash) continue
      const cap = threads.get(witness.captain)
      const capEligible =
        !cap ||
        cap.closed ||
        (inFlightGroup && sameGroup(cap.group, inFlightGroup))
      if (!capEligible) continue
      let ok = true
      for (const m of members) {
        if (
          m.child ||
          m.excluded ||
          !sameGroup(group, membership(m)) ||
          parents[m.id] !== witness.captain
        ) {
          ok = false
          break
        }
      }
      if (ok) orphanCandidates.push({ group, members })
    }
  }
  // A native launch group can replace the owner's membership when a Captain
  // starts a child. Only consolidate verified, single-owner families and never
  // authorize Working eviction without a resolved managed destination.
  const destinations = new Map()
  const authorizedLaunches = []
  if (projects && !drain) {
    for (const candidate of [...liveFamilies, ...orphanCandidates]) {
      const owner = launchDestination({
        env,
        group: candidate.group,
        members: candidate.members,
        groups,
        projects,
        records,
        conflict,
        awaitingEcho,
        reservedIds,
        temporaryLedgers,
      })
      if (!owner) continue
      authorizedLaunches.push(candidate.group)
      for (const t of candidate.members) {
        destinations.set(t.id, owner)
        const saved = records[t.id]
        if (!t.group && saved?.family) {
          saved.group = owner
          delete saved.family
        }
      }
    }
  }
  const ownersById = indexGroupMap(owners)
  const authorizedById = authorizedLaunches.length
    ? indexGroupMap(authorizedLaunches)
    : null
  const changes = []
  for (const t of threads.values()) {
    if (awaitingEcho?.has(t.id) || reservedIds?.has(t.id)) continue
    const running =
      evictWorking &&
      !drain &&
      !t.excluded &&
      !t.child &&
      t.status === 'running' &&
      !t.request
    const saved = records[t.id]
    if (saved) {
      if (saved.skip) {
        if (running && t.run === saved.run) continue
        delete records[t.id]
      } else if (!t.group) {
        saved.released = true
        if (!running)
          changes.push({ id: t.id, before: null, after: saved.group })
        continue
      } else if (saved.released || !sameGroup(t.group, saved.group)) {
        // A user regrouped the thread, or the previous restore succeeded.
        // Don't immediately undo a manual choice during the same run.
        if (running && saved.run === t.run)
          records[t.id] = { skip: true, run: t.run }
        else delete records[t.id]
        continue
      } else if (!running) {
        delete records[t.id]
        continue
      }
    }
    const destination = destinations.get(t.id)
    if (!running && destination && t.group) {
      changes.push({ id: t.id, before: t.group, after: destination })
      continue
    }
    if (!running || !t.group) continue
    const authorizedLaunch =
      !!authorizedById && hasMatchingGroup(authorizedById, t.group)
    if (!authorizedLaunch && !hasMatchingGroup(ownersById, t.group)) continue
    if (conflict(t.group)) continue
    records[t.id] = {
      group: destination || t.group,
      run: t.run,
      released: false,
    }
    changes.push({ id: t.id, before: t.group, after: null })
  }
  return changes
}
export function workingCommand(change, commandId) {
  return {
    type: 'thread.group.set',
    commandId,
    threadId: change.id,
    group: change.after,
    expectedGroup: change.before,
  }
}
