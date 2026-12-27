import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { compactRules } from './review.mjs'

const css = readFileSync(new URL('./islands.css', import.meta.url), 'utf8')
const surfaces = css.match(/\/\* Desktop surfaces\.[^\n]*\n(@media[^]*?\n})/)[1]
const packed = compactRules(surfaces)

test('desktop surfaces keep native sizing, hit targets, contrast and scrolling', () => {
  assert.match(surfaces, /@media \(min-width: 768px\) and \(forced-colors: none\) \{/)
  assert.ok(surfaces.length < 3500)
  assert.doesNotMatch(surfaces, /!important|gradient\(|#[\da-f]{3}|\.xterm|data-testid/i)
  const activeTab = surfaces.match(/:has\(> button\[aria-pressed="true"\]\) \{[^}]+\}/)[0]
  assert.match(activeTab, /background-color: var\(--accent\);\s+color: var\(--accent-foreground\);/)
  assert.doesNotMatch(activeTab, /box-shadow|border-(?:left|right|bottom)/)
  assert.doesNotMatch(surfaces.replace(activeTab, ''), /^\s*(?:background[\w-]*|color|overflow[\w-]*|display|position|pointer-events|padding|margin|height|width|font-size|opacity|transform):/m)
  for (const popup of ['dialog', 'popover', 'menu', 'tooltip', 'select']) {
    assert.ok(packed.includes(`[data-slot="${popup}-popup"]`))
  }
})

test('keyboard cues follow the active command and focused preference or terminal', () => {
  const enabled = ':not([data-disabled],[aria-disabled="true"])'
  assert.ok(packed.includes('[data-command-palette]{'))
  assert.ok(packed.includes('[data-slot="command-item"][data-active="true"]' + enabled + '{box-shadow:inset 0 0 0 1px var(--ring)'))
  assert.ok(packed.includes('[data-settings-page-scroll] [data-slot="settings-row"]:not([aria-disabled="true"])'))
  assert.ok(packed.includes('&:has(:focus-visible){box-shadow:inset 0 0 0 1px var(--ring)'))
  assert.ok(packed.includes('@media (hover:hover){&:not(:focus-within):has('))
  assert.ok(packed.includes(':hover:not(:disabled,[data-disabled],[aria-disabled="true"])'))
  assert.ok(packed.includes('[data-thread-terminal-drawer]{:has(>button[aria-pressed="true"])'))
  assert.match(packed, /button\[aria-pressed\]:focus-visible\{[^}]*outline-color:var\(--ring\)/)
})

test('native and overlay scrollbars share thumb colors without changing the track', () => {
  assert.match(packed, /\[data-settings-page-scroll\],\.messages-timeline-scroll,\[data-slot="scroll-area-scrollbar"\] \[data-slot="scroll-area-thumb"\]\{/)
  assert.match(packed, /--app-scrollbar-thumb:color-mix\([^;]+--muted-foreground/)
  assert.ok(packed.includes('--app-scrollbar-thumb-hover:var(--muted-foreground)'))
})

test('panel content stays rounded while other documents are kept mounted behind it', () => {
  const all = compactRules(css)
  const kept = '[data-right-panel-kept-surface]'
  // A file tab sits in a display: contents wrapper, so its child paints the corners.
  assert.ok(all.includes(`>:nth-child(1 of :not(${kept})):nth-last-child(1 of :not(${kept}))`))
  assert.ok(all.includes(`>${kept}>:only-child`))
  assert.doesNotMatch(all, /data-right-panel-surface-content\]>:only-child/)
})

test('popup styles reach the painted element and skip the transparent details wrapper', () => {
  const all = compactRules(css)
  const painted = [
    '[data-assistant-selection-menu]',
    '[data-slot="menu-popup"]',
    '[data-slot="select-popup"]>:has(>[data-slot="select-list"])',
    '[data-slot="combobox-positioner"]>span',
    '[data-slot="autocomplete-positioner"]>span',
    '[data-slot="toast-viewport"]>[data-position]',
  ]
  const lift = all.match(/([^{}]*)\{border-color:var\(--islands-edge\);box-shadow:0 6px 18px/)[1]
  for (const selector of painted) {
    assert.ok(packed.includes(selector), selector)
    assert.ok(lift.includes(selector), selector)
  }
  assert.ok(lift.includes('[data-slot="popover-popup"]:not(:has([data-thread-details-panel]))'))
  for (const kind of ['combobox', 'autocomplete']) {
    assert.ok(all.includes(`[data-slot="${kind}-item"][data-highlighted]`), kind)
  }
})

// Role names are not CSS variables. An unknown one makes the whole declaration
// transparent. Confirm any addition in the installed app's stylesheet.
const appTokens = new Set([
  '--accent',
  '--accent-foreground',
  '--border',
  '--code-background',
  '--code-foreground',
  '--foreground',
  '--muted',
  '--muted-foreground',
  '--ring',
  '--sidebar',
  '--sidebar-foreground',
  '--sidebar-muted-foreground',
  '--sidebar-row-selected',
])

test('every variable without a fallback is defined by the theme or by T3', () => {
  const dir = new URL('../themes/', import.meta.url)
  for (const file of readdirSync(dir)) {
    const { css } = JSON.parse(readFileSync(new URL(file, dir), 'utf8'))
    const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
    const unknown = [...css.matchAll(/var\((--[\w-]+)\s*\)/g)]
      .map((m) => m[1])
      .filter((name) => !defined.has(name) && !appTokens.has(name))
    assert.deepEqual([...new Set(unknown)], [], file)
  }
})

test('details sections are inset blocks that stay visible on every palette', () => {
  const all = compactRules(css)
  assert.ok(all.includes('[data-thread-details-block]>section{margin-inline:.375rem;'))
  // A block replaces the divider. Flat workspace and Git rows keep theirs.
  assert.ok(all.includes('[data-thread-details-unit]:has([data-thread-details-block]>section){border-block-start-width:0;padding-block-end:.375rem'))
  const dir = new URL('../themes/', import.meta.url)
  for (const file of readdirSync(dir)) {
    const theme = JSON.parse(readFileSync(new URL(file, dir), 'utf8'))
    const blocks = [...theme.css.matchAll(/--islands-block: ([^;]+);/g)].map((m) => m[1])
    assert.equal(blocks.length, 2, file)
    assert.notEqual(blocks[0], theme.colors.sidebar, file)
    assert.notEqual(blocks[1], theme.variants.light.sidebar, file)
  }
  const tinted = JSON.parse(readFileSync(new URL('islands-tinted.json', dir), 'utf8'))
  assert.ok(tinted.css.includes(`--islands-block: ${tinted.colors.canvas};`))
})
