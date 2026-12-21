import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
  assert.match(activeTab, /background-color: var\(--accent-surface\);\s+color: var\(--accent-surface-foreground\);/)
  assert.doesNotMatch(activeTab, /box-shadow|border-(?:left|right|bottom)/)
  assert.doesNotMatch(surfaces.replace(activeTab, ''), /^\s*(?:background[\w-]*|color|overflow[\w-]*|display|position|pointer-events|padding|margin|height|width|font-size|opacity|transform):/m)
  for (const popup of ['dialog', 'popover', 'menu', 'tooltip', 'select']) {
    assert.ok(packed.includes(`[data-slot="${popup}-popup"]`))
  }
})

test('keyboard cues follow the active command and focused preference or terminal', () => {
  const enabled = ':not([data-disabled],[aria-disabled="true"])'
  assert.ok(packed.includes('[data-command-palette]{'))
  assert.ok(packed.includes('[data-slot="command-item"][data-active="true"]' + enabled + '{box-shadow: inset 0 0 0 1px var(--ring)'))
  assert.ok(packed.includes('[data-settings-page-scroll] [data-slot="settings-row"]:not([aria-disabled="true"])'))
  assert.ok(packed.includes('&:has(:focus-visible){box-shadow: inset 0 0 0 1px var(--ring)'))
  assert.ok(packed.includes('@media (hover: hover){&:not(:focus-within):has('))
  assert.ok(packed.includes(':hover:not(:disabled,[data-disabled],[aria-disabled="true"])'))
  assert.ok(packed.includes('[data-thread-terminal-drawer]{:has(>button[aria-pressed="true"])'))
  assert.match(packed, /button\[aria-pressed\]:focus-visible\{[^}]*outline-color: var\(--ring\)/)
})

test('native and overlay scrollbars share thumb colors without changing the track', () => {
  assert.match(packed, /\[data-settings-page-scroll\],\.messages-timeline-scroll,\[data-slot="scroll-area-scrollbar"\] \[data-slot="scroll-area-thumb"\]\{/)
  assert.match(packed, /--app-scrollbar-thumb: color-mix\([^;]+--muted-foreground/)
  assert.ok(packed.includes('--app-scrollbar-thumb-hover: var(--muted-foreground)'))
})
