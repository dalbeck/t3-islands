import { ownerKey } from './model.mjs'
import { sameGroup } from './working.mjs'

// The local project title can differ from the remote slug. Never use a
// checkout path, message or arbitrary remote URL as a CSS string.
const segment = /^[a-z0-9_.-]{1,255}$/i
const validSegment = (s) =>
  typeof s === 'string' && segment.test(s) && s !== '.' && s !== '..'

export function validInlineLabel(label) {
  if (typeof label !== 'string') throw Error('Invalid repository scope')
  const parts = label.split('/')
  if (
    (parts.length !== 1 && parts.length !== 2) ||
    !parts.every((p) => validSegment(p))
  )
    throw Error('Invalid repository scope')
  return '"' + label + '"'
}

export function repositoryName(identity) {
  if (typeof identity?.canonicalKey !== 'string') return
  const parts = identity.canonicalKey.split('/')
  if (parts.length < 3 || !parts.every((p) => segment.test(p))) return
  const name = parts.at(-1).replace(/\.git$/i, '')
  if (name && name !== '.' && name !== '..') return name
}

export function activity(t, mode = 'bands', now = Date.now()) {
  if (t.child || t.excluded) return
  if (
    mode !== 'bands' &&
    (t.attention ||
      (Number.isFinite(t.unreadFailureUntil) && now < t.unreadFailureUntil))
  )
    return 'attention'
  if (t.request || t.attention) return
  if (mode !== 'bands' ? t.busy || t.held : t.status === 'running')
    return 'running'
  if (t.unread) return 'unread'
}

function increment(counts, key, n = 1) {
  counts[key] = (counts[key] ?? 0) + n
}

// Keep one sort unit per family. A cross-repository child retains its
// relationship and shows its own repository in the machine label slot.
export function repositories(
  env,
  groups,
  threads,
  projects,
  families,
  working = {},
  firstRuns,
  linked = [],
  mode = 'bands',
  inFlightId,
  now = Date.now(),
) {
  const managed = new Map(
    Object.entries(groups)
      .filter(([key]) => key.startsWith(env + '/'))
      .map(([, g]) => [g.id, g]),
  )
  const quiet = groups[env + '/quiet']?.id
  const inFlightGroupId = inFlightId || groups[env + '/in-flight']?.id
  const stableOrder = mode !== 'bands'
  const totals = new Map(),
    away = new Map()
  const parents = new Map(families.map((f) => [f.parent, f.children]))
  const captains = new Map(
    families.flatMap((f) => f.children.map((c) => [c, f.parent])),
  )
  const name = (t) => projects.get(t?.project)?.repository
  const owners = new Map(),
    inline = [],
    inFlightInline = []
  for (const t of threads.values()) {
    // System-created rows can appear in an expanded owner even though
    // automatic grouping must never move them.
    if (t.child || (t.excluded && !t.groupedActive)) continue
    const repo = name(t)
    const state = activity(t, mode, now)
    const saved = working[t.id]
    let owner = t.group?.id
    // The saved membership supplies counts only. Never put a Working row
    // into a repository sort slot or override a manual regroup.
    if (!t.group && state === 'running') {
      if (
        saved &&
        !saved.skip &&
        sameGroup(saved.group, managed.get(saved.group?.id))
      ) {
        owner = saved.group.id
      } else if (
        !saved &&
        firstRuns &&
        t.created >= firstRuns.since &&
        !firstRuns.handled.has(t.id) &&
        projects.has(t.project)
      ) {
        // New work stays loose until its first completion. Count it only
        // if its destination already exists and it has never been moved.
        const key = ownerKey(projects.get(t.project)) || 'other'
        owner = groups[env + '/' + key]?.id
      }
      if (owner) {
        const key = owner + '/' + (repo || 'No repository')
        away.set(key, (away.get(key) ?? 0) + 1)
      }
    }
    if (state && owner !== quiet && managed.has(owner)) {
      if (!totals.has(owner)) totals.set(owner, {})
      increment(totals.get(owner), state)
    }
    if (!t.group) {
      if (repo && t.busy)
        inline.push({
          id: t.id,
          repo,
          duplicate: projects.get(t.project).namedAfterRepo,
        })
      continue
    }
    const group = t.group.id
    // In Flight uses inline repo labels (including for Captain children)
    // instead of bulky repository headings.
    if (inFlightGroupId && group === inFlightGroupId) {
      if (repo) {
        const proj = projects.get(t.project)
        const captain = threads.get(captains.get(t.id))
        inFlightInline.push({
          id: t.id,
          repo,
          owner: proj?.owner,
          duplicate: !!proj?.namedAfterRepo,
          // The project icon and the Captain above already name it.
          repeat:
            captain?.project === t.project && captain.group?.id === group,
          child: !!captain,
        })
      }
      continue
    }
    if (!managed.has(group) || captains.has(t.id)) continue
    const nested = parents.get(t.id)
    let label = repo
    let attention = !!t.attention
    let review = !!t.unread
    if (nested?.length) {
      let mixed = false
      for (let i = 0; i < nested.length; i++) {
        const c = threads.get(nested[i])
        if (name(c) !== repo) mixed = true
        if (c.attention) attention = true
        if (c.unread) review = true
      }
      if (mixed) {
        if (repo) inline.push({ id: t.id, repo, group })
        for (let i = 0; i < nested.length; i++) {
          const c = threads.get(nested[i])
          const cr = name(c)
          if (cr) inline.push({ id: c.id, repo: cr, group })
        }
        label = 'Multiple repositories'
      }
    }
    let list = owners.get(group)
    if (!list) {
      list = []
      owners.set(group, list)
    }
    list.push({
      id: t.id,
      nested,
      label,
      attention,
      review,
    })
  }
  // Linked rows participate only in display. Keep their environment with
  // the ID so a local thread can never acquire a remote repository label.
  for (const { environmentId, threadId, group, label, owner } of linked) {
    if (environmentId === env || !managed.has(group) || group === quiet)
      continue
    if (inFlightGroupId && group === inFlightGroupId) {
      if (label) {
        inFlightInline.push({
          id: { environmentId, threadId },
          repo: label,
          owner,
          duplicate: false,
        })
      }
      continue
    }
    if (!label) continue
    let list = owners.get(group)
    if (!list) {
      list = []
      owners.set(group, list)
    }
    list.push({
      id: { environmentId, threadId },
      nested: undefined,
      label,
      review: false,
      attention: false,
    })
  }
  if (inFlightInline.length && inFlightGroupId) {
    const repoOwners = new Map()
    for (const item of inFlightInline) {
      if (!validSegment(item.owner)) continue
      let set = repoOwners.get(item.repo)
      if (!set) {
        set = new Set()
        repoOwners.set(item.repo, set)
      }
      set.add(item.owner.toLowerCase())
    }
    for (const item of inFlightInline) {
      if (item.repeat) {
        inline.push({ id: item.id, group: inFlightGroupId, repeat: true })
        continue
      }
      const collides =
        (repoOwners.get(item.repo)?.size || 0) > 1 && validSegment(item.owner)
      inline.push({
        id: item.id,
        repo: collides ? item.owner + '/' + item.repo : item.repo,
        group: inFlightGroupId,
        duplicate: collides ? false : item.duplicate,
        ...(item.child && { child: true }),
      })
    }
  }
  const blocks = []
  for (const [group, units] of owners) {
    if (!units.some((u) => (stableOrder ? u.label : u.label || u.attention)))
      continue
    const buckets = new Map()
    for (const unit of units) {
      const label = unit.label || 'No repository'
      const key = stableOrder
        ? label
        : (unit.attention ? 2 : Number(unit.review)) + '/' + label
      let block = buckets.get(key)
      if (!block) {
        block = {
          label,
          review: stableOrder ? false : !unit.attention && unit.review,
          attention: stableOrder ? false : unit.attention,
          families: [],
          singles: [],
        }
        buckets.set(key, block)
      }
      if (typeof unit.id === 'string') {
        const s0 = activity(threads.get(unit.id), mode, now)
        if (s0) increment((block.activity ??= {}), s0)
        if (unit.nested?.length) {
          for (let i = 0; i < unit.nested.length; i++) {
            const s = activity(threads.get(unit.nested[i]), mode, now)
            if (s) increment((block.activity ??= {}), s)
          }
        }
      }
      if (unit.nested?.length) block.families.push([unit.id, unit.nested])
      else block.singles.push(unit.id)
    }
    const items = [...buckets.values()].sort((a, b) =>
      stableOrder
        ? a.label.localeCompare(b.label)
        : Number(b.attention) - Number(a.attention) ||
          Number(b.review) - Number(a.review) ||
          Number(!!b.families.length) - Number(!!a.families.length) ||
          a.label.localeCompare(b.label),
    )
    // A repository can appear in multiple sections. Report absent runs
    // once on its first heading, leaving each section's row total intact.
    for (const item of items) {
      const key = group + '/' + item.label
      if (!away.has(key)) continue
      increment((item.activity ??= {}), 'running', away.get(key))
      away.delete(key)
    }
    blocks.push({ group, items })
  }
  if (totals.size) return { blocks, inline, totals: Object.fromEntries(totals) }
  if (blocks.length || inline.length) return { blocks, inline }
}

function summary(
  { attention = 0, running = 0, unread = 0 } = {},
  mode = 'bands',
) {
  if (
    ![attention, running, unread].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    throw Error('Invalid activity count')
  return [
    mode !== 'bands' && attention && '! ' + attention,
    running && '◌ ' + running,
    unread && '● ' + unread,
  ]
    .filter(Boolean)
    .join(' ')
}

// Nightly hides the trailing status slot when it reveals group actions.
// Keep the native marker and Review's ::before dot together at the end.
// Verified in T3 Nightly: > span:last-child is rendered in both collapsed
// and expanded headers, so calm/anchored widen counts to [aria-expanded].
export function ownerCountCSS(totals = {}, groupID, mode = 'bands') {
  const rules = []
  for (const [group, counts] of Object.entries(totals)) {
    if (!groupID.test(group)) throw Error('Invalid owner group ID')
    const text = summary(counts, mode)
    // Reserve one monospace cell per character plus a gap outside the badge.
    if (text)
      rules.push(
        `&[data-sidebar-row="group:active:${group}"] > span:last-child { flex: none; --owner-count: "${text}"; --activity-space: ${(text.length * 0.46 + 0.5).toFixed(2)}rem; }`,
      )
  }
  if (!rules.length) return ''
  const expanded = mode === 'bands' ? '[aria-expanded="false"]' : '[aria-expanded]'
  return `
[data-slot="sidebar"] button[data-sidebar-row^="group:active:"]${expanded} {
  ${rules.join('\n  ')}
  > span:last-child::after {
    content: var(--owner-count, none);
    order: -1;
    align-self: center;
    margin-inline-end: .4rem;
    white-space: nowrap;
    pointer-events: none;
    font: 500 .72rem/1.25 var(--font-mono, monospace);
  }
}`
}

const validLabel = (label) => {
  if (
    label !== 'Multiple repositories' &&
    label !== 'No repository' &&
    !segment.test(label)
  )
    throw Error('Invalid repository label')
  return '"' + label + '"'
}

const joinRefs = (refs) =>
  refs.length === 1 ? refs[0] : ':is(' + refs.join(',') + ')'

// Keep the thread ID filter beside the section, before the membership check.
function matchMember(member, selector) {
  const has = member.indexOf(':has(')
  return has < 0
    ? member + selector
    : member.slice(0, has) + selector + member.slice(has)
}

// A lower bound that also validates every value. `shortRef` is the size of a
// shortened thread selector, when the caller is going to shorten them.
export function minReposLength(
  env,
  repos,
  groupID,
  threadID,
  mode = 'bands',
  shortRef = Infinity,
) {
  let bytes = 0
  if (!groupID.test(env)) throw Error('Invalid family scope')
  const envLen = env.length
  const refLen = (key) => {
    if (typeof key === 'string') {
      if (!threadID.test(key)) throw Error('Invalid family member')
      return Math.min(shortRef, 21 + envLen + key.length)
    }
    const { environmentId, threadId: id } = key
    if (!groupID.test(environmentId) || !threadID.test(id))
      throw Error('Invalid family member')
    return Math.min(shortRef, 21 + environmentId.length + id.length)
  }
  const blocks = repos?.blocks ?? []
  for (let b = 0; b < blocks.length; b++) {
    if (!groupID.test(blocks[b].group)) throw Error('Invalid repository group')
  }
  const inline = repos?.inline ?? []
  for (let i = 0; i < inline.length; i++) {
    const { id, repo, group, repeat } = inline[i]
    if (!repeat) validInlineLabel(repo)
    if (group && !groupID.test(group)) throw Error('Invalid repository scope')
    bytes += refLen(id)
  }
  for (let b = 0; b < blocks.length; b++) {
    const items = blocks[b].items
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      validLabel(item.label)
      summary(item.activity, mode)
      for (const [parent, children] of item.families) {
        bytes += refLen(parent)
        for (const child of children) bytes += refLen(child)
      }
      for (const single of item.singles) bytes += refLen(single)
    }
  }
  return bytes
}

// Adjacent singles share an order so T3 keeps control of their relative
// order. Select the first rendered one, independent of the shell feed order.
// `members` nest inside the rule for a member of this group and `rows` inside
// the rule for the group itself. Either way each thread is listed once.
export function blockCSS(items, ref, member, mode = 'bands') {
  let slot = 1
  const members = []
  const rows = []
  const inGroup = '&' + member.slice(member.indexOf(':has('))
  for (const [index, item] of items.entries()) {
    const sets = item.families.flatMap(([parent, children]) => [
      [parent],
      children,
    ])
    if (item.singles.length) sets.push(item.singles)
    for (const [i, ids] of sets.entries()) {
      const selector = joinRefs(ids.map(ref))
      const current = slot++
      // T3 rounds the native last row. Review can move it into the middle.
      const last = index === items.length - 1 && i === sets.length - 1
      const head = i === 0
      let heading = ''
      if (head) {
        const previous = items[index - 1]
        const divider =
          previous &&
          ((previous.review && !item.review) ||
            (previous.attention && !item.attention))
        const all = sets.flat()
        const text = summary(item.activity, mode)
        const suffix = text ? ' ' + text : ''
        // Preserve Nightly’s native 1px background overlap even at a new
        // repository. Space belongs inside the tinted surface, above the label.
        const title = (count, suffix) =>
          `--repo-heading: ${validLabel(item.label)}; --repo-count: " · ${count}${suffix}"; --repo-width: ${item.label.length + 3 + String(count).length + suffix.length}ch; --repo-gap: ${divider ? '.75rem' : index ? '.5rem' : '0px'};` +
          (divider ? ' --repo-divider: 1px;' : '')
        heading = title(all.length, suffix)

        // Environment filtering removes rows on the client without changing
        // the shell snapshot. A hidden local Captain cannot host the heading.
        // When only one environment remains, use its first visible sort set.
        const source = (id) => typeof id === 'string' ? null : id.environmentId
        const sources = new Set(all.map(source))
        if (sources.size > 1) {
          for (const env of sources) {
            const here = (id) => source(id) === env
            const absent = all.filter((id) => !here(id))
            const first = sets.find((set) => set.some(here)).filter(here)
            const target = matchMember(member, joinRefs(first.map(ref)))
            const hidden = joinRefs(absent.map(ref))
            const label = title(all.length - absent.length, env ? '' : suffix)
            rows.push(
              `&:not(:has(> li[data-sidebar-section="active"]${hidden})) > ${target} { &:nth-child(1 of &) { ${label} } }`,
            )
          }
        }
      }
      const place = `--repo-slot: ${current};`
      const end = last ? '--repo-end: var(--radius-md, .375rem);' : ''
      if (ids.length === 1 && (head || last)) {
        members.push(`&${selector} { ${place} ${end} ${heading} }`)
        continue
      }
      const edges =
        (end && ` &:nth-last-child(1 of &) { ${end} }`) +
        (heading && ` &:nth-child(1 of &) { ${heading} }`)
      rows.push(
        `> li${selector} { ${place} ${edges && `${inGroup} {${edges} }`} }`,
      )
    }
  }
  return { members: members.join('\n    '), rows: rows.join('\n  ') }
}

const code = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="#858585" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="m5.5 6-4 4 4 4M12 3 8 17m6.5-11 4 4-4 4"/></svg>',
)
const repoFont = '"JetBrains Mono", var(--font-mono, monospace)'
export const headingCSS = `
  --repo-space: calc(var(--repo-gap) + 2rem + var(--repo-divider, 0px));
  padding-block-start: var(--repo-space, 0px);
  > span.start-3[aria-hidden="true"] { inset-block-start: var(--repo-space, -1px); }
  &::before {
    border-end-start-radius: var(--repo-end, 0) !important;
    border-end-end-radius: var(--repo-end, 0) !important;
  }
  &::after {
    content: var(--repo-heading, none) var(--repo-count,) !important;
    pointer-events: none;
    position: absolute;
    inset-block-start: var(--repo-gap) !important;
    inset-inline: .25rem .625rem !important;
    border-block-start: var(--repo-divider, 0px) solid color-mix(in srgb, var(--sidebar-foreground) 13%, transparent) !important;
    padding-inline-start: 1.5rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 500 .8rem/2rem ${repoFont};
    letter-spacing: -.025em;
    color: var(--sidebar-foreground);
    background: url("data:image/svg+xml,${code}") left center / 1rem 1rem no-repeat, linear-gradient(var(--sidebar-border, var(--border)) 0 0) right center / max(0px, 100% - var(--repo-width) - 2rem) 1px no-repeat;
  }`

export function inlineCSS(entries, ref, groupID) {
  if (!entries?.length) return ''
  const inline = entries.filter((e) => !e.repeat)
  const machine = 'span.flex.items-center.text-secondary-label.text-xs'
  const text = 'span.min-w-0.truncate:last-child'
  const byScope = new Map()
  const byRepo = new Map()
  const dupsByScope = new Map()
  let dupCount = 0
  for (const { id, repo, group, duplicate } of inline) {
    validInlineLabel(repo)
    if (group && !groupID.test(group)) throw Error('Invalid repository scope')
    const item = ref(id)
    const section = group ? 'active' : 'working'
    const row = group
      ? '[data-sidebar-parent="group:active:' + group + '"]'
      : '[data-sidebar-row]'
    const key = section + ':' + row
    if (!byScope.has(key)) byScope.set(key, { section, row, refs: [] })
    byScope.get(key).refs.push(item)
    if (!byRepo.has(repo)) byRepo.set(repo, [])
    byRepo.get(repo).push(item)
    if (duplicate) {
      dupCount++
      if (!dupsByScope.has(key))
        dupsByScope.set(key, { section, row, refs: [] })
      dupsByScope.get(key).refs.push(item)
    }
  }
  const scopes = [...byScope.values()].map(
    ({ section, row, refs }) =>
      `li[data-sidebar-section="${section}"]${joinRefs(refs)} ${row}`,
  )
  const rules = []
  // A child in its Captain's project keeps only its details. The machine
  // name returns when the pointer is over them.
  const repeats = new Map()
  for (const { id, group, repeat } of entries) {
    if (!repeat) continue
    if (!groupID.test(group)) throw Error('Invalid repository scope')
    if (!repeats.has(group)) repeats.set(group, [])
    repeats.get(group).push(ref(id))
  }
  for (const [group, refs] of repeats)
    rules.push(
      `li[data-sidebar-section="active"]${joinRefs(refs)} [data-sidebar-parent="group:active:${group}"] {
      --islands-machine-width: 100%;
      &:has(${machine} > ${text}) span.truncate.font-normal.text-secondary-label.text-xs,
      ${machine}:not(:hover):has(> ${text}) > * { display: none; }
    }`,
    )
  if (!inline.length)
    return `\n[data-slot="sidebar"] {\n  ${rules.join('\n  ')}\n}`
  const singleRepo = byRepo.size === 1
  if (!singleRepo) {
    for (const [repo, refs] of byRepo) {
      rules.push(
        `li${joinRefs(refs)} { --repo-inline: ${validInlineLabel(repo)}; }`,
      )
    }
  }
  const content = singleRepo
    ? validInlineLabel([...byRepo.keys()][0])
    : 'var(--repo-inline)'
  const allDup = dupCount === inline.length
  const dupDecl = allDup
    ? ` &:has(${machine} > ${text}) span.truncate.font-normal.text-secondary-label.text-xs { display: none; }`
    : ''
  rules.push(
    `${scopes.join(',\n  ')} {
      --islands-machine-width: 100%;${dupDecl}
      ${machine}:not(:hover):has(> ${text}) {
        > .text-icon-muted:first-child {
          background: currentColor;
          mask: url("data:image/svg+xml,${code}") center / contain no-repeat;
          > * { visibility: hidden; }
        }
        > ${text} {
          font-size: 0;
          &::before { content: ${content}; font: 500 .8rem/1.25 ${repoFont}; letter-spacing: -.025em; }
        }
      }
    }`,
  )
  if (dupCount && !allDup) {
    const dupScopes = [...dupsByScope.values()].map(
      ({ section, row, refs }) =>
        `li[data-sidebar-section="${section}"]${joinRefs(refs)} ${row}:has(${machine} > ${text}) span.truncate.font-normal.text-secondary-label.text-xs`,
    )
    rules.push(`${dupScopes.join(',\n  ')} { display: none; }`)
  }
  // A child from another repository shows its name before its details.
  // Organization icons can be shared, so the icon alone can't identify it.
  const children = inline.filter((e) => e.child).map((e) => ref(e.id))
  if (children.length)
    rules.push(
      `li[data-sidebar-section="active"]${joinRefs(children)} [data-sidebar-row] ${machine}::after { flex-shrink: 99; }`,
    )
  return `\n[data-slot="sidebar"] {\n  ${rules.join('\n  ')}\n}`
}
