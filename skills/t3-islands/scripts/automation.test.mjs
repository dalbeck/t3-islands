import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  checks,
  findMissing,
  inspectHooks,
  safety,
  checkThemes,
  featureReport,
} from './compatibility.mjs'
import { namespaces, projectLogo } from './project-branding.mjs'
import { select, projectFor, threadFor } from './auto-group.mjs'
import { publishCaptains } from './captains.mjs'
import { ownerStyles, reviewCSS, markOwners } from '../../../src/review.mjs'

const env = 'abcdef00-0000-0000-0000-000000000000'
const mark =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aV0AAAAASUVORK5CYII='
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'islands-auto-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const folder of ['icons', 'themes', 'published'])
    mkdirSync(join(dir, folder))
  return dir
}
const repo = {
  id: 'p',
  createdAt: '2026-05-01',
  repositoryIdentity: {
    provider: 'github',
    owner: 'Studio',
    canonicalKey: 'github.com/studio/app',
  },
}
test('a new owner gains a native group, Review ordering and its header avatar on the selected palette only', (t) => {
  const root = temp(t),
    dir = join(root, 'published')
  const p = projectFor(env, repo, {})
  const row = threadFor({
    id: 'new',
    projectId: p.id,
    createdAt: repo.createdAt,
    status: 'completed',
  })
  const groups = {}
  const [op] = select({
    env,
    since: 1,
    threads: new Map([[row.id, row]]),
    projects: new Map([[p.id, p]]),
    handled: new Set(),
    groups,
  })
  const review = reviewCSS([])
  const style = markOwners(
    ':root {--islands-frame: white;}' + review + '/* custom */',
    review,
  )
  const name = 'islands.json',
    path = join(dir, name)
  const theme = { name: 'Islands', css: style }
  for (const folder of [dir, join(root, 'themes')])
    writeFileSync(join(folder, name), JSON.stringify(theme))
  let writes = 0
  const run = (command, flag, id, file) => {
    if (command === 'show') return 'Environment theme: "islands".'
    assert.deepEqual([command, flag, id], ['set', '--id', 'islands'])
    writeFileSync(path, readFileSync(file))
    writes++
  }
  const layout = { groups, marks: { 'github.com/studio': mark } }
  assert.equal(publishCaptains(root, dir, env, [], run, layout), 'published')
  const updated = JSON.parse(readFileSync(path)).css
  assert.ok(updated.includes('group:active:' + op.after.id))
  assert.ok(
    updated.includes('data-sidebar-parent="group:active:' + op.after.id),
  )
  assert.ok(updated.includes('data:image/png;base64,' + mark))
  assert.ok(updated.includes('/* custom */'))
  assert.equal(publishCaptains(root, dir, env, [], run, layout), 'current')
  assert.equal(writes, 1)
  const sidebar = { review: [op.after.id], captains: [env] }
  assert.equal(
    publishCaptains(root, dir, env, [], run, { ...layout, sidebar }),
    'published',
  )
  const split = JSON.parse(readFileSync(path)).css
  assert.match(split, /span:last-child::before/)
  assert.match(split, /span.text-start.text-sm::before/)
  assert.equal(publishCaptains(root, dir, env, [], run, layout), 'published')
  assert.equal(JSON.parse(readFileSync(path)).css, updated)
  assert.ok(checkThemes(dir, ['islands']))
  assert.equal(checkThemes(dir, ['islands', 'missing']), false)
  assert.doesNotMatch(
    ownerStyles(updated, env, groups, {
      'github.com/studio': 'bad");url(https://invalid)',
    }),
    /data:image|invalid/,
  )
  assert.throws(() => ownerStyles('no delimiters', env, groups))
})
test('new projects get a cached mark exactly once, respecting explicit icons, manual clears and old projects', (t) => {
  const root = temp(t)
  const p = projectFor(env, repo, {})
  const ids = new Set()
  const key = 'github.com/studio'
  const file = join(root, 'icons', 'abc.png')
  writeFileSync(file, 'test')
  const logo = (project, since = 1) =>
    projectLogo(project, root, { [key]: file }, ids, since)
  assert.equal(logo(p, p.created + 1), undefined)
  assert.equal(logo({ ...p, custom: true }), undefined)
  assert.equal(logo({ ...p, faviconPath: '/custom.ico' }), undefined)
  assert.equal(projectLogo(p, root, { [key]: '/tmp/x.png' }, ids, 1), undefined)
  assert.deepEqual(logo(p), {
    type: 'project.update',
    projectId: p.id,
    faviconPath: file,
  })
  ids.add(p.id)
  assert.equal(logo(p), undefined)
  assert.deepEqual(namespaces([p, p]), [
    { host: 'github.com', provider: 'github', namespace: 'studio' },
  ])
})
test('a broken Nightly hook disables just the affected automation', () => {
  const tokens = Object.values(checks).flat()
  const simulate = (term) => findMissing(tokens.filter((t) => t !== term))
  assert.deepEqual(simulate(''), [])
  assert.deepEqual(simulate('data-sidebar-row'), ['sidebar'])
  assert.equal(safety(simulate('m7.5 12 3 3 6-6')).theme, false)
  assert.equal(safety(simulate('data-sidebar-row')).groups, true)
  assert.equal(safety(simulate('project.update')).projects, false)
  assert.equal(safety(simulate('project.update')).theme, true)
  assert.equal(safety(simulate('expectedGroup')).groups, false)
  assert.equal(safety(simulate('senderThreadId')).families, false)
  assert.ok(Object.values(safety(['protocol'])).every((x) => !x))
  // Verify multi-buffer (>4KB) scan path matches string scan semantics.
  const pad = 'x'.repeat(8192)
  const bufs = [
    Buffer.from(pad + tokens.slice(0, 25).join(' ') + pad),
    Buffer.from(pad + tokens.slice(25).join(' ') + pad),
  ]
  assert.deepEqual(findMissing(bufs), [])
  const missingOne = [
    Buffer.from(pad),
    Buffer.from(
      pad + tokens.filter((t) => t !== 'data-diff-file-key').join(' ') + pad,
    ),
  ]
  assert.deepEqual(findMissing(missingOne), ['diff'])
})

test('grouping-only installs allow owner and family logic without themes or project edits', () => {
  const allowed = safety([], true)
  assert.deepEqual(allowed, {
    theme: false,
    groups: true,
    projects: false,
    families: true,
  })
  for (const missing of ['protocol', 'bundle', 'shell', 'grouping'])
    assert.equal(safety([missing], true).groups, false)
  assert.equal(safety(['families'], true).families, false)
  const features = featureReport([], true)
  assert.equal(features.themes, 'disabled')
  assert.equal(features.projects, 'disabled')
  assert.equal(features.grouping, 'passed')
  assert.equal(features.families, 'passed')
})

test('native cues report missing markup independently of required hooks', () => {
  const required = Object.values(checks).flat()
  const samples = {
    captainHandoffs: 'captainsEnabled thread.captain.assign claimId data-thread-move-over',
    groupSurfaces: 'group/thread-group relative data-sidebar-parent absolute start-3 sidebar-row-outline',
    projectFolders: 'data-project-folder sidebar-row-folder folder-multiline',
    activeTerminal: '"data-active-terminal":e===i?``:void 0',
    goal: 'thread status: working on a goal;icon:`working`,className:`text-info-foreground`',
    settingUp: 't.status===`preparing`?e`Setting up`',
    limited: 'lastErrorClass===`usage_limit`?`limited`:`failed`;thread status: usage limited;icon:`failed`,className:`text-warning-foreground`',
  }
  for (const omit of ['', ...Object.keys(samples)]) {
    const source = Object.entries(samples).filter(([key]) => key !== omit).map(([, value]) => value)
    const report = inspectHooks([...required, '[data-active-terminal] textarea', ...source])
    assert.deepEqual(report.missing, [])
    for (const key of Object.keys(samples))
      assert.equal(report.nativeCues[key], key === omit ? 'missing' : 'passed')
  }
})
