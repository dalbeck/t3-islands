import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completionState, completionTracker } from './completion.mjs'
import { threadFor } from './auto-group.mjs'

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const parent = id(1)
const child = id(2)
const settledAt = '2026-12-18T00:00:00Z'
const launch = {
  id: child,
  createdBy: 'agent',
  creationSource: 'mcp',
  settledAt: null,
  settledOverride: null,
  status: 'completed',
}
const done = { ...launch, settledAt, settledOverride: 'settled' }
const reopened = {
  ...launch,
  unsettledAt: settledAt,
  settledOverride: 'active',
}

function setup(parents = { [child]: parent }) {
  const threads = new Map([[parent, {}]])
  const tracker = completionTracker(threads, parents)
  const requests = []
  function remember(t) {
    tracker.invalidate(t.id)
    threads.set(t.id, { ...threadFor(t), completion: completionState(t) })
  }
  function refresh(now = 0) {
    tracker.refresh((tag, payload) => requests.push({ tag, payload }), now)
  }
  function reply(requestId, thread, now = 0) {
    return tracker.receive(
      {
        _tag: 'Exit',
        requestId,
        exit: thread
          ? { _tag: 'Success', value: { thread } }
          : { _tag: 'Failure' },
      },
      now,
    )
  }
  return { ...tracker, requests, refresh, remember, reply, threads }
}

test('only settlement finishes a direct launch, even after reopening', () => {
  const s = setup()
  for (const t of [launch, done, reopened, { ...launch, settledAt }]) {
    s.remember(t)
    assert.deepEqual(s.progress(), {
      [parent]: { done: Number(!!t.settledAt), total: 1 },
    })
    s.refresh()
  }
  assert.deepEqual(s.requests, [])
  assert.equal(completionState({ ...done, unsettledAt: settledAt }), 'done')
  assert.equal(completionState({ ...reopened, settledAt }), 'open')
})

test('restart reads only the known missing child, never its history', () => {
  const links = { [child]: parent, [id(3)]: parent, [id(4)]: child }
  for (const state of [done, reopened]) {
    const s = setup(links)
    s.remember({ ...launch, id: id(3) })
    s.refresh()
    assert.deepEqual(s.requests, [
      {
        tag: 'orchestration.getThreadProjection',
        payload: { threadId: child, fields: [] },
      },
    ])
    assert.deepEqual(s.progress(), { [parent]: { done: 0, total: 1 } })
    assert.ok(s.reply(1, state))
    assert.deepEqual(s.progress(), {
      [parent]: { done: Number(state === done), total: 2 },
    })
    s.refresh()
    assert.equal(s.requests.length, 1)
    s.remember(reopened)
    assert.deepEqual(s.progress(), { [parent]: { done: 0, total: 2 } })
    s.remember({ ...done, id: id(4) })
    assert.deepEqual(s.progress()[child], { done: 1, total: 1 })
    assert.equal(s.progress()[parent].total, 2)
  }
})

test('unknown, deleted, delegated and unrelated records never contribute', () => {
  for (const edit of [
    { id: id(9) },
    { archivedAt: settledAt },
    { deletedAt: settledAt },
    { lineage: { relationshipToParent: 'subagent' } },
    { delegatedFrom: {} },
    { createdBy: 'user' },
    { settledAt: undefined, settledOverride: undefined },
    { settledAt: 'invalid', settledOverride: null },
  ]) {
    const s = setup()
    s.refresh()
    s.reply(1, { ...done, ...edit })
    assert.deepEqual(s.progress(), {})
  }
  const s = setup({ bad: parent, [parent]: parent, [child]: null })
  s.refresh()
  assert.equal(s.requests.length, 0)
  assert.deepEqual(s.progress(), {})
})

test('newer live events win over pending reads and closing a parent hides progress', () => {
  const s = setup()
  s.refresh()
  s.remember(reopened)
  assert.ok(s.reply(1, done))
  assert.deepEqual(s.progress(), { [parent]: { done: 0, total: 1 } })
  s.threads.delete(child)
  s.refresh()
  s.invalidate(child)
  s.reply(2, done)
  assert.deepEqual(s.progress(), {})
  for (const row of [{ child: true }, { excluded: true }, { closed: true }]) {
    s.threads.set(parent, row)
    s.refresh()
    assert.equal(s.requests.length, 2)
    assert.deepEqual(s.progress(), {})
  }
})

test('bounded concurrency, deduplication and limited retries on failed reads', () => {
  const s = setup(
    Object.fromEntries([2, 3, 4, 5, 6].map((n) => [id(n), parent])),
  )
  s.refresh()
  s.refresh()
  assert.equal(s.requests.length, 4)
  assert.equal(s.reply(99, done), false)
  s.reply(1)
  s.refresh()
  assert.equal(s.requests[4].payload.threadId, id(6))
  for (const n of [2, 3, 4]) s.reply(n, { ...launch, id: id(n + 1) })
  s.reply(5, { ...done, id: id(6) })
  s.refresh(30000)
  assert.equal(s.requests[5].payload.threadId, child)
  s.reply(6, undefined, 30000)
  s.refresh(90000)
  s.reply(7, undefined, 90000)
  s.refresh(300000)
  assert.equal(s.requests.length, 7)
  assert.deepEqual(s.progress(), { [parent]: { done: 1, total: 4 } })
})

test('stalled reads release their slots and late results stay unknown', () => {
  const s = setup(
    Object.fromEntries([2, 3, 4, 5, 6].map((n) => [id(n), parent])),
  )
  s.refresh()
  s.refresh(20000)
  assert.equal(s.requests[4].payload.threadId, id(6))
  assert.ok(s.reply(1, done, 21000))
  assert.deepEqual(s.progress(), {})
})

test('an unresolved sibling prevents premature completion', () => {
  const s = setup({ [child]: parent, [id(3)]: parent })
  s.remember(done)
  s.refresh()
  assert.deepEqual(s.progress(), {})
  s.reply(1, { ...done, id: id(3) })
  assert.deepEqual(s.progress()[parent], { done: 2, total: 2 })
})
