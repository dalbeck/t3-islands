import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import {
  nestRules,
  packer,
  refShortener,
  sharedSuffixes,
  shortRefLength,
  stripPNG,
} from './compact.mjs'
import { captainThemeCompiler, withCaptains } from './captains.mjs'
import { IN_FLIGHT_GROUP } from './in-flight.mjs'
import { buildTheme, privateCSS } from '../../../src/build.mjs'
import { compactRules, markOwners, reviewCSS } from '../../../src/review.mjs'

const uuid = (n) =>
  '10000000-0000-4000-8000-' + n.toString(16).padStart(12, '0')
const env = uuid(1)
const remote = uuid(2)
const group = uuid(3)
const list = '[data-slot="sidebar"] ul[role="presentation"]'
const exact = (key) => `[data-thread-item="${key}"]`
const short = (key) => `[data-thread-item$="${key.slice(-12)}"]`
const count = (css, text) => css.split(text).length - 1

test('a thread selector is shortened only when its ending belongs to one row', () => {
  const [a, b] = [env + ':' + uuid(10), env + ':mcp:launch:' + 'c'.repeat(64)]
  const twin = remote + ':' + uuid(10)
  assert.equal(short(a).length, shortRefLength)
  const shorten = refShortener([a, b, a])
  assert.equal(shorten(exact(a) + exact(b)), short(a) + short(b))
  // The same thread ID on a linked Mac makes both rows ambiguous.
  assert.deepEqual(sharedSuffixes([a, b, twin]), [a.slice(-12)])
  const both = refShortener([a, b, twin])
  assert.equal(both(exact(a) + exact(twin)), exact(a) + exact(twin))
  assert.equal(both(exact(b)), short(b))
  // A row that no rule mentions can share an ending too.
  assert.equal(refShortener([a, b], [a.slice(-12)])(exact(a)), exact(a))
  // Uppercase, unusual and unknown values never match by their ending.
  const upper = env + ':10000000-0000-4000-8000-00000000000A'
  const word = env + ':thread:somewhere'
  const other = env + ':' + uuid(12)
  assert.equal(
    refShortener([upper, word])(exact(upper) + exact(word) + exact(other)),
    exact(upper) + exact(word) + exact(other),
  )
})

test('managed themes shorten thread selectors and keep exact ones for ambiguous rows', () => {
  const [parent, child, single] = [uuid(20), uuid(21), uuid(22)]
  const families = [{ group, parent, children: [child] }]
  const sidebar = {
    repos: {
      blocks: [
        {
          group,
          items: [
            {
              label: 'tools',
              families: [[parent, [child]]],
              singles: [single, { environmentId: remote, threadId: child }],
            },
          ],
        },
      ],
    },
  }
  const owners = { groups: { [env + '/org']: { id: group } } }
  const base = markOwners(reviewCSS(), reviewCSS())
  const css = withCaptains(base, env, families, sidebar, owners)
  assert.ok(css.includes(short(parent)))
  assert.ok(!css.includes(exact(env + ':' + parent)))
  assert.ok(css.includes(exact(env + ':' + child)))
  assert.ok(css.includes(exact(remote + ':' + child)))
  assert.ok(!css.includes(short(child)))
  assert.equal(withCaptains(css, env, families, sidebar, owners), css)
  // The helper reports endings of rows that these facts don't contain.
  const reserved = withCaptains(
    base,
    env,
    families,
    { ...sidebar, sharedSuffixes: [parent.slice(-12)] },
    owners,
  )
  assert.ok(reserved.includes(exact(env + ':' + parent)))
  assert.ok(!reserved.includes(short(parent)))
  assert.ok(reserved.includes(short(single)))
  // A theme without managed groups keeps the exact selectors.
  assert.ok(withCaptains('', env, families).includes(exact(env + ':' + parent)))
})

test('consecutive list rules share a parent without changing their order', () => {
  const a = `${list}>li[a="}{,"]{x:1}`
  const b = `${list}:has(>li,>b){>li{x:2}}`
  assert.equal(
    nestRules(a + b),
    `${list}{>li[a="}{,"]{x:1}&:has(>li,>b){>li{x:2}}}`,
  )
  // Selector lists, plain list rules and other subjects stay as they are.
  for (const rule of [
    `${list}>li,${list}>b{x:3}`,
    `${list}{x:3}`,
    'p{x:3}',
    `@media (hover:hover){${list}>li{x:3}}`,
  ]) {
    assert.equal(nestRules(a + rule + b), a + rule + b)
  }
  assert.equal(nestRules(a), a)
  assert.equal(packer([])(''), '')
})

test('packed drawings decode to the same SVG', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><path fill="#123" d="M0 0h2"/></svg>`
  const css = (s) => `url("data:image/svg+xml,${s}")`
  const packed = compactRules(css(encodeURIComponent(svg)))
  const inner = packed.slice(css('').indexOf(',') + 1, -2)
  assert.equal(decodeURIComponent(inner), svg.replaceAll('"', "'"))
  assert.doesNotMatch(inner, /["#<>\\]/)
  assert.equal(compactRules(packed), packed)
  assert.equal(compactRules(css('%E0%A4%A')), css('%E0%A4%A'))
})

test('owner images lose metadata but keep pixels, color and orientation', () => {
  const chunk = (type, data = Buffer.alloc(0)) => {
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    return Buffer.concat([size, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)])
  }
  const png = (...chunks) =>
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', Buffer.alloc(13)),
      ...chunks,
      chunk('IDAT', deflateSync(Buffer.alloc(5))),
      chunk('IEND'),
    ]).toString('base64')
  const color = [chunk('gAMA', Buffer.alloc(4)), chunk('iCCP', Buffer.from('p'))]
  const turned = chunk('eXIf', Buffer.from('4d4d002a0112', 'hex'))
  assert.equal(
    stripPNG(
      png(
        chunk('tEXt', Buffer.from('Software')),
        ...color,
        chunk('eXIf', Buffer.from('4d4d002a')),
        chunk('pHYs', Buffer.alloc(9)),
        turned,
      ),
    ),
    png(...color, turned),
  )
  // A truncated image is not touched.
  const cut = png(chunk('tEXt')).slice(0, 56)
  assert.equal(stripPNG(cut), cut)
})

// 37 threads: five owner groups with repositories and Captain crews, and
// In Flight. The live sidebar that prompted this budget had the same shape.
function sidebarOf(extraCrews = 0) {
  let n = 100
  const digest = () =>
    'mcp:launch:' + (n++).toString(16).padStart(8, '0').repeat(8)
  const id = () => uuid(n++)
  const groups = {}
  const blocks = []
  const families = []
  const details = {}
  for (let g = 0; g < 5; g++) {
    const owner = uuid(50 + g)
    groups[`${env}/github.com/org${g}`] = { id: owner, icon: { name: 'github' } }
    const parent = id()
    const children = [digest(), digest()]
    families.push({ group: owner, parent, children })
    const activity = { running: 1, unread: 2 }
    blocks.push({
      group: owner,
      items: [
        { label: 'crew', families: [[parent, children]], singles: [], activity },
        ...['site', 'tools'].map((label) => ({
          label, families: [], singles: [id()], activity,
        })),
      ],
    })
  }
  const flight = { id: IN_FLIGHT_GROUP.id, items: [], families: [] }
  const inline = []
  const crew = (size) => {
    const parent = id()
    const children = Array.from({ length: size }, digest)
    families.push({ group: flight.id, parent, children })
    flight.families.push({ parent, children })
    for (const key of [parent, ...children]) {
      flight.items.push({ key: env + ':' + key, slot: flight.items.length + 1 })
      inline.push({ id: key, repo: 'repo-' + (inline.length % 4), group: flight.id })
      details[key] = { health: 'failing', days: 12 }
    }
  }
  crew(5)
  crew(5)
  for (let i = 0; i < extraCrews; i++) crew(5)
  flight.items.at(-1).last = true
  const totals = Object.fromEntries(
    blocks.map(({ group }) => [group, { running: 1, unread: 2 }]),
  )
  return {
    families,
    groups,
    sidebar: {
      mode: 'inflight',
      inFlight: flight,
      inFlightGroup: flight.id,
      details,
      repos: { blocks, inline, totals },
    },
  }
}

const compile = ({ families, sidebar, groups }) =>
  captainThemeCompiler(env, families, sidebar, { groups, marks: {} })(
    privateCSS(buildTheme(false).css),
  )

test('a 37-thread sidebar and each extra crew stay within the size budget', () => {
  const sizes = [0, 1, 2].map((n) => compile(sidebarOf(n)).length)
  // Allow 1.5k for the fixed group backgrounds, native folder and search styles.
  assert.ok(sizes[0] < 51500, `37 threads take ${sizes[0]} characters`)
  // One Captain with five children. This was about 9,000 characters before.
  const growth = sizes[2] - sizes[1]
  assert.ok(growth < 2500, `an extra crew takes ${growth} characters`)
  // Nothing is dropped with 15 more crews (127 threads).
  const large = compile(sidebarOf(15))
  assert.ok(large.length < 90000, `127 threads take ${large.length}`)
  for (const part of ['--repo-heading:', '--islands-detail:', '--owner-count:'])
    assert.ok(large.includes(part), part)
})

test('all managed Captains share one shield and one rail for each branch shape', () => {
  const css = compile(sidebarOf(3))
  assert.equal(count(css, '--captain-mask:url('), 1)
  assert.equal(count(css, 'content:"Captain"'), 1)
  // Rails stay hidden unless a visible family opts in.
  const rails = css.slice(css.indexOf(`>span.start-3[aria-hidden="true"]{visibility:var(--islands-family-rail,hidden)}`))
  assert.ok(rails.startsWith('>'))
  // Five owner families and five in In Flight, with a Captain and a child rule.
  assert.equal(count(css, '--islands-family-rail:visible'), 20)
})

test('private builds compact the portable rules and keep a refreshable owner block', () => {
  const plain = buildTheme(false).css
  const css = privateCSS(plain)
  assert.ok(css.length < plain.length * 0.75)
  assert.equal(count(css, '/* Islands managed owners */'), 1)
  assert.equal(compactRules(css.slice(0, 2000)), css.slice(0, 2000).trim())
  const sidebar = sidebarOf()
  const once = compile(sidebar)
  const again = captainThemeCompiler(env, sidebar.families, sidebar.sidebar, {
    groups: sidebar.groups,
    marks: {},
  })(once)
  assert.equal(again, once)
  assert.throws(() => privateCSS('p {}'), /Unexpected Review styles/)
})

test('the installer copies every module the helper imports', () => {
  const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
  const copied = read('launch-agent.mjs')
    .match(/for \(const f of \[([^\]]+)\]/)[1]
    .match(/[\w-]+\.mjs/g)
  const review = '../../../src/review.mjs'
  for (const file of [...copied, review]) {
    for (const [, name] of read(file).matchAll(/from '(\.[^']+)'/g)) {
      const module = name.split('/').at(-1)
      assert.ok([...copied, 'review.mjs'].includes(module), `${file} imports ${module}`)
    }
  }
})
