import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { plan } from './model.mjs'
process.umask(0o077)
process.chdir(homedir() + '/.local/share/t3-islands')
const read = (f) => JSON.parse(readFileSync(f + '.json', 'utf8'))
const data = read('snapshot')
const groups = existsSync('groups.json') ? read('groups') : {}
const args = process.argv.slice(2)
const consolidate = new Set(
  args.filter((v) => v.startsWith('--from=')).map((v) => v.slice(7)),
)
const includeCurrentOther = args.includes('--include-current-other')
const selected = args.filter(
  (v) => !v.startsWith('--from=') && v !== '--include-current-other',
)
if (
  includeCurrentOther &&
  (consolidate.size || selected.length !== 1 || selected[0] !== 'group')
)
  throw Error('Use group with --include-current-other')
if (consolidate.size && (selected.length !== 1 || selected[0] !== 'group'))
  throw Error('Use group with --from=<group ID>')
if (selected.some((type) => !['icon', 'group'].includes(type)))
  throw Error('Expected icon or group')
const changes = plan(
  data,
  existsSync('avatars.json') ? read('avatars') : {},
  groups,
  consolidate,
  includeCurrentOther,
).filter((c) =>
  consolidate.size
    ? c.type === 'group' && consolidate.has(c.before?.id)
    : !selected.length || selected.includes(c.type),
)
if (!selected.length || selected.includes('group'))
  writeFileSync('groups.json', JSON.stringify(groups))
writeFileSync('plan.json', JSON.stringify({ env: data.env, changes }))
console.log(
  'Pending changes',
  Object.fromEntries(
    ['icon', 'group'].map((type) => [
      type,
      changes.filter((x) => x.type === type).length,
    ]),
  ),
)
console.log(
  'Owner groups',
  Object.values(groups).map((g) => g.name),
)
