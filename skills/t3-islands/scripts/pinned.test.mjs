import test from 'node:test'
import assert from 'node:assert/strict'
import { select, threadFor } from './auto-group.mjs'
import { captainThemeCompiler } from './captains.mjs'
import { sidebarSignals } from './families.mjs'
import { IN_FLIGHT_GROUP, buildInFlightLayout, inFlightPlan } from './in-flight.mjs'
import { linkedSignals } from './linked-launches.mjs'
import { linkedRows } from './linked.mjs'
import { PINNED_GROUP, buildPinnedLayout, lendRows, pinnedPlan } from './pinned.mjs'
import { recordEchoOnExit, reconcileAwaitingEcho } from './working.mjs'
import { buildTheme } from '../../../src/build.mjs'
import { markOwners, reviewCSS } from '../../../src/review.mjs'

const env = '11111111-1111-4111-8111-111111111111'
const remote = '22222222-2222-4222-8222-222222222222'
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const launch = (n) => 'mcp:launch:' + String(n).padStart(64, 'a')
const lucide = (name) => ({ kind: 'lucide', name, color: 'gray' })
const owner = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'ExampleTeam',
  icon: lucide('github'),
}
const custom = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  name: 'My group',
  icon: lucide('star'),
}
const quietGroup = {
  id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  name: 'Quiet',
  icon: lucide('moon'),
}
const launched = { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Lead' }
const groups = { [env + '/github.com/ExampleTeam']: owner }
const projects = new Map([
  ['p1', { id: 'p1', host: 'github.com', owner: 'ExampleTeam', repository: 'one' }],
])
const thread = (n, over = {}) => ({
  id: uuid(n),
  project: 'p1',
  created: 1000 + n,
  group: owner,
  status: 'completed',
  run: 'r1',
  ...over,
})
const pin = (n, over = {}) =>
  thread(n, { pinned: true, excluded: true, ...over })
const mapOf = (...rows) => new Map(rows.map((t) => [t.id, t]))

// Apply each move as T3 would, and confirm it as watch.mjs does.
function harness(threads, over = {}) {
  const state = {
    env,
    threads,
    groups,
    projects,
    parents: {},
    records: {},
    inFlight: {},
    quiet: { records: {}, group: quietGroup },
    working: {},
    handled: new Set(),
    since: Infinity,
    awaitingEcho: new Map(),
    ...over,
  }
  const step = (extra = {}) => {
    const { moves } = pinnedPlan({ ...state, ...extra })
    for (const m of moves) {
      const t = threads.get(m.id)
      assert.deepEqual(m.before, t.group ?? null)
      threads.set(m.id, { ...t, group: m.after })
      recordEchoOnExit(state.awaitingEcho, threads, m.id, {
        ledger: state.records,
        kind: 'pinned',
        enter: m.enter,
        before: m.before,
        expected: m.after,
      })
    }
    return moves
  }
  const set = (id, over) => threads.set(id, { ...threads.get(id), ...over })
  const at = (id) => threads.get(id).group?.name ?? null
  return { state, step, set, at }
}

test('a pin moves with its open children and returns them when it ends', () => {
  const [cap, kid, idle, other, deep] = [1, 2, 3, 4, 5].map(uuid)
  const h = harness(
    mapOf(pin(1), thread(2, { group: IN_FLIGHT_GROUP }), thread(3), thread(4), thread(5)),
    {
      parents: { [kid]: cap, [idle]: cap, [deep]: kid },
      inFlight: { [kid]: { group: owner, placed: true } },
    },
  )
  assert.equal(h.step().length, 3)
  assert.deepEqual([cap, kid, idle, other, deep].map(h.at), [
    'Pinned', 'Pinned', 'Pinned', 'ExampleTeam', 'ExampleTeam',
  ])
  // In Flight hands the thread over, along with the group it came from.
  assert.deepEqual(h.state.inFlight, {})
  assert.deepEqual(h.state.records[kid], { group: owner, placed: true })
  assert.deepEqual(h.step(), [])

  // A settled child leaves alone. A snoozed one does too.
  h.set(idle, { closed: true, settled: true, excluded: true })
  assert.deepEqual(h.step().map((m) => m.id), [idle])
  assert.equal(h.at(idle), 'ExampleTeam')

  h.set(cap, { pinned: false, excluded: false })
  assert.equal(h.step().length, 2)
  assert.deepEqual([cap, kid].map(h.at), ['ExampleTeam', 'ExampleTeam'])
  assert.deepEqual(h.state.records, {})
  assert.deepEqual(h.step(), [])
})

test('a pin returns to the group it had: custom, Quiet or none', () => {
  const [a, b, c] = [1, 2, 3].map(uuid)
  const h = harness(
    mapOf(pin(1, { group: custom }), pin(2, { group: quietGroup }), pin(3, { group: null })),
  )
  h.state.quiet.records[b] = { group: owner, placed: true }
  assert.equal(h.step().length, 3)
  assert.deepEqual(h.state.quiet.records, {})
  for (const id of [a, b, c]) h.set(id, { pinned: false, excluded: false })
  h.step()
  assert.deepEqual([a, b, c].map(h.at), ['My group', 'ExampleTeam', null])
})

test('a manual move sticks until the pin ends', () => {
  const [cap, kid] = [1, 2].map(uuid)
  const h = harness(mapOf(pin(1), thread(2)), { parents: { [kid]: cap } })
  h.step()
  h.set(kid, { group: custom })
  assert.deepEqual(h.step(), [])
  assert.deepEqual(h.state.records[kid], { skip: true })
  assert.deepEqual(h.step(), [])
  h.set(cap, { pinned: false })
  h.step()
  assert.equal(h.at(kid), 'My group')
  assert.deepEqual(h.state.records, {})
  h.set(cap, { pinned: true })
  h.step()
  // A child in a group the user made is left there. Its Captain is not.
  assert.deepEqual([cap, kid].map(h.at), ['Pinned', 'My group'])
  // Moving the Captain out releases the children it brought.
  h.set(kid, { group: owner })
  h.step()
  assert.equal(h.at(kid), 'Pinned')
  h.set(cap, { group: custom })
  h.step()
  assert.deepEqual([cap, kid].map(h.at), ['My group', 'ExampleTeam'])
})

test('a pinned Captain comes back from the group T3 makes for a launch', () => {
  const [cap, kid] = [1, 2].map(uuid)
  const h = harness(mapOf(pin(1)), { parents: { [kid]: cap } })
  h.step()
  h.set(cap, { group: launched })
  h.state.threads.set(kid, thread(2, { group: launched }))
  h.step()
  assert.deepEqual([cap, kid].map(h.at), ['Pinned', 'Pinned'])
  assert.deepEqual(h.state.records[cap], { group: owner, placed: true })
})

test('an interrupted move finishes or is undone after a restart', () => {
  const id = uuid(1)
  const saved = () => ({ [id]: { group: owner, placed: false } })
  const again = harness(mapOf(pin(1, { group: IN_FLIGHT_GROUP })), { records: saved() })
  again.step()
  assert.deepEqual(again.state.records[id], { group: owner, placed: true })
  const undone = harness(mapOf(thread(1, { group: IN_FLIGHT_GROUP })), { records: saved() })
  undone.step()
  assert.equal(undone.at(id), 'ExampleTeam')
  const never = harness(mapOf(thread(1)), { records: saved() })
  assert.deepEqual(never.step(), [])
  assert.deepEqual(never.state.records, {})
})

test('drain returns every thread and waits for confirmation', () => {
  const [cap, kid] = [1, 2].map(uuid)
  const h = harness(mapOf(pin(1), thread(2)), { parents: { [kid]: cap } })
  h.step()
  h.step({ drain: true })
  assert.deepEqual([cap, kid].map(h.at), ['ExampleTeam', 'ExampleTeam'])
  assert.deepEqual(h.state.records, {})
  // A confirmed move that is not visible yet is not repeated.
  const threads = mapOf(pin(1))
  const awaitingEcho = new Map()
  const records = {}
  const args = { env, threads, groups, projects, records, awaitingEcho }
  const [move] = pinnedPlan(args).moves
  recordEchoOnExit(awaitingEcho, threads, cap, {
    ledger: records, kind: 'pinned', enter: true, before: owner, expected: move.after,
  })
  assert.deepEqual(pinnedPlan(args).moves, [])
  threads.set(cap, pin(1, { group: PINNED_GROUP }))
  reconcileAwaitingEcho(awaitingEcho, threads)
  assert.equal(records[cap].placed, true)
})

test('Pinned leaves a renamed group, a linked Mac\'s thread and subagents alone', () => {
  const renamed = { ...PINNED_GROUP, name: 'Mine' }
  assert.deepEqual(harness(mapOf(pin(1), thread(2, { group: renamed }))).step(), [])
  assert.deepEqual(harness(mapOf(thread(1, { group: PINNED_GROUP }))).step(), [])
  assert.deepEqual(harness(mapOf(pin(1, { child: true }))).step(), [])
})

test('no other planner moves a thread that Pinned holds', () => {
  const [cap, kid] = [1, 2].map(uuid)
  const h = harness(mapOf(pin(1), thread(2)), { parents: { [kid]: cap } })
  h.step()
  h.set(kid, { status: 'running', busy: true, run: 'r2' })
  const { reserved } = pinnedPlan(h.state)
  assert.deepEqual([...reserved].sort(), [cap, kid])
  const plan = inFlightPlan({
    ...h.state, records: {}, mode: 'inflight', reservedIds: reserved,
  })
  assert.deepEqual(plan.moves, [])
  assert.deepEqual(
    select({ ...h.state, since: 0, reservedIds: reserved, pinnedId: PINNED_GROUP.id }),
    [],
  )
  assert.equal(h.state.handled.size, 0)
})

test('the shell row records a visible pin and its order only', () => {
  const base = { id: uuid(1), status: 'completed', pinnedAt: '2026-01-01T00:00:00Z', pinOrderKey: 'n' }
  const row = threadFor(base)
  assert.deepEqual([row.pinned, row.pinOrder, row.excluded], [true, 'n', true])
  assert.equal(threadFor({ ...base, settledOverride: 'settled' }).pinned, undefined)
  assert.equal(threadFor({ ...base, snoozedUntil: '2027-01-01T00:00:00Z' }).pinned, undefined)
  assert.equal(threadFor({ ...base, pinnedAt: null }).pinned, undefined)
})

const inPinned = { group: PINNED_GROUP }
const guest = (n, over = {}) => ({
  environmentId: remote,
  threadId: launch(n),
  group: PINNED_GROUP.id,
  label: 'two',
  launchedAt: 1002.5,
  ...over,
})

test('the layout keeps pin order, launch order and linked children', () => {
  const [a, b, k1, k2] = [1, 2, 3, 4].map(uuid)
  const key = remote + ':' + launch(1)
  const layout = buildPinnedLayout({
    env,
    projects,
    threads: mapOf(
      pin(1, { ...inPinned, pinOrder: 'n', busy: true }),
      pin(2, { ...inPinned, pinOrder: 'Z' }),
      thread(4, { ...inPinned, created: 1009, unread: true }),
      thread(3, { ...inPinned, created: 1001, attention: true }),
      thread(5),
    ),
    parents: { [k1]: a, [k2]: a },
    linked: [guest(1), guest(2), guest(3, { group: IN_FLIGHT_GROUP.id })],
    linkedParents: { [key]: a },
  })
  assert.deepEqual(layout.families, [{ parent: a, children: [k1, key, k2] }])
  assert.deepEqual(
    layout.items.map((i) => i.key),
    [env + ':' + b, env + ':' + a, env + ':' + k1, key, env + ':' + k2, remote + ':' + launch(2)],
  )
  assert.deepEqual(layout.counts, { running: 1, attention: 1, unread: 1 })
  assert.equal(buildPinnedLayout({ env, threads: mapOf(thread(1)) }), undefined)
})

test('a pinned Captain and a child elsewhere keep their inline markers', () => {
  const [cap, kid] = [1, 2].map(uuid)
  const apart = mapOf(pin(1, inPinned), thread(2))
  const signals = sidebarSignals(apart, { [kid]: cap }, 'inflight')
  assert.deepEqual([signals.captains, signals.children], [[cap], [kid]])
  // Bands mode is unchanged.
  assert.deepEqual(sidebarSignals(apart, { [kid]: cap }).captains, [])
  const key = remote + ':' + launch(1)
  const linked = (group) =>
    linkedSignals({ captains: [], children: [] }, apart, [guest(1, { group })], { [key]: cap })
  assert.deepEqual(linked(IN_FLIGHT_GROUP.id), { captains: [cap], children: [key] })
  assert.deepEqual(linked(PINNED_GROUP.id), { captains: [], children: [] })
})

test('linked rows in Pinned are kept without a repository', async () => {
  const list = async (kind) =>
    kind === 'thread'
      ? {
          threads: [{ threadId: launch(1), projectId: 'x', group: PINNED_GROUP, pinned: true }],
          nextCursor: null,
        }
      : { projects: [], nextCursor: null }
  assert.deepEqual(await linkedRows(list, remote, new Set([PINNED_GROUP.id])), [
    { environmentId: remote, threadId: launch(1), group: PINNED_GROUP.id },
  ])
})

test('the styles target the pinned section, above In Flight', () => {
  const [cap, kid] = [1, 2].map(uuid)
  const threads = mapOf(pin(1, { ...inPinned, busy: true }), thread(2, inPinned))
  const pinned = buildPinnedLayout({ env, threads, projects, parents: { [kid]: cap } })
  const base = markOwners(buildTheme(false).css, reviewCSS())
  const compile = (sidebar) =>
    captainThemeCompiler(env, [], { mode: 'inflight', ...sidebar }, { groups, marks: {} })(base)
  const css = compile({ pinned, inFlightGroup: IN_FLIGHT_GROUP.id })
  const id = PINNED_GROUP.id
  assert.ok(css.length < 100000)
  assert.ok(css.includes(`group:pinned:${id}`))
  assert.ok(!css.includes(`group:active:${id}`))
  assert.match(css, /order:calc\(var\(--islands-inflight-base,-5000\) - 2000\)/)
  assert.ok(css.includes('--owner-count:"◌ 1"'))
  assert.ok(css.includes('--captain-mask'))
  assert.ok(!compile({}).includes('group:pinned:'))
  // Compiling again replaces the block.
  const again = captainThemeCompiler(
    env, [], { mode: 'inflight', pinned, inFlightGroup: IN_FLIGHT_GROUP.id }, { groups, marks: {} },
  )
  assert.equal(again(css), css)
})

test('a linked pin that can\'t move keeps In Flight styled in the pinned section', async () => {
  const list = async (kind) =>
    kind === 'thread'
      ? {
          threads: [IN_FLIGHT_GROUP, owner].map((group, i) => ({
            threadId: launch(i + 1), projectId: 'x', group, pinned: true,
          })),
          nextCursor: null,
        }
      : { projects: [], nextCursor: null }
  const rows = await linkedRows(list, remote, new Set([IN_FLIGHT_GROUP.id, owner.id]))
  assert.deepEqual(rows, [
    { environmentId: remote, threadId: launch(1), group: IN_FLIGHT_GROUP.id, pinned: true },
  ])
  const id = IN_FLIGHT_GROUP.id
  const threads = mapOf(thread(1, { group: IN_FLIGHT_GROUP }))
  const base = markOwners(buildTheme(false).css, reviewCSS())
  const compile = (linked) => {
    const inFlight = buildInFlightLayout(env, threads, linked)
    return captainThemeCompiler(
      env, [], { mode: 'inflight', inFlight, inFlightGroup: id }, { groups, marks: {} },
    )(base)
  }
  const css = compile(rows)
  // T3 can take a while to report a pin or its end, so style both sections.
  assert.ok(css.includes(`group:active:${id}`))
  assert.ok(css.includes(`group:pinned:${id}`))
  assert.ok(!css.includes('- 2000'))
  assert.ok(css.length < 100000)
  assert.ok(!compile([{ ...rows[0], pinned: undefined }]).includes('group:pinned:'))
})

// Browsers drop a rule that has :has() inside :has().
function nestedHas(css) {
  const stack = []
  for (const [token] of css.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/:has\(|\(|\)/g)) {
    if (token === ')') stack.pop()
    else if (token === ':has(' && stack.includes(token)) return true
    else stack.push(token)
  }
  return false
}

test('active linked children are drawn on the shelf below their pinned Captain', () => {
  const [cap, kid] = [1, 2].map(uuid)
  const key = (n) => remote + ':' + launch(n)
  const linked = [1, 2, 3].map((n) => ({
    environmentId: remote, threadId: launch(n), group: n === 3 ? owner.id : IN_FLIGHT_GROUP.id, launchedAt: 9 - n,
  }))
  const linkedParents = { [key(1)]: cap, [key(2)]: cap, [key(3)]: cap }
  const input = { env, projects, linked, linkedParents }
  const threads = mapOf(pin(1, inPinned), thread(2, inPinned))
  const pinned = buildPinnedLayout({ ...input, threads, parents: { [kid]: cap } })
  assert.deepEqual(pinned.lent, [
    { parent: cap, items: [{ key: key(2), slot: 2 }, { key: key(1), slot: 3 }] },
  ])
  assert.deepEqual(pinned.items, [
    { key: env + ':' + cap, slot: 1 },
    { key: env + ':' + kid, slot: 4, last: true },
  ])
  // Without a pin, or outside In Flight, nothing is lent.
  assert.equal(
    buildPinnedLayout({ ...input, threads: mapOf(pin(4, inPinned)) }).lent, undefined,
  )
  const other = env + ':' + uuid(8)
  const flight = { id: IN_FLIGHT_GROUP.id, families: [], items: [
    { key: other, slot: 1 }, { key: key(1), slot: 2 }, { key: key(2), slot: 3, last: true },
  ] }
  const inFlight = lendRows(flight, pinned)
  assert.deepEqual(inFlight.items, [
    { key: key(1), slot: 1 }, { key: key(2), slot: 2 }, { key: other, slot: 3, last: true },
  ])
  assert.equal(lendRows(flight, { ...pinned, lent: undefined }), flight)

  const base = markOwners(buildTheme(false).css, reviewCSS())
  const alone = buildPinnedLayout({ ...input, threads: mapOf(pin(1, inPinned)) })
  for (const shelf of [pinned, alone]) {
    const css = captainThemeCompiler(
      env, [],
      { mode: 'inflight', pinned: shelf, inFlight, inFlightGroup: IN_FLIGHT_GROUP.id, linkedEnvironments: [remote] },
      { groups, marks: {} },
    )(base)
    assert.ok(css.length < 100000)
    assert.ok(css.includes('--inflight-slot:calc(2 - 2000)'))
    assert.ok(!nestedHas(css))
    assert.ok(css.includes('--captain-mask'))
    // Each header counts the rows it shows.
    assert.ok(css.includes(`content:"${shelf.items.length + 2}"`))
    assert.ok(css.includes('content:"1"'))
  }
})
