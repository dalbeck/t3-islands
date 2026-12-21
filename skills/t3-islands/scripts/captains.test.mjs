import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  copyFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  captainThemeCompiler,
  withCaptains,
  publishCaptains,
} from './captains.mjs'
const env = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  next = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const family = { group: env, parent: id, children: [next] }
const other = { group: id, parent: env, children: [next] }
test('only families in the current layout get a shield, and it requires the child row', () => {
  const base = '/* Review */\n'
  const css = withCaptains(base, env, [family])
  const selector = css.slice(0, css.indexOf('--captain-ink')).split('\n').at(-2)
  assert.ok(selector.includes(':has(') && selector.includes(env + ':' + next))
  assert.ok(selector.endsWith('[data-thread-item="' + env + ':' + id + '"] {'))
  assert.equal(withCaptains(css, env, []), base)
  assert.equal(withCaptains(css, env, [family]), css)
  assert.throws(() => withCaptains(css, env, [{ ...family, parent: 'bad"]' }]))
  assert.throws(() => withCaptains(css, env, [{ ...family, children: [] }]))
})
test('each Captain starts a fresh rail below its shield, even on a native last row', () => {
  const css = withCaptains('', env, [family])
  const marker = css.slice(css.indexOf('--captain-ink:'))
  assert.ok(marker.includes('> span.inset-y-0, > span:last-child { opacity: 0; }'))
  assert.match(marker, /&::before \{[^}]*inset-block: calc\(1\.625rem \+ 1px\) 0;/)
  assert.match(marker, /&::after \{[^}]*mask: var\(--captain-mask\)/)
  assert.match(css, /li:nth-last-child\(1 of [^{}]+span\.start-3[^{}]+::before \{\s*content: none !important;/)
  assert.doesNotMatch(css, /span\.start-3\[aria-hidden="true"\]::after/)
})
test('Captain hint targets the shield and leaves the stem and hint non-interactive', () => {
  const css = withCaptains('', env, [family])
  assert.match(css, /@media \(hover: hover\) \{\s*pointer-events: none;\s*&::after \{ pointer-events: auto; cursor: help;/)
  assert.match(css, /> span:last-child \{\s*pointer-events: none;\s*border: 0;/)
  const hint = css.split('&:hover > span:last-child {')[1]
  assert.ok(css.includes('&:has(> span.start-3[aria-hidden="true"]:hover) { z-index: 10; }'))
  assert.match(hint, /transition: opacity 0s 350ms;/)
  assert.match(hint, /background: rgb\(from [^;]+ r g b \/ 1\);/)
  assert.match(hint, /&::before \{\s*content: "Captain";[^}]*font-weight: 600;/)
  assert.match(hint, /&::after \{\s*content: "This thread coordinates the task\. Follow a branch to see the work it delegated\.";/)
  assert.ok(!withCaptains('', env, []).includes('content: "Captain"'))
})
test('publish once, respect theme changes and preserve palette edits', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'captain-test-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  mkdirSync(join(root, 'themes'))
  const name = 'islands-iris.json',
    path = join(root, name)
  const theme = {
    name: 'Islands · Iris',
    accent: '#223344',
    css: ':root {--islands-frame: white;}',
  }
  writeFileSync(path, JSON.stringify(theme))
  copyFileSync(path, join(root, 'themes', name))
  let selected = 'islands-iris',
    count = 0
  const run = (action, flag, target, file) => {
    if (action === 'show') return 'Environment theme: "' + selected + '".'
    assert.deepEqual([action, flag, target], ['set', '--id', 'islands-iris'])
    copyFileSync(file, path)
    count++
  }
  assert.equal(publishCaptains(root, root, env, [family], run), 'published')
  assert.equal(publishCaptains(root, root, env, [family], run), 'current')
  assert.equal(JSON.parse(readFileSync(path)).accent, theme.accent)
  let calls = 0
  assert.equal(
    publishCaptains(root, root, env, [family, other], (...args) => {
      if (++calls === 2) selected = 'grove'
      return run(...args)
    }),
    'retry',
  )
  assert.equal(
    publishCaptains(root, root, env, [family, other], run),
    'inactive',
  )
  assert.equal(count, 1)
})

test('stylesheet limit drops whole branches instead of orphaning a shield', () => {
  const base = 'a'.repeat(99990) + '\n'
  assert.equal(withCaptains(base, env, [family]), base)
})

test('captainThemeCompiler matches withCaptains across palettes and binary-search truncation boundaries', () => {
  const fams = Array.from({ length: 12 }, (_, i) => ({
    group: env,
    parent: 'bbbbbbbb-bbbb-bbbb-bbbb-' + String(i + 1).padStart(12, '0'),
    children: ['cccccccc-cccc-cccc-cccc-' + String(i + 1).padStart(12, '0')],
  }))
  const sidebar = {
    repos: { totals: { [env]: { running: 1 } } },
  }
  const full = withCaptains('base', env, fams, sidebar)
  const tail3 = withCaptains('base', env, fams.slice(9), sidebar)
  const tail4 = withCaptains('base', env, fams.slice(8), sidebar)
  assert.ok(full.length > tail4.length && tail4.length > tail3.length)
  // Pick a prefix length where fams.slice(9) fits but fams.slice(8) does not.
  const padLen = 100000 - tail3.length + 4 - 2
  const bases = ['x'.repeat(padLen), 'y'.repeat(padLen - 50)]
  const compile = captainThemeCompiler(env, fams, sidebar)
  for (const b of bases) {
    const expected = withCaptains(b, env, fams, sidebar)
    assert.equal(compile(b), expected)
    assert.ok(expected.length <= 100000)
  }
  const exact = compile(bases[0])
  assert.ok(exact.includes(fams[9].parent))
  assert.ok(!exact.includes(fams[8].parent))
})
