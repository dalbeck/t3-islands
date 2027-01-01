import test from 'node:test'
import assert from 'node:assert/strict'
import { select, projectFor, threadFor, commandFor } from './auto-group.mjs'

const project = {
  id: 'project',
  repositoryIdentity: {
    canonicalKey: 'github.com/team/repo',
    provider: 'github',
    owner: 'Team',
  },
}
const thread = {
  id: 'new',
  createdBy: 'user',
  createdAt: '2026-01-03T00:00:00Z',
  projectId: 'project',
  status: 'completed',
  lineage: {},
}
function fixture(p = project) {
  const state = {
    env: 'test',
    since: Date.parse('2026-01-02'),
    projects: new Map([[p.id, projectFor('test', p, {})]]),
    threads: new Map(),
    handled: new Set(),
    groups: {},
  }
  function update(...rows) {
    for (const row of rows) {
      const item = threadFor({ ...thread, ...row })
      state.threads.set(item.id, item)
    }
    return select(state)
  }
  return { state, update }
}
test('first run stays in Working, then uses the owner group with a guarded write', () => {
  const { state, update } = fixture()
  const group = {
    id: 'existing',
    name: 'Team',
    icon: { kind: 'lucide', name: 'github', color: 'gray' },
  }
  state.groups['test/github.com/Team'] = group
  assert.deepEqual(update({ status: 'running' }), [])
  assert.deepEqual(update({ status: 'completed', activeRunId: 'running' }), [])
  const [change] = update({ status: 'completed' })
  assert.deepEqual(commandFor(change, 'cmd'), {
    type: 'thread.group.set',
    commandId: 'cmd',
    threadId: 'new',
    group,
    expectedGroup: null,
  })
  assert.deepEqual(update({ group }), [])
  assert.deepEqual(update({ group: null }), [])
})
test('new repositories share one group per owner and preserve a subsequent manual ungroup', () => {
  const { state, update } = fixture()
  const changes = update({ id: 'a' }, { id: 'b', creationSource: 'mobile' })
  assert.equal(changes.length, 2)
  assert.equal(changes[0].after.id, changes[1].after.id)
  assert.equal(changes[0].after.icon.name, 'github')
  state.handled.add('a')
  state.handled.add('b')
  assert.deepEqual(update({ id: 'a', group: null }), [])
})
test('never move existing threads, protected work, child threads or manual groups', () => {
  for (const flags of [
    { createdAt: '2025-12-01' },
    { pinnedAt: 'now' },
    { snoozedUntil: '2999-01-01' },
    { settledOverride: 'settled' },
    { archivedAt: 'now' },
    { deletedAt: 'now' },
    { createdBy: 'system' },
    { lineage: { relationshipToParent: 'subagent' } },
    { lineage: { workflowStep: true } },
    { lineage: { sideChat: true } },
    { delegatedFrom: { threadId: 'parent' } },
    { group: { id: 'manual', name: 'Keep' } },
  ]) {
    const { update } = fixture()
    assert.deepEqual(update(flags), [])
  }
})
test('wait for project metadata, use Other for local work and respect confirmed overrides', () => {
  const { state, update } = fixture({ id: 'local' })
  assert.deepEqual(update({}), [])
  const [local] = update({ id: 'second', projectId: 'local' })
  assert.equal(local.after.name, 'Other')
  state.handled.add('second')
  const owner = { host: 'git.example', provider: 'gitlab', owner: 'studio' }
  state.projects.set(
    'project',
    projectFor('test', { id: 'project' }, { 'test/project': owner }),
  )
  const [confirmed] = update({})
  assert.equal(confirmed.after.icon.name, 'gitlab')
  assert.equal(confirmed.after.name, 'studio')
  assert.equal(
    projectFor('test', project, { 'test/project': owner }).owner,
    'Team',
  )
})
test('snapshot projection drops chat, credentials, titles and remote paths', () => {
  const p = projectFor(
    'test',
    { ...project, workspaceRoot: 'private', title: 'private' },
    {},
  )
  const t = threadFor({
    ...thread,
    latestVisibleMessage: 'private',
    title: 'private',
  })
  assert.doesNotMatch(JSON.stringify([p, t]), /private/)
})

test('worktree identity excludes scratch, survives branch changes and retains no path or branch', () => {
  const key = (worktreePath, branch) =>
    threadFor({ ...thread, worktreePath, branch }).worktreeKey
  for (const path of [
    null,
    undefined,
    '',
    '  ',
    {},
    '/private/.t3/scratch/task-abcdef12',
    'C:\\private\\.t3\\scratch\\task',
  ])
    assert.equal(key(path, 'feature/private'), undefined)
  const path = '/private/.t3/worktrees/secret-0123456789abcdef'
  assert.match(key(path), /^abcdef/)
  assert.equal(key(path), key(path + '/', 'feature/private'))
  assert.notEqual(key(path), key('/other/secret-0123456789abcdef'))
  assert.match(key('/private/custom'), /^[a-f0-9]{64}$/)
  assert.doesNotMatch(
    JSON.stringify(
      threadFor({ ...thread, branch: 'private', worktreePath: path }),
    ),
    /private|secret|0123456789abcdef/,
  )
})

test('only unread completions retain a start time for Review', () => {
  const latestRunCompletedAt = '2026-01-04T01:00:00Z'
  const row = (fields) =>
    threadFor({
      ...thread,
      latestRunCompletedAt,
      lastVisitedAt: thread.createdAt,
      ...fields,
    })
  assert.equal(row().unreadSince, Date.parse(latestRunCompletedAt))
  for (const fields of [
    { lastVisitedAt: latestRunCompletedAt },
    { lastVisitedAt: null },
    { latestRunCompletedAt: 'bad' },
    { activeRunId: 'next' },
    { latestRunQuiet: true },
    { latestRunQuiet: true, lastResultAt: null },
    { latestRunQuiet: true, lastResultAt: thread.createdAt },
    { pendingSubagentRequest: 'approval' },
    { status: 'failed' },
  ])
    assert.equal(row(fields).unreadSince, undefined)
  // A quiet check keeps the unread report before it, timed from that report.
  const lastResultAt = '2026-01-04T00:30:00Z'
  assert.equal(
    row({ latestRunQuiet: true, lastResultAt }).unreadSince,
    Date.parse(lastResultAt),
  )
  assert.equal(row({ lastResultAt }).unreadSince, Date.parse(latestRunCompletedAt))
})

test('event client merges partial snapshots, dispatches only the new result and remembers the decision on reconnect', async (t) => {
  const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } =
    await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { execFileSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'islands-agent-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const root = join(dir, '.local/share/t3-islands')
  mkdirSync(root, { recursive: true })
  mkdirSync(join(dir, '.t3/userdata'), { recursive: true })
  writeFileSync(
    join(root, 'auto-config.json'),
    JSON.stringify({ env: 'local', since: Date.parse('2026-01-01') }),
  )
  writeFileSync(join(root, 'groups.json'), '{}')
  writeFileSync(
    join(dir, '.t3/userdata/server-runtime.json'),
    '{"origin":"http://127.0.0.1:12345"}',
  )
  writeFileSync(
    join(dir, 't3'),
    `#!/bin/sh
if [ "$3" = issue ]; then
echo '{"sessionId":"test","token":"sample","scopes":["orchestration:read","orchestration:operate"]}'
fi
`,
    { mode: 0o700 },
  )
  const harness = `
  import {appendFileSync} from 'node:fs'
  const timer=globalThis.setTimeout
  globalThis.setTimeout=(fn,ms)=>timer(fn,ms===1500?5:ms)
  globalThis.fetch=async()=>({ok:true,json:async()=>({ticket:'local',environmentId:'local',orchestrationProtocolVersion:2})})
  const thread=${JSON.stringify(thread)}
  const project=${JSON.stringify(project)}
  const snapshot={schemaVersion:2,threads:[{...thread,status:'running', runningSubagentCount:1, id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'}],projects:[project]}
  globalThis.WebSocket=class {
    constructor(){queueMicrotask(()=>this.onopen())}
    close(){}
    deliver(msg){queueMicrotask(()=>this.onmessage({data:JSON.stringify(msg)}))}
    send(line){
      const msg=JSON.parse(line)
      if(msg.tag==='orchestration.subscribeShell'){
        this.deliver({_tag:'Chunk',requestId:'1',values:[
          {kind:'snapshot',snapshot},
          {kind:'snapshot',snapshot:{schemaVersion:2,projects:[],threads:[]}},
          {kind:'synchronized'},
          {kind:'thread.updated',location:'active',thread:{...thread,id:'manual',group:{id:'elsewhere',name:'Manual'}}},
          {kind:'thread.updated',location:'active',thread:{...thread,id:'manual'}},
          {kind:'thread.updated',location:'active',thread}
        ]})
        timer(()=>process.emit('SIGTERM'),80)
      }else if(msg.tag==='orchestration.dispatchCommand'){
        appendFileSync('commands',JSON.stringify(msg.payload)+'\\n')
        // T3 sends messages that queue behind a frame together, as an array.
        this.deliver([{_tag:'Pong'},{_tag:'Exit',requestId:msg.id,exit:{_tag:'Success',value:{sequence:1}}}])
      }
    }
  }
  await import(${JSON.stringify(new URL('./watch.mjs', import.meta.url).href)})
  `
  for (let pass = 0; pass < 2; pass++) {
    execFileSync(process.execPath, ['--input-type=module', '-e', harness], {
      cwd: dir,
      env: { HOME: dir, PATH: dir },
      timeout: 5000,
    })
  }
  const op = JSON.parse(readFileSync(join(dir, 'commands'), 'utf8'))
  // A background subagent count alone does not create a visible family.
  assert.throws(() => readFileSync(join(root, 'captains.json')), {
    code: 'ENOENT',
  })
  assert.equal(op.type, 'thread.group.set')
  assert.equal(op.threadId, 'new')
  assert.equal(op.group.name, 'Team')
  assert.equal(op.expectedGroup, null)
  assert.equal(
    JSON.parse(readFileSync(join(root, 'auto-history.json'))).assignments
      .length,
    1,
  )
})

test('nested GitLab projects use the linked environment key and the shared owner ID', () => {
  const { state, update } = fixture({
    id: 'project',
    repositoryIdentity: {
      canonicalKey: 'git.example.org/studio/clients/web/app',
      owner: 'studio',
      provider: 'gitlab',
    },
  })
  const shared = {
    id: 'shared',
    name: 'studio',
    icon: { kind: 'lucide', name: 'gitlab', color: 'gray' },
  }
  state.groups['test/git.example.org/studio'] = shared
  assert.deepEqual(update({ status: 'running' }), [])
  const [move] = update({ status: 'completed' })
  assert.deepEqual(move.after, shared)
  assert.equal(Object.keys(state.groups).length, 1)
})
