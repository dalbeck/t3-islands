import { randomUUID } from 'node:crypto'
import { groupID, threadID } from './families.mjs'
import { sameGroup } from './working.mjs'

const week = 7 * 24 * 60 * 60 * 1000
const inactive = new Set([
  'completed',
  'idle',
  'failed',
  'cancelled',
  'interrupted',
  'rolled_back',
])

const CONFLICT = Symbol('conflict')

// Group changes can bump updatedAt. Only count reads and actual work.
// Keep these timestamps in memory, never in the membership journal.
export function activityTime(t) {
  if (!t.createdAt || (t.status === 'completed' && !t.latestRunCompletedAt))
    return NaN
  let max = Date.parse(t.createdAt)
  if (t.lastVisitedAt != null) max = Math.max(max, Date.parse(t.lastVisitedAt))
  if (t.latestUserMessageAt != null)
    max = Math.max(max, Date.parse(t.latestUserMessageAt))
  if (t.latestUserAuthoredMessageAt != null)
    max = Math.max(max, Date.parse(t.latestUserAuthoredMessageAt))
  if (t.latestRunRequestedAt != null)
    max = Math.max(max, Date.parse(t.latestRunRequestedAt))
  if (t.latestRunStartedAt != null)
    max = Math.max(max, Date.parse(t.latestRunStartedAt))
  if (t.latestRunCompletedAt != null)
    max = Math.max(max, Date.parse(t.latestRunCompletedAt))
  if (t.unsettledAt != null) max = Math.max(max, Date.parse(t.unsettledAt))
  return max
}

// Removing one candidate also removes every open sibling and ancestor.
// Settled or archived launches no longer belong to the open family.
function keepTogether(eligible, threads, parents) {
  if (!eligible.size) return
  const adj = new Map()
  const queue = []
  for (const [child, parent] of Object.entries(parents)) {
    const c = threads.get(child),
      p = threads.get(parent)
    if (!p || !c || p.closed || c.closed || p.child || c.child) continue
    let a = adj.get(parent)
    if (!a) {
      a = []
      adj.set(parent, a)
    }
    a.push(child)
    let b = adj.get(child)
    if (!b) {
      b = []
      adj.set(child, b)
    }
    b.push(parent)
    const pe = eligible.has(parent),
      ce = eligible.has(child)
    if (pe !== ce) {
      if (pe) {
        eligible.delete(parent)
        queue.push(parent)
      } else {
        eligible.delete(child)
        queue.push(child)
      }
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const neighbors = adj.get(queue[i])
    if (!neighbors) continue
    for (const next of neighbors) {
      if (eligible.delete(next)) queue.push(next)
    }
  }
}

// The shell's guarded group set is the same atomic operation used for
// drag-and-drop. Record the origin before dispatch, including a loose origin.
export function quietChanges({
  env,
  threads,
  groups,
  parents,
  working,
  review,
  inFlight,
  attention,
  awaitingEcho,
  reservedIds,
  quiet,
  mode = 'bands',
  now = Date.now(),
  installedAt = 0,
  drain = false,
  pendingLinks = false,
}) {
  const prefix = env + '/'
  const byGroupId = new Map()
  let collision = false
  const quietId = quiet.group?.id
  for (const t of threads.values()) {
    const g = t.group
    if (!g) continue
    if (g.name === 'Quiet' && g.id !== quietId) collision = true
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
  if (quiet.group && (!groupID.test(quiet.group.id) || conflict(quiet.group)))
    return moves
  const availableById = new Map()
  for (const [key, g] of Object.entries(groups)) {
    if (!key.startsWith(prefix) || conflict(g)) continue
    const prev = availableById.get(g.id)
    if (prev === undefined) availableById.set(g.id, g)
    else if (Array.isArray(prev)) prev.push(g)
    else availableById.set(g.id, [prev, g])
  }
  const isAvailable = (group) => {
    const entry = availableById.get(group.id)
    if (entry === undefined) return false
    return Array.isArray(entry)
      ? entry.some((g) => sameGroup(g, group))
      : sameGroup(entry, group)
  }
  const eligible = new Set()
  const records = quiet.records
  const cutoff = now - week
  const validRows = []
  for (const t of threads.values()) {
    if (!threadID.test(t.id)) continue
    if (
      awaitingEcho?.has(t.id) ||
      reservedIds?.has(t.id) ||
      (review?.[t.id] && !review[t.id].skip) ||
      (inFlight?.[t.id] && !inFlight[t.id].skip) ||
      (attention?.[t.id] && !attention[t.id].skip)
    )
      continue
    validRows.push(t)
    const saved = records[t.id]
    const inside = sameGroup(t.group, quiet.group)
    // Give existing rows on a newly linked machine a full week before moving them.
    const old = Math.max(t.activity, installedAt) <= cutoff
    if (saved?.skip) {
      if (Number.isFinite(t.activity) && !old) delete records[t.id]
      continue
    }
    if (saved && !inside) {
      // A manual ungroup or move takes priority, including across restarts.
      const original = saved.group ? sameGroup(t.group, saved.group) : !t.group
      if (saved.placed || !original) {
        if (old) records[t.id] = { skip: true }
        else delete records[t.id]
        continue
      }
    }
    if (inside && !saved) continue
    const activeFailure =
      mode === 'inflight' &&
      Number.isFinite(t.unreadFailureUntil) &&
      now < t.unreadFailureUntil
    if (
      drain ||
      !old ||
      t.excluded ||
      t.child ||
      t.busy ||
      t.request ||
      t.unread ||
      activeFailure ||
      t.background ||
      !inactive.has(t.status) ||
      working[t.id]
    )
      continue
    if (!inside && (collision || (t.group && !isAvailable(t.group)))) continue
    eligible.add(t.id)
  }
  keepTogether(eligible, threads, parents)
  for (const t of validRows) {
    const saved = records[t.id]
    if (saved?.skip) continue
    if (sameGroup(t.group, quiet.group)) {
      if (!saved) continue
      saved.placed = true
      if (!eligible.has(t.id)) {
        // Follow a consistent owner rename rather than restoring a stale label.
        const seen = saved.group && byGroupId.get(saved.group.id)
        if (seen === CONFLICT) continue
        moves.push({
          id: t.id,
          before: t.group,
          after: seen || saved.group,
          enter: false,
        })
      }
    } else if (eligible.has(t.id) && !pendingLinks) {
      quiet.group ??= {
        id: randomUUID(),
        name: 'Quiet',
        icon: { kind: 'lucide', name: 'moon', color: 'gray' },
      }
      records[t.id] = { group: t.group || null, placed: false }
      moves.push({
        id: t.id,
        before: t.group || null,
        after: quiet.group,
        enter: true,
      })
    } else if (saved) delete records[t.id]
  }
  return moves
}

export function quietCSS(id) {
  if (!id) return ''
  if (!groupID.test(id)) throw Error('Invalid Quiet group')
  // The rows and headers are siblings. Keep the native disclosure, count,
  // menu and drop targets. An empty Settled header has no row attribute. Only move the spacer when Quiet is rendered.
  return `
[data-slot="sidebar"] ul[role="presentation"]:has(> li > button[data-sidebar-row="group:active:${id}"]) {
  > li:has(> button[data-sidebar-row="group:active:${id}"]) {
    order: 10000 !important;
    margin-block-start: auto;
    > button[data-sidebar-row] {
      color: var(--sidebar-muted-foreground);
      font-family: var(--font-sans);
      font-size: var(--text-xs, .75rem);
      font-weight: var(--font-weight-medium, 500);
    }
  }
  > li[data-sidebar-section="active"]:has([data-sidebar-parent="group:active:${id}"]) {
    --review-base: 10000 !important;
    order: calc(10000 + var(--repo-slot, var(--branch-slot, 1))) !important;
  }
  > li[data-testid="sidebar-settled-header"],
  > li:has(> [data-sidebar-row="shelf:snoozed"]) {
    margin-block-start: 0 !important;
  }
  > li:is([data-sidebar-section="snoozed"],[data-sidebar-section="settled"],[data-testid="sidebar-settled-header"]),
  > li:has(> :is([data-sidebar-row="shelf:snoozed"],
    [data-sidebar-row^="group:snoozed:"],[data-sidebar-row^="group:settled:"],[data-sidebar-parent="shelf:settled"])) {
    order: 20000 !important;
  }
}`
}
