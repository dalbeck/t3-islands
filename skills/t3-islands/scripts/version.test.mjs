import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { currentVersion, describe, release } from './version.mjs'

const git = (root, ...args) =>
  execFileSync(
    'git',
    ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim()

function repository() {
  const root = mkdtempSync(join(tmpdir(), 'islands-version-'))
  git(root, 'init', '-q')
  writeFileSync(join(root, 'file'), 'one')
  git(root, 'add', 'file')
  git(root, 'commit', '-q', '-m', 'one')
  return root
}

test('only a clean tagged commit reports a plain release number', () => {
  assert.match(release, /^\d+\.\d+\.\d+$/)
  const root = repository()
  const commit = git(root, 'rev-parse', '--short=7', 'HEAD')
  assert.equal(describe(root), release + '+' + commit)
  git(root, 'tag', 'v9.9.9')
  assert.equal(describe(root), release + '+' + commit)
  git(root, 'tag', 'v' + release)
  assert.equal(describe(root), release)
  writeFileSync(join(root, 'untracked'), 'x')
  assert.equal(describe(root), release)
  writeFileSync(join(root, 'file'), 'two')
  assert.equal(describe(root), release + '+' + commit + '.dirty')
})

test('copies without their own Git history use the release number or the installer stamp', () => {
  const nested = join(repository(), 'copy')
  mkdirSync(nested)
  assert.equal(describe(nested), release)
  const root = mkdtempSync(join(tmpdir(), 'islands-version-'))
  assert.equal(currentVersion(root), release)
  writeFileSync(join(root, 'version.json'), 'broken')
  assert.equal(currentVersion(root), release)
  writeFileSync(join(root, 'version.json'), '{"version":"0.0.1+abcdef0"}')
  assert.equal(currentVersion(root), '0.0.1+abcdef0')
})
