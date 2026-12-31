import test from 'node:test'
import assert from 'node:assert/strict'
import { threadFor } from './auto-group.mjs'
import { quietCSS, quietChanges } from './quiet.mjs'
import { workingChanges, workingCommand } from './working.mjs'
import { withCaptains } from './captains.mjs'
import { repositories } from './repositories.mjs'

const id = (n) => 'aaaaaaaa-bbbb-cccc-dddd-' + String(n).padStart(12, '0')
const env = id(1),
  owner = {
    id: id(2),
    name: 'Test',
    icon: { kind: 'lucide', name: 'github', color: 'gray' },
  }
const groups = { [env + '/test']: owner }
const now = Date.parse('2026-12-18T12:00:00Z')
const old = new Date(now - 7 * 86400000).toISOString(),
  recent = new Date(now - 400).toISOString()
const row = (n, edit = {}) =>
  threadFor({
    id: id(n),
    group: owner,
    status: 'completed',
    createdAt: old,
    latestRunCompletedAt: old,
    lastVisitedAt: old,
    projectId: 'app',
    ...edit,
  })
function scenario(...rows) {
  const threads = new Map(rows.map((t) => [t.id, t]))
  const options = {
    env,
    threads,
    groups,
    now,
    parents: {},
    working: {},
    quiet: { records: {} },
  }
  const run = (edit = {}) => quietChanges({ ...options, ...edit })
  const apply = (changes) => {
    for (const m of changes) {
      const t = threads.get(m.id)
      assert.deepEqual(t.group, m.before)
      t.group = m.after
      if (m.enter) options.quiet.records[m.id].placed = true
      else delete options.quiet.records[m.id]
    }
  }
  return { threads, options, run, apply }
}
test('exactly seven days qualifies, metadata does not wake, visits and new work do', () => {
  const { run, options, apply, threads } = scenario(
    row(3, { updatedAt: recent }),
    row(4, { group: null }),
  )
  const enter = run()
  assert.equal(enter.length, 2)
  assert.equal(enter[0].after.name, 'Quiet')
  assert.deepEqual(enter[0].after, enter[1].after)
  assert.equal(workingCommand(enter[0], '1').expectedGroup, owner)
  assert.deepEqual(options.quiet.records[id(3)].group, owner)
  apply(enter)
  assert.deepEqual(run(), [])
  options.quiet = structuredClone(options.quiet)
  threads.set(
    id(3),
    row(3, { group: options.quiet.group, lastVisitedAt: recent }),
  )
  threads.set(
    id(4),
    row(4, { group: options.quiet.group, latestUserMessageAt: recent }),
  )
  const wake = run()
  assert.deepEqual(
    wake.map((m) => m.after),
    [owner, null],
  )
  apply(wake)
  assert.deepEqual(run(), [])
  assert.deepEqual(options.quiet.records, {})
})
test('protect current work, unread requests, excluded rows, private groups and incomplete timestamps', () => {
  const edits = [
    { createdAt: null },
    { latestRunCompletedAt: null },
    { latestRunCompletedAt: 'invalid' },
    { latestRunStartedAt: recent },
    { latestRunRequestedAt: recent },
    { latestUserAuthoredMessageAt: recent },
    { unsettledAt: recent },
    { lastVisitedAt: '2026-01-01' },
    { status: 'running' },
    { status: 'waiting' },
    { status: 'starting' },
    { status: 'unknown' },
    { activeRunId: 'r' },
    { pendingRuntimeRequest: { kind: 'user_input' } },
    { pendingSubagentRequest: 'approval' },
    { pendingGuestMessageCount: 1 },
    { runningSubagentCount: 1 },
    { pendingBackgroundTasks: [{}] },
    { pinnedAt: old },
    { snoozedAt: old, snoozedUntil: '2999-01-01' },
    { settledAt: old },
    { archivedAt: old },
    { delegatedFrom: {} },
    { group: { ...owner, id: id(55) } },
  ]
  assert.deepEqual(scenario(...edits.map((e, i) => row(10 + i, e))).run(), [])
  assert.deepEqual(
    scenario(row(3), row(4, { group: { ...owner, name: 'renamed' } })).run(),
    [],
  )
  assert.deepEqual(
    scenario(
      row(3),
      row(4, { group: { ...owner, id: id(8), name: 'Quiet' } }),
    ).run(),
    [],
  )
  assert.deepEqual(scenario(row(3)).run({ pendingLinks: true }), [])
})
test('an active descendant keeps every generation and sibling together, and wakes a sleeping family', () => {
  const { run, options, apply, threads } = scenario(
    row(3),
    row(4),
    row(5),
    row(6, { status: 'running' }),
  )
  options.parents = { [id(4)]: id(3), [id(5)]: id(3), [id(6)]: id(4) }
  assert.deepEqual(run(), [])
  threads.set(id(6), row(6, { settledAt: old }))
  const moves = run()
  assert.equal(moves.length, 3)
  apply(moves)
  threads.set(id(6), row(6, { status: 'running' }))
  assert.equal(run().length, 3)
})
test('manual changes stick until fresh activity, including after restart', () => {
  const { run, options, apply, threads } = scenario(row(3), row(4))
  apply(run())
  threads.get(id(3)).group = null
  threads.get(id(4)).group = owner
  options.quiet = structuredClone(options.quiet)
  assert.deepEqual(run(), [])
  assert.deepEqual(run(), [])
  threads.set(id(3), row(3, { lastVisitedAt: recent }))
  assert.deepEqual(run(), [])
  assert.equal(run({ now: now + 7 * 86400000 }).length, 1)
})
test('a pending write can recover on either side of the guarded change, and drain restores memberships', () => {
  const { run, options, threads } = scenario(row(3))
  const [move] = run()
  options.quiet = structuredClone(options.quiet)
  assert.deepEqual(run(), [move])
  threads.get(id(3)).group = move.after
  assert.deepEqual(run(), [])
  assert.equal(run({ drain: true })[0].after.name, 'Test')
})
test('resuming from Quiet hands off to Working and restores the owner on completion', () => {
  const { run, options, apply, threads } = scenario(row(3))
  apply(run())
  threads.set(
    id(3),
    row(3, {
      group: options.quiet.group,
      status: 'running',
      latestRunStartedAt: recent,
    }),
  )
  const working = () => workingChanges(env, threads, groups, options.working)
  assert.deepEqual(working(), [])
  apply(run())
  const [release] = working()
  assert.deepEqual(release.before, owner)
  threads.set(id(3), row(3, { group: null, latestRunCompletedAt: recent }))
  assert.deepEqual(run(), [])
  assert.equal(working()[0].after, owner)
})
test('Quiet stays above Snoozed and Settled, retaining repository headings and native controls', () => {
  const { run, options, apply, threads } = scenario(row(3), row(4))
  apply(run())
  const group = options.quiet.group
  const repos = repositories(
    env,
    { ...groups, [env + '/quiet']: group },
    threads,
    new Map([['app', { repository: 'site' }]]),
    [],
  )
  const css = withCaptains('base', env, [], { quiet: group.id, repos })
  assert.ok(css.includes('group:active:' + group.id))
  assert.ok(css.includes('order: 10000 !important'))
  assert.ok(css.includes('order: 20000 !important'))
  assert.ok(css.includes('shelf:snoozed'))
  assert.ok(css.includes('sidebar-settled-header'))
  assert.ok(css.includes('--repo-heading: "site"'))
  assert.ok(css.includes('--repo-count: " · 2"'))
  assert.equal(withCaptains(css, env, [], {}), 'base\n')
  assert.throws(() => quietCSS('bad'), /Invalid Quiet/)
})

test('linking preserves older assignments for a week, then reuses the shared Quiet group', () => {
  const { run, options, apply } = scenario(row(3))
  const shared = {
    id: id(4),
    name: 'Quiet',
    icon: { kind: 'lucide', name: 'moon', color: 'gray' },
  }
  options.quiet.group = shared
  options.installedAt = now
  assert.deepEqual(run(), [])
  const later = now + 7 * 86400000
  assert.deepEqual(run({ now: later - 1 }), [])
  const moves = run({ now: later })
  assert.deepEqual(
    moves.map((m) => m.after),
    [shared],
  )
  apply(moves)
  assert.deepEqual(
    run({ now: later, drain: true }).map((m) => m.after),
    [owner],
  )
})
