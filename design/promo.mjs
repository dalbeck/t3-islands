// Draw the README images: `node design/promo.mjs`. Colors come from the theme
// files. Every owner, project, thread and number in the pictures is made up.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { marker } from '../skills/t3-islands/scripts/captains.mjs'
import { headingCSS } from '../skills/t3-islands/scripts/repositories.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const comp = read('islands.html')
const fonts = comp.split('\n').filter((line) => line.startsWith('@font-face')).join('\n')
const symbols = comp.match(/<symbol[\s\S]*?<\/symbol>/g).join('')
const { github } = JSON.parse(read('../src/providers.json'))

function palette(file, mode) {
  const theme = JSON.parse(read(`../themes/${file}.json`))
  const colors = mode === 'dark' ? theme.colors : { ...theme.colors, ...theme.variants.light }
  const start = theme.css.indexOf(mode === 'dark' ? ':root.dark {' : ':root:not(.dark) {')
  const own = (name) => theme.css.slice(start).match(new RegExp(`--islands-${name}: ([^;]+);`))[1]
  const syntax = mode === 'dark'
    ? { good: '#8ec39d', bad: '#f57e84', key: '#cf8e6d', str: '#6aab73', fn: '#56a8f5', shade: '#000', bars: '#69bbff', pill: '#263f66', onpill: '#c5dcff' }
    : { good: '#2a7044', bad: '#b8404a', key: '#0033b3', str: '#067d17', fn: '#00627a', shade: '#33415c', bars: '#1164bd', pill: '#dbe8ff', onpill: '#2354a3' }
  const vars = {
    canvas: colors.canvas, text: colors.text, muted: colors.textMuted, line: colors.border,
    accent: colors.accent, onaccent: colors.accentForeground, focus: colors.focus, well: colors.surface,
    side: colors.sidebar, sidetext: colors.sidebarForeground, sidemuted: colors.sidebarMutedForeground,
    active: colors.sidebarRowActive, hover: colors.sidebarRowHover, bubble: colors.messageSurface,
    onbubble: colors.messageForeground, code: colors.codeBackground, warn: colors.warningForeground,
    frame: own('frame'), edge: own('edge'), ...syntax,
  }
  return Object.entries(vars).map(([name, value]) => `--${name}:${value}`).join(';')
}

const icon = (id, cls = '') => `<svg class="i ${cls}"><use href="#${id}"/></svg>`
const path = (d, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24"><path d="${d}"/></svg>`
const mark = `<svg class="gh" viewBox="${github.box}">${github.layers
  .map((layer) => `<path fill="${layer.fill}" d="${layer.d}"/>`).join('')}</svg>`
const pulse = 'M2 12h5l3-9 4 18 3-9h5'
const folder = 'M3 6h6l2 2h10v12H3ZM3 11h18'
const settled = 'M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M8 12l3 3 5-6'
// The helper's own Captain shield and repository icon.
const drawing = (css) => css.match(/url\("data:image\/svg\+xml,[^"]+"\)/)[0]
const shield = '<b class="shield"></b>'
const repoIcon = '<b class="src"></b>'
// The working bars from src/review.mjs, stopped partway through their animation.
const bars = '<svg class="bars" viewBox="0 0 24 24"><path d="M4 8V16M12 3V21M20 8.5V15.5"/></svg>'
const dot = '<b class="dot"></b>'

const section = (glyph, name, count = '') =>
  `<div class="sec">${path(glyph)}${name}<span class="end">${count}</span></div>`
const group = (lead, name, count, { open, activity = '' } = {}) =>
  `<div class="grp">${icon(open ? 'ChevronDown' : 'ChevronRight')}${lead}<b>${name}</b><span class="end"><tt>${activity}</tt><em>${count}</em></span></div>`
const repo = (name) => `<div class="repo">${repoIcon}${name}<i></i></div>`
const row = (title, meta, { cls = '', end = '' } = {}) =>
  `<div class="row ${cls}">${cls === 'cap' ? shield : ''}<div class="t"><span>${title}</span>${end}</div><div class="m">${meta}</div></div>`
const from = (name, detail = '') => `${repoIcon}<span>${name}</span><span>${detail}</span>`
const tree = (id) => `${icon('Monitor')}<span>WT ${id}</span>`

// In Flight mode, where running and finished threads share one group.
const sidebar = `<aside class="isle side">
  <div class="find">${icon('Search')}Search<span class="end">${icon('ListFilter')}${icon('FolderPlus')}${icon('SquarePen')}</span></div>
  <div class="flight">
  ${group(path(pulse), 'In Flight', 4, { open: true, activity: '◌ 3 ● 1' })}
  ${row('Plan the spring release', from('ferry-map', '↳ 2  ◌ 1  ● 1'), { cls: 'cap', end: bars })}
  ${row('Draw ferry routes on the map', from('ferry-map', 'WT 4b7e19'), { cls: 'kid on', end: bars })}
  ${row('Add a high contrast legend', from('ferry-map', '&lt;1h'), { cls: 'kid last', end: dot })}
  ${row('Speed up tide lookups', from('tide-tables'), { end: bars })}
  </div>
  ${section(folder, 'Active')}
  ${group(mark, 'acme', 4, { open: true })}
  ${repo('ferry-map')}
  ${row('Write the timetable import', tree('a03c5d'))}
  ${row('Test holiday schedules', tree('91fe26'))}
  ${repo('tide-tables')}
  ${row('Cache station forecasts', tree('c8d240'))}
  ${row('Check the spring tide dates', tree('57ab0e'))}
  ${group(mark, 'demo-team', 6)}
  ${group(mark, 'example-user', 3)}
  <div class="foot">${section(settled, 'Settled', 12)}
  <div class="bar">${icon('Settings2')}${icon('GitPullRequest')}${icon('ChartNoAxesColumn')}</div></div>
</aside>`

const code = `<div class="code"><header>routes.ts<span class="end">${icon('Copy')}</span></header><pre>
<k>export function</k> <f>drawRoute</f>(stops: Stop[]) {
  <k>const</k> line = <f>smooth</f>(stops.<f>map</f>(toPoint))
  <k>return</k> {
    line,
    label: <s>\`\${stops.length} stops\`</s>,
    color: tide.isHigh ? <s>'deep'</s> : <s>'shoal'</s>,
  }
}</pre></div>`

const chat = `<main class="isle chat"><div class="col">
  <p class="you">Draw each ferry route as a smooth line, and color it by the tide.</p>
  <p class="work">Worked for 48s ${icon('ChevronRight')}</p>
  <p>Routes now follow a <strong>smooth line</strong> between stops. The color changes with the tide, so shallow crossings stand out.</p>
  ${code}
  <p>All 24 tests pass, including two new ones for routes with a single stop.</p>
  <p class="work">${icon('FileDiff')} 3 files changed <g>+46</g> <r>−12</r></p>
  <div class="ask"><span><u></u>Show the crossing time beside each line</span>
    <div>${icon('Paperclip')}<span class="end">High ${icon('ChevronDown')}<b>${icon('ArrowUp')}</b></span></div></div>
</div></main>`

const diffLine = ([kind, n, text]) => `<div class="${kind}"><i>${n}</i>${text}</div>`
const review = `<section class="tools"><nav><span class="tab">${icon('FileDiff')}Changes</span><span>${icon('Terminal')}Terminal</span></nav>
  <div class="isle diff"><header>3 files <g>+46</g> <r>−12</r><span class="end">${icon('GitBranch')}ferry-routes</span></header>
  <h4>${icon('ChevronDown')}src/map/routes.ts <g>+18</g> <r>−5</r></h4><pre>${[
    ['', 11, '<k>import</k> { smooth } <k>from</k> <s>\'./curve\'</s>'],
    ['', 12, ''],
    ['del', 13, 'stops.<f>forEach</f>(drawSegment)'],
    ['add', 13, '<k>const</k> line = <f>smooth</f>('],
    ['add', 14, '  stops.<f>map</f>(toPoint)'],
    ['add', 15, ')'],
    ['', 16, 'layer.<f>add</f>(line)'],
  ].map(diffLine).join('')}</pre>
  <h4>${icon('ChevronDown')}src/map/legend.ts <g>+20</g> <r>−7</r></h4><pre>${[
    ['', 4, '<k>export const</k> legend = {'],
    ['del', 5, '  route: <s>\'blue\'</s>,'],
    ['add', 5, '  deep: <s>\'High tide\'</s>,'],
    ['add', 6, '  shoal: <s>\'Low tide\'</s>,'],
    ['', 7, '}'],
  ].map(diffLine).join('')}</pre>
  <h4>${icon('ChevronRight')}test/routes.test.ts <g>+8</g></h4></div></section>`

const app = (file, mode, style = '') => `<div class="app ${mode}" style="${palette(file, mode)};${style}">
  <div class="top"><span class="lights"><i></i><i></i><i></i></span>${icon('PanelLeftClose')}
    <span class="crumb">acme / ferry-map / <b>Draw ferry routes on the map</b></span>
    <span class="end">${icon('SquareMenu')}${icon('PanelBottom')}${icon('PanelRight')}</span></div>
  ${sidebar}${chat}${review}</div>`

const base = `
*{box-sizing:border-box;margin:0}body{overflow:hidden;font:14px/1.5 Inter,sans-serif;-webkit-font-smoothing:antialiased}
.scene{position:relative;overflow:hidden}
.i{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.gh{width:15px;height:15px;flex:none}.end{margin-left:auto;display:flex;align-items:center;gap:8px}
g{color:var(--good)}r{color:var(--bad)}k{color:var(--key)}s{color:var(--str);text-decoration:none}f{color:var(--fn)}
.app{position:absolute;width:1440px;height:900px;display:grid;grid-template:44px 1fr/304px 1fr 372px;gap:0 6px;padding:0 6px 6px;
 background:var(--frame);color:var(--text);border-radius:16px}
.top{grid-column:1/-1;display:flex;align-items:center;gap:14px;padding:0 10px;color:var(--muted)}
.top b{color:var(--text);font-weight:600}.crumb{margin-left:156px}
.lights{display:flex;gap:8px}.lights i{width:12px;height:12px;border-radius:50%;background:#ff5f57}.lights i+i{background:#febc2e}.lights i+i+i{background:#28c840}
.isle{border-radius:10px;overflow:hidden;min-height:0}
.side{background:var(--side);color:var(--sidetext);padding:6px 8px;display:flex;flex-direction:column;font-size:13px}
.find{display:flex;gap:9px;align-items:center;padding:7px 8px 6px;color:var(--sidemuted)}
.sec{display:flex;align-items:center;gap:7px;padding:9px 8px 5px;font-size:12px;font-weight:500;color:var(--sidemuted)}.sec .i{width:13px;height:13px}
.flight{background:color-mix(in srgb,var(--focus) 7%,transparent);border-radius:9px;margin:3px 0 5px;padding-bottom:3px}
.grp{display:flex;align-items:center;gap:7px;height:32px;padding:0 6px 0 8px}.grp b{font-weight:700}.grp>.i{width:15px;height:15px;color:var(--sidemuted)}.grp>.i:first-child{width:12px;height:12px}
.grp em{font-style:normal;font-size:12px;font-weight:600;min-width:22px;height:22px;display:grid;place-items:center;border-radius:99px;background:var(--pill);color:var(--onpill)}
tt,.m{font:500 11.5px/17px 'JetBrains Mono',monospace;color:var(--sidemuted);white-space:pre}
.repo{display:flex;align-items:center;gap:8px;font:500 12.8px/30px 'JetBrains Mono',monospace;letter-spacing:-.025em;padding:0 10px 0 4px}.repo i{flex:1;height:1px;background:var(--line)}
.src{width:16px;height:16px;flex:none;background:${drawing(headingCSS)} center/contain no-repeat}.m .src{width:14px;height:14px}
.row{position:relative;padding:3px 9px 5px 28px;border-radius:7px;margin-bottom:1px}
.row.on{background:var(--active)}.t{display:flex;align-items:center;gap:6px;font-size:14px;line-height:23px;font-weight:500}.t span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m{display:flex;align-items:center;gap:6px}.m .i{width:13px;height:13px}
.shield{position:absolute;left:4px;top:5px;width:19px;height:19px;background:color-mix(in srgb,var(--sidetext) 82%,transparent);mask:${drawing(marker)} center/contain no-repeat}
.bars{width:14px;height:14px;flex:none;fill:none;stroke:var(--bars);stroke-width:4.5;stroke-linecap:round}
.dot{width:8px;height:8px;margin-right:3px;border-radius:50%;background:var(--good);flex:none}
.flight .row{margin-right:5px;padding-right:6px}.kid{margin-left:28px;padding-left:12px}
.kid::before,.kid::after{content:"";position:absolute;left:-15px;opacity:.4}
.kid::before{top:-2px;bottom:0;border-left:1px solid var(--sidetext)}
.kid::after{top:4px;width:22px;height:11px;border:solid var(--sidetext);border-width:0 0 1px 1px;border-end-start-radius:6px;border-left-color:transparent}
.kid.last::before{bottom:auto;height:11px}.kid.last::after{border-left-color:var(--sidetext)}
.cap::after{content:"";position:absolute;left:13px;top:27px;bottom:-1px;border-left:1px solid var(--sidetext);opacity:.4}
.foot{margin-top:auto}.bar{display:flex;gap:18px;padding:9px 8px 5px;border-top:1px solid var(--line);color:var(--sidemuted)}
.chat{background:var(--canvas);display:flex;justify-content:center;font-size:15px;line-height:1.6}
.col{width:624px;padding:30px 0 22px;display:flex;flex-direction:column;gap:18px}
.you{align-self:flex-end;max-width:440px;background:var(--bubble);color:var(--onbubble);padding:10px 15px;border-radius:12px}
.work{display:flex;align-items:center;gap:7px;font-size:13px;color:var(--muted)}
.code{background:var(--code);border-radius:8px;box-shadow:0 0 0 1px var(--line);overflow:hidden}
.code header{display:flex;padding:7px 14px;font:12.5px 'JetBrains Mono';color:var(--muted);background:color-mix(in srgb,var(--text) 6%,transparent)}
pre{font:13.5px/1.62 'JetBrains Mono',monospace}.code pre{padding:0 16px 14px}
.ask{margin-top:auto;background:var(--well);border-radius:12px;padding:14px 14px 10px 16px;box-shadow:0 0 0 1px var(--focus),0 0 0 4px color-mix(in srgb,var(--focus) 18%,transparent)}
.ask>div{display:flex;align-items:center;margin-top:20px;font-size:13px;color:var(--muted)}.ask u{display:inline-block;width:2px;height:18px;background:var(--focus);vertical-align:-3px;margin-right:2px}
.ask b{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;background:var(--accent);color:var(--onaccent)}
.tools{display:flex;flex-direction:column;min-height:0;font-size:13px}.tools nav{display:flex;gap:6px;height:38px;color:var(--muted)}
.tools nav span{display:flex;align-items:center;gap:7px;height:30px;padding:0 11px;border-radius:7px}.tools .tab{background:var(--side);color:var(--text);box-shadow:inset 0 0 0 1px var(--edge)}
.diff{flex:1;background:var(--side)}.diff header{display:flex;gap:8px;align-items:center;height:44px;padding:0 14px;border-bottom:1px solid var(--edge)}
.diff header .end{color:var(--muted);gap:6px}.diff h4{display:flex;gap:7px;align-items:center;font-size:12.5px;font-weight:550;padding:13px 12px 8px}
.diff pre{font-size:12.5px}.diff pre div{height:21px;white-space:pre}.diff pre i{display:inline-block;width:38px;padding-right:12px;text-align:right;font-style:normal;color:var(--muted);opacity:.7}
.add{background:color-mix(in srgb,var(--good) 17%,transparent)}.del{background:color-mix(in srgb,var(--bad) 16%,transparent)}
`

const scenes = {
  // The dark window in front, the light one behind it, islands lifted off the frame.
  hero: {
    width: 1600, height: 900,
    css: `.scene{background:radial-gradient(1000px 700px at 62% 20%,#6f90c6 0,#3b5382 36%,#1b2944 72%,#101828 100%);perspective:3200px}
    .stage,.app{transform-style:preserve-3d;transform-origin:0 0}
    .stage{position:absolute;left:214px;top:204px;transform:rotateX(26deg) rotateY(-14deg) rotateZ(8deg) scale(.8)}
    .app{height:810px}
    .app .side,.app .chat,.app .diff{box-shadow:0 12px 26px -8px color-mix(in srgb,var(--shade) 55%,transparent)}
    .app .side{transform:translateZ(12px)}.app .chat{transform:translateZ(6px)}.app .diff{transform:translateZ(12px)}
    .app.dark{box-shadow:-24px 60px 100px -10px #04070ee6,0 0 0 1px #ffffff1f}.app.light{box-shadow:-24px 60px 100px -10px #060b16a0}`,
    body: '<div class="stage">' + app('islands', 'light', 'left:560px;top:-350px')
      + app('islands', 'dark', 'left:0;top:0;transform:translateZ(90px)') + '</div>',
  },
  // A close, tilted view of the grouped sidebar. Focus falls off to both sides.
  sidebar: {
    width: 1600, height: 900,
    css: `.scene{background:#26282c;perspective:2400px}
    .app{transform-origin:0 0}
    .haze{position:absolute;inset:0;backdrop-filter:blur(5px);mask:linear-gradient(97deg,transparent 62%,#000 92%)}
    .dim{position:absolute;inset:0;background:linear-gradient(97deg,transparent 58%,#0f1013a0 100%)}`,
    body: app('islands', 'dark', 'left:70px;top:-150px;transform:rotateX(12deg) rotateY(17deg) rotateZ(-3deg) scale(1.86)')
      + '<div class="haze"></div><div class="dim"></div>',
  },
  // One window per palette, split between its dark and light versions.
  palettes: {
    width: 1600, height: 760,
    css: `.scene{background:#e4e6eb;display:grid;grid-template:repeat(2,1fr)/repeat(4,1fr);gap:26px 28px;padding:44px 44px 34px}
    figure{display:flex;flex-direction:column;gap:13px;min-height:0}
    .win{position:relative;flex:1;border-radius:11px;overflow:hidden;box-shadow:0 18px 34px -14px #27334a80,0 0 0 1px #27334a24}
    .win .app{left:0;top:0;transform-origin:0 0;transform:scale(.62);border-radius:0;width:1440px}
    .win .light{clip-path:polygon(376px 0,100% 0,100% 100%,216px 100%)}
    figcaption{font-size:16px;font-weight:600;color:#26282c;text-align:center}`,
    body: [
      ['islands', 'Islands'], ['islands-tinted', 'Islands Tinted'], ['islands-t3-code', 'T3 Code'], ['islands-t3-chat', 'T3 Chat'],
      ['islands-grove', 'Grove'], ['islands-ocean', 'Ocean'], ['islands-ember', 'Ember'], ['islands-iris', 'Iris'],
    ].map(([file, name]) => `<figure><div class="win">${app(file, 'dark')}${app(file, 'light')}</div><figcaption>${name}</figcaption></figure>`).join(''),
  },
}

function findChrome() {
  const shells = join(homedir(), '.t3/tools/chrome-headless-shell/mac-arm64')
  const versions = existsSync(shells) ? readdirSync(shells).sort().reverse() : []
  return [
    process.env.CHROME_PATH,
    ...versions.map((version) => join(shells, version, 'chrome-headless-shell')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((file) => file && existsSync(file))
}

const chrome = findChrome()
if (!chrome) throw Error('Set CHROME_PATH to a Chrome or Chromium binary')
const dir = mkdtempSync(join(tmpdir(), 'islands-promo-'))
try {
  for (const [name, { width, height, css, body }] of Object.entries(scenes)) {
    const page = join(dir, name + '.html')
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>${fonts}${base}.scene{width:${width}px;height:${height}px}${css}</style>
<svg width="0" height="0" style="position:absolute">${symbols}</svg><div class="scene">${body}</div>`)
    const out = fileURLToPath(new URL(`../docs/images/${name}.png`, import.meta.url))
    execFileSync(chrome, [
      '--headless', '--hide-scrollbars', '--no-first-run', '--force-device-scale-factor=1.5',
      `--window-size=${width},${height}`, '--user-data-dir=' + join(dir, 'profile'),
      '--virtual-time-budget=2000', '--screenshot=' + out, pathToFileURL(page).href,
    ], { stdio: 'ignore', timeout: 60000 })
    console.log('docs/images/' + name + '.png')
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
