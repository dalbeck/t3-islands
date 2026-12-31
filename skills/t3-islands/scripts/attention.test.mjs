import test from 'node:test'
import assert from 'node:assert/strict'
import { isSnoozed, threadFor, wakeSnoozed } from './auto-group.mjs'
import { activeInFlight } from './in-flight.mjs'
import { activity } from './repositories.mjs'
import { PINNED_GROUP, buildPinnedLayout } from './pinned.mjs'
import { attentionSignals } from './families.mjs'
import { markOwners, ownerStyles, reviewCSS } from '../../../src/review.mjs'

const id = (n) => 'aaaaaaaa-bbbb-cccc-dddd-' + String(n).padStart(12, '0')
const env = id(1),
  group = { id: id(2) },
  groups = { [env + '/owner']: group }
test('only actionable requests leave Working and none count as unread completions', () => {
  for (const pending of [
    { pendingRuntimeRequest: { kind: 'approval', detail: 'secret' } },
    { pendingRuntimeRequest: { kind: 'user_input' } },
    { pendingSubagentRequest: 'user_input' },
    { pendingSubagentRequest: 'approval' },
    { pendingGuestMessageCount: 1 },
    { pendingBackgroundTasks: [{ needsUserAction: true }] },
  ]) {
    const row = threadFor({
      status: 'completed',
      latestRunCompletedAt: '2026-10-02',
      lastVisitedAt: '2026-10-01',
      ...pending,
    })
    assert.ok(row.attention && row.request && !row.unread)
    assert.ok(!JSON.stringify(row).includes('secret'))
  }
  for (const pending of [
    { status: 'running' },
    { status: 'waiting' },
    { pendingRuntimeRequest: { kind: 'auth_refresh' } },
    { pendingBackgroundTasks: [{ needsUserAction: false }] },
  ])
    assert.equal(threadFor(pending).attention, false)
})

test('Needs Attention promotes managed groups once and skips excluded and manual work', () => {
  const rows = new Map(
    [
      {},
      { group },
      { group },
      { group: { id: id(99) } },
      { pinnedAt: 'now' },
      { snoozedAt: '2026-10-01', snoozedUntil: '2999-01-01' },
      { delegatedFrom: {} },
      { settledOverride: 'settled' },
    ].map((row, i) => [
      id(10 + i),
      threadFor({ id: id(10 + i), pendingSubagentRequest: 'approval', ...row }),
    ]),
  )
  const state = attentionSignals(env, groups, rows)
  assert.deepEqual(state, { groups: [group.id], loose: [id(10), id(15)] })
  const base = markOwners(reviewCSS(), reviewCSS())
  const css = ownerStyles(base, env, groups, {}, [group.id], state)
  assert.match(css, /content:"Needs Attention"/)
  assert.match(css, /order:-5000/)
  assert.match(css, /--review-base:calc\(-3000/)
  assert.match(css, /max-inline-size:var\(--islands-machine-width,0px\)/)
  const reviewing = css.slice(0, css.indexOf('content:"Review"'))
  assert.ok(
    reviewing.includes(
      ':not([data-sidebar-row="group:active:' + group.id + '"])',
    ),
  )
  assert.ok(
    !reviewing.includes(
      '[data-sidebar-parent="group:active:' + group.id + '"]',
    ),
  )
  assert.ok(css.includes('span:last-child::before'))
  rows.clear()
  assert.equal(attentionSignals(env, groups, rows), undefined)
  assert.equal(ownerStyles(css, env, groups), ownerStyles(base, env, groups))
  assert.throws(
    () => ownerStyles(base, env, groups, {}, [], { loose: ['bad'] }),
    /Invalid request ID/,
  )
})

test('a snooze ends when T3 wakes the thread, not when its dates are cleared', () => {
  const now = Date.parse('2026-12-10')
  const snooze = { status: 'waiting', snoozedAt: '2026-12-05', snoozedUntil: '2026-12-20' }
  const before = '2026-12-04', after = '2026-12-06'
  const wait = (needsUserActionAt) => ({
    pendingBackgroundTasks: [{ needsUserAction: true, needsUserActionAt }],
  })
  const ask = (createdAt) => ({ pendingRuntimeRequest: { kind: 'user_input', createdAt } })
  const failed = (latestRunCompletedAt) => ({ status: 'failed', latestRunCompletedAt })
  for (const asleep of [
    {}, ask(before), wait(before), failed(before), failed(null),
    { status: 'completed', latestRunCompletedAt: after },
    { pendingBackgroundTasks: [{ needsUserAction: false }] },
  ]) assert.equal(isSnoozed({ ...snooze, ...asleep }, now), true, JSON.stringify(asleep))
  for (const awake of [
    ask(after), ask(undefined), wait(after), wait(undefined), failed(after),
    { pendingRuntimeRequest: { kind: 'approval', createdAt: before } },
    { pendingGuestMessageCount: 1 },
    { snoozedUntil: '2026-12-09' },
    { snoozedUntil: null },
  ]) assert.equal(isSnoozed({ ...snooze, ...awake }, now), false, JSON.stringify(awake))

  const approval = { pendingRuntimeRequest: { kind: 'approval' } }
  const woken = threadFor({ id: id(20), ...snooze, ...approval }, now)
  assert.ok(activeInFlight(woken) && !woken.excluded && !woken.awake)
  const pin = threadFor({ ...snooze, ...approval, pinnedAt: before }, now)
  assert.equal(pin.pinned, true)
})

test('a snooze timer wakes its row without a T3 event and restarts the Quiet week', () => {
  const now = Date.parse('2026-12-10')
  const until = Date.parse('2026-12-20')
  const sleeping = (extra) => threadFor({
    status: 'completed', createdAt: '2026-11-01', latestRunCompletedAt: '2026-11-02',
    snoozedAt: '2026-12-05', snoozedUntil: '2026-12-20', group, ...extra,
  }, now)
  const rows = new Map([
    [id(20), sleeping({ id: id(20) })],
    [id(21), sleeping({ id: id(21), snoozedUntil: '2027-06-01' })],
    [id(22), threadFor({ id: id(22) }, now)],
  ])
  const row = rows.get(id(20))
  row.namedFamily = true
  assert.equal(wakeSnoozed(rows, until - 1), until)
  assert.ok(row.excluded && !row.groupedActive)
  assert.equal(wakeSnoozed(rows, until), Date.parse('2027-06-01'))
  assert.ok(!row.excluded && row.groupedActive && row.namedFamily)
  assert.ok(!('awake' in row) && !('wakesAt' in row))
  assert.equal(row.activity, until)
  assert.equal(rows.get(id(21)).excluded, true)
  assert.equal(wakeSnoozed(new Map(), until), null)
})

test('Other uses a neutral tint without touching any owner group', () => {
  const other = { id: id(3), name: 'Other' }
  const base = markOwners(reviewCSS(), reviewCSS())
  assert.doesNotMatch(ownerStyles(base, env, groups), /lucide-folder/)
  const css = ownerStyles(base, env, { ...groups, [env + '/other']: other })
  const rule = css.slice(0, css.indexOf('lucide-folder')).split('}').slice(-4).join('}')
  assert.ok(rule.includes('group:active:' + other.id))
  assert.ok(!rule.includes('group:active:' + group.id))
})

test('a blocked completion needs attention until visited, even without visit history', () => {
  const blocked = {
    id: id(10),
    status: 'completed',
    latestRunPermissionDenied: true,
    latestRunCompletedAt: '2026-12-26',
  }
  for (const lastVisitedAt of [null, 'invalid', '2026-12-25']) {
    const row = threadFor({ ...blocked, lastVisitedAt })
    assert.ok(row.attention && !row.unread && activeInFlight(row))
    assert.equal(activity(row, 'inflight'), 'attention')
    const pinned = threadFor({ ...blocked, lastVisitedAt, pinnedAt: '2026-12-24', group: PINNED_GROUP })
    const layout = buildPinnedLayout({ env, threads: new Map([[pinned.id, pinned]]) })
    assert.deepEqual(layout.counts, { attention: 1 })
  }
  for (const lastVisitedAt of ['2026-12-26', '2026-12-27']) {
    const row = threadFor({ ...blocked, lastVisitedAt })
    assert.ok(!row.attention && !row.unread && !activeInFlight(row))
  }
  for (const change of [
    { latestRunPermissionDenied: undefined },
    { latestRunPermissionDenied: false },
    { activeRunId: 'new' },
    { activityRunStatus: 'waiting' },
    { status: 'running' },
    { status: 'failed' },
    { pendingBackgroundTasks: [{ awaited: true }] },
  ]) assert.equal(threadFor({ ...blocked, ...change }).attention, false)
})
