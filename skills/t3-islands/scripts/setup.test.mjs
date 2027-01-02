import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  symlinkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { select } from './auto-group.mjs'
import { findCommand, pickNode } from './launch-agent.mjs'
import { variants } from './recovery.mjs'
import { prepare, problems, publishThemes, waitForHelper } from './setup.mjs'

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'islands-setup-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const ready = {
  platform: 'darwin',
  node: '24.1.0',
  cli: '/usr/local/bin/t3',
  app: {},
  server: { orchestrationProtocolVersion: 2 },
  groups: true,
}

test('setup reports every problem at once', () => {
  assert.deepEqual(problems(ready), [])
  assert.equal(problems({ ...ready, platform: 'linux', groups: false }).length, 1)
  const found = problems({ platform: 'darwin', node: '22.9.0', groups: false })
  assert.equal(found.length, 5)
  assert.match(found.join('\n'), /Settings → Labs → Thread groups/)
  assert.match(
    problems({ ...ready, server: { orchestrationProtocolVersion: 3 } })[0],
    /not supported/,
  )
})

test('a first run needs no board snapshot', (t) => {
  const root = join(folder(t), 'state')
  assert.deepEqual(prepare(root, 'env-1', { now: 5 }), { env: 'env-1', since: 5 })
  assert.equal(readFileSync(join(root, 'groups.json'), 'utf8'), '{}')
  assert.equal(statSync(join(root, 'auto-config.json')).mode & 0o777, 0o600)
})

test('a rerun keeps existing settings and groups', (t) => {
  const root = folder(t)
  const saved = { env: 'env-1', since: 5, sidebarMode: 'inflight', linkedEnvironmentId: 'b' }
  writeFileSync(join(root, 'auto-config.json'), JSON.stringify(saved))
  writeFileSync(join(root, 'groups.json'), '{"a":1}')
  assert.deepEqual(prepare(root, 'env-1'), saved)
  assert.equal(readFileSync(join(root, 'groups.json'), 'utf8'), '{"a":1}')
  prepare(root, 'env-1', { includeExisting: true })
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'auto-config.json'))), {
    ...saved,
    since: 0,
  })
  assert.throws(() => prepare(root, 'env-2'), /another T3 environment/)
})

test('a zero start date makes older loose threads eligible', () => {
  const pick = (since) =>
    select({
      env: 'env-1',
      since,
      threads: new Map([
        ['t', { id: 't', project: 'p', created: 10, status: 'completed', group: null, pending: [], title: '' }],
      ]),
      projects: new Map([
        ['p', { id: 'p', provider: 'github', host: 'github.com', owner: 'acme', namespace: 'acme' }],
      ]),
      handled: new Set(),
      groups: {},
    }).length
  assert.equal(pick(20), 0)
  assert.equal(pick(0), 1)
})

// A stand-in CLI that selects each theme it publishes, as T3 does.
function fakeCli(initial, fail = () => false) {
  const cli = { selected: initial, calls: [] }
  cli.run = (action, ...rest) => {
    if (action === 'show')
      return cli.selected ? `Environment theme: "${cli.selected}".\n` : 'Environment theme: not set.\n'
    const id = rest[0] === '--id' ? rest[1] : rest[0]
    cli.calls.push(id)
    if (fail(cli.calls.length)) throw Error('busy')
    cli.selected = id
  }
  return cli
}

test('publishing ends on the variant in use and backs up what it replaces', async (t) => {
  const root = folder(t)
  const themes = join(root, 'published')
  mkdirSync(themes)
  writeFileSync(join(themes, 'islands-iris.json'), 'mine')
  const iris = fakeCli('islands-iris')
  assert.equal(await publishThemes({ root, themes, run: iris.run, now: 7 }), 'islands-iris')
  assert.equal(iris.selected, 'islands-iris')
  assert.deepEqual([...iris.calls].sort(), Object.keys(variants).sort())
  assert.deepEqual(readdirSync(join(root, 'history', 'themes-7')), ['islands-iris.json'])
  for (const initial of [undefined, 'grove', 'toString'])
    assert.equal(
      await publishThemes({ root, themes, run: fakeCli(initial).run }),
      'islands',
    )
})

test('publishing retries while the helper holds the themes folder', async (t) => {
  const root = folder(t)
  const busy = fakeCli('islands', (call) => call === 2 || call === 3)
  assert.equal(await publishThemes({ root, themes: root, run: busy.run, wait: 0 }), 'islands')
  assert.equal(busy.calls.length, 10)
  const stuck = fakeCli('islands', () => true)
  await assert.rejects(publishThemes({ root, themes: root, run: stuck.run, wait: 0 }), /busy/)
})

test('setup waits for a fresh connection', async (t) => {
  const path = join(folder(t), 'auto-status.json')
  const status = (state, at) =>
    writeFileSync(path, JSON.stringify({ state, at: new Date(at).toISOString() }))
  const wait = () => waitForHelper(path, 1000, { timeout: 0, step: 0 })
  assert.equal(await wait(), null)
  status('connected', 500)
  assert.equal(await wait(), null)
  status('waiting for T3', 2000)
  assert.equal(await wait(), null)
  status('connected', 2000)
  assert.equal((await wait()).state, 'connected')
})

test('the login entry skips an old Node and finds t3 outside Homebrew', (t) => {
  const versions = { '/old': 'v20.1.0', '/new': 'v24.3.0' }
  const version = (path) => versions[path] ?? assert.fail('missing')
  assert.equal(pickNode(['/gone', '/old', '/new'], '/now', version), '/new')
  assert.equal(pickNode(['/gone', '/old'], '/now', version), '/now')
  const dir = folder(t)
  writeFileSync(join(dir, 't3'), '', { mode: 0o755 })
  assert.equal(findCommand('t3', `relative:/nowhere:${dir}`), join(dir, 't3'))
  assert.equal(findCommand('t3', '/nowhere'), undefined)
})

test('setup runs when the updater downloads through a symlinked temporary directory', (t) => {
  const alias = join(folder(t), 'alias')
  symlinkSync(fileURLToPath(new URL('.', import.meta.url)), alias, 'dir')
  // An invalid flag exercises the entry point without touching an installation.
  const run = spawnSync(process.execPath, [join(alias, 'setup.mjs'), '--invalid'], {
    encoding: 'utf8',
  })
  assert.equal(run.status, 1)
  assert.match(run.stderr, /Unknown option --invalid/)
})
