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
import { inFlightLastRail, inFlightRail } from '../skills/t3-islands/scripts/in-flight.mjs'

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
async function measure(body, script, style = '') {
  assert.ok(chrome, 'Set CHROME_PATH to a Chrome or Chromium binary')
  const dir = mkdtempSync(join(tmpdir(), 'islands-layout-'))
  try {
    const file = join(dir, 'page.html')
    writeFileSync(file, `<!doctype html><html class="dark"><meta charset="utf-8">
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
