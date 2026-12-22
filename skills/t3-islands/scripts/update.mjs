// Tell people about a new Islands release, and install it when they ask.
// The helper only checks. Nothing is downloaded until someone runs this file.
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = 'dalbeck/t3-islands'
export const updateCommand = '~/.local/share/t3-islands/update'
export const releaseVersion = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/
const day = 24 * 3600000

export function newer(latest, current) {
  // A build after a release reads "0.3.0+738e512". Compare the release alone.
  const base = String(current).split('+')[0]
  if (!releaseVersion.test(latest) || !releaseVersion.test(base)) return false
  const [a, b] = [latest, base].map((v) => v.split('.').map(Number))
  const at = a.findIndex((n, i) => n !== b[i])
  return at >= 0 && a[at] > b[at]
}

// GitHub leaves drafts and prereleases out of "latest".
export async function latestRelease(get = fetch) {
  const response = await get(`https://api.github.com/repos/${repo}/releases/latest`, {
    signal: AbortSignal.timeout(15000),
    headers: { accept: 'application/vnd.github+json' },
  })
  if (!response.ok) throw Error('GitHub returned ' + response.status)
  const { tag_name: tag } = await response.json()
  const version = typeof tag === 'string' && tag[0] === 'v' ? tag.slice(1) : ''
  if (!releaseVersion.test(version)) throw Error('Unexpected release tag')
  return version
}

export function updateTracker({
  version,
  state = {},
  save,
  notify,
  changed = () => {},
  now = Date.now,
  latest = latestRelease,
}) {
  let running = false
  let retryAt = 0
  const available = () => (newer(state.latest, version) ? state.latest : null)
  async function tick() {
    const age = now() - (state.checkedAt ?? 0)
    if (running || now() < retryAt || (age >= 0 && age < day)) return
    running = true
    try {
      const before = available()
      state.latest = await latest()
      state.checkedAt = now()
      const found = available()
      const tell = found && state.notified !== found
      if (tell) state.notified = found
      save(state)
      if (found !== before) changed()
      if (tell) notify(found)
    } catch {
      // Being offline is normal. Keep the last answer and try again later.
      retryAt = now() + 3600000
    } finally {
      running = false
    }
  }
  return { available, tick }
}

// A pseudo-element is the only text a theme can add. It cannot be a button.
export function updateCSS(version) {
  if (!version) return ''
  if (!releaseVersion.test(version)) throw Error('Invalid release')
  return `
[data-slot="sidebar-footer"]::before {
  content: "Islands ${version} is available\\A Run ${updateCommand}";
  white-space: pre-line;
  overflow-wrap: anywhere;
  padding: .375rem .5rem;
  border-radius: 8px;
  background-color: var(--islands-inset);
  box-shadow: inset 0 0 0 1px var(--islands-edge);
  color: var(--sidebar-foreground);
  font-size: .6875rem;
  line-height: 1.45;
}`
}

// Unpack the release and return its setup script.
export async function download(version, dir, get = fetch) {
  const response = await get(
    `https://github.com/${repo}/archive/refs/tags/v${version}.tar.gz`,
    { signal: AbortSignal.timeout(60000) },
  )
  if (!response.ok) throw Error('GitHub returned ' + response.status)
  const file = join(dir, 'release.tar.gz')
  writeFileSync(file, Buffer.from(await response.arrayBuffer()))
  execFileSync('/usr/bin/tar', ['-xzf', file, '-C', dir, '--strip-components', '1'])
  const scripts = join(dir, 'skills/t3-islands/scripts')
  const source = readFileSync(join(scripts, 'version.mjs'), 'utf8')
  if (/^export const release = '([^']+)'$/m.exec(source)?.[1] !== version)
    throw Error('The download does not match release ' + version)
  return join(scripts, 'setup.mjs')
}

async function main() {
  process.umask(0o077)
  const args = process.argv.slice(2)
  const unknown = args.find((arg) => arg !== '--check')
  if (unknown) throw Error('Unknown option ' + unknown)
  const path = join(homedir(), '.local/share/t3-islands/agent/version.json')
  if (!existsSync(path))
    throw Error('Islands is not set up on this Mac. Follow https://github.com/' + repo + '#install-on-a-mac')
  const { version } = JSON.parse(readFileSync(path, 'utf8'))
  const latest = await latestRelease()
  if (!newer(latest, version)) {
    console.log(`Islands ${version} is up to date. The latest release is ${latest}.`)
    return
  }
  console.log(`Islands ${latest} is available. This Mac has ${version}.`)
  console.log(`https://github.com/${repo}/releases/tag/v${latest}`)
  if (args.includes('--check')) return
  const dir = mkdtempSync(join(tmpdir(), 't3-islands-'))
  try {
    const setup = await download(latest, dir)
    execFileSync(process.execPath, [setup], { cwd: dir, stdio: 'inherit' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await main()
  } catch (error) {
    // Setup has already printed its own problems.
    console.error('\nThe update did not finish. ' + error.message)
    process.exitCode = 1
  }
}
