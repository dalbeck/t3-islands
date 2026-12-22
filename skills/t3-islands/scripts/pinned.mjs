import {
  groupID,
  isLinkedKey,
  rowRef,
  threadID,
} from './families.mjs'
import {
  IN_FLIGHT_GROUP,
  deterministicUUID,
  inFlightCoreCSS,
  inFlightDetailCSS,
  inFlightLastRail,
  inFlightRail,
} from './in-flight.mjs'
import { ownerKey } from './model.mjs'
import { activity, inlineCSS, ownerCountCSS } from './repositories.mjs'
import { reviewOwners } from './review-groups.mjs'
import { sameGroup } from './working.mjs'

// T3 moves a pinned thread's whole group to its pinned section and leaves the
// rows of a collapsed group out of the page. A group of its own keeps a pin and
// its children in view, whatever happens to the owner group or In Flight.
export const PINNED_GROUP = Object.freeze({
  id: deterministicUUID('islands/pinned/v1'),
  name: 'Pinned',
  icon: Object.freeze({ kind: 'lucide', name: 'pin', color: 'gray' }),
})

const CONFLICT = Symbol('conflict')

function indexGroups(threads) {
  const seen = new Map()
  for (const { group, closed } of threads.values()) {
    if (!group || closed) continue
    const prev = seen.get(group.id)
    if (prev === undefined) seen.set(group.id, group)
    else if (prev !== CONFLICT && !sameGroup(prev, group))
      seen.set(group.id, CONFLICT)
  }
  return seen
}

// Move each pinned thread, and the open direct children of a pinned Captain,
// into Pinned. Save the group they came from first and return them to it.
// `reserved` lists the threads that no other planner may move meanwhile.
export function pinnedPlan({
  env,
  threads,
  parents = {},
  groups,
  projects,
  records,
  inFlight = {},
  quiet = {},
  working = {},
  handled,
  since = 0,
  awaitingEcho,
  reservedIds,
  drain = false,
}) {
  const seen = indexGroups(threads)
  const moves = []
  const inside = (t) => sameGroup(t.group, PINNED_GROUP)
  const clash = seen.get(PINNED_GROUP.id)
  const reserved = () =>
    new Set(Object.keys(records).filter((id) => !records[id].skip))
  // Leave everything in place if someone renamed the group or changed its icon.
  if (clash !== undefined && (clash === CONFLICT || !sameGroup(clash, PINNED_GROUP)))
    return { moves, reserved: reserved() }

  const busy = (id) => !!(awaitingEcho?.has(id) || reservedIds?.has(id))
  const quietGroup = quiet.group
  const inQuiet = (g) => !!g && g.id === quietGroup?.id
  const temporary = (g) => sameGroup(g, IN_FLIGHT_GROUP) || inQuiet(g)
  const managed = new Set(
    reviewOwners(env, groups).map(({ owner }) => owner.id),
  )
  // T3 puts a launching Captain and its child in a new group without an icon.
  const members = new Map()
  for (const t of threads.values()) {
    if (t.closed || !t.group || t.group.icon) continue
    if (!members.has(t.group.id)) members.set(t.group.id, [])
    members.get(t.group.id).push(t)
  }
  const launchGroup = (g, captain) =>
    !!g &&
    !g.icon &&
    (members.get(g.id) ?? []).every(
      (t) => t.id === captain || parents[t.id] === captain,
    )
  const captainOf = (id) => (parents[id] !== id && parents[id]) || undefined

  // A thread that left the group by hand stays out while its pin lasts.
  for (const [id, saved] of Object.entries(records)) {
    const t = threads.get(id)
    if (!t || busy(id) || saved.skip || !saved.placed || inside(t)) continue
    if (launchGroup(t.group, t.pinned ? id : captainOf(id))) saved.placed = false
    else records[id] = { skip: true }
  }

  const hosts = new Set()
  if (!drain)
    for (const t of threads.values())
      if (t.pinned && !t.child && threadID.test(t.id) && !records[t.id]?.skip)
        hosts.add(t.id)
  const wanted = (t) =>
    hosts.has(t.id) ||
    (hosts.has(captainOf(t.id)) &&
      !t.child &&
      !t.closed &&
      (!t.excluded || t.pinned))

  const resolve = (t) => {
    if (!projects?.has(t.project)) return null
    return groups[env + '/' + (ownerKey(projects.get(t.project)) || 'other')] ?? null
  }
  const origin = (t) => {
    const temp = sameGroup(t.group, IN_FLIGHT_GROUP)
      ? inFlight[t.id]
      : inQuiet(t.group)
        ? quiet.records?.[t.id]
        : undefined
    if (temp && !temp.skip) return temp.group ?? null
    if (t.group && !temporary(t.group) && !inside(t)) return t.group
    const waiting = working[t.id]
    if (!t.group && waiting && !waiting.skip) return waiting.group
    // A new thread was never filed. Send it where it would have gone.
    if (t.group || (t.created >= since && !handled?.has(t.id))) return resolve(t)
    return null
  }
  const enter = (t) =>
    moves.push({
      id: t.id,
      before: t.group ?? null,
      after: PINNED_GROUP,
      enter: true,
    })
  const release = (t, saved) => {
    const now = saved.group && seen.get(saved.group.id)
    if (now === CONFLICT) return
    moves.push({
      id: t.id,
      before: t.group ?? null,
      // Follow an owner's rename instead of restoring a stale label.
      after: now || saved.group || null,
      enter: false,
    })
  }

  for (const t of threads.values()) {
    if (!threadID.test(t.id) || busy(t.id)) continue
    const saved = records[t.id]
    const want = !drain && wanted(t)
    if (saved?.skip) {
      if (drain || !(t.pinned || hosts.has(captainOf(t.id)))) delete records[t.id]
      continue
    }
    if (saved) {
      if (inside(t)) {
        saved.placed = true
        if (!want) release(t, saved)
      } else if (want) {
        if (t.group && !temporary(t.group) && !launchGroup(t.group, t.pinned ? t.id : captainOf(t.id)))
          saved.group = t.group
        enter(t)
      } else if (temporary(t.group)) release(t, saved)
      else delete records[t.id]
      continue
    }
    if (!want) continue
    if (inside(t)) {
      records[t.id] = { group: resolve(t), placed: true }
      continue
    }
    // A child in a group the user made stays there. A pin is an explicit
    // request, so it moves from any group.
    if (
      !hosts.has(t.id) &&
      t.group &&
      !temporary(t.group) &&
      !managed.has(t.group.id) &&
      !launchGroup(t.group, captainOf(t.id))
    )
      continue
    records[t.id] = { group: origin(t), placed: false }
    if (inFlight[t.id]) delete inFlight[t.id]
    if (quiet.records?.[t.id]) delete quiet.records[t.id]
    if (working[t.id]) delete working[t.id]
    enter(t)
  }
  return { moves, reserved: reserved() }
}

// Pins keep T3's order and children their launch order. Saved with opaque IDs,
// repository names and counts only. This Mac can't move a linked child, so
// `lent` lists the ones in In Flight that the styles draw below their Captain.
export function buildPinnedLayout({
  env,
  threads,
  parents = {},
  projects,
  linked = [],
  linkedParents = {},
  now = Date.now(),
}) {
  const rows = [...threads.values()].filter(
    (t) =>
      threadID.test(t.id) &&
      !t.child &&
      !t.closed &&
      sameGroup(t.group, PINNED_GROUP),
  )
  const guests = linked.filter(
    (r) =>
      r.group === PINNED_GROUP.id &&
      isLinkedKey(r.environmentId + ':' + r.threadId),
  )
  if (!rows.length && !guests.length) return

  const byId = new Map(rows.map((t) => [t.id, t]))
  const kids = new Map()
  const lentTo = new Map()
  for (const { environmentId, threadId, group, launchedAt } of linked) {
    const key = environmentId + ':' + threadId
    const parent = linkedParents[key]
    if (
      group !== IN_FLIGHT_GROUP.id ||
      !isLinkedKey(key) ||
      !byId.get(parent)?.pinned
    )
      continue
    if (!lentTo.has(parent)) lentTo.set(parent, [])
    lentTo.get(parent).push({ id: key, at: launchedAt })
  }
  const add = (parent, entry) => {
    if (!byId.get(parent)?.pinned) return false
    if (!kids.has(parent)) kids.set(parent, [])
    kids.get(parent).push(entry)
    return true
  }
  const leads = new Set(
    rows.map((t) => parents[t.id]).filter((id) => byId.get(id)?.pinned),
  )
  const tops = []
  for (const t of rows)
    // The tree is one level deep. A pinned child with its own children leads.
    if (
      parents[t.id] === t.id ||
      leads.has(t.id) ||
      !add(parents[t.id], { id: t.id, at: t.created })
    )
      tops.push(t)
  const strays = []
  for (const { environmentId, threadId, launchedAt } of guests) {
    const key = environmentId + ':' + threadId
    if (!add(linkedParents[key], { id: key, at: launchedAt })) strays.push(key)
  }
  const last = Number.MAX_SAFE_INTEGER
  tops.sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      Number(a.pinOrder === undefined) - Number(b.pinOrder === undefined) ||
      // T3 compares these keys by code unit.
      (a.pinOrder < b.pinOrder ? -1 : a.pinOrder > b.pinOrder ? 1 : 0) ||
      (b.pinnedAt || 0) - (a.pinnedAt || 0) ||
      a.id.localeCompare(b.id),
  )
  const items = []
  const families = []
  const lent = []
  let slot = 0
  const place = (key) => items.push({ key, slot: ++slot })
  const launchOrder = (list = []) =>
    list
      .sort((a, b) => (a.at || last) - (b.at || last) || a.id.localeCompare(b.id))
      .map((c) => c.id)
  for (const t of tops) {
    place(env + ':' + t.id)
    // Lent rows vanish while In Flight is collapsed. Put them first, so a row
    // that stays always ends the branch.
    const guests = launchOrder(lentTo.get(t.id))
    if (guests.length)
      lent.push({ parent: t.id, items: guests.map((key) => ({ key, slot: ++slot })) })
    const children = launchOrder(kids.get(t.id))
    if (!children.length) continue
    families.push({ parent: t.id, children })
    for (const id of children) place(isLinkedKey(id) ? id : env + ':' + id)
  }
  for (const key of strays.sort()) place(key)
  items.at(-1).last = true

  const counts = {}
  const inline = []
  for (const t of rows) {
    const state = activity({ ...t, excluded: false }, 'inflight', now)
    if (state) counts[state] = (counts[state] ?? 0) + 1
    const project = projects?.get(t.project)
    if (!project?.repository) continue
    const captain = byId.get(
      families.find((f) => f.children.includes(t.id))?.parent,
    )
    inline.push({
      id: t.id,
      group: PINNED_GROUP.id,
      ...(captain?.project === t.project
        ? { repeat: true }
        : {
            repo: project.repository,
            duplicate: !!project.namedAfterRepo,
            ...(captain && { child: true }),
          }),
    })
  }
  for (const { environmentId, threadId, label } of guests)
    if (label)
      inline.push({
        id: { environmentId, threadId },
        group: PINNED_GROUP.id,
        repo: label,
      })
  return {
    id: PINNED_GROUP.id,
    items,
    families,
    counts,
    inline,
    ...(lent.length && { lent }),
  }
}

// List lent rows first in In Flight, so that a row which stays there ends it.
export function lendRows(inFlight, pinned) {
  if (!inFlight || !pinned?.lent) return inFlight
  const lent = new Set(pinned.lent.flatMap((f) => f.items.map((i) => i.key)))
  const keys = inFlight.items.map((i) => i.key)
  const items = [
    ...keys.filter((k) => lent.has(k)),
    ...keys.filter((k) => !lent.has(k)),
  ].map((key, i) => ({ key, slot: i + 1 }))
  if (items.length) items.at(-1).last = true
  return { ...inFlight, items }
}

// Draw each lent row on the shelf. It stays in In Flight for T3, so both groups
// must be open. Otherwise the row and its Captain keep their inline markers.
function lentCSS(env, layout, inFlightItems) {
  if (!layout.lent) return ''
  const flight = (attr) =>
    `:is([${attr}="group:active:${IN_FLIGHT_GROUP.id}"], [${attr}="group:pinned:${IN_FLIGHT_GROUP.id}"])`
  const header = `> li > button[data-sidebar-row="group:pinned:${layout.id}"][aria-expanded="true"]`
  const flightHeader = `button${flight('data-sidebar-row')}[aria-expanded="true"]`
  const gate = `${list}:has(${header}):has(> li > ${flightHeader})`
  const inside = flight('data-sidebar-parent')
  const member = `:has(${inside})`
  // T3 darkens the lines of the open thread's group. These rows span two groups.
  const rail = 'span.start-3[aria-hidden="true"]'
  const title = '[data-sidebar-row] span.text-start.text-sm::before'
  const refs = layout.lent.flatMap((f) => f.items.map((i) => rowRef(env, i.key)))
  const all = `li:is(${refs.join(',')})${member}`
  // A browser drops a rule with :has() inside :has().
  const shown = `:has(> li:is(${refs.join(',')}) ${inside})`
  const count = (button, n) => `
${gate}${shown} > li > ${button} > span.tabular-nums:last-child:not(:has(> *)):not(:empty) {
  font-size: 0;
  &::before { content: "${n}"; font-size: var(--text-xs, .75rem); translate: none; margin: 0; }
}`
  let css = `
${gate} > ${all} {
  --islands-family-rail: visible;
  --inflight-end: 0;
  padding-block-end: 0;
  &::before { background-color: rgb(106 114 130 / 8%); }
  :root.dark &::before { background-color: rgb(153 161 175 / 10%); }
  [data-testid="sidebar-row-outline"] { padding-inline-start: .875rem; }
  ${title} { content: none; }${inFlightRail}
  > ${rail}.opacity-40 { opacity: .2; }
}
${gate}${shown}:not(:has(> li:not(:is(${refs.join(',')})) ${inside})) > li:has(> ${flightHeader}) { display: none; }`
  for (const { parent, items } of layout.lent) {
    const rows = items.map((i) => rowRef(env, i.key))
    const captain = `li${rowRef(env, parent)}[data-sidebar-section="pinned"]`
    const alone = !layout.families.some((f) => f.parent === parent)
    const end = layout.items.find((i) => i.key === env + ':' + parent)?.last
    css += `
${gate}:has(> li:is(${rows.join(',')}) ${inside}) > ${captain} {
  --islands-family-rail: visible;${end ? ' --inflight-end: 0; padding-block-end: 0;' : ''}
  ${title} { content: none; }
  > ${rail}.opacity-40 { color: color-mix(in srgb, var(--sidebar-foreground) 20%, transparent); }
}
${gate} > li${member} {
  ${items.map((item) => `&${rowRef(env, item.key)} { --inflight-slot: calc(${item.slot} - 2000); }`).join('')}
  ${alone ? `&${rows.at(-1)} {${end ? ' --inflight-end: var(--radius-md, 0.375rem); padding-block-end: 10px;' : ''}${inFlightLastRail}}` : ''}
}`
  }
  // T3 counts each row in its own group. Count what each group shows.
  return (
    css +
    count(
      `button[data-sidebar-row="group:pinned:${layout.id}"]`,
      layout.items.length + refs.length,
    ) +
    (inFlightItems > refs.length
      ? count(flightHeader, inFlightItems - refs.length)
      : '')
  )
}

// The same rows, in T3's pinned section instead of its active one. Only the
// Pinned group goes above In Flight.
const toPinned = (css, id) => {
  const moved = css
    .replaceAll('group:active:', 'group:pinned:')
    .replaceAll('data-sidebar-section="active"', 'data-sidebar-section="pinned"')
  return id === PINNED_GROUP.id
    ? moved.replaceAll(
        'var(--islands-inflight-base, -5000)',
        'calc(var(--islands-inflight-base, -5000) - 2000)',
      )
    : moved
}

const list = '[data-slot="sidebar"] ul[role="presentation"]'

// Keep the group first in the list even when the rest does not fit.
export function pinnedCoreCSS(layout) {
  if (!layout) return ''
  return (
    toPinned(inFlightCoreCSS(layout.id, layout.items.at(-1).slot + 1), layout.id) +
    `
${list}:has(> li > button[data-sidebar-row="group:pinned:${layout.id}"])::after {
  margin-block-start: .75rem;
  border-block-start: 1px solid var(--sidebar-border, var(--border));
}`
  )
}

// `rails` draws the shield and branches. captains.mjs shares it with In Flight.
export function pinnedCSS(env, layout, rails, rowCSS, inFlightItems = 0) {
  if (!layout) return ''
  const { id } = layout
  const ref = (key) => {
    const { environmentId, threadId } =
      typeof key === 'string' ? { environmentId: env, threadId: key } : key
    if (!groupID.test(environmentId) || !threadID.test(threadId))
      throw Error('Invalid pinned row')
    return `[data-thread-item="${environmentId}:${threadId}"]`
  }
  return (
    toPinned(
      inFlightDetailCSS(env, layout, '', true) +
        rowCSS +
        inlineCSS(layout.inline, ref, groupID) +
        ownerCountCSS({ [id]: layout.counts }, groupID, 'inflight'),
      id,
    ) +
    `
[data-slot="sidebar"] li[data-sidebar-section="pinned"]:has([data-sidebar-parent="group:pinned:${id}"]) {
  > span.start-3[aria-hidden="true"] { visibility: var(--islands-family-rail, hidden); }
  [data-testid="sidebar-row-outline"]:not(:hover, :focus-within) span.flex.items-center.text-secondary-label.text-xs > span.min-w-0.truncate:last-child {
    max-inline-size: var(--islands-machine-width, 0px);
  }
}` +
    toPinned(rails, id) +
    lentCSS(env, layout, inFlightItems)
  )
}
