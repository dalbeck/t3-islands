import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { captainBoard } from './families.mjs'
import { classify, ownerKey } from './model.mjs'
process.umask(0o077)
const dir = join(homedir(), '.local/share/t3-islands')
const read = (name) => JSON.parse(readFileSync(join(dir, name + '.json')))
const data = read('snapshot')
const avatars = existsSync(join(dir, 'avatars.json')) ? read('avatars') : {}
const icons = {}
const projects = {}
for (const p of data.projects) {
  const key = p.host + '/' + p.namespace
  const path = avatars[key]
  let icon
  if (path && dirname(path) === join(dir, 'icons') && existsSync(path)) {
    icon = path.split('/').pop()
    icons[icon] ??=
      'data:image/png;base64,' + readFileSync(path).toString('base64')
  }
  projects[p.id] = {
    title: p.title,
    key: ownerKey(p),
    owner: p.owner,
    host: p.host,
    namespace: p.namespace,
    provider: p.provider,
    icon,
  }
}
function summary(t) {
  const href = t.link?.match(
    /\]\((t3-thread:\/\/v2\/[\w-]+\/[\w:.%-]+)\)$/,
  )?.[1]
  return {
    title: t.title, status: t.status, settled: t.settled, href,
    native: t.native, machine: t.machine,
  }
}
const providers = JSON.parse(
  readFileSync(new URL('../../../src/providers.json', import.meta.url), 'utf8'),
)
const roles = existsSync(join(dir, 'captains.json')) ? read('captains') : {}
const linked = existsSync(join(dir, 'linked-repositories.json')) ? read('linked-repositories') : []
const rows = captainBoard(data.env, classify(data), roles, linked)
const lookup = new Map(rows.map((t) => [t.id, t]))
function descendants(t, seen = new Set([t.id]), depth = 0) {
  return t.children.flatMap((child) => {
    if (seen.has(child.id)) return []
    seen.add(child.id)
    const row = lookup.get(child.id)
    return [
      { ...summary(child), depth },
      ...(row ? descendants(row, seen, depth + 1) : []),
    ]
  })
}
const ids = new Set(rows.map((t) => t.id))
const cards = rows
  .filter((t) => !t.child || !ids.has(t.parent))
  .map((t) => ({
    ...summary(t),
    project: t.project,
    orphan: t.child,
    lane: t.lane,
    updated: t.updated,
    input: t.input,
    needsUserAction: t.needsUserAction,
    blocked: t.blocked,
    snoozed: t.snoozed,
    prs: t.prs,
    children: descendants(t),
  }))
const board = {
  cards,
  projects,
  icons,
  providers,
  now: data.now,
  limited: data.limited,
}
const template = readFileSync(new URL('./board.html', import.meta.url), 'utf8')
const html = template.replace('/*SNAPSHOT*/', () =>
  JSON.stringify(board).replaceAll('<', '\\u003c'),
)
writeFileSync(join(dir, 'board.html'), html, { mode: 0o600 })
console.log(
  cards.length +
    ' cards, ' +
    cards.filter((t) => (t.native || t.children.length) && !t.settled).length +
    ' open captains, ' +
    cards.filter((t) => !t.href).length +
    ' without links',
)
