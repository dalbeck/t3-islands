import { createHash } from 'node:crypto'
import { isUnreadFailure } from './auto-group.mjs'
import {
  groupID,
  isClosedThread,
  isLinkedKey,
  rowRef,
  threadID,
} from './families.mjs'
import { ownerKey } from './model.mjs'
import { buildPairLookup, reviewGroup } from './review-groups.mjs'
import {
  groupNameHash,
  launchDestination,
  liveLaunchFamily,
  sameGroup,
  sameGroupOrNull,
} from './working.mjs'

export const IN_FLIGHT_FOCUS_DWELL_MS = 180000
export const IN_FLIGHT_SWITCHED_GRACE_MS = 45000
export const TAKEOVER_WAIT_MS = 30000

const CONFLICT = Symbol('conflict')

export function deterministicUUID(seed) {
  const hex = createHash('sha256').update(seed).digest('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '8' + hex.slice(13, 16),
    'a' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-')
}

// Deterministic cross-Mac group IDs derived from environment-independent
// seeds so linked Macs share one native accordion without sharing journals.
export const IN_FLIGHT_GROUP = Object.freeze({
  id: deterministicUUID('islands/in-flight/v1'),
  name: 'In Flight',
  icon: Object.freeze({ kind: 'lucide', name: 'activity', color: 'gray' }),
})

// Retained strictly for draining prototype calm-mode ledgers on upgrade/uninstall.
export const LEGACY_ATTENTION_GROUP = Object.freeze({
  id: deterministicUUID('islands/attention/v1'),
  name: 'Needs Attention',
  icon: Object.freeze({ kind: 'lucide', name: 'bell', color: 'amber' }),
})

export function activeInFlight(t, now = Date.now()) {
  return !!(
    t &&
    !t.child &&
    !t.excluded &&
    (t.busy ||
      t.held ||
      t.attention ||
      t.unread ||
      isUnreadFailure(t, now))
  )
}

function buildGroupIndex(threads, workingRecords) {
  const byGroupId = new Map()
  const byEffectiveGroup = new Map()
  for (const t of threads.values()) {
    if (t.closed) continue
    const g = t.group
    if (g) {
      const prev = byGroupId.get(g.id)
      if (prev === undefined) byGroupId.set(g.id, g)
      else if (prev !== CONFLICT && !sameGroup(prev, g))
        byGroupId.set(g.id, CONFLICT)
    }
    const eff = g || workingRecords?.[t.id]?.group
    if (eff) {
      let list = byEffectiveGroup.get(eff.id)
      if (!list) {
        list = []
        byEffectiveGroup.set(eff.id, list)
      }
      list.push(t)
    }
  }
  const conflict = (group) => {
    if (!group) return false
    const seen = byGroupId.get(group.id)
    return seen !== undefined && (seen === CONFLICT || !sameGroup(seen, group))
  }
  return { byGroupId, byEffectiveGroup, conflict }
}

function resolveProjectOwner(env, t, groups, projects, conflict) {
  if (!projects?.has(t.project)) return null
  const key = ownerKey(projects.get(t.project)) || 'other'
  const owner = groups[env + '/' + key]
  if (!owner || conflict(owner)) return null
  return owner
}

// Drain prototype calm-mode records (both ledger.attention and interrupted
// ledger.review[id].via === 'attention' handoffs) before ordinary planners run.
export function drainLegacyAttention({
  threads,
  reservedIds,
  attentionRecords = {},
  reviewRecords = {},
  awaitingEcho,
}) {
  const { byGroupId, conflict } = buildGroupIndex(threads)
  const moves = []
  const blockedLegacyIds = new Set()

  for (const [id, saved] of Object.entries(attentionRecords)) {
    if (!saved || saved.skip) {
      delete attentionRecords[id]
      continue
    }
    if (reservedIds?.has(id) || awaitingEcho?.has(id)) {
      blockedLegacyIds.add(id)
      continue
    }
    const t = threads.get(id)
    if (!t) {
      blockedLegacyIds.add(id)
      continue
    }
    const seen = saved.group && byGroupId.get(saved.group.id)
    if (sameGroup(t.group, LEGACY_ATTENTION_GROUP)) {
      blockedLegacyIds.add(id)
      if (!conflict(LEGACY_ATTENTION_GROUP) && seen !== CONFLICT) {
        moves.push({
          id,
          before: LEGACY_ATTENTION_GROUP,
          after: seen || saved.group,
          enter: false,
          target: 'attention',
        })
      }
      continue
    }
    if (
      !saved.placed &&
      saved.via === 'review' &&
      saved.group &&
      sameGroup(t.group, reviewGroup(saved.group))
    ) {
      blockedLegacyIds.add(id)
      if (!conflict(t.group) && seen !== CONFLICT) {
        moves.push({
          id,
          before: t.group,
          after: seen || saved.group,
          enter: false,
          target: 'attention',
        })
      }
      continue
    }
    delete attentionRecords[id]
  }

  for (const [id, saved] of Object.entries(reviewRecords)) {
    if (!saved || saved.skip || saved.placed || saved.via !== 'attention')
      continue
    if (awaitingEcho?.has(id)) {
      blockedLegacyIds.add(id)
      continue
    }
    const t = threads.get(id)
    if (!t) {
      blockedLegacyIds.add(id)
      continue
    }
    if (sameGroup(t.group, LEGACY_ATTENTION_GROUP)) {
      blockedLegacyIds.add(id)
      const seen = saved.group && byGroupId.get(saved.group.id)
      if (!conflict(LEGACY_ATTENTION_GROUP) && seen !== CONFLICT) {
        moves.push({
          id,
          before: LEGACY_ATTENTION_GROUP,
          after: seen || saved.group,
          enter: false,
          target: 'review',
        })
      }
      continue
    }
    // If the Attention -> Review RPC already landed before a crash, promote
    // to a regular placed Review record so reviewPlan owns or drains it.
    if (saved.group && sameGroup(t.group, reviewGroup(saved.group))) {
      saved.placed = true
      delete saved.via
      continue
    }
    delete reviewRecords[id]
  }

  return { moves, blockedLegacyIds }
}

export function inFlightPlan({
  env,
  groups,
  threads,
  projects,
  parents,
  records,
  ledger,
  handled,
  since = 0,
  launches,
  awaitingEcho,
  reservedIds,
  temporaryLedgers,
  inFlightDwell,
  visitTime,
  takeoverWait,
  allowedFamilies = true,
  mode = 'bands',
  drain = false,
  now = Date.now(),
  heldCaptains,
}) {
  const { byGroupId, byEffectiveGroup, conflict } = buildGroupIndex(
    threads,
    temporaryLedgers?.working,
  )
  // Protect ledger.inFlight if the user edited the In Flight group's name/icon.
  if (!drain && mode === 'inflight' && conflict(IN_FLIGHT_GROUP)) {
    inFlightDwell?.clear()
    return { moves: [], nextDeadline: null, dwellingIds: [] }
  }

  let seqFloor = 0
  if (Number.isSafeInteger(ledger?.inFlightSeq) && ledger.inFlightSeq > 0)
    seqFloor = ledger.inFlightSeq
  for (const r of Object.values(records)) {
    if (Number.isSafeInteger(r?.seq) && r.seq > seqFloor) seqFloor = r.seq
  }
  const allocSeq = () => {
    seqFloor++
    if (ledger) ledger.inFlightSeq = seqFloor
    return seqFloor
  }

  const moves = []

  if (drain || mode !== 'inflight') {
    inFlightDwell?.clear()
    takeoverWait?.clear()
    for (const [id, saved] of Object.entries(records)) {
      if (!saved || saved.skip) {
        delete records[id]
        continue
      }
      if (awaitingEcho?.has(id) || reservedIds?.has(id)) continue
      const t = threads.get(id)
      if (!t) continue
      if (sameGroup(t.group, IN_FLIGHT_GROUP)) {
        const seen = saved.group && byGroupId.get(saved.group.id)
        if (seen === CONFLICT) continue
        moves.push({
          id,
          before: IN_FLIGHT_GROUP,
          after: seen || saved.group || null,
          enter: false,
        })
      } else {
        // Already restored, cancelled pre-dispatch, or manually moved out.
        delete records[id]
      }
    }
    // Also restore any unrecorded open threads sitting inside In Flight.
    for (const t of threads.values()) {
      if (t.closed || !threadID.test(t.id)) continue
      if (!sameGroup(t.group, IN_FLIGHT_GROUP)) continue
      if (
        awaitingEcho?.has(t.id) ||
        reservedIds?.has(t.id) ||
        (records[t.id] && !records[t.id].skip)
      )
        continue
      const target = resolveProjectOwner(env, t, groups, projects, conflict)
      records[t.id] = { group: target, placed: true }
      moves.push({
        id: t.id,
        before: IN_FLIGHT_GROUP,
        after: target,
        enter: false,
      })
    }
    return { moves, nextDeadline: null, dwellingIds: [] }
  }

  const findPair = buildPairLookup(env, groups)
  const isBlockedElsewhere = (id) =>
    !!(
      awaitingEcho?.has(id) ||
      reservedIds?.has(id) ||
      (temporaryLedgers?.quiet?.[id] && !temporaryLedgers.quiet[id].skip) ||
      (temporaryLedgers?.working?.[id] && !temporaryLedgers.working[id].skip) ||
      (temporaryLedgers?.review?.[id] && !temporaryLedgers.review[id].skip) ||
      (temporaryLedgers?.attention?.[id] &&
        !temporaryLedgers.attention[id].skip)
    )

  let nextDeadline = null
  const noteDeadline = (at) => {
    if (at === null || at === undefined || !Number.isFinite(at)) return
    if (nextDeadline === null || at < nextDeadline) nextDeadline = at
  }

  const activeTakeoverGroups = new Set()
  const placedInGroup = []
  const enteringActiveIds = new Set()
  if (awaitingEcho) {
    for (const [cid, entry] of awaitingEcho) {
      if (entry.kind === 'inFlight' && entry.enter) enteringActiveIds.add(cid)
    }
  }

  for (const t of threads.values()) {
    if (!threadID.test(t.id) || isBlockedElsewhere(t.id)) continue
    // Settlement can happen before the read dwell ends. T3 keeps the group
    // across shelves, so return the thread without changing its settled state.
    if (t.closed) {
      const saved = records[t.id]
      if (!t.settled || !saved || saved.skip) continue
      if (!sameGroup(t.group, IN_FLIGHT_GROUP)) {
        delete records[t.id]
        continue
      }
      const seen = saved.group && byGroupId.get(saved.group.id)
      if (seen !== CONFLICT)
        moves.push({
          id: t.id,
          before: IN_FLIGHT_GROUP,
          after: seen || saved.group || null,
          enter: false,
        })
      continue
    }

    const active = activeInFlight(t, now)
    if (
      Number.isFinite(t.unreadFailureUntil) &&
      t.unreadFailureUntil > now &&
      (sameGroup(t.group, IN_FLIGHT_GROUP) || findPair(t.group))
    ) {
      noteDeadline(t.unreadFailureUntil)
    }

    const saved = records[t.id]
    if (saved?.skip) {
      inFlightDwell?.delete(t.id)
      if (active && (!t.run || saved.run === t.run)) continue
      delete records[t.id]
    } else if (saved) {
      // Outcome 1: Captain (or sibling child) moved by T3 into an icon-less
      // launch group while tracked in In Flight (placed or pre-echo).
      const parentThread = parents?.[t.id] ? threads.get(parents[t.id]) : null
      const inLaunchGroup =
        t.group &&
        !sameGroup(t.group, IN_FLIGHT_GROUP) &&
        !t.group.icon &&
        (t.namedFamily ||
          (parentThread &&
            sameGroup(parentThread.group, t.group) &&
            parentThread.namedFamily))
      if (inLaunchGroup) {
        inFlightDwell?.delete(t.id)
        const L = t.group
        const members = byEffectiveGroup.get(L.id) || []
        const waitingOnLaunches =
          allowedFamilies && launches && members.some((m) => launches.has(m.id))
        if (waitingOnLaunches) {
          let waitStart = takeoverWait?.get(L.id)
          if (waitStart === undefined) {
            waitStart = now
            takeoverWait?.set(L.id, waitStart)
          }
          if (now < waitStart + TAKEOVER_WAIT_MS) {
            activeTakeoverGroups.add(L.id)
            noteDeadline(waitStart + TAKEOVER_WAIT_MS)
            continue
          }
        }
        const verified = liveLaunchFamily(
          L,
          members,
          parents,
          temporaryLedgers?.working,
        )
        if (verified) {
          const dest = launchDestination({
            env,
            group: L,
            members: verified.members,
            groups,
            projects,
            records: temporaryLedgers?.working,
            conflict,
            awaitingEcho,
            reservedIds,
            temporaryLedgers: { ...temporaryLedgers, inFlight: records },
            exemptInFlightIds: new Set(verified.members.map((m) => m.id)),
          })
          if (dest) {
            // Consolidation can run cleanly; release the In Flight record
            // without a manual skip so workingChanges moves L -> dest.
            delete records[t.id]
          } else {
            // Consolidation blocked (e.g., mixed owners): preserve saved.group
            // and bring this member back to In Flight idempotently.
            saved.placed = true
            delete saved.via
            moves.push({
              id: t.id,
              before: L,
              after: IN_FLIGHT_GROUP,
              enter: true,
            })
            if (active) enteringActiveIds.add(t.id)
          }
          continue
        }
        // Not a verified launch family (e.g., single-member manual group):
        // fall through to genuine manual-move handling below.
      }

      if (!saved.placed) {
        const preMove = saved.via === 'loose' ? null : saved.group
        if (sameGroup(t.group, IN_FLIGHT_GROUP)) {
          saved.placed = true
          delete saved.via
          if (t.excluded || t.child) {
            inFlightDwell?.delete(t.id)
            const seen = saved.group && byGroupId.get(saved.group.id)
            if (seen !== CONFLICT) {
              moves.push({
                id: t.id,
                before: IN_FLIGHT_GROUP,
                after: seen || saved.group || null,
                enter: false,
              })
            }
          } else {
            if (active && t.run) saved.run = t.run
            placedInGroup.push(t)
          }
          continue
        }
        if (sameGroupOrNull(t.group, preMove)) {
          if (active && (!preMove || !conflict(preMove))) {
            moves.push({
              id: t.id,
              before: t.group,
              after: IN_FLIGHT_GROUP,
              enter: true,
            })
            enteringActiveIds.add(t.id)
          } else {
            // Aborted pre-dispatch reservation: leave handled unset for via:loose.
            delete records[t.id]
          }
          continue
        }
        // User moved the thread elsewhere during restart.
        if (t.created >= since) handled?.add(t.id)
        if (active) records[t.id] = { skip: true, run: t.run }
        else delete records[t.id]
        continue
      }

      // saved.placed === true
      if (!sameGroup(t.group, IN_FLIGHT_GROUP)) {
        inFlightDwell?.delete(t.id)
        if (t.created >= since) handled?.add(t.id)
        if (active) records[t.id] = { skip: true, run: t.run }
        else delete records[t.id]
        continue
      }
      if (t.excluded || t.child) {
        inFlightDwell?.delete(t.id)
        const seen = saved.group && byGroupId.get(saved.group.id)
        if (seen !== CONFLICT) {
          moves.push({
            id: t.id,
            before: IN_FLIGHT_GROUP,
            after: seen || saved.group || null,
            enter: false,
          })
        }
        continue
      }
      if (active && t.run) saved.run = t.run
      placedInGroup.push(t)
      continue
    }

    // No saved record: handle unrecorded threads already inside In Flight.
    if (sameGroup(t.group, IN_FLIGHT_GROUP)) {
      if (t.child) {
        const parentId = parents?.[t.id]
        const parentOwner =
          parentId && records[parentId] && !records[parentId].skip
            ? records[parentId].group
            : null
        const target =
          (parentOwner && !conflict(parentOwner) ? parentOwner : null) ||
          resolveProjectOwner(env, t, groups, projects, conflict) ||
          null
        const seen = target && byGroupId.get(target.id)
        if (seen !== CONFLICT) {
          const dest = seen || target
          records[t.id] = { group: dest, placed: true }
          moves.push({
            id: t.id,
            before: IN_FLIGHT_GROUP,
            after: dest,
            enter: false,
          })
        }
        continue
      }
      if (!t.excluded) {
        const parentId = parents?.[t.id]
        const parentInFlight =
          !!parentId &&
          ((records[parentId] && !records[parentId].skip) ||
            sameGroup(threads.get(parentId)?.group, IN_FLIGHT_GROUP))
        const unhandledNew = t.created >= since && !handled?.has(t.id)
        if (parentInFlight || unhandledNew) {
          const parentOwner =
            parentId && records[parentId] && !records[parentId].skip
              ? records[parentId].group
              : null
          const owner =
            (parentOwner && !conflict(parentOwner) ? parentOwner : null) ||
            resolveProjectOwner(env, t, groups, projects, conflict)
          if (owner) {
            records[t.id] = {
              group: owner,
              placed: true,
              seq: allocSeq(),
              run: t.run,
            }
            if (t.created >= since) handled?.add(t.id)
            if (active) enteringActiveIds.add(t.id)
            placedInGroup.push(t)
          }
        }
      }
      continue
    }

    if (!active) continue

    // Case A: managed owner source.
    const pair = findPair(t.group)
    if (pair && !conflict(pair.owner)) {
      records[t.id] = {
        group: pair.owner,
        placed: false,
        seq: allocSeq(),
        run: t.run,
      }
      moves.push({
        id: t.id,
        before: pair.owner,
        after: IN_FLIGHT_GROUP,
        enter: true,
      })
      enteringActiveIds.add(t.id)
      continue
    }

    // Case B: Turn 1 loose thread whose owner already exists in groups.
    if (
      !t.group &&
      t.created >= since &&
      !handled?.has(t.id) &&
      projects?.has(t.project) &&
      !launches?.has(t.id)
    ) {
      const owner = resolveProjectOwner(env, t, groups, projects, conflict)
      if (owner) {
        records[t.id] = {
          group: owner,
          placed: false,
          seq: allocSeq(),
          run: t.run,
          via: 'loose',
        }
        moves.push({
          id: t.id,
          before: null,
          after: IN_FLIGHT_GROUP,
          enter: true,
        })
        enteringActiveIds.add(t.id)
      }
    }
  }

  if (takeoverWait) {
    for (const gid of takeoverWait.keys()) {
      if (!activeTakeoverGroups.has(gid)) takeoverWait.delete(gid)
    }
  }

  // Find the unique most recently visited open thread (strictly in memory).
  let focusedId = null
  let maxVisit = 0
  let maxVisitTie = false
  if (visitTime) {
    for (const t of threads.values()) {
      if (t.closed || t.child) continue
      const v = visitTime.get(t.id) || 0
      if (v > maxVisit) {
        maxVisit = v
        focusedId = t.id
        maxVisitTie = false
      } else if (v > 0 && v === maxVisit) {
        maxVisitTie = true
      }
    }
    if (maxVisitTie) focusedId = null
  }

  // Pass 1: evaluate individual active holds and own dwell deadlines.
  const activePlaced = new Set()
  const ownDeadlines = new Map()
  for (const t of placedInGroup) {
    if (activeInFlight(t, now)) {
      inFlightDwell?.delete(t.id)
      activePlaced.add(t.id)
      continue
    }
    const v = visitTime?.get(t.id) || 0
    let dwell = inFlightDwell?.get(t.id)
    if (!dwell) {
      dwell = { readAt: now, visitedAt: v, switchedAt: null }
      inFlightDwell?.set(t.id, dwell)
    } else if (v > dwell.visitedAt) {
      dwell.readAt = now
      dwell.visitedAt = v
      dwell.switchedAt = null
    }
    if (
      focusedId &&
      focusedId !== t.id &&
      (visitTime?.get(focusedId) || 0) > dwell.visitedAt
    ) {
      dwell.switchedAt ??= now
    }
    const focusEnd = dwell.readAt + IN_FLIGHT_FOCUS_DWELL_MS
    const own =
      dwell.switchedAt !== null
        ? Math.min(focusEnd, dwell.switchedAt + IN_FLIGHT_SWITCHED_GRACE_MS)
        : focusEnd
    ownDeadlines.set(t.id, own)
  }

  // Pass 2: Captain co-retention and tree-level dwell synchronization.
  const childrenByParent = new Map()
  if (parents) {
    for (const [childId, parentId] of Object.entries(parents)) {
      if (!parentId || childId === parentId) continue
      const c = threads.get(childId)
      if (!c || c.closed || c.excluded || c.child) continue
      let list = childrenByParent.get(parentId)
      if (!list) {
        list = []
        childrenByParent.set(parentId, list)
      }
      list.push(childId)
    }
  }

  const effectiveDeadlines = new Map(ownDeadlines)
  for (const t of placedInGroup) {
    const kids = childrenByParent.get(t.id) ?? []
    // The other Mac decides when a linked child leaves. Follow it.
    let holdParent = !!heldCaptains?.has(t.id)
    if (!kids.length && !holdParent) continue
    let maxChildDeadline = -Infinity
    for (const cid of kids) {
      if (activePlaced.has(cid) || enteringActiveIds.has(cid)) {
        holdParent = true
        break
      }
      const cd = ownDeadlines.get(cid)
      if (cd !== undefined && cd > maxChildDeadline) maxChildDeadline = cd
    }
    if (holdParent) {
      effectiveDeadlines.delete(t.id)
      inFlightDwell?.delete(t.id)
    } else if (effectiveDeadlines.has(t.id) && maxChildDeadline > -Infinity) {
      effectiveDeadlines.set(
        t.id,
        Math.max(effectiveDeadlines.get(t.id), maxChildDeadline),
      )
    }
  }

  const dwellingIds = []
  const dwellingSet = new Set()
  for (const [id, effDeadline] of effectiveDeadlines) {
    if (now >= effDeadline) {
      const saved = records[id]
      if (!saved) continue
      const seen = saved.group && byGroupId.get(saved.group.id)
      if (seen === CONFLICT) continue
      moves.push({
        id,
        before: IN_FLIGHT_GROUP,
        after: seen || saved.group || null,
        enter: false,
      })
      inFlightDwell?.delete(id)
    } else {
      dwellingIds.push(id)
      dwellingSet.add(id)
      noteDeadline(effDeadline)
    }
  }

  if (inFlightDwell) {
    for (const id of inFlightDwell.keys()) {
      if (!dwellingSet.has(id)) inFlightDwell.delete(id)
    }
  }

  return { moves, nextDeadline, dwellingIds: dwellingIds.sort() }
}

// Build contiguous append-only layout descriptor for In Flight (persisted in
// captains.json with opaque IDs and integer slots only — zero titles/timestamps).
export function buildInFlightLayout(
  env,
  threads,
  linked = [],
  families = [],
  records = {},
  linkedParents = {},
) {
  const id = IN_FLIGHT_GROUP.id
  const inFlightFamilies = families.filter((f) => f.group === id)
  const familyChildSet = new Set()
  const familyByParent = new Map()
  for (const f of inFlightFamilies) {
    familyByParent.set(f.parent, f.children)
    for (const c of f.children) familyChildSet.add(c)
  }

  const seqOf = (tid) => {
    const s = records?.[tid]?.seq
    return Number.isSafeInteger(s) && s > 0 ? s : Number.MAX_SAFE_INTEGER
  }

  // Linked children by Captain. A missing Captain leaves its child separate.
  const linkedByParent = new Map()
  for (const { environmentId, threadId, group } of linked) {
    const key = environmentId + ':' + threadId
    const parent = linkedParents[key]
    if (group !== id || !parent || !isLinkedKey(key)) continue
    if (!linkedByParent.has(parent)) linkedByParent.set(parent, new Set())
    linkedByParent.get(parent).add(key)
  }

  const units = []
  const seenKeys = new Set()

  for (const t of threads.values()) {
    if (t.closed || t.child || (t.excluded && !t.groupedActive)) continue
    if (!sameGroup(t.group, IN_FLIGHT_GROUP) || !threadID.test(t.id)) continue
    if (familyChildSet.has(t.id)) continue
    const key = env + ':' + t.id
    seenKeys.add(key)
    const kids = familyByParent.get(t.id) ?? []
    const linkedKids = [...(linkedByParent.get(t.id) ?? [])].sort()
    for (const kid of linkedKids) seenKeys.add(kid)
    if (kids.length || linkedKids.length) {
      const sortedKids = [...kids]
        .filter((cid) => threadID.test(cid))
        .sort((a, b) => seqOf(a) - seqOf(b) || a.localeCompare(b))
      const unitSeq = Math.min(seqOf(t.id), ...sortedKids.map(seqOf))
      units.push({
        kind: 'family',
        parent: t.id,
        children: [...sortedKids, ...linkedKids],
        seq: unitSeq,
        key,
      })
    } else {
      units.push({ kind: 'single', key, seq: seqOf(t.id) })
    }
  }

  for (const row of linked) {
    if (row.group !== id) continue
    if (!groupID.test(row.environmentId) || !threadID.test(row.threadId))
      continue
    const key = row.environmentId + ':' + row.threadId
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    units.push({ kind: 'single', key, seq: Number.MAX_SAFE_INTEGER })
  }

  units.sort((a, b) => a.seq - b.seq || a.key.localeCompare(b.key))

  const items = []
  const orderedFamilies = []
  let slot = 0
  for (const unit of units) {
    if (unit.kind === 'family') {
      items.push({ key: unit.key, slot: ++slot })
      for (const cid of unit.children) {
        items.push({
          key: isLinkedKey(cid) ? cid : env + ':' + cid,
          slot: ++slot,
        })
      }
      orderedFamilies.push({ parent: unit.parent, children: unit.children })
    } else {
      items.push({ key: unit.key, slot: ++slot })
    }
  }
  if (items.length) items[items.length - 1].last = true

  // T3 shows the whole group in its pinned section while any member is pinned.
  const pinned =
    linked.some((r) => r.group === id && r.pinned) ||
    [...threads.values()].some(
      (t) => t.pinned && !t.closed && sameGroup(t.group, IN_FLIGHT_GROUP),
    )
  return { id, items, families: orderedFamilies, ...(pinned && { pinned }) }
}

const list = '[data-slot="sidebar"] ul[role="presentation"]'
const active = 'li[data-thread-item][data-sidebar-section="active"]'

function validKey(key) {
  if (typeof key !== 'string') return false
  const idx = key.indexOf(':')
  if (idx < 0) return false
  return groupID.test(key.slice(0, idx)) && threadID.test(key.slice(idx + 1))
}

// Structural core CSS (~280 bytes): always pins the In Flight header and gives
// every member (including newly entered or remote rows) a contiguous fallback
// slot directly below the header, even under extreme 100k budget pressure.
export function inFlightCoreCSS(id, fallbackSlot = 1) {
  if (!id) return ''
  if (!groupID.test(id)) throw Error('Invalid In Flight group')
  if (!Number.isSafeInteger(fallbackSlot) || fallbackSlot < 1)
    throw Error('Invalid In Flight fallback slot')
  return `
${list} > li:has(> button[data-sidebar-row="group:active:${id}"]) {
  order: var(--islands-inflight-base, -5000) !important;
}
${list} > ${active}:has([data-sidebar-parent="group:active:${id}"]) {
  padding-inline-end: 10px;
  --review-base: var(--islands-inflight-base, -5000);
  order: calc(var(--islands-inflight-base, -5000) + var(--inflight-slot, ${fallbackSlot})) !important;
  &::before {
    border-end-start-radius: var(--inflight-end, 0);
    border-end-end-radius: var(--inflight-end, 0);
  }
}`
}

// The group follows the palette accent. Working rows cancel T3's fade, so
// running work is never fainter than finished work. Titles use two lines.
// The status keeps its place while hover actions or a jump hint cover the end
// of the first line, so a title never reflows and its row keeps its height.
export function inFlightRowCSS(id, tint = true) {
  if (!id) return ''
  if (!groupID.test(id)) throw Error('Invalid In Flight group')
  return `${tint ? `
${list} > li:has(> button[data-sidebar-row="group:active:${id}"], > [data-sidebar-parent="group:active:${id}"])::before {
  background-color: color-mix(in srgb, var(--ring) 7%, transparent);
}` : ''}
[data-slot="sidebar"] [data-testid="sidebar-row-outline"][data-sidebar-parent="group:active:${id}"] {
  &.opacity-70 {
    opacity: 1;
    span.text-sm.truncate { color: var(--sidebar-foreground); }
  }
  > div.flex.h-6:first-child {
    block-size: auto;
    min-block-size: 1.5rem;
    align-items: flex-start;
    > :not(.truncate, .size-4, .sr-only) { min-block-size: 1.5rem; }
    > .size-4 { margin-block-start: .25rem; }
    > span[class*="max-w-"]:empty { display: none; }
    > .justify-end {
      > span:first-child { position: static; }
      > span:nth-child(2) { position: absolute; }
      > [data-jump-hint] {
        position: absolute;
        inset-inline-end: 0;
        inset-block-start: 50%;
        translate: 0 -50%;
      }
    }
    > span.text-sm.truncate {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      margin-block: .125rem;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
  &:is(:hover, :has(button:focus-visible), :has([data-jump-hint])) > div.flex.h-6:first-child > span.text-sm.truncate {
    mask: linear-gradient(to left, transparent 1.25rem, #000 2.25rem) top / 100% 1.25rem no-repeat, linear-gradient(#000 0 0) 0 1.25rem / 100% 100% no-repeat;
  }
}`
}

const rail = 'span.start-3[aria-hidden="true"]'

// Fade the rail as one group, as T3 does, so lines that overlap where a branch
// meets the stem do not add up. The last branch turns into the title. Every line
// is a border, since a 1px box can draw thicker than a border when zoomed.
export const inFlightRail = `
  > ${rail} {
    color: var(--sidebar-foreground);
    opacity: .2;
    &.opacity-40 { opacity: .4; }
    > span.inset-y-0, > span:last-child { opacity: 0; }
    &::before {
      content: "";
      position: absolute;
      inset-block: 0;
      inset-inline-start: 0;
      border-inline-start: 1px solid;
    }
    &::after {
      content: "";
      position: absolute;
      inset-block-start: 0;
      inset-inline-start: 0;
      inline-size: .5rem;
      block-size: calc(.8125rem + .5px);
      border-block-end: 1px solid currentColor;
    }
  }`
export const inFlightLastRail = `
  > ${rail} {
    &::before { content: none !important; }
    &::after {
      border-inline-start: 1px solid currentColor;
      border-end-start-radius: .25rem;
    }
  }`

// Per-row append-only slot order, bottom rounding on the visually-last row,
// and contiguous Captain family tree rendering inside In Flight. With
// `sharedRails`, the caller draws the shield and rails for all families.
export function inFlightDetailCSS(env, layout, marker = '', sharedRails = false) {
  if (!layout?.id) return ''
  const id = layout.id
  if (!groupID.test(id) || !groupID.test(env))
    throw Error('Invalid In Flight layout')
  const items = layout.items || []
  const families = layout.families || []
  if (!items.length && !families.length) return ''

  const row = `[data-sidebar-parent="group:active:${id}"]`
  const rules = []
  const leaders = []
  const slots = []

  for (const item of items) {
    if (
      !validKey(item.key) ||
      !Number.isSafeInteger(item.slot) ||
      item.slot < 1
    )
      throw Error('Invalid In Flight slot')
    // Pad the list item so the group background extends past the selection.
    const endRule = item.last
      ? ' --inflight-end: var(--radius-md, 0.375rem); padding-block-end: 10px;'
      : ''
    slots.push(
      `&[data-thread-item="${item.key}"] { --inflight-slot: ${item.slot};${endRule} }`,
    )
  }
  if (slots.length)
    rules.push(`${list} > li[data-sidebar-section="active"]:has(${row}) {
  ${slots.join('\n  ')}
}`)

  for (const family of families) {
    if (!threadID.test(family.parent) || !family.children?.length)
      throw Error('Invalid In Flight family')
    const pRef = rowRef(env, family.parent)
    const cRefs = family.children.map((cid) => rowRef(env, cid))
    const parent = `li${pRef}[data-sidebar-section="active"]`
    const pSel = `${parent}:has(${row})`
    const children = `li:is(${cRefs.join(',')})[data-sidebar-section="active"]`
    const cSel = `${children}:has(${row})`
    const gate = `${list}:has(> ${parent} ${row}):has(> ${children} ${row})`
    if (marker) leaders.push(`${gate} > ${pSel}`)
    rules.push(`${gate} {
  > ${pSel} { --islands-family-rail: visible; }
  > ${cSel} {
    --islands-family-rail: visible;
    [data-testid="sidebar-row-outline"] { padding-inline-start: .875rem; }${
      sharedRails
        ? ''
        : `${inFlightRail}
    &${cRefs.at(-1)} {${inFlightLastRail}}`
    }
  }
}`)
  }

  return (
    '\n' +
    rules.join('\n') +
    (marker && leaders.length
      ? '\n' + leaders.join(',\n') + ' {' + marker + '}'
      : '')
  )
}

// Non-blocking WS RPC tracker for Layer 2 retroactive orphan verification.
// Uses orchestration.getThreadProjection with fields: [] (zero transcripts).
export function orphanTracker({
  env,
  threads,
  parents,
  getManagedIds,
  launchWitnesses,
  workingRecords,
  onWitness,
}) {
  const pending = new Map()
  const expired = new Set()
  const attempts = new Map()

  function backoff(key, now) {
    const prev = attempts.get(key)
    const delay = Math.min(300000, (prev?.delay || 15000) * 2)
    attempts.set(key, { after: now + delay, delay })
  }

  function findCandidates() {
    const managed = getManagedIds()
    const { byEffectiveGroup } = buildGroupIndex(threads, workingRecords)
    const out = []
    const membership = (row) => row.group || workingRecords?.[row.id]?.group
    for (const [groupId, members] of byEffectiveGroup) {
      if (!members.length || managed.has(groupId)) continue
      const group = membership(members[0])
      if (!group || group.icon || group.id !== groupId) continue
      let captainId = null
      let ok = true
      for (const m of members) {
        if (m.child || m.excluded || !sameGroup(group, membership(m))) {
          ok = false
          break
        }
        const pid = parents[m.id]
        if (!pid || !threadID.test(pid)) {
          ok = false
          break
        }
        if (captainId === null) captainId = pid
        else if (captainId !== pid) {
          ok = false
          break
        }
      }
      if (!ok || !captainId) continue
      const cap = threads.get(captainId)
      const capInFlight = !!(cap && sameGroup(cap.group, IN_FLIGHT_GROUP))
      const capEligible = !cap || cap.closed || capInFlight
      if (!capEligible) continue
      const hash = groupNameHash(env, group.id, group.name)
      const existing = launchWitnesses[group.id]
      if (existing && existing.captain === captainId && existing.hash === hash)
        continue
      out.push({ group, captainId, hash })
    }
    return out
  }

  function refresh(send, now = Date.now()) {
    for (const [request, entry] of pending) {
      if (now < entry.deadline) continue
      pending.delete(request)
      expired.add(request)
      if (expired.size > 128) expired.delete(expired.values().next().value)
      backoff(entry.key, now)
    }
    if (pending.size >= 4) return
    const inFlightKeys = new Set([...pending.values()].map((e) => e.key))
    for (const candidate of findCandidates()) {
      if (pending.size >= 4) break
      const key = candidate.group.id + ':' + candidate.captainId
      if (inFlightKeys.has(key)) continue
      const prior = attempts.get(key)
      if (prior && prior.after > now) continue
      const request = send('orchestration.getThreadProjection', {
        threadId: candidate.captainId,
        fields: [],
      })
      pending.set(request, {
        ...candidate,
        key,
        deadline: now + 20000,
      })
      inFlightKeys.add(key)
    }
  }

  function receive(message, now = Date.now()) {
    if (message._tag !== 'Exit') return false
    if (expired.delete(message.requestId)) return true
    const entry = pending.get(message.requestId)
    if (!entry) return false
    pending.delete(message.requestId)
    if (message.exit?._tag !== 'Success') {
      backoff(entry.key, now)
      return true
    }
    const proj = message.exit.value?.thread
    if (!proj || typeof proj !== 'object' || typeof proj.id !== 'string') {
      backoff(entry.key, now)
      return true
    }
    // Revalidate current group metadata & membership after the async read.
    const liveCandidate = findCandidates().find(
      (c) =>
        c.group.id === entry.group.id &&
        c.captainId === entry.captainId &&
        c.hash === entry.hash,
    )
    if (!liveCandidate) return true

    const cap = threads.get(entry.captainId)
    const capInFlight = !!(cap && sameGroup(cap.group, IN_FLIGHT_GROUP))
    // A partial projection cannot establish a permanent mismatch.
    if (
      typeof proj.title !== 'string' ||
      !proj.title.trim() ||
      (!capInFlight &&
        (typeof proj.group?.id !== 'string' ||
          !proj.group.id ||
          typeof proj.group.name !== 'string' ||
          !proj.group.name.trim()))
    ) {
      backoff(entry.key, now)
      return true
    }
    const idAndTitleMatch =
      proj.id === entry.captainId && proj.title === entry.group.name
    const groupMatch =
      proj.group?.id === entry.group.id &&
      !proj.group.icon &&
      proj.group.name === entry.group.name

    if (idAndTitleMatch && capInFlight) {
      launchWitnesses[entry.group.id] = {
        captain: entry.captainId,
        hash: entry.hash,
      }
      attempts.delete(entry.key)
      onWitness?.()
      return true
    }

    if (idAndTitleMatch && groupMatch) {
      if (isClosedThread(proj)) {
        launchWitnesses[entry.group.id] = {
          captain: entry.captainId,
          hash: entry.hash,
        }
        attempts.delete(entry.key)
        onWitness?.()
      } else {
        // Captain is temporarily pinned/snoozed, not settled yet: retry later.
        backoff(entry.key, now)
      }
      return true
    }

    // Verified structural mismatch: persist opaque rejection so we never refetch.
    launchWitnesses[entry.group.id] = {
      rejected: true,
      captain: entry.captainId,
      hash: entry.hash,
    }
    attempts.delete(entry.key)
    onWitness?.()
    return true
  }

  return {
    refresh,
    receive,
    clear() {
      pending.clear()
      expired.clear()
      attempts.clear()
    },
  }
}
