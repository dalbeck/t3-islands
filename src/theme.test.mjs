import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildTheme, buildPresets } from './build.mjs'

// Permit only the specific layout and type declarations used in the Limits panel.
function withoutLimitOverrides(css) {
  const start = css.indexOf('/* Usage → Limits.')
  assert.ok(start >= 0)
  const end = css.indexOf('\n}', start)
  assert.ok(end > start)
  const panel = css.slice(start, end)
  assert.ok(panel.includes('.grid:has(> [class~="@container/pool"])'))
  assert.ok(panel.includes('@container pool (min-width: 42rem)'))
  assert.ok(panel.includes('[class~="@container/pool"] > .grid'))
  assert.ok(panel.includes('> button[class~="@2xl/pool:h-8"]:has(> div[class~="@2xl/pool:flex"])'))
  assert.ok(panel.includes('> span[class~="@2xl/pool:hidden"]'))
  assert.doesNotMatch(panel, /^ *content:|data-sidebar|!important/m)
  const checked = panel.replace(/^ +(?:display: flex|position: absolute|width: 1\.375rem|height: (?:4rem|3rem|\.625rem|1\.875rem|1\.375rem|100%|0)|font-size: (?:1\.25|0\.9375|0\.75)rem);$/gm, '')
  return css.slice(0, start) + checked + css.slice(end)
}

const sectionImage = /url\("data:image\/svg\+xml,([a-z0-9%_.()-]+)"\)/gi

// This is the only portable rule allowed to hide an interactive row.
const collapsedPreview = `[data-slot="sidebar"] ul[role="presentation"] > li:has(> button[data-sidebar-row^="group:"][aria-expanded="false"])
  + li[data-thread-item][data-sidebar-section]:has([data-sidebar-row][data-sidebar-parent^="group:"]) {
  display: none;
}`

test('only a grouped sibling of a closed header hides in every palette', () => {
  for (const theme of [buildTheme(false), buildTheme(true), ...buildPresets().map(([, t]) => t)]) {
    assert.ok(theme.css.includes(collapsedPreview))
    assert.doesNotMatch(theme.css.replace(collapsedPreview, ''), /display:\s*none/i)
  }
})

function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
    const v = parseInt(pair, 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const pairs = {
  canvas: ['text', 'textMuted'],
  surface: ['text', 'placeholder'],
  surfaceOverlay: ['text', 'secondaryLabel'],
  toolbar: ['toolbarForeground'],
  toolbarControl: ['toolbarControlForeground'],
  secondary: ['secondaryForeground'],
  accent: ['accentForeground'],
  accentSurface: ['accentSurfaceForeground'],
  messageAction: ['messageActionForeground'],
  messageSurface: ['messageForeground'],
  sidebar: ['sidebarForeground', 'sidebarMutedForeground'],
  sidebarRowActive: ['sidebarForeground'],
  sidebarRowSelected: ['sidebarForeground'],
  codeBackground: ['codeForeground'],
  terminalBackground: ['terminalForeground'],
  terminalSelection: ['terminalForeground'],
  searchMatchBackground: ['searchMatchForeground'],
  searchMatchActiveBackground: ['searchMatchActiveForeground'],
  errorSurface: ['errorForeground'],
  warningSurface: ['warningForeground'],
  updateSurface: ['updateForeground'],
}

for (const id of ['islands', 'islands-tinted']) {
  const theme = buildTheme(id === 'islands-tinted')
  test(id + ' matches the published source and uses local styling only', () => {
    const json = readFileSync(new URL('../themes/' + id + '.json', import.meta.url), 'utf8')
    assert.deepEqual(JSON.parse(json), theme)
    assert.equal(theme.version, 1)
    assert.equal(theme.appearance, 'dark')
    assert.ok(theme.css.length < 100000)
    // Only the empty group backdrop may sit behind the native controls.
    const backdrop = 'content: "";\n      position: absolute;\n      pointer-events: none;\n      z-index: -1;\n      inset: -1px 0 0;'
    assert.ok(theme.css.includes(backdrop))
    assert.doesNotMatch(withoutLimitOverrides(theme.css.replace(backdrop, '')).replace(sectionImage, '').replace(collapsedPreview, ''), /@import|url\(|image-set\(|(?:^|[;{])\s*(?:display|visibility|overflow|pointer-events|position|height|width|outline)\s*:/i)
  })
  for (const [mode, palette] of Object.entries({ dark: theme.colors, light: theme.variants.light })) {
    test(id + ' ' + mode + ' palette and text contrast', () => {
      assert.equal(Object.keys(palette).length, 61)
      assert.deepEqual(Object.keys(palette), Object.keys(theme.colors))
      for (const color of Object.values(palette)) assert.match(color, /^#[A-F0-9]{6}$/)
      for (const [background, labels] of Object.entries(pairs)) {
        for (const label of labels) {
          const a = luminance(palette[background])
          const b = luminance(palette[label])
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
          assert.ok(ratio >= 4.5, label + ' on ' + background + ' is ' + ratio.toFixed(2))
        }
      }
    })
  }
}

test('tint changes the frame and tools but preserves the reading surface', () => {
  const base = buildTheme(false)
  const tinted = buildTheme(true)
  for (const [a, b] of [[base.colors, tinted.colors], [base.variants.light, tinted.variants.light]]) {
    assert.equal(a.canvas, a.sidebar)
    assert.equal(a.canvas, b.canvas)
    assert.notEqual(a.chrome, b.chrome)
    assert.notEqual(a.sidebar, b.sidebar)
  }
})

const stock = JSON.parse(readFileSync(new URL('./t3-palettes.json', import.meta.url), 'utf8'))
const presets = new Map(buildPresets())
for (const id of ['t3-code', 't3-chat', 'grove', 'ocean', 'ember', 'iris']) {
  test(id + ' retains both T3 palettes and the Islands layout', () => {
    const theme = presets.get('islands-' + id)
    const saved = readFileSync(new URL('../themes/islands-' + id + '.json', import.meta.url), 'utf8')
    assert.deepEqual(JSON.parse(saved), theme)
    assert.equal(theme.name, 'Islands · ' + stock[id].label)
    assert.equal(theme.appearance, 'dark')
    for (const [actual, source] of [[theme.colors, stock[id].dark], [theme.variants.light, stock[id].light]]) {
      assert.deepEqual(actual, {
        ...source,
        searchMatchActiveBackground: source.accent,
        searchMatchActiveForeground: source.accentForeground,
        terminalSelection: actual.terminalSelection,
        terminalScrollbar: source.terminalScrollbarHover,
        terminalScrollbarHover: source.textMuted,
      })
      assert.match(actual.terminalSelection, /^#[A-F0-9]{6}$/)
      assert.notEqual(actual.terminalSelection, source.terminalSelection)
    }
    const roles = Object.keys(buildTheme(false).colors).sort()
    for (const colors of [theme.colors, theme.variants.light]) {
      assert.deepEqual(Object.keys(colors).sort(), roles)
      assert.ok(theme.css.includes('--islands-tools: ' + colors.sidebar + ';'))
      assert.ok(!theme.css.includes('--islands-frame: ' + colors.canvas + ';'))
    }
    assert.ok(theme.css.includes(readFileSync(new URL('./islands.css', import.meta.url), 'utf8')))
    assert.match(theme.css, /\[data-chat-header\]\s*\{\s*background-color: var\(--islands-frame\)/)
  })
}

test('all themes use Inter for UI and prompts and JetBrains Mono for code without changing base sizes', () => {
  const themes = [buildTheme(false), buildTheme(true), ...presets.values()]
  for (const { css } of themes) {
    assert.match(css, /--font-sans: Inter, "Inter Variable",/)
    assert.match(css, /--font-composer: var\(--font-sans\);/)
    assert.match(css, /--font-mono: "JetBrains Mono",/)
    const heading = css.match(/::before \{\s*content: "Review";[^}]+\}/)?.[0]
    assert.match(heading, /font-size: var\(--text-xs, 0.75rem\)/)
    assert.match(heading, /font-weight: var\(--font-weight-medium, 500\)/)
    assert.match(heading, /color: var\(--sidebar-muted-foreground\)/)
    const shelf = css.match(/button\[data-sidebar-row\^="shelf:"\]\[aria-expanded\] \{[^}]+/)?.[0]
    assert.match(shelf, /font-size: var\(--text-xs, \.75rem\)/)
    assert.match(shelf, /font-weight: var\(--font-weight-medium, 500\)/)
    assert.doesNotMatch(withoutLimitOverrides(css).replace('h3 { font-size: 1.0625rem; }', '').replace(heading, '').replace(/::after \{\s*content: "Active";[^}]+\}/, '').replace(shelf, ''), /font-size|font-smoothing/)
  }
})

test('all palettes scope shelf order and provider branding to the sidebar', () => {
  for (const { css } of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    assert.match(css, /\[data-slot="sidebar"\] ul\[role="presentation"\]:has\(> li \[data-sidebar-row="shelf:working"\]\)/)
    assert.match(css, /li:has\(> \[data-sidebar-row="shelf:working"\]\)\s*\{\s*order: -1002;\s*margin-top: 0;/)
    assert.match(css, /li\[data-sidebar-section="working"\]\s*\{\s*order: -1001;/)
    assert.equal(css.match(/\border:\s*-\d/g).length, 6)
    assert.match(css, /svg:is\(\.lucide-github, \.lucide-gitlab\)\) \+ span \{\s*font-weight: 700/)
    assert.match(css, /d: path\("M41\.4395/)
    assert.match(css, /#e24329.*#fc6d26/)
    assert.ok(css.length < 100000)
  }
})

test('Review matches both dividers and only adds the upper one under Working rows', () => {
  for (const { css } of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    const line = '1px solid var(--sidebar-border, var(--border))'
    const working = css.split(':has(> li[data-sidebar-section="working"])::before {')[1].split('}')[0]
    assert.doesNotMatch(working, /content:/)
    assert.ok(working.includes('margin-block-start: 0.375rem;'))
    assert.ok(working.includes('border-block-start: ' + line))
    assert.ok(css.includes(')::after {\n  margin-block-start: 0.75rem;\n  border-block-start: ' + line))
    assert.match(css, /content: "Active";[^}]*order: -1;[^}]*margin-inline: 0\.625rem;/)
    assert.ok(css.includes(':has(> li[data-sidebar-section="working"])::after,'))
    assert.match(css, /content: "Review";[^}]*margin-inline: 0\.625rem;/)
  }
})

test('Review binds only the requested group and keeps its header and members together', () => {
  const id = '01234567-89ab-cdef-0123-456789abcdef'
  const themes = [buildTheme(false, [id]), buildTheme(true, [id]), ...new Map(buildPresets([id])).values()]
  for (const {css} of themes) {
    assert.ok(css.includes('[data-sidebar-parent="group:active:' + id + '"]'))
    assert.ok(css.includes('button[data-sidebar-row="group:active:' + id + '"]'))
    assert.ok(css.includes('content: "Review"'))
    assert.ok(css.includes('[data-sidebar-section="active"]'))
    assert.ok(!css.includes('group:settled:'))
    assert.ok(!css.includes('group:snoozed:'))
    assert.ok(!css.includes('group:pinned:'))
  }
  assert.ok(!buildTheme(false).css.includes(id))
  assert.throws(() => buildTheme(false, ['invalid"]{}']), /Invalid owner group/)
})

test('Review uses matching dots for closed groups and their unread rows without a stripe or tint', () => {
  const id = '01234567-89ab-cdef-0123-456789abcdef'
  for (const {css} of [buildTheme(false, [id]), buildTheme(true, [id]), ...new Map(buildPresets([id])).values()]) {
    const review = css.slice(css.indexOf('/* Review follows'))
    assert.match(review, /\[aria-expanded="false"\] svg\.text-success-foreground:has\(> mask > path\[d=/)
    assert.match(review, /\[data-sidebar-section="active"\] \[data-sidebar-parent\^="group:active:"\] span\.text-success-foreground > svg:has\(> mask > path\[d="m7\.5 12 3 3 6-6"\]\),/)
    assert.match(review, /clip-path: circle\(27% at center\)/)
    // The tree stem is the only side border allowed here.
    const stem = /\.start-3:has\(> span:only-child\)::before \{[^}]*\}/g
    assert.doesNotMatch(review.replace(stem, ''), /box-shadow:|linear-gradient\(|border-inline-start:/)
  }
})

test('group and thread Review dots share one pulse when motion is allowed', () => {
  for (const { css } of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    assert.match(css, /\[aria-expanded="false"\] svg\.text-success-foreground:has\([^{]+\{[^{}]*@media \(prefers-reduced-motion: no-preference\) \{[^{}]*animation: islands-review-pulse 2\.4s ease-in-out infinite;/)
    assert.equal(css.match(/animation: islands-review-pulse/g).length, 1)
    assert.match(css, /@keyframes islands-review-pulse [\s\S]*50% \{ scale: 1\.16; opacity: 1; \}/)
  }
})

test('Review gives each managed group three consecutive slots and one divider before its other rows', () => {
  const ids = ['01234567-89ab-cdef-0123-456789abcdef', '11111111-2222-3333-4444-555555555555']
  const themes = [buildTheme(false, ids), buildTheme(true, ids), ...new Map(buildPresets(ids)).values()]
  for (const { css } of themes) {
    assert.ok(css.includes('--islands-group-order: calc((-10 + var(--islands-group-0, 0) + var(--islands-group-1, 0)) * var(--islands-stride, 1))'))
    for (const [index, id] of ids.entries()) {
      const toggle = 'button[data-sidebar-row="group:active:' + id + '"]'
      const member = '[data-sidebar-parent="group:active:' + id + '"]'
      const row = 'li[data-thread-item][data-sidebar-section="active"]'
      assert.ok(css.includes('li:has(> ' + toggle + ') {\n  &, & ~ li { --islands-group-' + index + ': 3; }'))
      assert.ok(css.includes('li:has(> ' + toggle + ') {\n    order: var(--islands-group-order)'))
      assert.ok(css.includes(row + ':has(' + member + ' .text-success-foreground mask > path'))
      assert.ok(css.includes('li:nth-child(1 of ' + row + ':has(' + member + '):not(:has('))
      assert.ok(css.includes('li:nth-last-child(1 of ' + row + ':has(' + member + '):not(:has('))
    }
    assert.equal(css.match(/order: calc\(var\(--review-base\) \+ 1\)/g).length, 2)
    assert.equal(css.match(/order: calc\(var\(--review-base\) \+ 2\)/g).length, 2)
    assert.equal(css.match(/border-block-start: 1px solid color-mix/g).length, 2)
  }
})

test('compact desktop rows and tool window surfaces use palette variables on every variant', () => {
  for (const {css} of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    assert.match(css, /\(hover: hover\)[^{]*\{\s*\[data-slot="sidebar"\][^{]*sidebar-row-outline/)
    assert.match(css, /file-tree-container\s*\{\s*--trees-bg-override: var\(--islands-tools\)/)
    assert.ok(css.includes('[data-right-panel-tab-list] [data-active-tab]'))
    assert.ok(css.includes('button[data-diff-file-key][aria-expanded]'))
    assert.ok(css.includes('[data-thread-terminal-drawer] {'))
    assert.doesNotMatch(css,/\.xterm|\.monaco-editor/)
  }
})

test('inline Diff controls can wrap without resizing the native tab strip or hiding overflow', () => {
  const css = buildTheme(false).css
  const panel = css.slice(css.indexOf('/* Inline tool windows'))
  assert.ok(panel.includes('[data-workspace-area="panel"][data-preview-panel-mode="inline"]'))
  assert.match(panel, /\[data-surface-subheader\] \{[^}]*min-block-size: 2\.75rem;[^}]*margin-block-end: \.25rem;/)
  assert.match(panel, /\[data-surface-subheader\]:has\(> \[class~="@container\/diff-refs"\]\) \{[^}]*block-size: auto;[^}]*flex-wrap: wrap;/)
  assert.ok(panel.includes('min-inline-size: min(100%, 6.5rem)'))
  assert.ok(panel.includes('border-start-start-radius: var(--islands-radius)'))
  assert.doesNotMatch(panel, /overflow:|pointer-events:|display: none/)
})

test('grouped agent badges have space below the metadata and inside the trailing edge', () => {
  const {css} = buildTheme(false)
  const metadata = css.slice(css.indexOf('/* The compact agent badge'),css.indexOf('/* Inline tool windows'))
  assert.match(metadata, /:has\(> \.min-h-4 > span\[aria-hidden="true"\][^)]*\.inline-flex\.shrink-0\)\s*\{\s*padding-block-end: \.4375rem;/)
  assert.match(metadata, /\.inline-flex\.shrink-0:last-child\s*\{\s*margin-inline-end: \.25rem;/)
  assert.doesNotMatch(metadata,/margin-block|transform|position:/)
})

test('native and generated section labels use only local monochrome paths and match Quiet alignment', () => {
  for (const theme of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    const {css} = theme
    const images = [...css.matchAll(sectionImage)].map(m => decodeURIComponent(m[1]))
    assert.equal(images.length, 12)
    for (const [i,svg] of images.entries()) {
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24" fill="none" stroke="(?:#[a-f0-9]{6}|oklch\([\d.]+ [\d.]+ [\d.]+\))" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="[mlhvazcq0-9 .-]+"\/><\/svg>$/i)
      assert.ok(svg.includes(i < 6 ? theme.colors.sidebarMutedForeground : theme.variants.light.sidebarMutedForeground))
    }
    for(const name of ['working','settled','snoozed']) {
      assert.ok(css.includes('[data-sidebar-row="shelf:' + name + '"] { --shelf-icon: var(--islands-' + name + '); }'))
    }
    assert.ok(css.includes('> svg:last-child { order: -1; }'))
    assert.ok(css.includes('background: var(--islands-review) 1rem center / 1rem 1rem no-repeat;'))
  }
})

test('PR spacing belongs to the inline review grid and summary, leaving the animated grid tracks and scroll host intact', () => {
  for (const {css} of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    const inline = css.split('/* Inline tool windows')[1].split('file-tree-container')[0]
    const pr = inline.slice(inline.indexOf('/* The PR view'))
    assert.match(pr, /\[class~="@container\/pr-header"\] \{\s*padding-block-start: \.875rem;/)
    assert.match(pr, /> nav\.col-span-2 \{\s*padding-block: \.6875rem;/)
    assert.ok(pr.includes('[data-pull-request-summary-scroll] > section:first-child'))
    assert.ok(pr.includes('@media (max-height: 540px)'))
    assert.doesNotMatch(pr, /grid-template|overflow:|position:|block-size:|display:/)
  }
})

test('Active excludes promoted and Quiet headers and checks both expanded and collapsed Review signals', async () => {
  const { reviewCSS } = await import('./review.mjs')
  const [owner, urgent, quiet] = [1, 2, 3].map(n => '01234567-89ab-cdef-0123-456789abcde' + n)
  const css = reviewCSS([owner, urgent], [owner], [urgent], new Set(), quiet)
  const selectors = css.slice(css.indexOf('/* At equal order'), css.indexOf('content: "Active"'))
  const button = id => 'button[data-sidebar-row="group:active:' + id + '"]'
  assert.ok(selectors.includes(':has(> li > ' + button(owner) + '):not(:has('))
  assert.ok(selectors.includes('[data-sidebar-parent="group:active:' + owner + '"] .text-success-foreground'))
  assert.ok(selectors.includes(button(owner) + '[aria-expanded="false"]'))
  for (const id of [urgent, quiet]) {
    assert.ok(!selectors.includes(':has(> li > ' + button(id)))
    assert.ok(selectors.includes(':not([data-sidebar-row="group:active:' + id + '"])'))
  }
})

test('reading refinements keep native states and avoid decorative edge accents', () => {
  const css = readFileSync(new URL('./islands.css', import.meta.url), 'utf8')
  const reading = css.slice(css.indexOf('/* Reading and navigation.'))
  for (const selector of [
    '.bg-sidebar-row-active', '.bg-sidebar-row-selected', '.chat-markdown',
    '[data-work-entry-id]', '[data-thread-details-card]', '[data-highlighted]',
    '@container pool (width < 42rem)', 'grid-template-columns: minmax(0, 1fr)',
  ]) assert.ok(reading.includes(selector), selector)
  assert.doesNotMatch(reading, /border-(left|right|bottom|inline-start|inline-end)|box-shadow:\s*inset|!important/)
  assert.match(css, /blockquote \{\s*border: 0;/)
  assert.match(css, /:focus-within \{\s*--chat-composer-outline: var\(--ring\);\s*box-shadow: 0 0 0 3px/)
  for (const theme of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    for (const colors of [theme.colors, theme.variants.light]) {
      assert.ok(theme.css.includes('--islands-row-active: ' + colors.sidebarRowActive + ';'))
      assert.ok(theme.css.includes('--islands-hover: ' + colors.sidebarRowHover + ';'))
      assert.notEqual(colors.searchMatchActiveBackground, colors.searchMatchBackground)
      assert.notEqual(colors.terminalScrollbar, colors.terminalScrollbarHover)
    }
  }
})

test('group totals use a soft blue badge without styling PR counts or status icons', () => {
  for (const { css } of [buildTheme(false), buildTheme(true), ...presets.values()]) {
    const selector = 'button[data-sidebar-row^="group:"][aria-expanded]\n    > span.tabular-nums:last-child:not(:has(> *)):not(:empty)'
    const badge = css.split(selector)[1]?.split('\n  }')[0]
    assert.ok(badge)
    assert.match(badge, /min-inline-size: 1\.375rem;\s+block-size: 1\.375rem;/)
    assert.match(badge, /border-radius: 999px;/)
    assert.match(badge, /:root\.dark &/)
    const pairs = [...badge.matchAll(/background-color: (#[\da-f]{6});\s+color: (#[\da-f]{6});/g)]
    assert.equal(pairs.length, 2)
    for (const [, background, text] of pairs) {
      const [a, b] = [luminance(background), luminance(text)].sort((x, y) => x - y)
      assert.ok((b + 0.05) / (a + 0.05) >= 4.5)
    }
  }
})

test('selected diff lines follow the palette only where the accent is not green or red', () => {
  const rule = ':root:not([data-diff-color-scheme="blue-orange"]) {\n  --diff-selection: var(--ring);\n}'
  const themes = { islands: buildTheme(false), 'islands-tinted': buildTheme(true), ...Object.fromEntries(buildPresets()) }
  const matched = Object.keys(themes).filter((id) => themes[id].css.includes(rule))
  assert.deepEqual(matched, ['islands', 'islands-tinted', 'islands-t3-code', 'islands-ocean', 'islands-iris'])
  for (const [id, { css }] of Object.entries(themes)) {
    assert.equal(css.includes('--diff-selection'), matched.includes(id), id)
  }
})
