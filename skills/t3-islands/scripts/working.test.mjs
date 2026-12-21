import test from 'node:test'
import assert from 'node:assert/strict'
import { workingChanges, workingCommand } from './working.mjs'
const group = {
  id: 'one',
  name: 'Team',
  icon: { kind: 'lucide', name: 'github', color: 'gray' },
}
const groups = { 'env/github.com/Team': group }
const thread = { id: 'thread', group, status: 'running', run: 'run' }
const run = (record, edit = {}, drain = false) =>
  workingChanges(
    'env',
    new Map([['thread', { ...thread, ...edit }]]),
    groups,
    record,
    drain,
  )
test('only running managed work leaves its owner group, guarded on both transitions', () => {
  const saved = {}
  const [move] = run(saved)
  assert.deepEqual(workingCommand(move, 'start'), {
    type: 'thread.group.set',
    commandId: 'start',
    threadId: 'thread',
    expectedGroup: group,
    group: null,
  })
  assert.deepEqual(run(saved, { group: null }), [])
  const restarted = JSON.parse(JSON.stringify(saved))
  const [restore] = run(restarted, { group: null, status: 'completed' })
  assert.deepEqual(workingCommand(restore, 'finish'), {
    type: 'thread.group.set',
    commandId: 'finish',
    threadId: 'thread',
    expectedGroup: null,
    group,
  })
  assert.deepEqual(run(restarted, { status: 'completed' }), [])
  assert.deepEqual(restarted, {})
})
test('ignore inactive, protected and custom rows', () => {
  for (const edit of [
    { status: 'completed' },
    { status: 'waiting' },
    { status: 'idle' },
    { status: 'queued' },
    { status: 'failed' },
    { group: null },
    { child: true },
    { excluded: true },
    { request: true },
    { group: { ...group, name: 'renamed' } },
    { group: { ...group, id: 'manual' } },
  ])
    assert.deepEqual(run({}, edit), [])
})
test('respect a manual regroup while active, including after reconnect', () => {
  const saved = {}
  run(saved)
  run(saved, { group: null })
  assert.deepEqual(run(saved), [])
  assert.deepEqual(run(saved), [])
  assert.deepEqual(run(saved, { status: 'completed' }), [])
  assert.equal(run(saved, { run: 'next' }).length, 1)
  run(saved, { group: null })
  assert.deepEqual(run(saved, { group: { ...group, id: 'custom' } }), [])
  assert.deepEqual(
    run(saved, { group: { ...group, id: 'custom' }, status: 'completed' }),
    [],
  )
})
test('restore interrupted work and drain before disabling the helper', () => {
  for (const status of [
    'failed',
    'cancelled',
    'interrupted',
    'waiting',
    'running',
  ]) {
    const saved = {}
    run(saved)
    const [op] = run(saved, { group: null, status }, status === 'running')
    assert.deepEqual(op.after, group)
  }
})

test('an auto-named launch group requires a resolved managed owner before Working eviction, and restores legacy family records', () => {
  const family = { id: 'family', name: 'Original task' }
  const rows = new Map(
    ['captain', 'a', 'b', 'c'].map((id) => [
      id,
      {
        ...thread,
        id,
        project: 'proj',
        group: family,
        namedFamily: id === 'captain',
      },
    ]),
  )
  const links = { a: 'captain', b: 'captain', c: 'captain' }
  // Without resolved project ownership, never persist raw launch group names.
  const unresolvedHistory = {}
  assert.deepEqual(
    workingChanges('env', rows, groups, unresolvedHistory, false, links),
    [],
  )
  assert.deepEqual(unresolvedHistory, {})

  // Existing legacy family:true records still restore cleanly.
  const legacyRows = new Map([
    ['b', { ...thread, id: 'b', group: null, status: 'completed' }],
  ])
  const legacyHistory = {
    b: { group: family, run: 'r1', released: true, family: true },
  }
  assert.deepEqual(
    workingChanges('env', legacyRows, groups, legacyHistory, false, links),
    [{ id: 'b', before: null, after: family }],
  )

  // With resolved project ownership, running members release saving the managed
  // owner (never the raw launch title) while completed members consolidate directly.
  const projects = new Map([
    ['proj', { id: 'proj', provider: 'github', host: 'github.com', owner: 'Team' }],
  ])
  let history = {}
  const sync = () =>
    workingChanges('env', rows, groups, history, false, links, projects)
  rows.get('c').status = 'completed'
  const first = sync()
  assert.deepEqual(
    first.map((m) => [m.id, m.after?.id ?? null]),
    [
      ['captain', null],
      ['a', null],
      ['b', null],
      ['c', group.id],
    ],
  )
  assert.equal(history.captain.group.id, group.id)
  assert.equal(history.captain.family, undefined)
  for (const id of ['captain', 'a', 'b']) rows.get(id).group = null
  rows.get('c').group = group
  history = JSON.parse(JSON.stringify(history))
  assert.deepEqual(sync(), [])
  rows.get('b').status = 'completed'
  assert.deepEqual(sync(), [{ id: 'b', before: null, after: group }])
  rows.get('b').group = group
  rows.get('captain').status = 'completed'
  assert.deepEqual(sync(), [{ id: 'captain', before: null, after: group }])
  rows.get('captain').group = group
  rows.get('a').group = { id: 'custom', name: 'Custom' }
  assert.deepEqual(sync(), [])
  assert.equal(history.a.skip, true)
})

test('a matching name alone, an icon, a custom name or unrelated member cannot authorize a move', () => {
  for (const variant of [
    'unverified',
    'custom',
    'icon',
    'unrelated',
    'disabled',
  ]) {
    const family = {
      id: 'family',
      name: 'Test',
      ...(variant === 'icon' ? { icon: group.icon } : {}),
    }
    const rows = new Map([
      [
        'p',
        {
          ...thread,
          id: 'p',
          group: family,
          namedFamily: variant !== 'custom',
        },
      ],
      ['c', { ...thread, id: 'c', group: family }],
    ])
    if (variant === 'unrelated')
      rows.set('other', { ...thread, id: 'other', group: family })
    const links =
      variant === 'disabled'
        ? undefined
        : variant === 'unverified'
          ? {}
          : { c: 'p' }
    assert.deepEqual(workingChanges('env', rows, groups, {}, false, links), [])
  }
})

test('verified launch family joins its owner and the running child returns there', () => {
  const family = { id: 'launch', name: 'Issue' }
  const rows = new Map([
    [
      'p',
      {
        id: 'p',
        group: family,
        namedFamily: true,
        project: 'repo',
        status: 'completed',
      },
    ],
    ['c', { id: 'c', group: null, project: 'repo', status: 'running' }],
  ])
  const records = { c: { group: family, family: true, released: true } }
  const projects = new Map([['repo', { host: 'github.com', owner: 'Team' }]])
  const sync = () =>
    workingChanges('env', rows, groups, records, false, { c: 'p' }, projects)
  rows.get('c').project = 'unknown'
  assert.deepEqual(sync(), [])
  rows.get('c').project = 'repo'
  assert.deepEqual(sync(), [{ id: 'p', before: family, after: group }])
  assert.deepEqual(records.c.group, group)
  rows.get('p').group = group
  rows.get('c').status = 'completed'
  assert.deepEqual(sync(), [{ id: 'c', before: null, after: group }])
  rows.get('p').group = rows.get('c').group = family
  delete records.c
  assert.deepEqual(
    sync().map((m) => m.after),
    [group, group],
  )
})
