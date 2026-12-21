// Personal avatars are for group headers only. Authentication stays with gh and glab.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  statSync,
  existsSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

process.umask(0o077)
const root = join(homedir(), '.local/share/t3-islands')
const folder = join(root, 'icons')
mkdirSync(folder, { recursive: true })
const automatic = process.argv.includes('--automatic')
const names = JSON.parse(
  readFileSync(automatic ? 0 : join(root, 'owners.json')),
)
const read = (name) =>
  existsSync(join(root, name)) ? JSON.parse(readFileSync(join(root, name))) : {}
const overrides = read('brand-overrides.json')
const save = (name, data) => {
  const path = join(root, name)
  const temp = path + '.' + process.pid
  writeFileSync(temp, JSON.stringify(data, null, 2))
  renameSync(temp, path)
}
const run = (bin, ...args) =>
  execFileSync(bin, args, {
    timeout: 18000,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
const cache = new Map()
const configured = new Set()
function download(host, namespace, header = false) {
  if (
    !/^[a-z0-9][a-z0-9.-]*$/i.test(host) ||
    !namespace.split('/').every((part) => /^[a-z0-9_][a-z0-9_.-]*$/i.test(part))
  )
    return null
  const key = (header ? 'header:' : '') + host + '/' + namespace
  if (cache.has(key)) return cache.get(key)
  const path = join(
    folder,
    createHash('sha256').update(key).digest('hex').slice(0, 24) + '.png',
  )
  const tmp = path + '.' + process.pid + '.tmp'
  if (!existsSync(path) || Date.now() - statSync(path).mtimeMs > 7 * 86400000) {
    try {
      let bytes
      if (host === 'github.com') {
        const account = JSON.parse(
          run('gh', 'api', '--hostname', 'github.com', 'users/' + namespace),
        )
        if (
          (account.type !== 'Organization' &&
            !(header && account.type === 'User')) ||
          account.login.toLowerCase() !== namespace.toLowerCase()
        ) {
          cache.set(key, null)
          return null
        }
        const url = new URL(account.avatar_url)
        if (url.origin !== 'https://avatars.githubusercontent.com') return null
        url.searchParams.set('s', '96')
        bytes = run('curl', '-fsS', '--max-time', '12', url.href)
      } else {
        // Use the configured CLI for the matching GitLab host, never an arbitrary image URL.
        if (!configured.has(host)) {
          run('glab', 'auth', 'status', '--hostname', host)
          configured.add(host)
        }
        const route = 'groups/' + encodeURIComponent(namespace)
        const group = JSON.parse(
          run(
            'glab',
            'api',
            '--hostname',
            host,
            route + '?with_projects=false',
          ),
        )
        if (!group.avatar_url || group.full_path !== namespace) {
          cache.set(key, null)
          return null
        }
        bytes = run('glab', 'api', '--hostname', host, route + '/avatar')
      }
      if (
        ![
          '89504e47',
          'ffd8ffe0',
          'ffd8ffe1',
          'ffd8ffdb',
          'ffd8ffee',
          '52494646',
          '47494638',
        ].includes(bytes.subarray(0, 4).toString('hex'))
      )
        throw Error('unsupported image')
      writeFileSync(tmp, bytes)
      run('sips', '-Z', '96', '-s', 'format', 'png', tmp, '--out', tmp + '.png')
      if (
        readFileSync(tmp + '.png')
          .subarray(0, 4)
          .toString('hex') !== '89504e47'
      )
        throw Error('invalid PNG')
      renameSync(tmp + '.png', path)
    } catch {
      console.error('Could not refresh avatar for ' + key)
    } finally {
      rmSync(tmp, { force: true })
      rmSync(tmp + '.png', { force: true })
    }
  }
  const result = existsSync(path) ? path : null
  cache.set(key, result)
  return result
}
const images = read('avatars.json')
const marks = read('marks.json')
const roots = new Map()
for (const { provider, host, namespace } of names) {
  if (!['github', 'gitlab'].includes(provider) || !host || !namespace) continue
  if ((provider === 'github') !== (host === 'github.com')) continue
  const parts = namespace.split('/')
  if (provider === 'github' && parts.length !== 1) continue
  const owner = parts[0]
  const key = (host + '/' + owner).toLowerCase()
  roots.set(key, { provider, host, owner })
  while (parts.length) {
    const path = download(host, parts.join('/'))
    if (path) {
      images[host + '/' + namespace] = path
      break
    }
    if (provider === 'github') break
    parts.pop()
  }
  if (
    provider === 'gitlab' &&
    !images[host + '/' + namespace] &&
    overrides[key] &&
    existsSync(overrides[key])
  )
    images[host + '/' + namespace] = overrides[key]
}
for (const [key, { host, owner, provider }] of roots) {
  const path =
    overrides[key] ||
    download(host, owner) ||
    (provider === 'github' && download(host, owner, true))
  if (!path) continue
  const temp = join(folder, 'mark-' + process.pid + '.png')
  try {
    run('sips', '-Z', '32', '-s', 'format', 'png', path, '--out', temp)
    const data = readFileSync(temp).toString('base64')
    if (data.startsWith('iVBORw0KGgo') && data.length < 8000) marks[key] = data
  } catch {
    console.error('Unable to prepare an owner mark')
  } finally {
    rmSync(temp, { force: true })
  }
}
save('avatars.json', images)
save('marks.json', marks)
console.log(
  'Resolved',
  Object.keys(images).length,
  'project namespaces and',
  Object.keys(marks).length,
  'owner marks',
)
