import test from 'node:test'
import assert from 'node:assert/strict'
import { compactRules, markOwners, reviewCSS } from './review.mjs'
import { withCaptains } from '../skills/t3-islands/scripts/captains.mjs'

test('packing preserves string contents, descendant selectors and calc arithmetic', () => {
  const input = `/* private */ li[data-name="a > b, c"] > span :is(a, b) {
    content: '↳ 2  ·  8d';
    background: url("data:image/svg+xml,%3Csvg%3E");
    padding: calc(1rem + 2px);
  }`
  const expected = `li[data-name="a > b, c"]>span :is(a,b){content: '↳ 2  ·  8d';background: url("data:image/svg+xml,%3Csvg%3E");padding: calc(1rem + 2px);}`
  assert.equal(compactRules(input), expected)
  assert.equal(compactRules(expected), expected)
})

test('repository order replaces generic sibling scans only while the whole layout fits', () => {
  const env = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const group = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  const owners = { groups: { [env + '/org']: { id: group } } }
  const base = markOwners('/* custom */' + reviewCSS(), reviewCSS())
  const layout = (n) => ({
    repos: {
      blocks: [
        {
          group,
          items: [
            {
              label: 'tools',
              families: [],
              singles: Array.from(
                { length: n },
                (_, i) =>
                  'cccccccc-cccc-cccc-cccc-' + String(i).padStart(12, '0'),
              ),
            },
          ],
        },
      ],
    },
  })
  const render = (s, n) => withCaptains(s, env, [], layout(n), owners)
  const css = render(base, 10)
  assert.equal(render(css, 10), css)
  assert.ok(css.startsWith('/* custom */'))
  assert.match(css, /--repo-count:/)
  assert.doesNotMatch(
    css,
    /nth-child\(1 of li\[data-thread-item\].*?:not\(:has\(/,
  )
  const large = render(css, 600)
  assert.ok(large.length < 100000)
  assert.doesNotMatch(large, /--repo-count:/)
  assert.match(large, /nth-child\(1 of li\[data-thread-item\].*?:not\(:has\(/)
  assert.equal(render(large, 10), css)
})

test('a tight budget drops owner images before repository headings', () => {
  const env = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const group = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  const base = markOwners(reviewCSS(), reviewCSS())
  const groups = {
    [env + '/github.com/tools']: { id: group, icon: { name: 'github' } },
  }
  const sidebar = {
    repos: {
      blocks: [
        { group, items: [{ label: 'tools', families: [], singles: [env] }] },
      ],
    },
  }
  const marks = { 'github.com/tools': 'iVBORw0KGgo' + 'a'.repeat(7500) }
  const render = (prefix, marks) =>
    withCaptains(prefix + base, env, [], sidebar, { groups, marks })
  assert.match(render('', marks), /data:image\/png/)
  const prefix = 'x'.repeat(99990 - render('', {}).length)
  const full = render(prefix, marks)
  assert.match(full, /--repo-count:/)
  assert.doesNotMatch(full, /data:image\/png/)
  assert.ok(full.length <= 100000)
})

test('managed outline rows redraw working and waiting glyphs and respect reduced motion', () => {
  const env = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const css = withCaptains(markOwners(reviewCSS(), reviewCSS()), env, [], {}, { groups: {}, marks: {} })
  assert.ok(css.includes('[data-testid="sidebar-row-outline"] span.text-info-foreground>svg[aria-hidden="true"]:has(>path:first-child[d="M10.1 2.182a10 10 0 0 1 3.8 0"])'))
  assert.equal(css.match(/{d: path\("M\d+ \d+V\d+"\)/g)?.length, 3)
  assert.ok(css.includes('path:nth-child(n+4){display: none;'))
  assert.match(css, /prefers-reduced-motion: no-preference\)\{>path:nth-child\(-n\+3\)\{[^}]*animation-name: islands-working-bars;/)
  assert.ok(css.includes('content: "Working";pointer-events: none;'))
  const waiting = 'path:first-child[d="M10.1 2.18a9.93 9.93 0 0 1 3.8 0"]'
  assert.ok(css.includes(`span.text-muted-foreground>svg[aria-hidden="true"]:has(>${waiting})`))
  assert.ok(css.includes('color: var(--warning,#b57415);'))
  assert.ok(css.includes('M12 2a10 10 0 1 1 0 20a10 10 0 1 1 0-20ZM9.5 8.5v7M14.5 8.5v7'))
  assert.ok(css.includes('>:not(:first-child){display: none;'))
  assert.ok(css.includes(`span.text-muted-foreground:has(>svg[aria-hidden="true"]:hover>${waiting})::after{content: "Waiting";`))
})
