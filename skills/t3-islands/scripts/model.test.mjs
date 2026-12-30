import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lane, plan, classify, ownerKey } from './model.mjs'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const repo = {
  id: 'p',
  title: 'UI kit',
  host: 'code.example',
  provider: 'gitlab',
  owner: 'team',
  namespace: 'team/unit',
}
const root = {
  id: 'r',
  project: 'p',
  pending: [],
  title: 'Launch',
  status: 'running',
}
const child = { ...root, id: 'c', kind: 'subagent', parent: 'r', settled: true }
const snapshot = (threads, projects = [repo]) => ({
  env: 'local',
  current: 'current',
  projects,
  threads,
})
test('only settled work goes in Done', () => {
  for (const [key, value] of Object.entries({
    idle: 'Idle',
    completed: 'Review',
    running: 'Doing',
    waiting: 'Doing',
    failed: 'Blocked',
    queued: 'Queued',
    future: 'Other',
  }))
    assert.equal(lane({ status: key }), value)
  assert.equal(lane({ status: 'waiting', input: true }), 'Review')
  assert.equal(lane({ status: 'completed', settled: true }), 'Done')
  assert.equal(lane({ status: 'running', snoozed: true }), 'Idle')
})
test('same name on another host is a different owner', () => {
  assert.notEqual(ownerKey(repo), ownerKey({ ...repo, host: 'gitlab.com' }))
  assert.equal(ownerKey({ host: 'unknown' }), '')
})
test('real children count once and forks do not create quarterbacks', () => {
  const fork = { ...child, id: 'f', kind: 'fork' }
  const rows = classify(
    snapshot([{ ...root, pending: ['c', 'other'] }, fork, child]),
  )
  assert.deepEqual(
    rows[0].children.map((x) => x.id),
    ['c', 'other'],
  )
  assert.equal(
    plan(snapshot([root, fork]), {}, {}).some((c) => c.type === 'qb'),
    false,
  )
})
test('icon sync skips project settings and distinguishes subgroups', () => {
  const projects = [
    repo,
    { ...repo, id: 'b', custom: true },
    { ...repo, id: 'c', faviconPath: 'user.png' },
    { ...repo, id: 'd', namespace: 'team/other' },
  ]
  assert.deepEqual(
    plan(snapshot([], projects), { 'code.example/team/unit': 'asset' }, {}),
    [{ type: 'icon', id: 'p', before: null, after: 'asset' }],
  )
})
test('native owner groups have a provider mark, are reused, and leave existing groups alone', () => {
  const groups = {}
  const tasks = plan(
    snapshot([root, { ...root, id: 'other' }, child]),
    {},
    groups,
  )
  const grouped = tasks.filter((c) => c.type === 'group')
  assert.equal(grouped.length, 2)
  assert.deepEqual(grouped[0].after, grouped[1].after)
  assert.equal(grouped[0].after.icon.name, 'gitlab')
  assert.equal(grouped[0].after.name, 'team')
  assert.ok(tasks.every((c) => c.type === 'group'))
  assert.deepEqual(
    plan(
      snapshot([{ ...root, group: grouped[0].after }, child]),
      {},
      groups,
    ),
    [],
  )
  assert.deepEqual(
    plan(snapshot([{ ...root, group: { id: 'manual' } }]), {}, groups),
    [],
  )
})
test('a manual rename, current thread, snooze, pin, settlement or orphan is respected', () => {
  const groups = {}
  const { after } = plan(snapshot([root]), {}, groups)[0]
  assert.deepEqual(
    plan(
      snapshot([
        root,
        { ...root, id: 'other', group: { ...after, name: 'Different' } },
      ]),
      {},
      groups,
    ),
    [],
  )
  for (const flags of [
    { id: 'current' },
    { snoozed: true },
    { pinned: true },
    { settled: true },
    { delegated: true },
    { kind: 'subagent' },
  ])
    assert.deepEqual(plan(snapshot([{ ...root, ...flags }, child]), {}, {}), [])
})
test('offline board keeps encoded T3 links, escapes titles and rejects other URLs', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'islands-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, '.local/share/t3-islands')
  mkdirSync(dir, { recursive: true })
  const data = snapshot([
    {
      ...root,
      title: '</script><script>evil()',
      link: '[link](javascript:bad)',
    },
    { ...child, link: '[label](t3-thread://v2/env/thread:one%3A2)' },
  ])
  writeFileSync(join(dir, 'snapshot.json'), JSON.stringify(data))
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL('./board.mjs', import.meta.url))],
    { env: { ...process.env, HOME: home } },
  )
  const html = readFileSync(join(dir, 'board.html'), 'utf8')
  assert.ok(!html.includes('<script>evil()'))
  assert.ok(!html.includes('javascript:bad'))
  assert.ok(html.includes('t3-thread://v2/env/thread:one%3A2'))
})

test('consolidation requires a selected source group and records the old membership', () => {
  const before = { id: 'old', name: 'Old topic' }
  const groups = {}
  const { after } = plan(snapshot([root]), {}, groups)[0]
  const from = new Set(['old'])
  const data = snapshot([
    { ...root, group: before },
    { ...root, id: 'other', group: { id: 'keep', name: 'Keep' } },
    { ...root, id: 'pinned', group: before, pinned: true },
    { ...root, id: 'unknown', group: before, project: 'unknown' },
    { ...root, id: 'current', group: before },
    { ...child, parent: 'elsewhere', group: before },
  ])
  assert.deepEqual(plan(data, {}, groups), [])
  assert.deepEqual(plan(data, {}, groups, from), [
    { type: 'group', id: 'r', before, after },
  ])
  assert.deepEqual(
    plan(snapshot([{ ...root, group: after }]), {}, groups, from),
    [],
  )
})

test('two-step group migration restores the source on failure and guards later edits', async () => {
  const apply = (0, eval)(
    readFileSync(new URL('./apply.js', import.meta.url), 'utf8'),
  )
  const before = { id: 'old', name: 'Topic' },
    after = { id: 'new', name: 'Owner' }
  const plan = {
    env: 'local',
    changes: [{ id: 'r', type: 'group', before, after }],
  }
  const calls = []
  let group = before,
    fail = true
  const tools = {
    exec_command: async ({ cmd }) => ({
      exit_code: 0,
      output: cmd.includes('.applied') ? '0' : JSON.stringify(plan),
    }),
    mcp__t3_code__t3_environment_read: async () => ({
      structuredContent: { environmentId: 'local' },
    }),
    mcp__t3_code__t3_thread_list: async () => ({
      structuredContent: {
        currentThreadId: 'current',
        threads: [{ threadId: 'r', group }],
      },
    }),
    mcp__t3_code__t3_thread_group: async (args) => {
      calls.push(args.group?.id || 'ungroup')
      if (fail && args.group?.id === 'new') return { isError: true }
      group = args.group
      return { structuredContent: { sequence: calls.length } }
    },
  }
  assert.deepEqual((await apply(tools)).failed, [0])
  assert.deepEqual(calls, ['ungroup', 'new', 'old'])
  fail = false
  const applied = await apply(tools)
  assert.equal(group.id, 'new')
  await apply(tools, applied.journal)
  assert.equal(group.id, 'old')
  group = { ...before, name: 'Renamed' }
  assert.equal((await apply(tools)).skipped, 1)
})

test('Other combines unowned projects and threads without a project, then reuses its ID', () => {
  const groups = {}
  const data = snapshot(
    [
      { ...root, project: null },
      { ...root, id: 'local', project: 'local' },
      { ...root, id: 'pinned', project: null, pinned: true },
      {
        ...root,
        id: 'manual',
        project: null,
        group: { id: 'manual', name: 'Planning' },
      },
      { ...root, id: 'sub', project: null, kind: 'subagent' },
      { ...root, id: 'snoozed', project: null, snoozed: true },
      { ...root, id: 'settled', project: null, settled: true },
    ],
    [{ id: 'local', title: 'Local' }],
  )
  const ops = plan(data, {}, groups)
  assert.deepEqual(
    ops.map((c) => c.id),
    ['r', 'local'],
  )
  const group = ops[0].after
  assert.equal(group.name, 'Other')
  assert.equal(group.icon.name, 'folder')
  assert.equal(ops[1].after.id, group.id)
  data.threads[0].group = group
  data.threads[1].group = group
  assert.deepEqual(plan(data, {}, groups), [])
  assert.equal(
    plan(snapshot([{ ...root, project: null }]), {}, groups)[0].after.id,
    group.id,
  )
})

test('newly confirmed ownership replaces only a managed, unchanged Other group', () => {
  const groups = {}
  const fallback = plan(snapshot([root], []), {}, groups)[0].after
  const found = plan(snapshot([{ ...root, group: fallback }]), {}, groups)
  assert.equal(found.length, 1)
  assert.equal(found[0].before.id, fallback.id)
  assert.equal(found[0].after.name, repo.owner)
  assert.deepEqual(
    plan(
      snapshot([{ ...root, group: { ...fallback, name: 'Personal' } }]),
      {},
      groups,
    ),
    [],
  )
  assert.deepEqual(
    plan(
      snapshot([{ ...root, group: { ...fallback, id: 'different' } }]),
      {},
      groups,
    ),
    [],
  )
})

test('only the explicit Other option can group the current ownerless thread', () => {
  const groups = {}
  const current = { ...root, id: 'current', pending: ['subagent'] }
  assert.deepEqual(plan(snapshot([current], []), {}, groups), [])
  assert.deepEqual(plan(snapshot([current]), {}, groups, new Set(), true), [])
  const ops = plan(snapshot([current], []), {}, groups, new Set(), true)
  assert.equal(ops.length, 1)
  assert.equal(ops[0].type, 'group')
  assert.equal(ops[0].after.name, 'Other')
  assert.equal(ops[0].currentOther, true)
})

test('the board distinguishes external action from ordinary waits', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'islands-collect-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const collect = eval(readFileSync(new URL('./collect.js', import.meta.url), 'utf8'))
  const threads = [
    { threadId: 'sign-in', pendingBackgroundTasks: [
      { kind: 'subagent', childThreadId: 'child' },
      { needsUserAction: true, description: 'private details' },
    ] },
    { threadId: 'ordinary', pendingBackgroundTasks: [{ awaited: true }] },
    { threadId: 'older' },
    { threadId: 'input', waitingForInput: true },
  ].map((row) => ({ status: 'waiting', ...row }))
  await collect({
    mcp__t3_code__t3_environment_read: () => ({ structuredContent: { environmentId: 'local' } }),
    mcp__t3_code__t3_project_list: () => ({ structuredContent: { projects: [] } }),
    mcp__t3_code__t3_thread_list: ({ settled }) => ({
      structuredContent: { threads: settled ? [] : threads },
    }),
    clock__curr_time: () => ({ current_time: '2026-12-30 00:00:00 UTC' }),
    exec_command: ({ cmd }) => ({
      exit_code: 0,
      output: execFileSync('/bin/sh', ['-c', cmd], { env: { HOME: home }, encoding: 'utf8' }),
    }),
  })
  const raw = readFileSync(join(home, '.local/share/t3-islands/snapshot.json'), 'utf8')
  assert.ok(!raw.includes('private details'))
  const rows = JSON.parse(raw).threads
  assert.deepEqual(rows.map(lane), ['Review', 'Doing', 'Doing', 'Review'])
  assert.deepEqual(rows[0].pending, ['child'])
  assert.equal(lane({ ...rows[0], settled: true }), 'Done')
})
