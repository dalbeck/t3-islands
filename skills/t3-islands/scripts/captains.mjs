import { detailCSS } from './indicators.mjs'
// Only opaque thread IDs go into the private CSS. Never use title text as a selector.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import {
  inFlightCoreCSS,
  inFlightDetailCSS,
  inFlightLastRail,
  inFlightRail,
  inFlightRowCSS,
} from './in-flight.mjs'
import { pinnedCSS, pinnedCoreCSS } from './pinned.mjs'
import { quietCSS } from './quiet.mjs'
import { updateCSS } from './update.mjs'
import { packer, shortRefLength } from './compact.mjs'
import { normalizeSidebarMode, ownerStyleShared, rowScope } from '../../../src/review.mjs'
import { childRail, familyCSS, groupID, rowRef, threadID } from './families.mjs'
import { minReposLength, ownerCountCSS } from './repositories.mjs'
import { join } from 'node:path'

const start = '/* Islands captain markers */'
const end = '/* End Islands captain markers */'
const wheel = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="black" stroke-width="1.8" stroke-linecap="round"><circle cx="10" cy="10" r="6.4"/><path d="M10 1v18M1 10h18M3.6 3.6l12.8 12.8M3.6 16.4 16.4 3.6"/></svg>',
)
// Two transparent chevrons cut out of a monochrome captain shield.
const shield = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M10 1.7C12.5 3.3 15.3 4 17 4.2V9.1C17 13.9 13.7 16.6 10 18.3C6.3 16.6 3 13.9 3 9.1V4.2Q6.4 3.7 10 1.7Z M6 8.6 10 5.8 14 8.6 13.2 9.8 10 7.6 6.8 9.8Z M6 11.8 10 9 14 11.8 13.2 13 10 10.8 6.8 13Z"/></svg>',
)

export const marker = `
  --captain-ink: color-mix(in srgb, var(--sidebar-foreground) 82%, transparent);
  --captain-mask: url("data:image/svg+xml,${shield}") center / contain no-repeat;
  /* Each row can isolate its descendants. Raise the entire Captain row
     only while the pointer is over its shield. */
  @media (hover: hover) {
    &:has(> span.start-3[aria-hidden="true"]:hover) { z-index: 10; }
  }
  /* Start a fresh rail under the shield. A native last row has only an
     elbow, but can still lead a branch after Review reorders the rows. */
  > span.start-3[aria-hidden="true"] {
    color: color-mix(in srgb, var(--sidebar-foreground) 20%, transparent);
    opacity: 1;
    &.opacity-40 { color: color-mix(in srgb, var(--sidebar-foreground) 40%, transparent); }
    > span.inset-y-0, > span:last-child { opacity: 0; }
    &::before {
      content: "";
      position: absolute;
      inset-block: calc(1.625rem + 1px) 0;
      inset-inline-start: 0;
      border-inline-start: 1px solid;
    }
    &::after {
      content: "";
      position: absolute;
      inset-inline-start: calc(-.59375rem + .5px);
      inset-block-start: calc(.53125rem + 1px);
      inline-size: 1.1875rem;
      block-size: 1.1875rem;
      background: var(--captain-ink);
      mask: var(--captain-mask);
    }
    /* Only the shield receives hover. Reuse the suppressed native elbow
       for the hint so the stem and the row's own controls stay untouched. */
    @media (hover: hover) {
      pointer-events: none;
      &::after { pointer-events: auto; cursor: help; z-index: 1; }
      > span:last-child {
        pointer-events: none;
        border: 0;
        transition: opacity 0s;
      }
      &:hover > span:last-child {
        opacity: 1;
        z-index: 2;
        transition: opacity 0s 350ms;
        inset-inline-start: 1rem;
        inset-block-start: .375rem;
        box-sizing: border-box;
        inline-size: 13rem;
        block-size: auto;
        padding: .5rem .6875rem .625rem;
        border-radius: .5rem;
        background: var(--background);
        background: rgb(from color-mix(in srgb, var(--sidebar, var(--background)) 94%, var(--sidebar-foreground)) r g b / 1);
        color: var(--sidebar-foreground);
        box-shadow: 0 0 0 1px color-mix(in srgb, currentColor 16%, transparent), 0 4px 14px #0003;
        text-align: start;
        white-space: normal;
        font: 400 .75rem/1.4 var(--font-sans, sans-serif);
        &::before {
          content: "Captain";
          display: block;
          margin-block-end: .1875rem;
          font-weight: 600;
          color: var(--foreground);
        }
        &::after {
          content: "This thread coordinates the task. Follow a branch to see the work it delegated.";
        }
      }
    }
  }
`

const branch = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M4 3v5a4 4 0 0 0 4 4h8m-4-4 4 4-4 4" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
)

function splitMarkers(env, { native = [], captains = [], children = [], pinned, inFlight } = {}, mode = 'bands') {
  function icon(ids, mask, sections) {
    if (!ids.length) return ''
    const refs = ids.map((id) => rowRef(env, id))
    return `
[data-slot="sidebar"] li:is(${refs.join(',')})${sections}
  [data-sidebar-row] span.text-start.text-sm::before {
  content: "";
  display: inline-block;
  inline-size: 1.1em;
  block-size: 1.1em;
  vertical-align: -.18em;
  margin-inline-end: .35em;
  background: currentColor;
  mask: url("data:image/svg+xml,${mask}") center / contain no-repeat;
  pointer-events: none;
}`
  }
  const both = `:is([data-sidebar-section="working"],[data-sidebar-section="active"]${pinned || inFlight?.pinned ? ',[data-sidebar-section="pinned"]' : ''})`
  return (
    icon(native, wheel, ':is([data-sidebar-section="active"],[data-sidebar-section="working"],[data-sidebar-section="pinned"])') +
    icon(captains.filter((id) => !native.includes(id)), shield, mode === 'inflight' ? both : '[data-sidebar-section="working"]') +
    icon(children.filter((id) => !native.includes(id)), branch, both)
  )
}

function latchedReadCSS(env, ids = [], inFlightId) {
  if (!ids?.length) return ''
  if (
    !groupID.test(env) ||
    (inFlightId && !groupID.test(inFlightId)) ||
    ids.some((id) => !threadID.test(id))
  )
    throw Error('Invalid latched read ID')
  const refs = ids.map((id) => `[data-thread-item="${env}:${id}"]`)
  const scope = inFlightId
    ? `:has([data-sidebar-parent="group:active:${inFlightId}"])`
    : ''
  // Dim only the inner row outline, never the li (preserving Captain tree rails).
  return `
[data-slot="sidebar"] li:is(${refs.join(',')})[data-sidebar-section="active"]${scope} [data-testid="sidebar-row-outline"] {
  opacity: .56;
}`
}

function approvalCSS(env, ids = []) {
  if (!ids.length) return ''
  if (!groupID.test(env) || ids.some((id) => !threadID.test(id)))
    throw Error('Invalid approval scope')
  const refs = ids.map((id) => `[data-thread-item="${env}:${id}"]`)
  return `
[data-slot="sidebar"] li:is(${refs.join(',')}):is([data-sidebar-section="active"],[data-sidebar-section="working"],[data-sidebar-section="pinned"]) [data-testid="sidebar-row-outline"] {
  background-image: linear-gradient(color-mix(in srgb, var(--warning) 9%, transparent), color-mix(in srgb, var(--warning) 9%, transparent));
}`
}

// The managed owner block hides every rail in a local active row until its
// family opts in with --islands-family-rail. So one ungated copy of the shield
// and of each branch shape serves all families: a row without a visible family
// carries it unseen. Keep the same visibility rule here to never depend on
// the owner block, which can be reduced under a tight budget.
function railCSS(env, families, inFlight, linked) {
  const nested = inFlight?.families ?? []
  const captains = [...families, ...nested].map((f) => f.parent)
  if (!captains.length) return ''
  if (!groupID.test(env)) throw Error('Invalid family scope')
  const is = (ids) => `:is(${ids.map((id) => rowRef(env, id)).join(',')})`
  const inside = nested.length
    ? `:has([data-sidebar-parent="group:active:${inFlight.id}"])`
    : ''
  return `
[data-slot="sidebar"] li[data-sidebar-section="active"]${rowScope(env, linked)} {
  > span.start-3[aria-hidden="true"] { visibility: var(--islands-family-rail, hidden); }
  &${is(captains)} {${marker}}
  &:not(${is(captains)}) {
    ${families.length ? `&${inside && `:not(${inside})`} {${childRail}}` : ''}
    ${inside && `&${inside} {${inFlightRail}
      &${is(nested.map((f) => f.children.at(-1)))} {${inFlightLastRail}}
    }`}
  }
}`
}

// Every thread the generated rules can mention, as "environment:thread". The
// helper adds the endings it saw on more than one row in the whole sidebar.
function knownThreads(env, ...facts) {
  const keys = new Set()
  const add = (value) => {
    if (threadID.test(value)) keys.add(env + ':' + value)
    else if (groupID.test(value.slice(0, 36)) && value[36] === ':')
      keys.add(value)
  }
  const visit = (value) => {
    if (typeof value === 'string') add(value)
    else if (Array.isArray(value)) value.forEach(visit)
    else if (value?.environmentId && value.threadId)
      keys.add(value.environmentId + ':' + value.threadId)
    else if (value && typeof value === 'object')
      for (const [key, item] of Object.entries(value)) {
        add(key)
        visit(item)
      }
  }
  facts.forEach(visit)
  return keys
}

export function captainThemeCompiler(env, families = [], sidebar, owners) {
  const mode = normalizeSidebarMode(sidebar?.mode)
  const inFlightLayout = mode === 'inflight' ? sidebar?.inFlight : undefined
  const inFlightId =
    inFlightLayout?.id ||
    (mode === 'inflight' ? sidebar?.inFlightGroup : undefined)
  const inFlightSlotCount = inFlightLayout?.items?.length || 0
  const packRules = owners
    ? packer(knownThreads(env, families, sidebar), sidebar?.sharedSuffixes)
    : undefined
  const sharedOwners = owners
    ? ownerStyleShared(
        env,
        owners.groups,
        owners.marks,
        sidebar?.review,
        sidebar?.attention,
        sidebar?.quiet,
        sidebar?.reviewOwners,
        {
          mode,
          inFlightID: inFlightId,
          pack: packRules,
          linked: sidebar?.linkedEnvironments,
        },
      )
    : null
  const repos = sidebar?.repos
  const repoGroups = repos?.blocks?.length
    ? new Set(repos.blocks.map(({ group }) => group))
    : undefined
  // Split structural CSS into explicit fallback tiers and keep optional status
  // overlays separate so status growth can never displace headings or In Flight.
  const pack = (rules) => (rules && packRules ? packRules(rules) : rules || '')
  const packedQuiet =
    pack(quietCSS(sidebar?.quiet)) + pack(updateCSS(sidebar?.update))
  const packedMarkers = pack(splitMarkers(env, sidebar, mode))
  const packedInFlightCore = inFlightId
    ? pack(inFlightCoreCSS(inFlightId, inFlightSlotCount + 1))
    : ''
  const packedInFlightDetail = inFlightLayout
    ? pack(inFlightDetailCSS(env, inFlightLayout, owners ? '' : marker, !!owners))
    : ''
  const pinned = mode === 'inflight' ? sidebar?.pinned : undefined
  // A pin that can't move, such as a linked Mac's, takes all of In Flight to
  // T3's pinned section. Style the group there as well.
  const shelves = [
    pinned,
    inFlightLayout?.pinned && {
      ...inFlightLayout,
      counts: repos?.totals?.[inFlightId],
      inline: (repos?.inline ?? []).filter((e) => e.group === inFlightId),
    },
  ].filter(Boolean)
  const packedPinnedCore = shelves.map((s) => pack(pinnedCoreCSS(s))).join('')
  const packedPinned =
    packedPinnedCore +
    shelves
      .map((s) =>
        pack(
          pinnedCSS(
            env,
            s,
            railCSS(
              env,
              [],
              // A Captain with only lent children needs its shield too.
              s.lent
                ? {
                    ...s,
                    families: [
                      ...s.families,
                      ...s.lent
                        .filter((l) => !s.families.some((f) => f.parent === l.parent))
                        .map((l) => ({ parent: l.parent, children: l.items.map((i) => i.key) })),
                    ],
                  }
                : s,
              sidebar?.linkedEnvironments,
            ),
            inFlightRowCSS(s.id, s !== pinned),
            inFlightSlotCount,
          ),
        ),
      )
      .join('')
  // Managed themes draw all shields and rails once. See railCSS.
  const rails = (fams) =>
    owners ? pack(railCSS(env, fams, inFlightLayout, sidebar?.linkedEnvironments)) : ''
  const packedSplit =
    packedQuiet +
    packedMarkers +
    packedInFlightCore +
    packedInFlightDetail +
    packedPinned
  const packedAlone = rails([]) + packedSplit
  const packedDetails = pack(
    detailCSS(env, sidebar) + inFlightRowCSS(inFlightId),
  )
  const packedCounts = pack(ownerCountCSS(repos?.totals, groupID, mode))
  const packedApprovals =
    mode === 'inflight'
      ? pack(approvalCSS(env, sidebar?.approvalIds))
      : ''
  const packedLatched =
    mode === 'inflight'
      ? pack(latchedReadCSS(env, sidebar?.latchedRead, inFlightId))
      : ''
  const packedStatus = packedApprovals + packedLatched
  const wrapperLen = 1 + start.length + 1 + end.length + 1
  if (families.length) {
    if (!groupID.test(env)) throw Error('Invalid family scope')
    for (const family of families) {
      if (!groupID.test(family.group)) throw Error('Invalid family scope')
      if (!family.children.length) throw Error('Family has no children')
      if (!threadID.test(family.parent)) throw Error('Invalid family member')
      for (const child of family.children) {
        if (!threadID.test(child)) throw Error('Invalid family member')
      }
    }
  }
  // Filter In Flight families out of EVERY generic familyCSS path so generic
  // branch slots and DOM nth-last-child rules cannot override In Flight slots.
  const ownerFamilies = inFlightId
    ? families.filter((f) => f.group !== inFlightId)
    : families
  const minRepoBytes = repos
    ? minReposLength(
        env,
        repos,
        groupID,
        threadID,
        mode,
        owners ? shortRefLength : undefined,
      )
    : 0
  let repoItemCount = 0
  if (repos?.blocks) {
    for (const { items } of repos.blocks) repoItemCount += items.length
  }
  let cachedFamRepos
  let cachedFamPlain
  const famSliceCache = new Map()
  const familyRules = (fams, repos) =>
    pack(
      familyCSS(
        env,
        fams,
        owners ? '' : marker,
        repos,
        mode,
        inFlightSlotCount,
        !!owners,
      ),
    ) + rails(fams)
  const getFamRepos = () => (cachedFamRepos ??= familyRules(ownerFamilies, repos))
  const getFamPlain = () => {
    if (cachedFamPlain === undefined) {
      const plain = {
        ...repos,
        blocks: repos.blocks?.map(({ group, items }) => ({
          group,
          items: items.map(({ activity, ...item }) => item),
        })),
      }
      cachedFamPlain = familyRules(ownerFamilies, plain)
    }
    return cachedFamPlain
  }
  const getFamSlice = (i) => {
    let packed = famSliceCache.get(i)
    if (packed === undefined) {
      packed = familyRules(i ? ownerFamilies.slice(i) : ownerFamilies)
      famSliceCache.set(i, packed)
    }
    return packed
  }

  return function apply(css) {
    const from = css.indexOf(start)
    if (from >= 0) {
      const to = css.indexOf(end, from)
      if (to < 0) throw Error('Incomplete captain CSS')
      css =
        css.slice(0, from).trimEnd() +
        '\n' +
        css.slice(to + end.length).trimStart()
    }
    // Couple the streamlined Review rules to the same budget decision as
    // repository headings. Restore generic sorting if headings don't fit.
    const ownerBuilder = sharedOwners ? sharedOwners.forTheme(css) : null
    const plain = ownerBuilder ? '' : css.trimEnd()
    const plainBase = plain.length < 100000 ? plain + '\n' : plain
    function renderBase(withRepos, reserve) {
      if (!ownerBuilder) return plainBase
      const out = ownerBuilder
        .render(withRepos ? repoGroups : undefined, reserve)
        .trimEnd()
      return out.length < 100000 ? out + '\n' : out
    }
    function minBaseLen(withRepos) {
      return ownerBuilder
        ? ownerBuilder.prepare(withRepos ? repoGroups : undefined).minLength
        : plainBase.length
    }
    function emit(compacted, withRepos) {
      if (!compacted) return
      const block = '\n' + start + compacted + '\n' + end + '\n'
      // Budget images last. Fall back to the provider glyph before losing a
      // repository header, a child marker or a native shelf.
      const base = renderBase(withRepos, block.length + 1)
      if (base.length + block.length <= 100000) return base + block
    }
    function fitNoRepoOverlays(core, budget) {
      // Shed verbose optional details before approval highlights and dimming.
      const candidates = [
        core + packedDetails + packedCounts + packedStatus,
        core + packedCounts + packedStatus,
        ...(packedStatus ? [core + packedStatus] : []),
        ...(packedCounts ? [core + packedCounts] : []),
        ...(packedDetails ? [core + packedDetails] : []),
        core,
      ]
      const seen = new Set()
      for (const candidate of candidates) {
        if (!candidate || seen.has(candidate)) continue
        seen.add(candidate)
        if (candidate.length <= budget) {
          const res = emit(candidate, false)
          if (res) return res
        }
      }
    }
    if (repos && minRepoBytes + packedSplit.length + wrapperLen <= 100000) {
      const repoBudget = 100000 - minBaseLen(true) - wrapperLen
      if (minRepoBytes + packedSplit.length <= repoBudget) {
        const famRepos = getFamRepos()
        const withActivity = [
          famRepos + packedSplit + packedDetails + packedCounts + packedStatus,
          famRepos + packedSplit + packedCounts + packedStatus,
          ...(packedStatus ? [famRepos + packedSplit + packedStatus] : []),
          famRepos + packedSplit + packedCounts,
        ]
        const seen = new Set()
        for (const candidate of withActivity) {
          if (!candidate || seen.has(candidate)) continue
          seen.add(candidate)
          if (candidate.length <= repoBudget) {
            const res = emit(candidate, true)
            if (res) return res
          }
        }
        // Shed owner counts and inline repository activity suffixes together
        // before dropping repository headings.
        const maxPlainSavings = repoItemCount * 48
        if (
          famRepos.length + packedSplit.length - maxPlainSavings <=
          repoBudget
        ) {
          const plainCore = getFamPlain() + packedSplit
          const plainCandidates = [
            plainCore + packedStatus + packedDetails,
            plainCore + packedStatus,
            plainCore + packedDetails,
            plainCore,
          ]
          let plainPrev = Infinity
          for (const candidate of plainCandidates) {
            if (!candidate || candidate.length >= plainPrev) continue
            plainPrev = candidate.length
            if (candidate.length <= repoBudget) {
              const res = emit(candidate, true)
              if (res) return res
            }
          }
        }
      }
    }
    const noRepoBudget = 100000 - minBaseLen(false) - wrapperLen
    const fitNoRepo = (core) => fitNoRepoOverlays(core, noRepoBudget)
    if (packedAlone.length <= noRepoBudget) {
      if (!ownerFamilies.length) {
        return fitNoRepo(packedAlone) || renderBase(false)
      }
      const famBudget = noRepoBudget - packedSplit.length
      const fam0 = getFamSlice(0)
      if (fam0.length <= famBudget) {
        const res = fitNoRepo(fam0 + packedSplit)
        if (res) return res
      }
      let lo = 1,
        hi = ownerFamilies.length - 1,
        best = null
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        const packed = getFamSlice(mid)
        if (packed.length <= famBudget) {
          best = packed
          hi = mid - 1
        } else {
          lo = mid + 1
        }
      }
      if (best) {
        const res = fitNoRepo(best + packedSplit)
        if (res) return res
      }
      return fitNoRepo(packedAlone) || renderBase(false)
    }
    // Bounded tiered structural fallback: shed In Flight slots, then unbounded
    // split markers, then Quiet, preserving In Flight core header+member order.
    const minimalCore =
      (inFlightId ? pack(inFlightCoreCSS(inFlightId)) : '') + packedPinnedCore
    const structuralTiers = [
      packedQuiet + packedMarkers + minimalCore,
      packedQuiet + minimalCore,
      minimalCore,
    ]
    const seenTier = new Set()
    for (const tier of structuralTiers) {
      if (!tier || seenTier.has(tier)) continue
      seenTier.add(tier)
      if (tier.length <= noRepoBudget) {
        const res = fitNoRepo(tier)
        if (res) return res
      }
    }
    // Last-resort reduced owner block for In Flight core alone if custom base allows.
    if (minimalCore && ownerBuilder) {
      const reducedBase = ownerStyleShared(
        env,
        {},
        {},
        [],
        undefined,
        undefined,
        {},
        {
          mode,
          inFlightID: inFlightId,
          linked: sidebar?.linkedEnvironments,
        },
      )
        .forTheme(css)
        .render(undefined, 0)
        .trimEnd()
      const baseWithNl =
        reducedBase.length < 100000 ? reducedBase + '\n' : reducedBase
      const block = '\n' + start + minimalCore + '\n' + end + '\n'
      if (baseWithNl.length + block.length <= 100000) return baseWithNl + block
    }
    return renderBase(false)
  }
}

export function withCaptains(css, env, families = [], sidebar, owners) {
  return captainThemeCompiler(env, families, sidebar, owners)(css)
}

function cli(...args) {
  return execFileSync('t3', ['theme', ...args], {
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

// Only republish the selected Islands variant, preserving other CSS and
// user palette edits. Never cycle through themes in the background.
export function publishCaptains(
  root,
  themes,
  env,
  families,
  run = cli,
  owners,
) {
  const selected = () =>
    /^Environment theme: "(islands(?:-tinted|-t3-chat|-t3-code|-grove|-iris|-ember|-ocean)?)"\./m.exec(
      run('show'),
    )?.[1]
  const id = selected()
  if (!id) return 'inactive'
  const path = join(themes, id + '.json')
  const local = join(root, 'themes', id + '.json')
  if (!existsSync(local)) return 'inactive'
  const original = readFileSync(path, 'utf8')
  const theme = JSON.parse(original)
  if (
    !theme.css?.includes('--islands-frame:') ||
    theme.name !== JSON.parse(readFileSync(local)).name
  )
    return 'inactive'
  const css = withCaptains(theme.css, env, families, owners?.sidebar, owners)
  if (css === theme.css) return 'current'
  const temp = join(root, 'captains-publish.json')
  writeFileSync(temp, JSON.stringify({ ...theme, css }, null, 2) + '\n')
  if (selected() !== id || readFileSync(path, 'utf8') !== original)
    return 'retry'
  run('set', '--id', id, temp)
  renameSync(temp, local)
  return 'published'
}
