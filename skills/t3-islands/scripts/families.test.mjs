import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  familyCSS,
  isLaunch,
  isDirectLaunch,
  launchParent,
  visibleFamilies,
  sidebarSignals,
} from './families.mjs'
import { threadFor } from './auto-group.mjs'
import { reviewCSS, ownerStyles, markOwners } from '../../../src/review.mjs'
import { withCaptains } from './captains.mjs'

const env = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const parent = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const child = 'mcp:cccccccc-cccc-cccc-cccc-cccccccccccc'
const group = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
test('Working keeps the correct role through first runs, split runs and reunion', () => {
  const links = { [child]: parent }
  const grouped = { group: { id: group }, status: 'completed' }
  const working = { status: 'running' }
  const threads = new Map([
    [parent, grouped],
    [child, working],
  ])
  const signals = () => sidebarSignals(threads, links)
  const empty = {
    captains: [],
    children: [],
    review: [],
    counts: { [parent]: 1 },
  }
  assert.deepEqual(signals(), { ...empty, children: [child] })
  threads.set(parent, working)
  assert.deepEqual(signals(), {
    ...empty,
    captains: [parent],
    children: [child],
  })
  const css = withCaptains('base', env, [], signals())
  assert.ok(css.includes(env + ':' + parent))
  assert.ok(css.includes(env + ':' + child))
  assert.ok(css.includes('[data-sidebar-section="working"]'))
  assert.ok(css.includes('span.text-start.text-sm::before'))
  assert.ok(!css.includes('--branch-slot'))
  assert.throws(() => withCaptains('base', env, [], { children: ['"]'] }))
  assert.equal(withCaptains(css, env, [], signals()), css)
  threads.set(child, grouped)
  assert.deepEqual(signals(), {
    ...empty,
    captains: [parent],
    children: [child],
  })
  threads.set(parent, grouped)
  assert.deepEqual(signals(), empty)
  assert.match(withCaptains(css, env, [], signals()), /↳ 1/)
  assert.equal(visibleFamilies(threads, links).length, 1)
  threads.set(child, working)
  for (const row of [{ excluded: true }, { child: true }, undefined]) {
    threads.set(parent, row)
    assert.deepEqual(signals(), { ...empty, counts: {} })
  }
})

test('one unread child keeps a collapsed owner in Review until the last visit', () => {
  const completed = {
    id: child,
    group: { id: group },
    status: 'completed',
    lastVisitedAt: '2026-12-18T01:00:00Z',
    latestRunCompletedAt: '2026-12-18T01:01:00Z',
  }
  const rows = new Map([[parent, { status: 'running', group: { id: group } }]])
  function signals(edit) {
    rows.set(child, threadFor({ ...completed, ...edit }))
    return sidebarSignals(rows, { [child]: parent }).review
  }
  assert.deepEqual(signals({}), [group])
  const css = reviewCSS([group, env], signals({}))
  const toggle =
    'button[data-sidebar-row="group:active:' +
    group +
    '"][aria-expanded="false"]'
  assert.ok(css.includes('> li > ' + toggle + ') {'))
  assert.ok(
    css.includes(':is(' + toggle + '):not(:has(.text-success-foreground'),
  )
  assert.equal(css.match(/content: "Review"/g).length, 1)
  assert.equal(css.match(/--islands-group-1: 3/g).length, 1)
  assert.equal(reviewCSS([env], signals({})), reviewCSS([env]))
  for (const edit of [
    { lastVisitedAt: completed.latestRunCompletedAt },
    { lastVisitedAt: null },
    { lastVisitedAt: '2026-12-18T01:02:00Z' },
    { latestRunQuiet: true },
    { status: 'failed' },
    { status: 'running' },
    { pendingRuntimeRequest: {} },
    { pinnedAt: 'now' },
    { settledOverride: 'settled' },
    { snoozedUntil: '2999-01-01' },
    { activeRunId: 'next' },
    { group: null },
    { delegatedFrom: {} },
  ]) {
    assert.deepEqual(signals(edit), [])
  }
  assert.equal(
    reviewCSS(
      [group],
      signals({ lastVisitedAt: completed.latestRunCompletedAt }),
    ),
    reviewCSS([group]),
  )
})
const launch = {
  id: child,
  createdAt: '2026-12-18T00:00:00Z',
  createdBy: 'agent',
  creationSource: 'mcp',
}
const origin = {
  id: 'start',
  role: 'user',
  createdBy: 'agent',
  creationSource: 'mcp',
  threadId: child,
  senderThreadId: parent,
}
const projection = {
  thread: launch,
  runs: [
    { ordinal: 2, userMessageId: 'later' },
    { ordinal: 1, userMessageId: 'start' },
  ],
  messages: [{ ...origin, id: 'later', senderThreadId: env }, origin],
}

test('the launch T3 records wins over the first message', () => {
  const from = (launchedFrom, rest = projection) =>
    launchParent(child, { ...rest, thread: { ...launch, launchedFrom } })
  const other = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'
  // A launch without a message has no run to inspect.
  assert.equal(from({ threadId: parent }, { runs: [], messages: [] }), parent)
  assert.equal(from({ threadId: other, title: 'Captain' }), other)
  // The Captain is on another machine, so there is no local row to link.
  assert.equal(from({ threadId: other, environmentId: env }), null)
  assert.equal(from({ threadId: child }), null)
  assert.equal(from({ threadId: 'bad"]' }), null)
  // Older threads have no record.
  assert.equal(from(undefined), parent)
})

test('MCP launch uses the first run, never a follow-up or a remote sender', () => {
  assert.equal(launchParent(child, projection), parent)
  assert.equal(
    launchParent(child, {
      ...projection,
      messages: projection.messages.slice(0, 1),
    }),
    undefined,
  )
  for (const edit of [
    { linkedSender: {} },
    { senderThreadId: child },
    { senderThreadId: null },
    { createdBy: 'user' },
    { senderThreadId: 'bad"]' },
    { creationSource: 'web' },
  ]) {
    assert.equal(
      launchParent(child, {
        ...projection,
        messages: [{ ...origin, ...edit }],
      }),
      null,
    )
  }
  assert.ok(isLaunch(launch))
  assert.ok(
    isLaunch({
      ...launch,
      id: 'mcp:launch:' + 'a'.repeat(64),
      createdAt: '2025-01-01',
    }),
  )
  const settled = { ...launch, settledAt: '2026-12-18T01:00:00Z' }
  assert.ok(!isLaunch(settled))
  assert.ok(isDirectLaunch(settled))
  for (const flags of [
    { lineage: { relationshipToParent: 'subagent' } },
    { lineage: { sideChat: true } },
    { lineage: { workflowStep: true } },
    { forkedFrom: {} },
    { lineage: { relationshipToParent: 'fork' } },
    { delegatedFrom: {} },
    { createdBy: 'user' },
    { archivedAt: 'now' },
  ]) {
    assert.ok(!isLaunch({ ...launch, ...flags }))
    assert.ok(!isDirectLaunch({ ...settled, ...flags }))
  }
})
test('only siblings in one active group get a shared branch', () => {
  const threads = new Map([
    [parent, { group: { id: group } }],
    [child, { group: { id: group } }],
  ])
  const links = { [child]: parent }
  assert.deepEqual(visibleFamilies(threads, links), [
    { group, parent, children: [child] },
  ])
  assert.deepEqual(visibleFamilies(threads, { ...links, [parent]: child }), [])
  for (const change of [
    { group: null },
    { group: { id: env } },
    { group: { id: group }, excluded: true },
  ]) {
    threads.set(parent, change)
    assert.deepEqual(visibleFamilies(threads, links), [])
  }
  threads.delete(parent)
  assert.deepEqual(visibleFamilies(threads, links), [])
})
test('one rail follows the shield and turns into the final visible child', () => {
  const sibling = 'mcp:launch:' + 'a'.repeat(64)
  const css = familyCSS(env, [{ group, parent, children: [child, sibling] }])
  const [children, last] = css.split('&:nth-last-child(1 of &)')
  // `&` is the rule for all children of this family inside the group.
  const rows = children.slice(children.lastIndexOf('\n  > li['))
  assert.ok(rows.includes(env + ':' + child))
  assert.ok(rows.includes(env + ':' + sibling))
  assert.ok(rows.includes('data-sidebar-parent="group:active:' + group))
  assert.ok(css.includes('inset-inline-start: .75rem;'))
  assert.ok(css.includes('inline-size: 2.125rem;'))
  assert.ok(css.includes('> span.inset-y-0 { opacity: 0; }'))
  assert.ok(last.includes('span.start-3[aria-hidden="true"]::before'))
  assert.ok(last.includes('content: none !important;'))
  assert.doesNotMatch(css, /inset-inline-start: -1.75rem|inset-block-end: .75rem/)
})
test('both rows gate indentation, the Review signal moves both and a rebuild is idempotent', () => {
  const family = { group, parent, children: [child] }
  const css = withCaptains('/* test */', env, [family])
  assert.ok(css.includes('fill-rule%3D%22evenodd'))
  assert.ok(css.includes(env + ':' + child))
  assert.ok(css.includes('padding-inline-start: 2.75rem'))
  assert.ok(css.includes('var(--review-base,'))
  assert.ok(css.includes('group:active:' + group))
  assert.ok(!css.includes('group:snoozed:'))
  assert.equal(withCaptains(css, env, [family]), css)
  assert.ok(!withCaptains(css, env, []).includes(child))
  assert.throws(() => familyCSS(env, [{ ...family, children: ['bad"]'] }]))
  assert.ok(
    withCaptains('', env, [
      { group, parent: child, children: [parent] },
    ]).includes(env + ':' + child),
  )
})

test('open counts follow split families and reject malformed counts', () => {
  const third = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'
  const rows = new Map([
    [parent, { group: { id: group } }],
    [child, { status: 'running' }],
    [third, { group: { id: group } }],
  ])
  const links = { [child]: parent, [third]: parent, [parent]: parent }
  assert.equal(sidebarSignals(rows, links).counts[parent], 2)
  rows.get(third).excluded = true
  assert.equal(sidebarSignals(rows, links).counts[parent], 1)
  assert.throws(
    () => withCaptains('base', env, [], { counts: { [parent]: 'bad' } }),
    /Invalid Captain count/,
  )
  assert.throws(
    () => withCaptains('base', env, [], { counts: { bad: 1 } }),
    /Invalid Captain count/,
  )
})

test('only the visible Captain and child opt in to a connecting rail', () => {
  const base = ownerStyles(markOwners(reviewCSS(), reviewCSS()), env, {
    [env + '/owner']: { id: group },
  })
  assert.ok(base.includes('visibility:var(--islands-family-rail,hidden)'))
  assert.ok(base.includes('>span.start-3[aria-hidden="true"]'))
  const css = withCaptains(base, env, [{ group, parent, children: [child] }])
  assert.equal(css.match(/--islands-family-rail: visible;/g).length, 2)
  assert.ok(
    css.includes(
      'li[data-sidebar-section="active"][data-thread-item="' +
        env +
        ':' +
        parent +
        '"] {\n    --islands-family-rail: visible;',
    ),
  )
  assert.ok(
    css.includes(
      child +
        '"]):has([data-sidebar-parent="group:active:' +
        group +
        '"]) {\n    --islands-family-rail: visible;',
    ),
  )
  assert.doesNotMatch(
    withCaptains(css, env, []),
    /--islands-family-rail: visible/,
  )
})
