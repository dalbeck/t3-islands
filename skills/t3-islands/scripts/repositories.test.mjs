import test from 'node:test'
import assert from 'node:assert/strict'
import { projectFor, threadFor } from './auto-group.mjs'
import { repositories, repositoryName } from './repositories.mjs'
import { withCaptains } from './captains.mjs'
import { visibleFamilies } from './families.mjs'
import { markOwners, reviewCSS } from '../../../src/review.mjs'

const id = (n) => 'aaaaaaaa-bbbb-cccc-dddd-' + String(n).padStart(12, '0')
const env = id(1),
  group = id(2),
  captain = id(3),
  child = 'mcp:' + id(4),
  other = 'thread:project:' + id(5) + ':' + id(6)
const groups = { [env + '/github.com/org']: { id: group } }

function project(repo = 'actual-repo', title = 'local-folder') {
  return projectFor(
    env,
    {
      id: repo,
      title,
      repositoryIdentity: {
        provider: 'github',
        owner: 'org',
        canonicalKey: 'github.com/org/' + repo,
      },
    },
    {},
  )
}

function fixture(rows, working, firstRuns) {
  const projects = new Map([
    ['p', project()],
    ['q', project('tools', 'tools')],
  ])
  const threads = new Map(
    rows.map(([key, changes]) => [
      key,
      { id: key, project: 'p', group: { id: group }, ...changes },
    ]),
  )
  const families = visibleFamilies(threads, { [child]: captain })
  const repos = repositories(
    env,
    groups,
    threads,
    projects,
    families,
    working,
    firstRuns,
  )
  const css = withCaptains('base', env, families, { repos })
  assert.equal(withCaptains(css, env, families, { repos }), css)
  return { repos, css }
}

test('uses canonical repository names, including nested GitLab, without copying project titles', () => {
  assert.equal(project().repository, 'actual-repo')
  assert.equal(project().namedAfterRepo, false)
  assert.equal(
    repositoryName({ canonicalKey: 'gitlab.com/org/team/my.repo.git' }),
    'my.repo',
  )
  assert.equal(repositoryName({ canonicalKey: 'gitlab.com/org' }), undefined)
  assert.equal(
    repositoryName({ canonicalKey: 'github.com/org/bad"){}' }),
    undefined,
  )
  assert.equal(
    projectFor(env, { id: 'p', title: 'local' }, {}).repository,
    undefined,
  )
})

test('one heading per repository, including a family and independent siblings', () => {
  const { repos, css } = fixture([
    [other, {}],
    [child, {}],
    [captain, {}],
    [id(7), { project: 'q' }],
  ])
  const [first, second] = repos.blocks[0].items
  assert.deepEqual(first.families, [[captain, [child]]])
  assert.deepEqual(first.singles, [other])
  assert.equal(second.label, 'tools')
  assert.equal(css.match(/--repo-heading: "actual-repo"/g).length, 1)
  assert.ok(css.includes('--captain-mask'))
  assert.doesNotMatch(css, /local-folder|--repo-divider: 1px/)
})
test('all repository backgrounds stay joined with padding only above the next heading', () => {
  const rows = [
    [captain, {}],
    [child, {}],
    [other, {}],
  ]
  const single = fixture(rows).css
  const multiple = fixture([
    ...rows,
    [id(7), { project: 'q' }],
    [id(8), { project: 'q' }],
  ]).css
  for (const css of [single, multiple]) {
    assert.doesNotMatch(css, /&::before\s*\{\s*inset-block-start: 0/)
    assert.equal(css.match(/--repo-gap: 0px;/g).length, 1)
  }
  assert.doesNotMatch(single, /--repo-gap: \.5rem;/)
  assert.equal(multiple.match(/--repo-gap: \.5rem;/g).length, 1)
  assert.match(multiple, /--repo-heading: "tools";[^{}]*--repo-gap: \.5rem;/)
  assert.equal(
    multiple.match(/padding-block-start: var\(--repo-space, 0px\);/g).length,
    1,
  )
  assert.equal(multiple.match(/--repo-heading:/g).length, 2)
})

test('repository headings and Working labels use JetBrains Mono Medium and a code mark', () => {
  const { css } = fixture([
    [captain, {}],
    [child, {}],
    [other, { group: null, busy: true }],
  ])
  assert.equal(css.match(/font: 500 \.8rem\/[^;]*"JetBrains Mono"/g).length, 2)
  assert.ok(css.includes(encodeURIComponent('m5.5 6-4 4 4 4M12 3 8 17')))
})

test('the review boundary reserves equal space above the thread and rail and rounds only the visual end', () => {
  const { css } = fixture([
    [other, { project: 'q', unread: true }],
    [captain, {}],
    [child, {}],
  ])
  assert.equal(css.match(/--repo-gap: \.75rem;/g).length, 1)
  assert.ok(
    css.includes(
      '--repo-space: calc(var(--repo-gap) + 2rem + var(--repo-divider, 0px));',
    ),
  )
  assert.equal(
    css.match(/padding-block-start: var\(--repo-space, 0px\);/g).length,
    1,
  )
  assert.equal(
    css.match(/inset-block-start: var\(--repo-space, -1px\);/g).length,
    1,
  )
  assert.ok(css.includes('inset-block-start: var(--repo-gap) !important;'))
  assert.equal(css.match(/--repo-end: var\(--radius-md/g).length, 1)
  const endRule = css.split('--repo-end:')[0].split('\n').at(-1)
  assert.ok(endRule.includes(child))
  assert.ok(!endRule.includes(':nth-last-child('))
})

test('an unread child moves the family into Review, then the two repo blocks reunite on visit', () => {
  const { repos, css } = fixture([
    [other, {}],
    [captain, {}],
    [child, { unread: true }],
  ])
  const [review, ordinary] = repos.blocks[0].items
  assert.equal(review.review, true)
  assert.deepEqual(review.families, [[captain, [child]]])
  assert.deepEqual(ordinary.singles, [other])
  assert.equal(css.match(/--repo-heading: "actual-repo"/g).length, 2)
  assert.equal(css.match(/--repo-divider: 1px/g).length, 1)
  const visited = fixture([
    [other, {}],
    [captain, {}],
    [child, {}],
  ])
  assert.equal(visited.repos.blocks[0].items.length, 1)
})
test('Working labels are scoped to loose busy rows, with a native machine label on hover', () => {
  const { repos, css } = fixture([
    [other, { group: null, busy: true, project: 'q' }],
    [captain, { group: null }],
    [id(8), { busy: true, group: null, child: true }],
  ])
  assert.equal(repos.inline.length, 1)
  assert.match(css, /data-sidebar-section="working"/)
  assert.match(css, /content: "tools"/)
  assert.ok(css.includes(':not(:hover):has(> span.min-w-0.truncate:last-child)'))
  assert.match(css, /> \.text-icon-muted:first-child \{\s*background: currentColor;\s*mask: url\("data:image\/svg\+xml,/)
  assert.ok(css.includes('> * { visibility: hidden; }'))
  assert.match(css, /display: none/)
  assert.doesNotMatch(css, /--repo-heading|actual-repo/)
  assert.equal(fixture([[other, {}]]).repos.inline.length, 0)
})
test('cross-repo children stay with their Captain and show their own names', () => {
  const { repos, css } = fixture([
    [captain, {}],
    [child, { project: 'q' }],
  ])
  assert.deepEqual(
    repos.inline.map((i) => i.repo),
    ['actual-repo', 'tools'],
  )
  assert.ok(css.includes('--repo-heading: "Multiple repositories"'))
  assert.ok(css.includes('data-sidebar-parent="group:active:' + group + '"'))
  assert.ok(css.includes('--captain-mask'))
})
test('no private styles for Other, manual groups, excluded work or unknown repos alone', () => {
  assert.equal(
    fixture([
      [captain, { project: 'unknown' }],
      [other, { group: { id: id(10) } }],
      [id(9), { excluded: true }],
    ]).css,
    'base\n',
  )
})
test('unsafe persisted labels never enter CSS and an oversized block falls back to intact families', () => {
  const { repos } = fixture([[other, {}]])
  repos.blocks[0].items[0].label = 'bad";}body{'
  assert.throws(
    () => withCaptains('base', env, [], { repos }),
    /Invalid repository label/,
  )
  const family = { group, parent: captain, children: [child] }
  const normal = withCaptains('base', env, [family])
  const base = 'x'.repeat(99900 - normal.length)
  const large = withCaptains(base, env, [family], {
    repos: fixture([
      [captain, {}],
      [child, {}],
      ...Array.from({ length: 50 }, (_, i) => [id(30 + i), {}]),
    ]).repos,
  })
  assert.equal(large, withCaptains(base, env, [family]))
  assert.ok(large.includes('--captain-mask'))
})

test('each heading counts its section and attention keeps the entire family ahead of unread results', () => {
  const { repos, css } = fixture([
    [other, { unread: true }],
    [captain, {}],
    [child, { attention: true }],
    [id(9), {}],
  ])
  const [first, review, last] = repos.blocks[0].items
  assert.ok(first.attention)
  assert.deepEqual(first.families, [[captain, [child]]])
  assert.ok(review.review)
  assert.deepEqual(last.singles, [id(9)])
  assert.deepEqual(
    [...css.matchAll(/--repo-count: " · ([^"]+)"/g)].map((m) => m[1]),
    ['2', '1 ● 1', '1'],
  )
  assert.equal(css.match(/--repo-divider: 1px/g).length, 2)
})

test('collapsed totals coexist with the Review dot and count each family member once', () => {
  const { repos, css } = fixture([
    [captain, { status: 'running' }],
    [child, { unread: true }],
    [other, { unread: true, project: 'q' }],
    [id(7), { busy: true, status: 'waiting' }],
    [id(8), { status: 'running', request: true }],
    [id(9), { status: 'running', child: true }],
    [id(10), { unread: true, excluded: true }],
    [id(11), { unread: true, group: { id: id(12) } }],
  ])
  assert.deepEqual(repos.totals, { [group]: { running: 1, unread: 2 } })
  assert.match(css, /--repo-count: " · 2 ◌ 1 ● 1"; --repo-width: 23ch/)
  assert.match(css, /--repo-count: " · 1 ● 1"/)
  assert.doesNotMatch(css, /[◌●] 0/)
  const base = markOwners(reviewCSS(), reviewCSS())
  const render = (s) =>
    withCaptains(s, env, [], { repos, review: [group] }, { groups })
  const styled = render(base)
  assert.match(styled, /span:last-child::before\{content:""/)
  assert.match(
    styled,
    /\[aria-expanded="false"\]\{&\[data-sidebar-row="group:active:/,
  )
  assert.match(styled, /--owner-count:"◌ 1 ● 2";--activity-space:3\.72rem/)
  assert.match(styled, /--review-space:\.88rem/)
  assert.match(
    styled,
    /span:last-child::after\{content:var\(--owner-count,none\)/,
  )
  assert.equal(render(styled), styled)
  assert.equal(
    withCaptains(styled, env, [], {}, { groups }),
    withCaptains(base, env, [], {}, { groups }),
  )
})

test('Working uses saved owners once, without adding rows, headings or sort slots', () => {
  const loose = { group: null, status: 'running', busy: true }
  const saved = { group: { id: group }, released: true }
  const rows = [
    [captain, { unread: true }],
    [child, loose],
    [other, {}],
    [id(7), loose],
    [id(8), { ...loose, project: 'q' }],
    [id(9), loose],
    [id(10), { ...loose, group: { id: id(20) } }],
    [id(11), { ...loose, request: true }],
    [id(12), { group: null, unread: true }],
  ]
  const ledger = {
    [child]: saved,
    [id(8)]: saved,
    [id(9)]: { ...saved, skip: true },
    [id(10)]: saved,
    [id(11)]: saved,
    [id(12)]: saved,
  }
  const { repos, css } = fixture(rows, ledger)
  assert.match(css, /--owner-count: "◌ 2 ● 1"/)
  assert.match(css, /--repo-count: " · 1 ◌ 1 ● 1"/)
  assert.equal(css.match(/--repo-heading:/g).length, 2)
  assert.equal(css.match(/--repo-slot:/g).length, 2)
  assert.equal(css.match(/◌/g).length, 2)
  assert.deepEqual(
    repos.blocks[0].items.map((i) => i.singles),
    [[captain], [other]],
  )
  assert.deepEqual(repos.inline, fixture(rows).repos.inline)
  assert.doesNotMatch(fixture(rows).css, /◌/)
})

test('owner totals work without repository headings and reject unsafe saved counts or IDs', () => {
  const { repos, css } = fixture([
    [other, { project: 'unknown', status: 'running' }],
  ])
  assert.match(css, /--owner-count: "◌ 1"/)
  assert.doesNotMatch(css, /--repo-heading|●/)
  const render = () => withCaptains('base', env, [], { repos })
  repos.totals[group].running = '1";}'
  assert.throws(render, /Invalid activity count/)
  repos.totals = { 'bad"]': { unread: 1 } }
  assert.throws(render, /Invalid owner group ID/)
  const block = fixture([[other, { unread: true }]]).repos
  block.blocks[0].items[0].activity.unread = -1
  assert.throws(
    () => withCaptains('base', env, [], { repos: block }),
    /Invalid activity count/,
  )
})

test('tight budgets retain existing headings before optional counts and keep owner fallback', () => {
  const { repos } = fixture([[other, { status: 'running' }]])
  const legacy = fixture([[other, {}]]).repos
  const render = (s, repos) => withCaptains(s, env, [], { repos })
  const base = 'x'.repeat(99990 - render('', legacy).length)
  assert.equal(render(base, repos), render(base, legacy))
  repos.blocks[0].items[0].singles = Array.from({ length: 2500 }, (_, i) =>
    id(20 + i),
  )
  const fallback = render('base', repos)
  assert.match(fallback, /--owner-count: "◌ 1"/)
  assert.doesNotMatch(fallback, /--repo-heading/)
  assert.ok(fallback.length <= 100000)
})

test('multi-row boundaries keep :nth-child(1 of ...) with thread-ID filters before :has()', () => {
  const { css } = fixture([
    [id(7), {}],
    [id(8), {}],
    [id(9), { project: 'q' }],
    [id(10), { project: 'q' }],
  ])
  // `&` is the thread list rule around the edges, so IDs are matched first.
  const sets = css.match(/> li:is\([^)]+\) \{ --repo-slot: \d; &:has\([^)]+\) \{.*/g)
  assert.equal(sets.length, 2)
  assert.equal(css.match(/&:nth-child\(1 of &\) \{ --repo-heading:/g).length, 2)
  assert.equal(css.match(/&:nth-last-child\(1 of &\) \{ --repo-end:/g).length, 1)
  assert.match(sets[1], /&:nth-last-child\(1 of &\) \{ --repo-end:/)
  assert.equal(css.match(/span\.start-3\[aria-hidden="true"\]/g).length, 1)
})

test('inline labels share styling and duplicate rules across Working and cross-repo rows', () => {
  const { css } = fixture([
    [captain, {}],
    [child, { project: 'q' }],
    [id(7), { group: null, busy: true, project: 'q' }],
    [id(8), { group: null, busy: true }],
    [id(9), { group: null, busy: true, project: 'q' }],
  ])
  assert.equal(css.match(/--islands-machine-width: 100%;/g).length, 1)
  assert.equal(css.match(/font: 500 \.8rem\/1\.25 /g).length, 1)
  assert.equal(css.match(/display: none;/g).length, 1)
  assert.equal(css.match(/--repo-inline: "tools";/g).length, 1)
  assert.equal(css.match(/--repo-inline: "actual-repo";/g).length, 1)
  assert.match(css, /\[data-sidebar-section="working"\]:is\(/)
  assert.match(css, /data-sidebar-parent="group:active:/)
})

test('first runs can contribute to existing owner and repository headings without a move', () => {
  const running = { group: null, created: 50, status: 'running', busy: true }
  const rows = [
    [captain, {}],
    [other, running],
    [child, running],
    [id(7), { ...running, created: 10 }],
    [id(8), { ...running, project: 'missing' }],
    [id(9), running],
  ]
  const opts = { since: 40, handled: new Set([child]) }
  const { repos, css } = fixture(rows, { [id(9)]: { skip: true } }, opts)
  assert.deepEqual(repos.totals, { [group]: { running: 1 } })
  assert.match(css, /--repo-count: " · 1 ◌ 1"/)
  assert.deepEqual(repos.blocks[0].items[0].singles, [captain])
  assert.deepEqual([...opts.handled], [child])
})

test('grouped system threads get their own repository heading without enabling automatic moves', () => {
  const system = (extra = {}) => threadFor({
    id: other, projectId: 'q', group: { id: group }, createdBy: 'system',
    status: 'idle', ...extra,
  })
  assert.equal(system().excluded, true)
  const { repos, css } = fixture([[captain, {}], [other, system()]])
  const items = repos.blocks[0].items
  assert.deepEqual(items.map(item => item.label), ['actual-repo', 'tools'])
  assert.deepEqual(items[1].singles, [other])
  assert.match(css, /--repo-heading:\s*"tools"/)
  for (const extra of [{ pinnedAt: 1 }, { snoozedUntil: '2999-01-01' }, { settledAt: 1 }, { group: null }]) {
    assert.equal(fixture([[other, system(extra)]]).repos, undefined)
  }
})

test('shared owners display linked repositories with environment-scoped thread IDs', () => {
  const remote = id(20)
  const linked = [captain, other].map(threadId => ({
    environmentId: remote, threadId, group, label: 'linked-tools',
  }))
  const threads = new Map([[captain, { id: captain, project: 'p', group: { id: group } }]])
  const repos = repositories(env, groups, threads, new Map([['p', project()]]), [], {}, undefined, [
    ...linked,
    { ...linked[0], group: id(30) },
    { ...linked[0], environmentId: env },
  ])
  assert.deepEqual(repos.blocks[0].items.map(b => b.singles.length), [1, 2])
  const css = withCaptains('base', env, [], { repos })
  assert.ok(css.includes(env + ':' + captain))
  assert.ok(css.includes(remote + ':' + captain))
  assert.ok(css.includes(remote + ':' + other))
  assert.ok(!css.includes(env + ':' + other))
  assert.equal(css.match(/--repo-heading: "linked-tools"; --repo-count: " · 2"/g).length, 1)
  assert.equal(withCaptains(css, env, [], { repos }), css)
})

test('environment filters keep shared headings and scope activity to the local family', () => {
  const linked = { environmentId: id(20), threadId: captain }
  const item = {
    label: 'tools', families: [[captain, [child]]], singles: [linked],
    activity: { running: 1 },
  }
  const repos = { blocks: [{ group, items: [item] }] }
  const css = withCaptains('base', env, [{ group, parent: captain, children: [child] }], { repos })
  const filters = css.split('\n').filter(line => line.includes('&:not(:has(> li[data-sidebar-section="active"]'))
  assert.equal(filters.length, 2)
  assert.ok(filters[0].includes(linked.environmentId + ':' + captain))
  assert.ok(filters[0].includes('> li[data-sidebar-section="active"][data-thread-item="' + env + ':' + captain))
  assert.match(filters[0], /--repo-count: " · 2 ◌ 1"/)
  assert.ok(filters[1].includes(env + ':' + child))
  assert.ok(filters[1].includes('> li[data-sidebar-section="active"][data-thread-item="' + linked.environmentId + ':' + captain))
  assert.match(filters[1], /--repo-count: " · 1"/)
  assert.match(css, /--repo-count: " · 3 ◌ 1"/)
})
