import test from 'node:test'
import assert from 'node:assert/strict'
import { threadFor } from './auto-group.mjs'
import { assignedWorkers, captainBoard, nativeSignals, sidebarSignals, visibleFamilies } from './families.mjs'
import { withCaptains } from './captains.mjs'
import { IN_FLIGHT_GROUP, inFlightPlan } from './in-flight.mjs'
import { linkedRows } from './linked.mjs'

const id = n => 'aaaaaaaa-bbbb-cccc-dddd-' + String(n).padStart(12, '0')
const env = id(1), remote = id(2), parent = id(3), child = id(4)
const captain = threadFor({ id: parent, captain: { status: 'private' }, group: IN_FLIGHT_GROUP })
const worker = threadFor({
  id: child, group: IN_FLIGHT_GROUP,
  lineage: { relationshipToParent: 'subagent', parentThreadId: parent },
})
const pair = () => new Map([[parent, captain], [child, worker]])

test('native role is independent of launches and clears when the role ends', () => {
  const threads = pair()
  const signals = { ...sidebarSignals(threads, {}), progress: {} }
  nativeSignals(env, threads, [], signals)
  assert.deepEqual(signals.native, [parent])
  assert.equal(signals.counts[parent], 1)
  assert.equal(captain.background, true)
  const css = withCaptains('base', env, [], signals)
  assert.ok(css.includes(env + ':' + parent))
  assert.ok(!css.includes('private') && !css.includes(child))
  threads.set(parent, threadFor({ id: parent }))
  nativeSignals(env, threads, [], signals)
  assert.equal(signals.native, undefined)
  assert.equal(assignedWorkers(threads).size, 0)
})

test('native assignment suppresses an earlier launch rail and freezes saved membership until undo', () => {
  const threads = pair()
  const parents = { [child]: parent }
  assert.deepEqual(visibleFamilies(threads, parents), [])
  const records = { [child]: { group: null, placed: true } }
  const before = structuredClone(records)
  const plan = inFlightPlan({
    env, groups: {}, projects: new Map(), threads, records, parents,
    reservedIds: assignedWorkers(threads), mode: 'inflight',
  })
  assert.ok(!plan.moves.some(m => m.id === child))
  assert.deepEqual(records[child], before[child])
  threads.set(child, threadFor({ id: child, group: IN_FLIGHT_GROUP }))
  assert.equal(assignedWorkers(threads).size, 0)
  assert.deepEqual(visibleFamilies(threads, parents)[0].children, [child])
})

test('linked claims survive missing groups without persisting titles or claim tokens', async () => {
  const delegatedFrom = { environmentId: env, threadId: parent, claimId: 'secret', title: 'private' }
  const claimed = threadFor({ id: child, delegatedFrom })
  assert.ok(assignedWorkers(new Map([[child, claimed]])).has(child))
  const linked = await linkedRows(async (kind, args) => {
    assert.equal(kind, 'thread')
    assert.equal(args.excludeLocalSubagents, true)
    return { threads: [{ threadId: child, delegatedFrom, status: 'running', title: 'private' }], nextCursor: null }
  }, remote, new Set())
  assert.deepEqual(linked, [{
    environmentId: remote, threadId: child, captainEnv: env, captainId: parent, status: 'running',
  }])
  const signals = { counts: {}, progress: { [parent]: { done: 1, total: 1 } } }
  linked.push({ ...linked[0], captainEnv: id(8) })
  nativeSignals(env, pair(), linked, signals)
  assert.equal(signals.counts[parent], 2)
  assert.deepEqual(signals.progress, {})
  const rows = [{ id: parent, children: [{ id: child }] }]
  captainBoard(env, rows, { env, sidebar: signals }, linked)
  assert.equal(rows[0].children.length, 2)
  assert.equal(rows[0].children[1].id, remote + ':' + child)
  assert.ok(rows[0].children[1].link.includes(remote + '/' + child))
})

test('a different machine’s claim cannot attach to a local captain with the same ID', async () => {
  const rows = await linkedRows(async () => ({
    threads: [{
      threadId: child,
      delegatedFrom: { threadId: parent, environmentId: id(7), claimId: 'token' },
    }],
    nextCursor: null,
  }), remote, new Set(), env)
  assert.deepEqual(rows, [])
})

test('ending a claim removes the worker from the reserved set', () => {
  const delegatedFrom = { environmentId: remote, threadId: parent }
  const threads = new Map([[child, threadFor({ id: child, delegatedFrom })]])
  assert.equal(assignedWorkers(threads).size, 0)
  assert.equal(threads.get(child).child, true)
})
