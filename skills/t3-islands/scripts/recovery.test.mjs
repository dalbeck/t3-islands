import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checks, featureReport, findMissing, safety } from './compatibility.mjs'
import { recoverThemes, variants } from './recovery.mjs'
import { buildTheme, buildPresets } from '../../../src/build.mjs'
import { markOwners, reviewCSS } from '../../../src/review.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'islands-recovery-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const themes = join(root, 'published')
  mkdirSync(themes)
  const path = (id) => join(themes, id + '.json')
  const backup = (id) => join(root, 'last-known-good', id + '.json')
  const read = (id) => JSON.parse(readFileSync(path(id)))
  const write = (id, theme) => writeFileSync(path(id), JSON.stringify(theme))
  for (const [id, theme] of [
    ['islands', buildTheme(false)],
    ['islands-tinted', buildTheme(true)],
    ...buildPresets(),
  ]) {
    write(id, { ...theme, css: markOwners(theme.css, reviewCSS()) })
  }
  const state = { selection: 'islands', writes: [] }
  function run(command, flag, id, file) {
    if (command === 'show')
      return 'Environment theme: "' + state.selection + '".'
    assert.equal(command, 'set')
    if (flag === '--id') {
      assert.equal(file, backup(id))
      writeFileSync(path(id), readFileSync(file))
      state.writes.push(id)
      state.selection = id
    } else {
      state.selection = flag
    }
  }
  const recover = (options) =>
    recoverThemes({ root, themes, apply: true, missing: [], run, ...options })
  return { path, backup, read, write, state, recover, run }
}

test('checks every variant in read-only mode and reports selector loss per feature', (t) => {
  const { recover, read, backup } = fixture(t)
  const report = recover({ apply: false, run: assert.fail })
  assert.equal(report.ok, true)
  assert.deepEqual(Object.keys(report.files), Object.keys(variants))
  assert.equal(Object.keys(report.files).length, 8)
  for (const id of Object.keys(variants)) {
    assert.equal(report.files[id].cssSize, read(id).css.length)
    assert.equal(existsSync(backup(id)), false)
  }
  const missing = findMissing(
    Object.values(checks)
      .flat()
      .filter((x) => x !== 'data-diff-file-key'),
  )
  assert.equal(featureReport(missing).diff, 'failed')
  assert.equal(featureReport(missing).conversation, 'passed')
  assert.equal(featureReport(['bundle']).diff, 'unknown')
  assert.equal(safety(missing).theme, false)
  assert.equal(safety(missing).groups, true)
})

test('snapshots healthy customizations and restores just missing and corrupt files, selected first', (t) => {
  const { recover, read, write, state, path, backup } = fixture(t)
  assert.equal(recover().ok, true)
  const custom = read('islands')
  custom.colors.canvas = '#100002'
  custom.css += '/* custom */'
  write('islands', custom)
  recover()
  assert.deepEqual(state.writes, [])
  assert.equal(statSync(backup('islands')).mode & 0o777, 0o600)
  rmSync(path('islands'))
  writeFileSync(path('islands-iris'), '{"version":1,')
  writeFileSync(path('unrelated'), '{')
  assert.deepEqual(recover().restored, ['islands', 'islands-iris'])
  assert.equal(state.selection, 'islands')
  assert.deepEqual(read('islands'), custom)
  assert.equal(recover().ok, true)
  assert.deepEqual(state.writes, ['islands', 'islands-iris'])
})

test('preserves replacements, invalid or oversized edits, symlinks and the previous known good copies', (t) => {
  const { recover, read, write, state, path, backup } = fixture(t)
  recover()
  const saved = readFileSync(backup('islands'))
  write('islands', { ...read('islands'), name: 'Custom' })
  write('islands-grove', { ...read('islands-grove'), css: 'a'.repeat(100001) })
  write('islands-iris', { ...read('islands-iris'), css: '' })
  write('islands-ocean', { ...read('islands-ocean'), colors: {} })
  rmSync(path('islands-ember'))
  symlinkSync(path('islands'), path('islands-ember'))
  writeFileSync(path('islands-tinted'), '{"name":"Another theme",')
  const report = recover()
  assert.equal(report.ok, false)
  assert.equal(report.files.islands.state, 'unmanaged')
  assert.equal(report.files['islands-grove'].state, 'oversize')
  assert.equal(report.files['islands-iris'].state, 'invalid-css')
  assert.equal(report.files['islands-ocean'].state, 'invalid-palette')
  assert.equal(report.files['islands-ember'].state, 'unsafe')
  assert.deepEqual(readFileSync(backup('islands')), saved)
  assert.deepEqual(state.writes, [])
})

test('requires a valid backup, compatible hooks and a restorable selection', (t) => {
  const { recover, path, state, backup } = fixture(t)
  rmSync(path('islands-ember'))
  assert.equal(recover().ok, false)
  rmSync(path('islands-ocean'))
  for (const key of [
    'sidebar',
    'conversation',
    'review',
    'controls',
    'panels',
    'diff',
    'bundle',
    'protocol',
    'shell',
  ]) {
    assert.equal(recover({ missing: [key] }).ok, false)
  }
  state.selection = 'unrelated'
  assert.equal(recover().error, 'inactive')
  state.selection = 'islands'
  writeFileSync(backup('islands-ocean'), '{}')
  assert.equal(recover().ok, false)
  assert.deepEqual(state.writes, [])
})

test('stops when files change or a user switches during publication', (t) => {
  const { recover, path, state, run, backup } = fixture(t)
  recover()
  rmSync(path('islands-iris'))
  const changed = recover({
    run(...args) {
      writeFileSync(path('islands-iris'), readFileSync(backup('islands-iris')))
      return run(...args)
    },
  })
  assert.equal(changed.error, 'file-changed')
  assert.deepEqual(state.writes, [])
  rmSync(path('islands-iris'))
  const switched = recover({
    run(...args) {
      const result = run(...args)
      if (args[0] === 'set') state.selection = 'different'
      return result
    },
  })
  assert.equal(switched.error, 'selection-changed')
  assert.equal(state.selection, 'different')
})

test('returns to original selection even if publish throws after taking effect', (t) => {
  const { recover, path, state, run } = fixture(t)
  recover()
  rmSync(path('islands-grove'))
  const result = recover({
    run(...args) {
      const output = run(...args)
      if (args[1] === '--id') throw Error('timeout')
      return output
    },
  })
  assert.equal(result.error, 'cli-failed')
  assert.equal(state.selection, 'islands')
})

test('rejects partial CSS blocks, damaged colors and unidentified files without replacing a backup', (t) => {
  const { recover, path, state, read, write, backup } = fixture(t)
  recover()
  const saved = readFileSync(backup('islands'))
  const theme = read('islands')
  theme.variants.light.canvas = 'not a color'
  write('islands', theme)
  const iris = read('islands-iris')
  iris.css += '/* Islands captain markers */'
  write('islands-iris', iris)
  writeFileSync(path('islands-tinted'), 'unknown document')
  const result = recover()
  assert.equal(result.files.islands.state, 'invalid-palette')
  assert.equal(result.files['islands-iris'].state, 'invalid-css')
  assert.equal(result.error, undefined)
  assert.deepEqual(readFileSync(backup('islands')), saved)
  assert.deepEqual(state.writes, [])
})
