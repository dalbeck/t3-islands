// Run the theme against T3's row markup in Chrome. The text checks elsewhere
// cannot tell when an element has moved out of a selector's reach.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { marker as captainMarker } from '../skills/t3-islands/scripts/captains.mjs'
import { childRail } from '../skills/t3-islands/scripts/families.mjs'
import { quietCSS } from '../skills/t3-islands/scripts/quiet.mjs'
import { inFlightLastRail, inFlightRail, inFlightRowCSS } from '../skills/t3-islands/scripts/in-flight.mjs'

function findChrome() {
  const shells = join(homedir(), '.t3/tools/chrome-headless-shell/mac-arm64')
  const versions = existsSync(shells) ? readdirSync(shells).sort().reverse() : []
  return [
    process.env.CHROME_PATH,
    ...versions.map((v) => join(shells, v, 'chrome-headless-shell')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((path) => path && existsSync(path))
}

const chrome = findChrome()
// Never let the pull request check pass because the browser went missing.
const skip = !chrome && !process.env.CI && 'Chrome is not installed'
const { css } = JSON.parse(readFileSync(new URL('../themes/islands.json', import.meta.url), 'utf8'))

// Loads the page at 150%, where a 1px box and a 1px border can differ.
async function measure(body, script, style = '', appearance = 'dark') {
  assert.ok(chrome, 'Set CHROME_PATH to a Chrome or Chromium binary')
  const dir = mkdtempSync(join(tmpdir(), 'islands-layout-'))
  try {
    const file = join(dir, 'page.html')
    writeFileSync(file, `<!doctype html><html class="${appearance}"><meta charset="utf-8">
<style>*, ::before, ::after { box-sizing: border-box; border: 0 solid; }</style>
<style>${css}</style><style>${style}</style><body>${body}<pre id="result"></pre><script>
const style = (id, pseudo) => getComputedStyle(document.getElementById(id), pseudo)
document.getElementById('result').textContent = JSON.stringify((() => { ${script} })())
</script></body></html>`)
    const { stdout } = await promisify(execFile)(chrome, [
      '--headless', '--disable-gpu', '--no-first-run', '--force-device-scale-factor=1.5',
      ...(process.env.CI ? ['--no-sandbox'] : []),
      '--window-size=1280,800', '--user-data-dir=' + join(dir, 'profile'),
      '--dump-dom', pathToFileURL(file).href,
    ], { timeout: 30000, maxBuffer: 1 << 24 })
    return JSON.parse(stdout.match(/<pre id="result">(.*?)<\/pre>/s)[1])
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

// WorkLog.tsx. A row that links to a thread nests its toggle one level deeper.
function workRow(id, open, linked) {
  const toggle = `id="${id}" role="button" aria-expanded="${open}"`
  const label = '<span>icon</span><div>Sent a message</div>'
  const line = linked
    ? `<div><div ${toggle}>${label}</div><div><button>Thread name</button></div></div>`
    : `<div ${toggle}><div>${label}</div></div>`
  // Nested disclosures in the open details must not style the row.
  return `<div id="${id}-row" data-work-entry-id="${id}">${line}<div>
    <div role="button" aria-expanded="${!open}">Nested</div></div></div>`
}

test('open and closed tool rows are styled with or without a thread link', { skip }, async () => {
  const ids = ['open', 'open-linked', 'closed', 'closed-linked']
  const rows = await measure(
    `<div data-chat-canvas><div data-timeline-root><div data-timeline-row-kind="work">
      ${ids.map((id) => workRow(id, id.startsWith('open'), id.endsWith('linked'))).join('')}
    </div></div></div>`,
    `return ${JSON.stringify(ids)}.map((id) => ({
      radius: style(id + '-row').borderRadius,
      background: style(id + '-row').backgroundColor,
      weight: style(id).fontWeight,
    }))`,
  )
  const [open, openLinked, closed, closedLinked] = rows
  assert.equal(open.radius, '8px')
  assert.deepEqual(openLinked, open)
  assert.equal(closed.radius, '0px')
  assert.equal(closed.weight, '500')
  assert.deepEqual(closedLinked, closed)
})

test('only the first visible details unit gets space above it', { skip }, async () => {
  const unit = (id, content) => `<div id="${id}" data-thread-details-unit>
    <div data-thread-details-block>${content}</div></div>`
  const padding = await measure(
    `<div data-thread-details-card>${unit('hidden', '')}${unit('first', '<section>A</section>')}
      ${unit('second', '<section>B</section>')}</div>`,
    `return ['first', 'second'].map((id) => style(id).paddingTop)`,
  )
  assert.deepEqual(padding, ['6px', '0px'])
})

test('tree stems and elbows keep one thickness at fractional zoom', { skip }, async () => {
  const rail = (id) => `<li class="${id}" style="position: relative; height: 40px">
    <span id="${id}" aria-hidden="true" class="start-3" style="position: absolute; inset: 0 auto 0 12px; width: 8px">
      <span class="inset-y-0"></span><span></span></span></li>`
  const lines = await measure(
    `<ul>${['flight', 'last', 'child', 'captain'].map(rail).join('')}</ul>`,
    `const line = (id, pseudo) => {
      const s = style(id, pseudo)
      return { border: s.borderInlineStartWidth, box: s.inlineSize, fill: s.backgroundColor }
    }
    return { elbow: line('last', '::after'),
      stems: ['flight', 'child', 'captain'].map((id) => line(id, '::before')) }`,
    `.flight { ${inFlightRail} } .last { ${inFlightRail}${inFlightLastRail} }
     .child { ${childRail} } .captain { ${captainMarker} }`,
  )
  assert.notEqual(lines.elbow.border, '0px')
  for (const stem of lines.stems) {
    assert.equal(stem.border, lines.elbow.border)
    // The border is the whole line. A filled box beside it would round apart.
    assert.equal(stem.box, stem.border)
    assert.equal(stem.fill, 'rgba(0, 0, 0, 0)')
  }
})

// SidebarThreadRow.tsx. On hover the status leaves the flow and the actions join
// it, which would narrow the title and could rewrap it.
test('In Flight titles keep their width under hover actions and jump hints', { skip }, async () => {
  const group = '11111111-1111-4111-8111-111111111111'
  const row = (id, state = '') => `<div data-testid="sidebar-row-outline" data-sidebar-parent="group:active:${group}">
    <div class="flex h-6">
      <span id="${id}" class="text-sm truncate">Refresh the palettes with a script and review the build</span>
      <span class="relative flex h-6 justify-end -ml-2.5 ${state}">
        <span class="status">Done</span><span class="actions"><button>Snooze</button><button>Settle</button></span>
        ${state === 'hint' ? '<kbd data-jump-hint>Cmd 1</kbd>' : ''}
      </span></div></div>`
  const widths = await measure(
    `<div data-slot="sidebar" style="width: 240px">${row('rest')}${row('hover', 'hover')}${row('hint', 'hint')}</div>`,
    `return ['rest', 'hover', 'hint'].map((id) => document.getElementById(id).getBoundingClientRect().width)`,
    `@layer utilities {
      .flex { display: flex; gap: 10px; }
      .text-sm { flex: 1; min-width: 0; }
      .relative { position: relative; flex-shrink: 0; }
      .actions, .hover .status { position: absolute; right: 0; }
      .hover .actions { position: static; }
      .hint { display: grid; }
      .hint > * { grid-area: 1 / 1; }
    } ${inFlightRowCSS(group)}`,
  )
  assert.ok(widths[0] > 100)
  assert.deepEqual(widths, [widths[0], widths[0], widths[0]])
})

// FilePreviewDialog.tsx. T3 paints the popup and toolbar from --background.
test('the file dialog matches the side panel and other dialogs stay native', { skip }, async () => {
  const toolbar = (id) => `<div id="${id}-bar" data-surface-subheader><div data-file-breadcrumbs></div></div>
    <file-tree-container id="${id}-tree"></file-tree-container>`
  const [file, panel, other] = await measure(
    `<div id="file" data-slot="dialog-popup">${toolbar('file')}</div>
     <div data-workspace-area="panel" data-preview-panel-mode="inline">
       <div id="panel" data-right-panel-surface-content>${toolbar('panel')}</div></div>
     <div id="other" data-slot="dialog-popup"><div id="other-bar"></div><div id="other-tree"></div></div>`,
    `return ['file', 'panel', 'other'].map((id) => ({
      background: style(id).getPropertyValue('--background'),
      edge: style(id + '-bar').borderBottomColor,
      tree: ['bg', 'hover-bg', 'selected-bg', 'search-bg', 'border-color', 'font-family'].map((name) =>
        style(id + '-tree').getPropertyValue('--trees-' + name + '-override')),
    }))`,
    ':root { --background: #123456; --sidebar-foreground: #abcdef; }',
  )
  assert.deepEqual(file, panel)
  assert.ok(file.tree.every(Boolean))
  assert.notEqual(file.background, '#123456')
  assert.equal(other.background, '#123456')
  assert.ok(other.tree.every((value) => !value))
})

// SidebarListMarkers.tsx. An empty shelf header is a div with no row attribute.
test('Settled keeps its place, icon and alignment when it is empty', { skip }, async () => {
  const quiet = '11111111-1111-4111-8111-111111111111'
  const chevron = '<svg class="chevron"></svg>'
  const shelf = (name, attrs = '') => `<li ${attrs}><button data-sidebar-row="shelf:${name}" aria-expanded="false">
    <span>${name}</span><span class="count">3</span>${chevron}</button></li>`
  const settled = (empty) => {
    const label = '<span class="label">Settled</span>'
    return `<li class="settled" data-testid="sidebar-settled-header">${empty
      ? `<div>${label}<span class="count">0</span></div>`
      : `<button data-sidebar-row="shelf:settled" aria-expanded="false">${label}<span class="count">3</span>${chevron}</button>`}</li>`
  }
  const list = (above, empty) => `<div data-slot="sidebar"><ul role="presentation">
    <li><button data-sidebar-row="group:active:repo" aria-expanded="false">Repo</button></li>
    ${above}${settled(empty)}</ul></div>`
  const quietRow = `<li><button data-sidebar-row="group:active:${quiet}" aria-expanded="false">Quiet</button></li>`
  // T3 puts mt-auto on the first shelf only. The helper gives every row one base order.
  const working = shelf('working', 'style="margin-top: auto"')
  const layouts = [quietRow, shelf('working'), working + quietRow, working + shelf('snoozed')]
  const found = await measure(
    layouts.map((above) => list(above, false) + list(above, true)).join(''),
    `return [...document.querySelectorAll('ul')].map((ul) => {
      const label = ul.querySelector('.label')
      const top = ul.getBoundingClientRect().top
      return {
        settled: ul.querySelector('.settled').getBoundingClientRect().top - top,
        label: label.getBoundingClientRect().left,
        padding: getComputedStyle(label).paddingLeft,
        icon: getComputedStyle(label).backgroundImage,
      }
    })`,
    `@layer utilities {
      ul { display: flex; flex-direction: column; height: 400px; margin: 0; padding: 0; }
      li { flex: none; list-style: none; }
      :where(ul) > li { order: 24; }
      li > * { display: flex; gap: 8px; width: 100%; height: 32px; padding: 0 8px; }
      .chevron { width: 12px; height: 12px; flex: none; }
    } ${quietCSS(quiet)}`,
  )
  for (let i = 0; i < found.length; i += 2) {
    assert.equal(found[i].settled, 368)
    assert.match(found[i].icon, /^url/)
    assert.deepEqual(found[i + 1], found[i])
  }
})

// MarkdownCodeBlock.tsx. T3 pins the header while the code scrolls under it.
test('a pinned code block header keeps T3’s native backdrop', { skip }, async () => {
  const [background, plain] = await measure(
    `<div data-chat-canvas><div data-timeline-root><div data-message-role="assistant">
      <div class="chat-markdown-codeblock"><div id="header" class="chat-markdown-codeblock-header bg-code">a.ts</div></div>
    </div></div></div><div id="plain" style="background: var(--code-background)"></div>`,
    `return ['header', 'plain'].map((id) => style(id).backgroundColor)`,
    ':root { --code-background: #202020; } .bg-code { background: var(--code-background); }',
  )
  assert.match(background, /^(?:rgb\(|color\(srgb [\d.]+ [\d.]+ [\d.]+\)$)/)
  assert.equal(background, plain)
})

// UsageLimitsPooled.tsx. One account has no name, and T3 then picks a side for
// the reset label from the pace. Several accounts get a marker in two halves.
test('Limits keeps the reset label at the end and draws one full marker', { skip }, async () => {
  const label = 'bg-background/85 label'
  const bar = (id, name, side) => `<div id="${id}" class="@container/pool"><div class="grid">
    <button class="@2xl/pool:h-8">
      <div class="absolute inset-0"><span class="marker justify-between"><span></span><span></span></span></div>
      <div class="relative @2xl/pool:flex">${name}<span class="${label} ${side}">in 2h</span></div>
    </button></div></div>`
  const found = await measure(
    bar('left', '', 'capped mr-auto') + bar('right', '', 'capped ml-auto') +
      bar('named', '<span class="truncate">Work</span>', 'ms-auto'),
    `return ['left', 'right', 'named'].map((id) => {
      const root = document.getElementById(id)
      const box = (selector) => root.querySelector(selector).getBoundingClientRect()
      const text = getComputedStyle(root.querySelector('.label'))
      return {
        gap: Math.round(box('button').right - box('.label').right),
        fill: text.backgroundColor,
        cap: text.maxWidth,
        track: box('.absolute').height,
        halves: [box('.marker > :first-child').height, box('.marker > :last-child').height],
      }
    })`,
    `@layer utilities {
      .\\@container\\/pool { container: pool / inline-size; width: 800px; }
      .grid { display: grid; }
      button { position: relative; padding: 0; }
      .absolute { position: absolute; inset: 0; }
      .marker { position: absolute; inset-block: 0; display: flex; flex-direction: column; width: 6px; }
      .marker > * { height: 6px; padding-block: 1px; }
      .relative { display: flex; }
      .label { background: #000; }
      .capped { max-width: 50%; }
      .mr-auto { margin-right: auto; }
      .ml-auto, .ms-auto { margin-left: auto; }
    }`,
  )
  const expected = { gap: 0, fill: 'rgba(0, 0, 0, 0)', cap: 'none', track: 10, halves: [10, 0] }
  assert.deepEqual(found, [expected, expected, expected])
})

// Sidebar.tsx. The scope menu beside the search box uses the same filter icon.
test('only the active project filter is colored as a selection', { skip }, async () => {
  const icon = (name) => `<svg class="lucide lucide-${name}" aria-hidden="true"></svg>`
  const [chip, menu] = await measure(
    `<div data-slot="sidebar">
      <button id="chip" data-slot="button"><span class="sr-only">Show all projects</span>${icon('list-filter')}<span class="truncate">Islands</span>${icon('x')}</button>
      <button id="menu" data-slot="button">${icon('list-filter')}</button></div>`,
    `return ['chip', 'menu'].map((id) => [style(id).backgroundColor, style(id).color])`,
    `:root { --accent: #112233; --accent-foreground: #ddeeff; }
     @layer utilities { button { background: #000; color: #fff; } }`,
  )
  assert.deepEqual(chip, ['rgb(17, 34, 51)', 'rgb(221, 238, 255)'])
  assert.deepEqual(menu, ['rgb(0, 0, 0)', 'rgb(255, 255, 255)'])
})

test('selection actions match the menu surface in light and dark without changing other toolbars', { skip }, async () => {
  const results = await measure(
    '<div role="toolbar" data-assistant-selection-menu id="actions"></div>' +
      '<div data-slot="menu-popup" id="menu"></div><div role="toolbar" id="other"></div>',
    `return ['light', 'dark'].map(mode => {
      document.documentElement.className = mode
      const surface = id => [style(id).borderRadius, style(id).borderColor, style(id).boxShadow]
      return [surface('actions'), surface('menu'), surface('other')]
    })`,
  )
  for (const [actions, menu, other] of results) {
    assert.deepEqual(actions, menu)
    assert.equal(actions[0], '10px')
    assert.notEqual(actions[2], 'none')
    assert.equal(other[2], 'none')
  }
})

test('the accent follows the active split without changing pane size', { skip }, async () => {
  const theme = JSON.parse(readFileSync(new URL('../themes/islands.json', import.meta.url)))
  const result = await measure(
    '<div data-thread-terminal-drawer><div id="grid"><div id="a" data-active-terminal></div><div id="b"></div></div></div>',
    `const grid = document.getElementById('grid')
    const a = document.getElementById('a'), b = document.getElementById('b')
    return ['light', 'dark'].map(mode => {
      document.documentElement.className = mode
      grid.style.gridAutoFlow = mode === 'light' ? 'row' : 'column'
      grid.append(b)
      a.toggleAttribute('data-active-terminal', true)
      b.toggleAttribute('data-active-terminal', false)
      const size = () => [a.clientWidth, a.clientHeight].join(',')
      const before = size()
      const first = style('a').outlineStyle === 'solid' && style('a').outlineColor === style('grid').color && style('b').outlineStyle === 'none'
      a.removeAttribute('data-active-terminal')
      b.setAttribute('data-active-terminal', '')
      const moved = style('a').outlineStyle === 'none' && style('b').outlineStyle === 'solid' && before === size()
      a.remove()
      const single = style('b').outlineStyle === 'none'
      grid.prepend(a)
      return {first, moved, single}
    })`,
    `.light { --ring: ${theme.variants.light.accent} } .dark { --ring: ${theme.colors.accent} }
     #grid { display: grid; width: 400px; height: 200px; color: var(--ring) }`,
  )
  assert.deepEqual(result, Array(2).fill({ first: true, moved: true, single: true }))
})

test('In Flight keeps native Goal, Setting up and Limited icons in narrow outline rows', { skip }, async () => {
  const group = '11111111-1111-4111-8111-111111111111'
  const rows = ['Goal', 'Setting up', 'Limited'].map((name, i) =>
    `<div data-testid="sidebar-row-outline" data-sidebar-parent="group:active:${group}" class="opacity-70" aria-label="${name}">
      <div class="flex h-6"><span class="text-sm truncate">Review a long change across repositories</span>
      <span class="relative flex h-6 justify-end"><span><span class="text-${i === 2 ? 'warning' : 'info'}-foreground">
        <svg id="icon${i}" aria-hidden="true" width="14" height="14"></svg>
      </span></span></span></div></div>`).join('')
  const result = await measure(
    `<div data-slot="sidebar" style="width:200px">${rows}</div>`,
    `return ['dark', 'light'].map(mode => {
      document.documentElement.className = mode
      return [...document.querySelectorAll('svg')].map(icon => {
        const rect = icon.getBoundingClientRect()
        const row = icon.closest('[data-sidebar-parent]')
        const bounds = row.getBoundingClientRect()
        return [getComputedStyle(icon).color, getComputedStyle(row).opacity,
          rect.width > 0 && rect.right <= bounds.right && rect.left >= row.querySelector('.truncate').getBoundingClientRect().right]
      })
    })`,
    `@layer utilities {
      .flex {display:flex} .truncate {min-width:0; flex:1} .opacity-70 {opacity:.7}
      .text-info-foreground {color:var(--info)} .text-warning-foreground {color:var(--warning)}
      .dark {--info:skyblue;--warning:orange} .light {--info:blue;--warning:brown}
    } ${inFlightRowCSS(group)}`,
  )
  for (const [i, [goal, setup, limited]] of result.entries()) {
    assert.deepEqual(goal, [i ? 'rgb(0, 0, 255)' : 'rgb(135, 206, 235)', '1', true])
    assert.deepEqual(setup, goal)
    assert.deepEqual(limited, [i ? 'rgb(165, 42, 42)' : 'rgb(255, 165, 0)', '1', true])
  }
})

for (const appearance of ['dark', 'light']) {
  test(`7019 group backgrounds stop at the last elbow (${appearance})`, { skip }, async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const header = (key, open) => `<li id="${key}"><button data-sidebar-row="group:active:${id}" aria-expanded="${open}"></button></li>`
    const row = (key, stem) => `<li id="${key}" data-thread-item="${key}" data-sidebar-section="active">
      <span aria-hidden="true" class="start-3">${stem ? '<span class="inset-y-0"></span>' : ''}<span></span></span>
      <div data-testid="sidebar-row-outline" data-sidebar-parent="group:active:${id}"></div></li>`
    const result = await measure(
      `<div data-slot="sidebar"><ul role="presentation">${header('open', true)}${row('first', true)}${row('last', false)}${header('closed', false)}
      <li id="loose" data-thread-item="free"></li></ul></div>`,
      `return ['open','first','last','closed','loose'].map(id => {
        const s = style(id, '::before')
        return [s.content, s.top, s.borderBottomLeftRadius, s.pointerEvents, s.backgroundColor]
      })`,
      `:root { --ring: red; --sidebar-foreground: white; } li {position: relative} ${inFlightRowCSS(id)}`,
      appearance,
    )
    for (const [i, row] of result.slice(0, 4).entries()) {
      assert.deepEqual(row.slice(0, 4), ['""', i === 0 || i === 3 ? '4px' : '-1px', i >= 2 ? '6px' : '0px', 'none'])
      assert.match(row[4], /0\.07/)
    }
    assert.equal(result[4][0], 'none')
  })

  test(`native folders keep both row layouts and a usable active color (${appearance})`, { skip }, async () => {
    const row = (id, multiline) => `<li id="${id}" data-thread-item="${id}" data-sidebar-section="active">
      <div data-testid="sidebar-row-folder" class="bg-sidebar-row-active ${multiline ? 'flex-col' : 'h-9'}" data-sidebar-parent="folder:x">
        <div class="${multiline ? 'flex h-6' : 'contents'}"><span id="${id}-title" class="text-sm truncate">Title</span></div>
        ${multiline ? '<div id="meta" class="flex min-h-4">Branch</div>' : ''}
      </div></li>`
    const result = await measure(
      `<div data-slot="sidebar"><ul role="presentation"><li data-testid="sidebar-project-folder">
        <button data-project-folder="x" aria-expanded="true"><span class="truncate" id="name">Tools</span></button></li>
        ${row('one', false)}${row('two', true)}</ul></div>`,
      `return [style('name').fontWeight, style('one-title').fontWeight, style('two-title').fontWeight,
        style('one').order, style('two').order, style('two','::before').content, style('meta').marginTop,
        getComputedStyle(document.querySelector('.bg-sidebar-row-active')).backgroundColor,
        matchMedia('(min-width: 768px) and (hover: hover)').matches]`,
      ':root { --ring: red } .bg-sidebar-row-active { background: var(--sidebar-row-active) } .min-h-4 { margin-top: 2px }',
      appearance,
    )
    const [name, single, multi, firstOrder, secondOrder, backdrop, gap, color, compact] = result
    assert.deepEqual([name, single, multi], ['700', '650', '650'])
    assert.deepEqual([firstOrder, secondOrder, backdrop], ['0', '0', 'none'])
    // Headless Chrome can report no hover even at desktop widths.
    assert.equal(gap, compact ? '0px' : '2px')
    assert.match(color, /color\(srgb/)
  })
}

// UsageLimitsPooled.tsx renders a separate legend below 42rem. A reset can
// appear on just one account, but all the tracks must share a baseline.
test('Limits shares the full card width and aligns mixed reset times', { skip }, async () => {
  const account = (reset) => `<button class="@2xl/pool:h-8">
    <div class="absolute inset-0"></div>
    <div class="relative @2xl/pool:flex"><span class="truncate">Work</span>
      <span class="font-semibold">75%</span>
      ${reset ? '<span class="bg-background/85">in 2h</span>' : ''}
    </div></button>`
  const card = `<section class="grid"><div class="flex flex-col">
      <span id="name">Weekly</span><span class="text-3xl" id="total">82%</span>
      <span class="text-xs" id="refill">+12% in 2h</span></div>
    <div class="@container/pool" id="pool"><div class="grid">
      ${account(true)}${account(false)}${account(true)}
      <button id="legend" class="@2xl/pool:hidden">Work</button>
    </div></div><p>Details</p></section>`
  for (const mode of ['light', 'dark']) {
    const result = await measure(card, `
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const section = document.querySelector('section')
      const wide = [
        rect('#pool').width, Math.abs(rect('#refill').right - rect('#pool').right) < 1,
        rect('#total').left > rect('#name').right,
        ...Array.from(document.querySelectorAll('.absolute'), el => el.getBoundingClientRect().bottom)
      ]
      section.style.width = '420px'
      return [wide, style('legend').display, section.scrollWidth]
    `, `@layer utilities {
      section { width: 900px; grid-template-columns: 11rem 1fr; }
      p { grid-column: span 2; }
      .grid { display: grid; }
      .flex { display: flex; flex-direction: column; }
      #pool { container: pool / inline-size; }
      #pool > div { grid-template-columns: repeat(3, 1fr); }
      button { position: relative; }
      .absolute { position: absolute; inset: 0; }
      .relative { display: flex; }
      #legend { display: flex; }
      @container pool (min-width: 42rem) { #legend { display: none; } }
    }`, mode)
    const [[width, refill, inline, first, second, third], legend, narrow] = result
    assert.deepEqual([width, refill, inline, legend, narrow], [868, true, true, 'flex', 420])
    assert.deepEqual([second, third], [first, first])
  }
})

// ProjectContentSearchDialog.tsx places each match by its top offset. The
// match rows are buttons, so the command item rules never reach them.
test('a content match keeps its height and text position inside the popup', { skip }, async () => {
  const row = (id, selected, off = '') => `<button id="${id}" ${off} role="option" aria-selected="${selected}"><span>12</span></button>`
  const [box, plain, disabled] = await measure(
    `<div data-command-palette="true"><section role="group">
      ${row('on', true)}${row('plain', false)}${row('off', true, 'disabled')}</section></div>`,
    `const section = document.querySelector('section').getBoundingClientRect()
    const rect = (el) => el.getBoundingClientRect()
    const on = document.getElementById('on')
    return [
      { left: rect(on).left - section.left, right: section.right - rect(on).right, height: rect(on).height,
        text: rect(on.firstChild).left - section.left, radius: style('on').borderRadius, ring: style('on').boxShadow },
      style('plain').boxShadow, style('off').boxShadow]`,
    `:root { --ring: #3871e1; } @layer utilities { section { position: relative; width: 560px; }
      button { position: absolute; inset-inline: 0; display: flex; width: 100%; height: 28px; padding: 0 12px; } }`,
  )
  assert.match(box.ring, /inset/)
  delete box.ring
  assert.deepEqual(box, { left: 6, right: 6, height: 28, text: 12, radius: '6px' })
  assert.deepEqual([plain, disabled], ['none', 'none'])
})
