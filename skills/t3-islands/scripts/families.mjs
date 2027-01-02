import { blockCSS, headingCSS, inlineCSS } from './repositories.mjs'

// Nightly also issues mcp:<uuid> and mcp:<namespace>:<digest> references.
// Never interpolate arbitrary IDs (or message contents) into a selector.
const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
export const threadID = new RegExp(
  `^(?:(?:mcp:)?${uuid}|mcp:[a-z0-9_-]{1,24}:[a-f0-9]{64}|thread:project:${uuid}:${uuid})$`,
  'i',
)
export const groupID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

export function isDirectLaunch(t) {
  return (
    threadID.test(t.id) &&
    t.createdBy === 'agent' &&
    t.creationSource === 'mcp' &&
    !t.forkedFrom &&
    !t.lineage?.relationshipToParent &&
    !t.lineage?.sideChat &&
    !t.lineage?.workflowStep &&
    !t.delegatedFrom &&
    !t.deletedAt &&
    !t.archivedAt
  )
}

export function isClosedThread(t) {
  return !!(
    t &&
    (t.archivedAt ||
      t.deletedAt ||
      t.settledOverride === 'settled' ||
      (t.settledOverride !== 'active' && t.settledAt && !t.unsettledAt))
  )
}

export function isLaunch(t) {
  return isDirectLaunch(t) && !isClosedThread(t)
}

// T3 records which thread launched this one. It omits that for older threads,
// where the first run is authoritative. A later message from another agent is a
// conversation, not proof that the agent launched this thread.
export function launchParent(id, projection) {
  if (projection?.thread?.id !== id) return
  const from = projection.thread.launchedFrom
  if (from)
    return !from.environmentId &&
      from.threadId !== id &&
      threadID.test(from.threadId)
      ? from.threadId
      : null
  const first = projection.runs?.reduce(
    (a, b) => (!a || b.ordinal < a.ordinal ? b : a),
    null,
  )
  if (!first?.userMessageId) return
  const message = projection.messages.find(
    (m) => m.id === first.userMessageId && m.threadId === id,
  )
  if (!message) return
  if (
    message.role === 'user' &&
    message.createdBy === 'agent' &&
    message.creationSource === 'mcp' &&
    !message.linkedSender &&
    message.senderThreadId !== id &&
    threadID.test(message.senderThreadId)
  )
    return message.senderThreadId
  return null
}

// A handoff can leave the original group and launch record intact. Freeze
// temporary memberships until T3 gives the worker back, including after restart.
export function assignedWorkers(threads) {
  const ids = new Set()
  for (const t of threads.values())
    if (t.claimed || threads.get(t.localParent)?.nativeCaptain) ids.add(t.id)
  return ids
}

function localClaim(env, r) {
  return (
    r.captainEnv === env &&
    r.environmentId !== env &&
    groupID.test(r.environmentId) &&
    threadID.test(r.threadId) &&
    threadID.test(r.captainId)
  )
}

// Native workers live inside T3's captain panel. Count them without drawing
// rails to hidden rows or saving a reversible assignment as launch history.
export function nativeSignals(env, threads, linked, signals) {
  const native = new Set()
  for (const t of threads.values())
    if (t.nativeCaptain && !t.closed && !t.child && threadID.test(t.id))
      native.add(t.id)
  if (native.size) signals.native = [...native].sort()
  else delete signals.native
  function count(parent) {
    if (!native.has(parent)) return
    signals.counts[parent] = (signals.counts[parent] ?? 0) + 1
    delete signals.progress[parent]
  }
  for (const t of threads.values())
    if (!t.closed && t.id !== t.localParent && !t.claimed) count(t.localParent)
  for (const r of linked)
    if (localClaim(env, r)) count(r.captainId)
}

// Board snapshots stay local. A linked worker has an opaque scoped link and
// a cached state only. Never join two machines on an unqualified thread ID.
export function captainBoard(env, rows, roles, linked) {
  if (!groupID.test(env) || roles.env !== env) return rows
  const native = new Set(roles.sidebar?.native)
  const byId = new Map(rows.map((row) => [row.id, row]))
  for (const id of native) {
    const row = byId.get(id)
    if (row && !row.settled) row.native = true
  }
  for (const r of linked) {
    const parent = byId.get(r.captainId)
    if (!parent?.native || !localClaim(env, r)) continue
    parent.children.push({
      id: r.environmentId + ':' + r.threadId,
      title: 'Linked worker · ' + r.threadId.slice(-8),
      machine: r.environmentId.slice(0, 8),
      link: '[Worker](t3-thread://v2/' + r.environmentId + '/' + r.threadId + ')',
      status: r.status,
    })
  }
  return rows
}

export function visibleFamilies(threads, parents) {
  const byParent = new Map()
  for (const [child, parent] of Object.entries(parents)) {
    const c = threads.get(child),
      p = threads.get(parent)
    if (
      !c ||
      !p ||
      p.child ||
      c.child ||
      p.excluded ||
      c.excluded ||
      !groupID.test(p.group?.id) ||
      p.group.id !== c.group?.id ||
      child === parent
    )
      continue
    if (!byParent.has(parent))
      byParent.set(parent, { group: p.group.id, parent, children: [] })
    byParent.get(parent).children.push(child)
  }
  return [...byParent.values()]
    .filter((f) => !byParent.has(parents[f.parent]))
    .sort((a, b) => a.parent.localeCompare(b.parent))
}

// A running top-level launch can be loose even on its first run, before
// the helper has a saved membership. Keep both ends of the link verifiable.
export function sidebarSignals(threads, parents, mode = 'bands') {
  const captains = new Set(),
    children = new Set(),
    review = new Set(),
    counts = {},
    coLocated = new Set()
  // In Flight mode keeps pinned Captains and their children together.
  const open = (t) =>
    t && !t.child && (!t.excluded || (mode === 'inflight' && t.pinned))
  const working = (t) => !t.group && t.status === 'running' && !t.request
  for (const t of threads.values()) {
    if (open(t) && !t.pinned && t.unread && groupID.test(t.group?.id)) review.add(t.group.id)
  }
  const pairs = []
  for (const [child, parent] of Object.entries(parents)) {
    const p = threads.get(parent),
      c = threads.get(child)
    if (child === parent || !open(p) || !open(c)) continue
    if (threadID.test(parent) && threadID.test(child))
      counts[parent] = (counts[parent] || 0) + 1
    if (p.group?.id && p.group.id === c.group?.id) coLocated.add(parent)
    pairs.push([child, parent, p, c])
  }
  for (const [child, parent, p, c] of pairs) {
    if (mode === 'inflight') {
      if (p.group?.id !== c.group?.id) {
        children.add(child)
        if (working(p) || !coLocated.has(parent)) captains.add(parent)
      }
    } else {
      if (working(p)) captains.add(parent)
      if (working(c) || (working(p) && c.group)) children.add(child)
    }
  }
  return {
    captains: [...captains].sort(),
    children: [...children].filter((id) => !captains.has(id)).sort(),
    review: [...review].sort(),
    counts,
  }
}

// A thread on a linked Mac is always written as "environment:thread".
export function isLinkedKey(key) {
  return (
    typeof key === 'string' &&
    key[36] === ':' &&
    groupID.test(key.slice(0, 36)) &&
    threadID.test(key.slice(37))
  )
}

// One row on this Mac or a linked Mac, for use in a selector.
export function rowRef(env, id) {
  if (!groupID.test(env) || !(threadID.test(id) || isLinkedKey(id)))
    throw Error('Invalid family member')
  return `[data-thread-item="${isLinkedKey(id) ? id : env + ':' + id}"]`
}

const list = '[data-slot="sidebar"] ul[role="presentation"]'
const active = 'li[data-sidebar-section="active"]'
const signal = '.text-success-foreground mask > path[d="m7.5 12 3 3 6-6"]'
const rail = 'span.start-3[aria-hidden="true"]'

// Keep T3's elbow on the shield axis. Its native height already meets the
// title baseline. Draw a stem only for a following child.
export const childRail = `
  > ${rail} {
    inset-inline-start: .75rem;
    inset-block-start: -1px;
    > span.inset-y-0 { opacity: 0; }
    > span:last-child {
      inline-size: 2.125rem;
      border-end-start-radius: .375rem;
    }
    &::before {
      content: "";
      position: absolute;
      inset-block: 0;
      border-inline-start: 1px solid;
    }
  }`

// With `sharedRails`, the caller draws the shield and child rails once for
// all families, and each family only decides whether its own rails show.
export function familyCSS(
  env,
  families,
  shield = '',
  repos,
  mode = 'bands',
  minSlots = 0,
  sharedRails = false,
) {
  if (!families.length && !repos) return ''
  const stableOrder = mode !== 'bands'
  const groups = new Map()
  const blocks = new Map()
  for (const { group, items } of repos?.blocks ?? []) {
    if (!groupID.test(group)) throw Error('Invalid repository group')
    groups.set(group, [])
    blocks.set(group, items)
  }
  if (!groupID.test(env)) throw Error('Invalid family scope')
  for (const family of families) {
    if (!groupID.test(family.group) || !groupID.test(env))
      throw Error('Invalid family scope')
    if (!family.children.length) throw Error('Family has no children')
    if (!groups.has(family.group)) groups.set(family.group, [])
    groups.get(family.group).push(family)
  }
  const ref = (key) => {
    const { environmentId, threadId: id } = typeof key === 'string'
      ? { environmentId: env, threadId: key }
      : key
    if (!groupID.test(environmentId) || !threadID.test(id))
      throw Error('Invalid family member')
    return '[data-thread-item="' + environmentId + ':' + id + '"]'
  }
  const repoScopes = []
  const leaders = [],
    rules = [],
    offsets = []
  const inline = inlineCSS(repos?.inline, ref, groupID)
  if (!groups.size) return inline
  // Reserve two slots per family (the children retain native relative order).
  const stride =
    Math.max(
      minSlots,
      ...[...groups.values()].map((a) => 2 * a.length),
      ...[...blocks.values()].map((items) =>
        items.reduce(
          (n, item) =>
            n + 2 * item.families.length + Number(!!item.singles.length),
          0,
        ),
      ),
    ) + 2
  for (const [group, sets] of groups) {
    const offset = '--branch-' + offsets.length
    offsets.push('var(' + offset + ',0)')
    const row = '[data-sidebar-parent="group:active:' + group + '"]'
    const toggle = 'button[data-sidebar-row="group:active:' + group + '"]'
    const member = active + ':has(' + row + ')'
    const others =
      member +
      ':not(:is(' +
      sets
        .flatMap((f) => [f.parent, ...f.children])
        .map(ref)
        .join(',') +
      '))'
    const normal = others + ':not(:has(' + signal + '))'
    const gates = sets.map(({ parent, children }) => {
      const child = ':is(' + children.map(ref).join(',') + ')'
      return (
        ':has(> ' +
        active +
        ref(parent) +
        ' ' +
        row +
        '):has(> ' +
        active +
        child +
        ' ' +
        row +
        ')'
      )
    })
    // Inactive or missing rows always fall back to T3's own order.
    const items = blocks.get(group)
    const scope = items
      ? list + ':has(> li > ' + toggle + '[aria-expanded="true"])'
      : list + ':is(' + gates.join(',') + ')'
    if (items) {
      repoScopes.push(scope.replace(list, '&') + ' > ' + member)
      const { members, rows } = blockCSS(items, ref, member, mode)
      rules.push(`
${scope} {
  > li:has(> ${toggle}) ~ li { ${offset}: ${2 * stride}; }
  > ${member} {
    order: calc(var(--review-base, var(--branch-base) - ${2 * stride - 1}) + var(--repo-slot, ${2 * stride - 1})) !important;
    ${members}
  }
  ${rows}
}`)
    } else {
      rules.push(`
${scope} > li:has(> ${toggle}) ~ li { ${offset}: ${2 * stride}; }
${scope} {
  > ${member} {
    order: calc(var(--review-base, var(--branch-base) - ${2 * stride - 1}) + var(--branch-slot, ${2 * stride - 1})) !important;
    &::after { content: none !important; }
  }${
    stableOrder
      ? ''
      : `
  > ${member}:has(${signal}) { --branch-slot: ${stride - 1}; }
  &:has(> ${active} ${row} ${signal}) {
    --divider-${offset}: "";
    > li:nth-child(1 of ${normal})::after {
      content: var(--ordinary-${offset}, "") !important;
      position: absolute;
      inset-block-start: -1px;
      inset-inline: 2rem .625rem;
      border-block-start: 1px solid color-mix(in srgb, var(--sidebar-foreground) 13%, transparent);
    }
  }`
  }
}`)
    }
    const prior = []
    for (const [i, { parent, children }] of sets.entries()) {
      // Use the very same visibility check for the shield and branch.
      leaders.push(list + gates[i] + ' > ' + active + ref(parent))
      const p = active + ref(parent),
        c = active + ':is(' + children.map(ref).join(',') + ')'
      const any = ':is(' + p + ',' + c + ')'
      const review = ':has(> ' + any + ' ' + row + ' ' + signal + ')'
      // Repository blocks already sort whole families.
      const slot = (n) => (items ? '' : `--branch-slot: ${n} !important;`)
      rules.push(`
${list}${gates[i]} {
  > ${p} {
    --islands-family-rail: visible;
    ${slot(stride + 2 * i)}
  }
  > ${c}:has(${row}) {
    --islands-family-rail: visible;
    ${slot(stride + 2 * i + 1)}
    padding-inline-start: 2.75rem;${sharedRails ? '' : childRail}
    &:nth-last-child(1 of &) > ${rail}::before { content: none !important; }
  }
  ${
    items || stableOrder
      ? ''
      : `&${review} {
    > ${p} { --branch-slot: ${2 * i} !important; }
    > ${c}:has(${row}) { --branch-slot: ${2 * i + 1} !important; }
  }
  &:not(${review}) {
    --ordinary-${offset}: none;
    ${prior.length ? '&' + prior.join('') + ' {' : ''}
    > ${p}::after {
      content: var(--divider-${offset}, none) !important;
      position: absolute;
      inset-block-start: -1px;
      inset-inline: 2rem .625rem;
      border-block-start: 1px solid color-mix(in srgb, var(--sidebar-foreground) 13%, transparent);
    }
    ${prior.length ? '}' : ''}
  }`
  }
}`)
      prior.push(':not(' + gates[i] + ':not(' + review + '))')
    }
  }
  return `
${list} { --islands-stride: ${stride}; }
:where(${list}) > li {
  --branch-base: calc(${offsets.join(' + ')});
  order: var(--branch-base);
}
${repoScopes.length ? `${list} {\n  ${repoScopes.join(',\n  ')} {${headingCSS}}\n}` : ''}
${rules.join('\n')}
${shield && leaders.length ? leaders.join(',\n') + ' {' + shield + '}' : ''}${inline}`
}

// Only the helper's groups can move as a unit. Leave user groups and
// other shelves alone. Persist no guest content or approval details.
// Mode-gated: bands keeps whole-owner + loose; inflight emits loose only.
export function attentionSignals(
  env,
  groups,
  threads,
  mode = 'bands',
  inFlightId,
) {
  const managed = new Set(
    Object.entries(groups)
      .filter(([key]) => key.startsWith(env + '/'))
      .map(([, group]) => group.id),
  )
  const owners = new Set(),
    loose = []
  for (const t of threads.values()) {
    if (!t.attention || t.excluded || t.child || !threadID.test(t.id)) continue
    if (!t.group) loose.push(t.id)
    else if (
      mode === 'bands' &&
      t.group.id !== inFlightId &&
      managed.has(t.group.id)
    )
      owners.add(t.group.id)
  }
  if (owners.size || loose.length)
    return { groups: [...owners].sort(), loose: loose.sort() }
}
