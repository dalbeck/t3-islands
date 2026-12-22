import { compactRules, stripPNG } from '../skills/t3-islands/scripts/compact.mjs'
import { groupID, threadID } from '../skills/t3-islands/scripts/families.mjs'

export { compactRules }

// Nightly renders the same filled check for an unread completion on cards,
// outline rows and collapsed group headers. Match its mask, not every green
// icon (a PR link can also be green). No dependence on the translated title.
const list = '[data-slot="sidebar"] ul[role="presentation"]'
const active = 'li[data-thread-item][data-sidebar-section="active"]'
const glyph = 'mask > path[d="m7.5 12 3 3 6-6"]'
const check = '.text-success-foreground ' + glyph
const workingPath = 'path:first-child[d="M10.1 2.182a10 10 0 0 1 3.8 0"]'
const waitingPath = 'path:first-child[d="M10.1 2.18a9.93 9.93 0 0 1 3.8 0"]'
const loose = '[data-sidebar-row]:not([data-sidebar-parent])'
const header =
  'button[data-sidebar-row^="group:active:"][aria-expanded="false"]'

export function normalizeSidebarMode(raw) {
  if (raw === undefined || raw === 'bands') return 'bands'
  if (raw === 'inflight') return 'inflight'
  // Retired prototype values normalize cleanly so existing installs drain
  // instead of crashing on startup or uninstall.
  if (raw === 'calm' || raw === 'anchored') return 'bands'
  throw Error('Invalid sidebarMode: expected bands or inflight')
}

// Groups and their rows are siblings. Bind them by their shared T3 ID in the
// installed copy only, so that a group moves as a unit even when expanded.
export function reviewCSS(
  ids = [],
  unreadGroups = [],
  attentionGroups = [],
  repoGroups = new Set(),
  quietID,
  reviewIDs = new Set(),
  { mode = 'bands', inFlightID } = {},
) {
  mode = normalizeSidebarMode(mode)
  if (quietID && !groupID.test(quietID)) throw Error('Invalid Quiet group')
  if (inFlightID && !groupID.test(inFlightID))
    throw Error('Invalid In Flight group')
  const inflight = mode === 'inflight'
  const attentionSet =
    !inflight && attentionGroups.length ? new Set(attentionGroups) : null
  const unreadSet = !inflight && unreadGroups.length ? new Set(unreadGroups) : null
  const skipIds = new Set(attentionSet ? ids.filter(id => attentionSet.has(id)) : [])
  if (inFlightID) skipIds.add(inFlightID)
  const skip = [...skipIds]
    .map(id => ':not([data-sidebar-row="group:active:' + id + '"])').join('')
  const signals = [
    '> ' + active + ' ' + loose + ' ' + check,
    '> li > ' + header + skip + ' ' + check,
  ]
  const remaining = []
  const groups = []
  const offsets = []
  const masked = []
  const unique = new Set(ids)
  for (const id of unique) {
    if (!groupID.test(id))
      throw Error('Invalid owner group ID')
    // Only Review moves owner groups. In Flight leaves them where T3 does.
    if (inflight) continue
    const toggle = 'button[data-sidebar-row="group:active:' + id + '"]'
    const member = '[data-sidebar-parent="group:active:' + id + '"]'
    const unread = '> ' + active + ' ' + member + ' ' + check
    const normal = active + ':has(' + member + '):not(:has(' + check + '))'
    const ready = active + ':has(' + member + ' ' + check + ')'
    const offset = '--islands-group-' + offsets.length
    offsets.push('var(' + offset + ', 0)')
    const urgent = !!attentionSet?.has(id)
    // A running child can replace the unread glyph even on expanded
    // rows. A dedicated Review accordion already identifies the section.
    const dedicated = reviewIDs.has(id)
    if (!urgent && id !== inFlightID)
      signals.push(dedicated ? '> li > ' + toggle : unread)
    // Collapsed headers only render one status. A higher priority spinner
    // or request can mask another row's unread check. Keep both visible.
    const closed = toggle + '[aria-expanded="false"]'
    const pending = !!unreadSet?.has(id)
    if (pending) {
      if (!urgent && !dedicated && id !== inFlightID)
        signals.push('> li > ' + closed)
      masked.push(closed)
    }
    const inReview = dedicated
      ? '> li > ' + toggle
      : `${unread}, > li > ${closed}${pending ? '' : ' ' + check}`
    if (id !== quietID && id !== inFlightID && !urgent && !dedicated)
      remaining.push(`:has(> li > ${toggle}):not(:has(${inReview}))`)
    // Repository blocks already handle sorting, dividers and row corners.
    // Don't also run the generic sibling scans on each of their rows.
    const repository = repoGroups.has(id)
    const reviewBlock = id === inFlightID
      ? ''
      : `${list}:has(${inReview}) {
  > li:has(> ${toggle}) {
    order: var(--islands-group-order);
  }
  ${repository ? `> ${active}:has(${member}) {
    --review-base: var(--islands-group-order);
  }` : `> ${ready} {
    --review-base: var(--islands-group-order);
    order: calc(var(--review-base) + 1);
  }
  > ${normal} {
    --review-base: var(--islands-group-order);
    order: calc(var(--review-base) + 2);
  }

  /* The top of the first remaining row is the bottom of the review block.
     Keep the line clear of the tree and out of the measured row height. */
  > li:nth-child(1 of ${normal})::after {
    content: "";
    position: absolute;
    inset-block-start: -1px;
    inset-inline: 2rem 0.625rem;
    border-block-start: 1px solid color-mix(in srgb, var(--sidebar-foreground) 13%, transparent);
  }

  /* Nightly draws the tree end and rounded corners on the last DOM row.
     If that row moved up, continue its stem and end the tree on the last
     remaining row instead. */
  > ${normal} ~ ${ready} {
    &::before { border-end-start-radius: 0; border-end-end-radius: 0; }
    > span[aria-hidden="true"].start-3:has(> span:only-child)::before {
      content: "";
      position: absolute;
      inset-block: 0;
      border-inline-start: 1px solid;
    }
  }
  > li:nth-last-child(1 of ${normal}) {
    &::before {
      border-end-start-radius: var(--radius-md, 0.375rem);
      border-end-end-radius: var(--radius-md, 0.375rem);
    }
    > span[aria-hidden="true"].start-3 > span.inset-y-0 { opacity: 0; }
  }`}
}`
    groups.push(`
/* Count this header on its own row and every following sibling. */
${list} > li:has(> ${toggle}) {
  &, & ~ li { ${offset}: 3; }
}

${urgent ? `${list} > li:has(> ${toggle}) {
  order: calc(-3000 + var(--islands-group-order)) !important;
}
${list} > ${active}:has(${member}) {
  --review-base: calc(-3000 + var(--islands-group-order)) !important;
  order: calc(var(--review-base) + 1);
}` : ''}
${reviewBlock}`)
  }
  // Three consecutive flex orders per group, ranked in T3's actual sidebar
  // order. Leave -1 for loose results and the trailing Review separator.
  // Derive --islands-inflight-base from the same stride scale so In Flight
  // stays strictly above Review, Working and Active at any N and stride.
  const base = `--islands-inflight-base: calc(-3000 + ${-3 * (unique.size + 1) - 4} * var(--islands-stride, 1));`
  const ranks = offsets.length ? `
${list} > li {
  --islands-group-order: calc((${-3 * (unique.size + 1) - 1} + ${offsets.join(' + ')}) * var(--islands-stride, 1));
  ${base}
}
` : inflight ? `
${list} > li {
  ${base}
}
` : ''
  const fallback = masked.length ? `
${list} > li > :is(${masked.join(',')}):not(:has(${check})) > span:last-child {
  --review-space: .88rem;
}
${list} > li > :is(${masked.join(',')}):not(:has(${check})) > span:last-child::before {
  content: "";
  align-self: center;
  flex: none;
  inline-size: .48rem;
  block-size: .48rem;
  margin-inline-end: .4rem;
  border-radius: 50%;
  background: var(--success-foreground);
  @media (prefers-reduced-motion: no-preference) {
    animation: islands-review-pulse 2.4s ease-in-out infinite;
  }
}` : ''
  const reviewing = list + ':has(' + signals.join(',\n  ') + ')'
  // Portable themes have no owner IDs. Include native groups outside the
  // managed set, but don't create an empty section for a lone unread group.
  const excludedIds = [...new Set([
    ...ids,
    ...(quietID ? [quietID] : []),
    ...(inFlightID ? [inFlightID] : []),
  ])]
  // Without a Review band, every owner group counts whatever its state.
  const unmanaged = 'button[data-sidebar-row^="group:active:"]' +
    (inflight ? [quietID, inFlightID].filter(Boolean) : excludedIds).map(id => ':not([data-sidebar-row="group:active:' + id + '"])').join('')
  if (inflight) {
    remaining.push(`:has(> li > ${unmanaged})`)
  } else {
    remaining.push(`:has(> li > ${unmanaged}[aria-expanded="true"])`,
      `:has(> li > ${unmanaged}):not(:has(> li > ${unmanaged} ${check}))`)
  }
  const heading = (name, order) => `
    font-family: var(--font-sans);
    padding-inline-start: 2.5rem;
    background: var(--islands-${name}) 1rem center / 1rem 1rem no-repeat;
    order: ${order};
    flex: 0 0 2rem;
    align-content: center;
    margin-inline: 0.625rem;
    font-size: var(--text-xs, 0.75rem);
    line-height: var(--text-xs--line-height, 1.333333);
    font-weight: var(--font-weight-medium, 500);
    color: var(--sidebar-muted-foreground);`
  const pulse = `
/* Expanded rows put the status color on a wrapper, closed groups on the SVG.
   Keep T3's status slot and accessible label in both cases. */
${list} > ${active} [data-sidebar-parent^="group:active:"] span.text-success-foreground > svg:has(> ${glyph}),
${list} > li > ${header} svg.text-success-foreground:has(> ${glyph}) {
  background-color: currentColor;
  clip-path: circle(27% at center);

  @media (prefers-reduced-motion: no-preference) {
    transform-origin: center;
    animation: islands-review-pulse 2.4s ease-in-out infinite;
  }
}

@keyframes islands-review-pulse {
  0%, 100% { scale: 1; opacity: 0.7; }
  50% { scale: 1.16; opacity: 1; }
}`
  if (inflight) {
    const inFlightDivider = inFlightID ? `
${list}:has(> li > button[data-sidebar-row="group:active:${inFlightID}"])::after {
  margin-block-start: 0.75rem;
  border-block-start: 1px solid var(--sidebar-border, var(--border));
}` : ''
    return `
/* In Flight mode: single top accordion above Active, no Review band. */
${list}:is(${remaining.join(',\n  ')})::after {
    content: "Active";${heading('active', -1)}
}
${inFlightDivider}
${list}:has(> li[data-sidebar-section="working"])::after {
  margin-block-start: 0.375rem;
  border-block-start: 1px solid var(--sidebar-border, var(--border));
}
${pulse}
${ranks}${groups.join('\n')}
`
  }
  return `
/* Review follows Working and disappears when T3 clears the last check.
   The heading is decorative. T3 still owns every button and visit event. */
${reviewing} {
  &::before {
    content: "Review";${heading('review', -1000)}
  }
}

/* At equal order the trailing pseudo-element follows loose Review rows. */
${list}:is(${remaining.join(',\n  ')})::after {
    content: "Active";${heading('active', -1)}
}

${reviewing}::after {
  margin-block-start: 0.75rem;
  border-block-start: 1px solid var(--sidebar-border, var(--border));
}

${list}:has(> li[data-sidebar-section="working"])::after,
${list}:has(> li[data-sidebar-section="working"])::before {
  margin-block-start: 0.375rem;
  border-block-start: 1px solid var(--sidebar-border, var(--border));
}

${list} > ${active}:has(${loose} ${check}),
${list} > li:has(> ${header} ${check}) {
  order: -1;
}
${pulse}
${ranks}${groups.join('\n')}${fallback}
`
}

// The Review and Active headings already occupy the list's two
// pseudo-elements. Attach the label to the first rendered request instead.
function attentionCSS(
  env,
  ids,
  { groups = [], loose = [] } = {},
  mode = 'bands',
  inFlightID,
) {
  mode = normalizeSidebarMode(mode)
  const headers =
    mode === 'bands'
      ? ids
          .filter(id => groups.includes(id))
          .map(id => 'li:has(> button[data-sidebar-row="group:active:' + id + '"])')
      : []
  const first = []
  let css = '', scope = list
  if (loose.length) {
    if (!groupID.test(env) || loose.some(id => !threadID.test(id))) throw Error('Invalid request ID')
    const refs = loose.map(id => '[data-thread-item="' + env + ':' + id + '"]')
    const rows = 'li:is(' + refs.join(',') + '):is([data-sidebar-section="active"],[data-sidebar-section="working"])'
    const looseOrder =
      mode === 'bands' && !inFlightID
        ? '-5000'
        : 'calc(var(--islands-inflight-base, -5000) - 2 * var(--islands-stride, 1))'
    css += `
${list} > ${rows}:not(:has([data-sidebar-parent^="group:"])) { order: ${looseOrder} !important; }`
    first.push(list + ' > li:nth-child(1 of ' + rows + ':not(:has([data-sidebar-parent^="group:"])))')
    // CSS disallows :has inside :has. A freshly regrouped row will
    // transfer to its owner at the next shell update.
    scope += ':not(:has(> ' + rows + '))'
  }
  if (headers.length) first.push(scope + ' > li:nth-child(1 of ' + headers.join(',') + ')')
  if (!first.length) return ''
  return css + `
${first.join(',\n')} {
  margin-block-start: 2rem;
  position: relative;
  content-visibility: visible;
  &::after {
    content: "Needs Attention";
    font-family: var(--font-sans);
    padding-inline-start: 2.5rem;
    background: var(--islands-attention) 1rem center / 1rem 1rem no-repeat;
    position: absolute;
    inset-block-start: -2rem;
    inset-inline: .625rem;
    font-size: var(--text-xs, .75rem);
    line-height: 2rem;
    font-weight: var(--font-weight-medium, 500);
    color: var(--sidebar-muted-foreground);
    pointer-events: none;
  }
}`
}

// Only condense this machine. Remote names, cross-repository labels,
// touch screens and the full environment item on focus remain available.
// Other holds projects without a known owner. Draw it like T3's gray owner
// groups. Its stored icon stays unchanged, so linked Macs still agree on it.
function neutralCSS(ids) {
  if (!ids.length) return ''
  if (!ids.every((id) => groupID.test(id))) throw Error('Invalid owner group')
  const refs = (attr) =>
    ':is(' + ids.map((id) => `[${attr}="group:active:${id}"]`).join(',') + ')'
  return `
[data-slot="sidebar"] li:has(> button${refs('data-sidebar-row')}, > ${refs('data-sidebar-parent')}) {
  &::before { background-color: rgb(106 114 130 / 8%); }
  :root.dark &::before { background-color: rgb(153 161 175 / 10%); }
  > button > span > svg.lucide-folder { color: var(--sidebar-muted-foreground, var(--muted-foreground)); }
}`
}

// Match a decorative rail on any row this helper lays out.
export function rowScope(env, linked = []) {
  const all = [env, ...linked]
  if (all.some((id) => !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id))) throw Error('Invalid environment')
  const refs = all.map((id) => `[data-thread-item^="${id}:"]`)
  return refs.length > 1 ? `:is(${refs.join(',')})` : refs[0]
}

function compactCSS(env, linked) {
  if (!groupID.test(env)) return ''
  return `
/* Redraw Nightly's working and waiting glyphs in their native 24-unit viewBox.
   Keep the native status text and the action buttons that replace it. */
@supports (d: path("M0 0V1")) {
  [data-slot="sidebar"] li[data-thread-item] [data-testid="sidebar-row-outline"]
    span.text-info-foreground > svg[aria-hidden="true"]:has(> ${workingPath}) {
    color: #1164bd;
    :root.dark & { color: #69bbff; }
    stroke-width: 4.5;
    stroke-linecap: round;
    > path:nth-child(1) { d: path("M4 8V16"); animation-delay: -.55s; }
    > path:nth-child(2) { d: path("M12 3V21"); }
    > path:nth-child(3) { d: path("M20 6V18"); animation-delay: -.3s; }
    > path:nth-child(n+4) { display: none; }
    @media (prefers-reduced-motion: no-preference) {
      > path:nth-child(-n+3) {
        transform-origin: center;
        animation-name: islands-working-bars;
        animation-duration: .92s;
        animation-timing-function: ease-in-out;
        animation-iteration-count: infinite;
        animation-direction: alternate;
      }
    }
  }
  [data-slot="sidebar"] li[data-thread-item] [data-testid="sidebar-row-outline"]
    span.text-muted-foreground > svg[aria-hidden="true"]:has(> ${waitingPath}) {
    color: var(--warning, #b57415);
    stroke-width: 2;
    stroke-linecap: round;
    > path:first-child {
      d: path("M12 2a10 10 0 1 1 0 20a10 10 0 1 1 0-20ZM9.5 8.5v7M14.5 8.5v7");
    }
    > :not(:first-child) { display: none; }
  }
  @media (hover: hover) {
    [data-slot="sidebar"] li[data-thread-item] [data-testid="sidebar-row-outline"] {
      span.text-info-foreground:has(> svg[aria-hidden="true"]:hover > ${workingPath})::after,
      span.text-muted-foreground:has(> svg[aria-hidden="true"]:hover > ${waitingPath})::after {
        content: "Working";
        pointer-events: none;
        position: absolute;
        inset-inline-end: 1.375rem;
        padding: .1875rem .4375rem;
        border-radius: .375rem;
        background: var(--foreground);
        color: var(--background);
        font: 500 .75rem/1.4 var(--font-sans, sans-serif);
      }
      span.text-muted-foreground:has(> svg[aria-hidden="true"]:hover > ${waitingPath})::after {
        content: "Waiting";
      }
    }
  }
}
@keyframes islands-working-bars {
  from { transform: scaleY(.32); }
  to { transform: scaleY(1); }
}
/* Keep the native alignment and drag targets. Only a rendered Captain
   with a visible child opts its decorative rail back in. */
[data-slot="sidebar"] li[data-sidebar-section="active"]${rowScope(env, linked)}
  > span.start-3[aria-hidden="true"] {
  visibility: var(--islands-family-rail, hidden);
}
@media (min-width: 768px) and (hover: hover) {
  [data-slot="sidebar"] li[data-thread-item^="${env}:"][data-sidebar-section="active"]
    [data-testid="sidebar-row-outline"]:not(:hover):not(:focus-within)
    span.flex.items-center.text-secondary-label.text-xs > span.min-w-0.truncate:last-child {
    max-inline-size: var(--islands-machine-width, 0px);
  }
}`
}

// A bounded block lets the login helper replace just owner-specific styles
// on the selected palette. Public builds never contain private IDs or marks.
const begin = '/* Islands managed owners */'
const end = '/* End Islands managed owners */'
const logoWrap = '@media (forced-colors:none){'
const logoClose = '}'
const logoOverhead = logoWrap.length + logoClose.length
const markPattern = /^iVBORw0KGgo[A-Za-z0-9+/]{1,8000}={0,2}$/

export function ownerStyleShared(
  env,
  groups,
  marks = {},
  unreadGroups = [],
  attention,
  quietID = groups[env + '/quiet']?.id,
  reviewOwners = {},
  { mode = 'bands', inFlightID = groups[env + '/in-flight']?.id, pack = compactRules, linked } = {},
) {
  mode = normalizeSidebarMode(mode)
  const envPrefix = env + '/'
  const owners = []
  const ids = []
  for (const [key, group] of Object.entries(groups)) {
    if (!key.startsWith(envPrefix)) continue
    owners.push([key, group])
    ids.push(group.id)
    const twin = reviewOwners[group.id]
    if (twin) ids.push(twin)
  }
  const reviewIDs = new Set(Object.values(reviewOwners))
  const other = groups[env + '/other']?.id
  const tail =
    attentionCSS(env, ids, attention, mode, inFlightID) +
    neutralCSS([other, reviewOwners[other]].filter(Boolean)) +
    compactCSS(env, linked)
  const logos = []
  // Small local PNGs are generated from the host's cached account images.
  for (const [key, group] of owners) {
    const data = marks[key.slice(envPrefix.length).toLowerCase()]
    const icon = group.icon?.name
    if ((icon !== 'github' && icon !== 'gitlab') || !markPattern.test(data)) continue
    const toggle = id => 'button[data-sidebar-row="group:active:' + id + '"]'
    const twin = reviewOwners[group.id]
    const selector = twin ? ':is(' + toggle(group.id) + ',' + toggle(twin) + ')' : toggle(group.id)
    logos.push(compactRules(`
[data-slot="sidebar"] ${selector}[aria-expanded] > span:has(> svg.lucide-${icon}) {
  background: url("data:image/png;base64,${stripPNG(data)}") center / contain no-repeat;
  border-radius: .22rem;
  > svg.lucide-${icon} { opacity: 0; }
}`))
  }
  const compactCache = new Map()
  function compactedReview(repoGroups) {
    const key = repoGroups?.size ? [...repoGroups].sort().join(',') : ''
    let packed = compactCache.get(key)
    if (packed === undefined) {
      const review =
        reviewCSS(ids, unreadGroups, attention?.groups, repoGroups, quietID, reviewIDs, {
          mode,
          inFlightID,
        }) + tail
      packed = pack(review)
      compactCache.set(key, packed)
    }
    return packed
  }
  return {
    forTheme(css) {
      const start = css.indexOf(begin), stop = css.indexOf(end)
      if (start < 0 || stop < start) throw Error('Missing Islands owner block')
      const before = css.slice(0, start) + begin
      const suffix = end + css.slice(stop + end.length)
      const suffixTrimmedLen = suffix.trimEnd().length
      const themeCache = new Map()
      function prepare(repoGroups) {
        const key = repoGroups?.size ? [...repoGroups].sort().join(',') : ''
        let entry = themeCache.get(key)
        if (!entry) {
          const packed = compactedReview(repoGroups)
          const prefixLen = before.length + packed.length
          entry = {
            packed,
            minLength: prefixLen + suffixTrimmedLen + 1,
            baseLen: prefixLen + suffix.length,
          }
          themeCache.set(key, entry)
        }
        return entry
      }
      function render(repoGroups, reserve = 4000) {
        const { packed, baseLen, minLength } = prepare(repoGroups)
        // If even owner-specific rules (+ trailing newline) exceed T3's 100k
        // limit, fall back to the bounded portable block (or empty owner block).
        if (minLength > 100000 || baseLen > 100000) {
          const minimal = compactRules(
            reviewCSS([], [], [], new Set(), undefined, new Set(), {
              mode,
              inFlightID,
            }) + compactCSS(env),
          )
          const fallback = before + minimal + suffix
          return fallback.trimEnd().length + 1 <= 100000
            ? fallback
            : before + suffix
        }
        // Prefer the review and family layout to a partial oversized image.
        const available = 100000 - baseLen - reserve - logoOverhead
        let branding = ''
        if (available > 0) {
          for (const logo of logos) if (branding.length + logo.length < available) branding += logo
        }
        return before + packed + (branding ? logoWrap + branding + logoClose : '') + suffix
      }
      return { prepare, render }
    },
  }
}

export function ownerStyleBuilder(css, env, groups, marks = {}, unreadGroups = [], attention, quietID = groups[env + '/quiet']?.id, reviewOwners = {}, opts) {
  return ownerStyleShared(env, groups, marks, unreadGroups, attention, quietID, reviewOwners, opts).forTheme(css)
}

export function ownerStyles(css, env, groups, marks = {}, unreadGroups = [], attention, repoGroups, reserve = 4000, quietID = groups[env + '/quiet']?.id, reviewOwners = {}, opts) {
  return ownerStyleBuilder(css, env, groups, marks, unreadGroups, attention, quietID, reviewOwners, opts).render(repoGroups, reserve)
}

export function markOwners(css, current) {
  if (!css.includes(current)) throw Error('Unexpected Review styles')
  return css.replace(current, () => begin + current + end)
}
