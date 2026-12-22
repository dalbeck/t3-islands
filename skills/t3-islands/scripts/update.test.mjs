import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { withCaptains } from './captains.mjs'
import { download, latestRelease, newer, updateTracker } from './update.mjs'

const hour = 3600000
const reply = (tag_name, ok = true) => async () => ({ ok, status: ok ? 200 : 403, json: async () => ({ tag_name }) })

test('only a later release counts as an update', () => {
  assert.ok(newer('0.3.0', '0.2.0'))
  assert.ok(newer('0.10.0', '0.9.9'))
  assert.ok(newer('1.0.0', '0.9.9'))
  assert.ok(!newer('0.3.0', '0.3.0'))
  assert.ok(!newer('0.2.9', '0.3.0'))
  // A build made after the release is not behind it.
  assert.ok(!newer('0.3.0', '0.3.0+738e512.dirty'))
  assert.ok(newer('0.3.1', '0.3.0+738e512'))
  assert.ok(!newer('0.3.0', 'unknown'))
})

test('a release tag must be a plain version', async () => {
  assert.equal(await latestRelease(reply('v0.3.0')), '0.3.0')
  for (const tag of ['0.3.0', 'v0.3', 'v0.3.0-beta', 'v0.3.0"; }', '../v0.3.0', undefined])
    await assert.rejects(latestRelease(reply(tag)), /Unexpected release/)
  await assert.rejects(latestRelease(reply('v0.3.0', false)), /403/)
})

function tracker(version, results, saved = {}) {
  const log = { notices: [], changes: 0, calls: 0, state: saved, now: 1e12 }
  const make = () => updateTracker({
    version,
    state: structuredClone(log.state),
    save: (state) => { log.state = structuredClone(state) },
    notify: (latest) => log.notices.push(latest),
    changed: () => log.changes++,
    now: () => log.now,
    latest: async () => {
      log.calls++
      const result = results.length > 1 ? results.shift() : results[0]
      if (result instanceof Error) throw result
      return result
    },
  })
  return { log, make, updates: make() }
}

test('the helper checks once a day and notifies once per release', async () => {
  const { log, make, updates } = tracker('0.2.0', ['0.3.0', '0.3.0', '0.4.0'])
  assert.equal(updates.available(), null)
  await Promise.all([updates.tick(), updates.tick()])
  assert.equal(log.calls, 1)
  assert.equal(updates.available(), '0.3.0')
  assert.deepEqual(log.notices, ['0.3.0'])
  await updates.tick()
  assert.equal(log.calls, 1)
  // A restart keeps the notice without asking or notifying again.
  const restarted = make()
  assert.equal(restarted.available(), '0.3.0')
  await restarted.tick()
  assert.equal(log.calls, 1)
  log.now += 25 * hour
  await restarted.tick()
  assert.deepEqual(log.notices, ['0.3.0'])
  log.now += 25 * hour
  await restarted.tick()
  assert.deepEqual(log.notices, ['0.3.0', '0.4.0'])
  assert.equal(log.changes, 2)
})

test('installing the release clears the notice', () => {
  const saved = { checkedAt: 1e12, latest: '0.3.0', notified: '0.3.0' }
  assert.equal(tracker('0.3.0', ['0.3.0'], saved).updates.available(), null)
})

test('a failed check keeps the last answer and retries after an hour', async () => {
  const { log, updates } = tracker('0.2.0', [Error('offline'), '0.3.0'])
  await updates.tick()
  assert.equal(updates.available(), null)
  await updates.tick()
  assert.equal(log.calls, 1)
  log.now += hour + 1
  await updates.tick()
  assert.equal(updates.available(), '0.3.0')
})

test('the sidebar names the release and the command, and drops both afterwards', () => {
  const env = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const plain = withCaptains('base', env, [], {})
  const css = withCaptains('base', env, [], { update: '0.3.0' })
  assert.match(css, /\[data-slot="sidebar-footer"\]::before/)
  assert.match(css, /Islands 0\.3\.0 is available/)
  assert.ok(css.includes('~/.local/share/t3-islands/update'))
  assert.equal(withCaptains(css, env, [], {}), plain)
  assert.throws(() => withCaptains('base', env, [], { update: '0.3.0"; }' }), /Invalid release/)
})

// Build an archive shaped like GitHub's, with one top folder.
function archive(t, release) {
  const dir = mkdtempSync(join(tmpdir(), 'islands-update-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const scripts = join(dir, 't3-islands-x/skills/t3-islands/scripts')
  mkdirSync(scripts, { recursive: true })
  writeFileSync(join(scripts, 'version.mjs'), `export const release = '${release}'\n`)
  writeFileSync(join(scripts, 'setup.mjs'), '')
  execFileSync('tar', ['-czf', join(dir, 'a.tgz'), '-C', dir, 't3-islands-x'])
  const bytes = readFileSync(join(dir, 'a.tgz'))
  mkdirSync(join(dir, 'out'))
  return { out: join(dir, 'out'), get: async () => ({ ok: true, arrayBuffer: async () => bytes }) }
}

test('a download runs only when its version matches the release', async (t) => {
  const good = archive(t, '0.3.0')
  const setup = await download('0.3.0', good.out, good.get)
  assert.ok(existsSync(setup))
  const wrong = archive(t, '0.2.0')
  await assert.rejects(download('0.3.0', wrong.out, wrong.get), /does not match/)
  await assert.rejects(download('0.3.0', good.out, async () => ({ ok: false, status: 404 })), /404/)
})
