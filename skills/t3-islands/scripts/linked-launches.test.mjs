import test from 'node:test'
import assert from 'node:assert/strict'
import { captainThemeCompiler } from './captains.mjs'
import {
  IN_FLIGHT_GROUP,
  IN_FLIGHT_FOCUS_DWELL_MS,
  buildInFlightLayout,
  inFlightPlan,
} from './in-flight.mjs'
import {
  linkedCaptains,
  linkedLaunches,
  linkedLaunchTracker,
  linkedSignals,
} from './linked-launches.mjs'
import { linkedRows } from './linked.mjs'
import { buildTheme } from '../../../src/build.mjs'
import { markOwners, reviewCSS } from '../../../src/review.mjs'

const theme = markOwners(buildTheme(false).css, reviewCSS())

const env = '11111111-1111-4111-8111-111111111111'
const remote = '22222222-2222-4222-8222-222222222222'
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const launch = (n) => 'mcp:launch:' + String(n).padStart(64, 'a')
const key = (id) => remote + ':' + id
const owner = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'ExampleTeam',
  icon: { kind: 'lucide', name: 'github', color: 'blue' },
}
const groups = { [env + '/github.com/ExampleTeam']: owner }
const thread = (n, over = {}) => ({
  id: uuid(n),
  project: 'p1',
  created: 1000,
  activity: 900_000,
  group: IN_FLIGHT_GROUP,
  status: 'completed',
  run: 'r1',
  ...over,
})
const mapOf = (...rows) => new Map(rows.map((t) => [t.id, t]))
const row = (id, over = {}) => ({
  environmentId: remote,
  threadId: id,
  group: IN_FLIGHT_GROUP.id,
  launchedAt: 500_000,
  ...over,
})
// T3 keeps only the thread ID and link of a launch result.
const item = (captain, id, over = {}) => ({
  type: 'dynamic_tool',
  status: 'completed',
  threadId: captain,
  toolName: 'mcp__t3-code__t3_thread_launch',
  input: { environmentId: remote },
  output: { threadId: id, link: `[Task (one)](t3-thread://v2/${remote}/${id})` },
  ...over,
})
const projection = (captain, ...turnItems) => ({ thread: { id: captain }, turnItems })

test('a launch on another Mac is proved only by the completed call in its Captain', () => {
  const cap = uuid(1)
  const read = (...items) => linkedLaunches(cap, projection(cap, ...items), remote)
  assert.deepEqual(read(item(cap, launch(1))), [key(launch(1))])
  // Codex names the same tool differently.
  assert.deepEqual(
    read(item(cap, launch(1), { toolName: 't3-code.t3_thread_launch' })),
    [key(launch(1))],
  )
  for (const bad of [
    { toolName: 'mcp__t3-code__t3_thread_read' },
    { toolName: 'mcp__other__t3_thread_launch' },
    { status: 'failed' },
    { type: 'assistant_message' },
    { threadId: uuid(9) },
    { input: { environmentId: env } },
    { input: {} },
    { output: { threadId: launch(1) } },
    { output: { threadId: launch(1), link: `[x](t3-thread://v2/${env}/${launch(1)})` } },
    { output: { threadId: 'bad"]', link: `[x](t3-thread://v2/${remote}/bad"])` } },
    { output: null },
  ])
    assert.deepEqual(read(item(cap, launch(1), bad)), [], JSON.stringify(bad))
  assert.deepEqual(linkedLaunches(cap, projection(uuid(2), item(cap, launch(1))), remote), [])
  assert.deepEqual(linkedLaunches(cap, undefined, remote), [])
})

test('the tracker reads only plausible Captains, saves proof and backs off without it', async () => {
  const cap = thread(1)
  const threads = mapOf(
    cap,
    thread(2, { activity: 100_000 }), // idle before the launch
    thread(3, { created: 900_000 }), // created after the launch
    thread(4, { child: true }),
  )
  const parents = {}
  const reads = []
  let changed = 0
  const tracker = linkedLaunchTracker({
    environmentId: remote,
    threads,
    parents,
    lookup: async (id) => {
      reads.push(id)
      return projection(id, item(id, launch(1)))
    },
    changed: () => changed++,
  })
  const rows = [row(launch(1)), row(launch(2)), row(launch(3), { launchedAt: undefined })]
  await tracker.refresh(rows, 1_000_000)
  assert.deepEqual(reads, [cap.id])
  assert.deepEqual(parents, { [key(launch(1))]: cap.id })
  assert.equal(changed, 1)
  // launch(2) has no local Captain. Retry a few times, then stop.
  await tracker.refresh(rows, 1_000_001)
  assert.equal(reads.length, 1)
  for (let now = 2_000_000; now < 9_000_000; now += 1_000_000)
    await tracker.refresh(rows, now)
  assert.equal(reads.length, 3)
  assert.equal(changed, 1)
})

test('a failed read is retried and never saved as an answer', async () => {
  const cap = thread(1, { activity: 0, busy: true })
  const parents = {}
  let offline = true
  const tracker = linkedLaunchTracker({
    environmentId: remote,
    threads: mapOf(cap),
    parents,
    lookup: async (id) => {
      if (offline) throw Error('offline')
      return projection(id, item(id, launch(1)))
    },
    changed() {},
  })
  for (let i = 0; i < 6; i++)
    await tracker.refresh([row(launch(1))], 1_000_000 * (i + 1))
  assert.deepEqual(parents, {})
  offline = false
  await tracker.refresh([row(launch(1))], 9_000_000)
  assert.deepEqual(parents, { [key(launch(1))]: cap.id })
})

test('linked rows record a launch time only for threads an agent launched', async () => {
  const base = {
    projectId: 'p',
    group: { id: IN_FLIGHT_GROUP.id },
    createdAt: '2026-12-22T15:17:29.578Z',
    createdBy: 'agent',
    creationSource: 'mcp',
    parentThreadId: null,
  }
  const list = async (kind) =>
    kind === 'project'
      ? { projects: [], nextCursor: null }
      : {
          threads: [
            { ...base, threadId: launch(1) },
            { ...base, threadId: launch(2), createdBy: 'user' },
            { ...base, threadId: launch(3), parentThreadId: uuid(1) },
          ],
          nextCursor: null,
        }
  const rows = await linkedRows(list, remote, new Set([IN_FLIGHT_GROUP.id]))
  assert.deepEqual(
    rows.map((r) => r.launchedAt),
    [Date.parse(base.createdAt), undefined, undefined],
  )
})

test('a linked child sits under its Captain and other linked rows stay separate', () => {
  const cap = thread(1)
  const other = thread(2)
  const threads = mapOf(cap, other)
  const parents = { [key(launch(5))]: cap.id }
  const rows = [row(launch(4)), row(launch(5))]
  const records = { [cap.id]: { seq: 1 }, [other.id]: { seq: 2 } }
  const layout = buildInFlightLayout(env, threads, rows, [], records, parents)
  assert.deepEqual(
    layout.items.map((i) => i.key),
    [env + ':' + cap.id, key(launch(5)), env + ':' + other.id, key(launch(4))],
  )
  assert.deepEqual(layout.families, [{ parent: cap.id, children: [key(launch(5))] }])

  // Local children come first and share the branch.
  const kid = thread(3)
  threads.set(kid.id, kid)
  const mixed = buildInFlightLayout(
    env, threads, rows,
    [{ group: IN_FLIGHT_GROUP.id, parent: cap.id, children: [kid.id] }],
    records, parents,
  )
  assert.deepEqual(mixed.families, [
    { parent: cap.id, children: [kid.id, key(launch(5))] },
  ])
  // A Captain outside In Flight cannot hold a branch.
  cap.group = owner
  threads.delete(kid.id)
  assert.deepEqual(buildInFlightLayout(env, threads, rows, [], records, parents).families, [])
})

test('private styles draw the shield and branch across Macs and hide unproven linked rails', () => {
  const cap = thread(1)
  const rows = [row(launch(4)), row(launch(5))]
  const layout = buildInFlightLayout(
    env, mapOf(cap), rows, [], { [cap.id]: { seq: 1 } }, { [key(launch(5))]: cap.id },
  )
  const compile = (linkedEnvironments) =>
    captainThemeCompiler(
      env, [],
      { mode: 'inflight', inFlight: layout, inFlightGroup: IN_FLIGHT_GROUP.id, linkedEnvironments },
      { groups, marks: {} },
    )(theme)
  const css = compile([remote])
  const scope = `:is([data-thread-item^="${env}:"],[data-thread-item^="${remote}:"])`
  assert.equal(css.split('content:"Captain"').length, 2)
  // Both the owner block and the Captain block cover linked rows.
  assert.equal(css.split(scope).length, 3)
  assert.equal(css.split('--islands-family-rail:visible').length, 3)
  assert.throws(() => compile(['bad"]']), /Invalid/)
})

test('a Captain in its owner group and its linked child keep inline markers', () => {
  const cap = thread(1, { group: owner })
  const parents = { [key(launch(5))]: cap.id }
  const rows = [row(launch(5)), row(launch(6))]
  const base = { captains: [], children: [] }
  assert.deepEqual(linkedSignals(base, mapOf(cap), rows, parents), {
    captains: [cap.id],
    children: [key(launch(5))],
  })
  // Together in In Flight, the branch replaces them.
  assert.deepEqual(
    linkedSignals(base, mapOf({ ...cap, group: IN_FLIGHT_GROUP }), rows, parents),
    base,
  )
  // A shield already drawn for local children is not repeated.
  assert.deepEqual(
    linkedSignals(base, mapOf(cap), rows, parents, [{ parent: cap.id }]).captains,
    [],
  )
  const css = captainThemeCompiler(
    env, [],
    { ...linkedSignals(base, mapOf(cap), rows, parents), mode: 'inflight' },
    { groups, marks: {} },
  )(theme)
  assert.match(css, /content:"";display:inline-block/)
})

test('a read Captain stays in In Flight until its linked child leaves', () => {
  const cap = thread(1)
  const parents = { [key(launch(5))]: cap.id }
  const held = linkedCaptains([row(launch(5))], parents)
  assert.deepEqual([...held], [cap.id])
  assert.equal(linkedCaptains([row(launch(5), { group: owner.id })], parents).size, 0)
  const ledger = { inFlightSeq: 1 }
  const records = { [cap.id]: { group: owner, placed: true, seq: 1, run: 'r1' } }
  const inFlightDwell = new Map()
  const plan = (now, heldCaptains) =>
    inFlightPlan({
      env, groups, threads: mapOf(cap), projects: new Map(), parents: {},
      records, ledger, inFlightDwell, visitTime: new Map([[cap.id, 1]]),
      mode: 'inflight', now, heldCaptains,
    })
  plan(1000, held)
  const later = plan(1000 + 2 * IN_FLIGHT_FOCUS_DWELL_MS, held)
  assert.deepEqual([later.moves, later.dwellingIds], [[], []])
  // Its own dwell starts once the child leaves.
  assert.deepEqual(plan(2_000_000, new Set()).dwellingIds, [cap.id])
  assert.equal(plan(2_000_000 + IN_FLIGHT_FOCUS_DWELL_MS, new Set()).moves.length, 1)
})
