// Full macOS setup in one command: private state, all eight themes and the
// login helper. Safe to rerun, which is also how to update.
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { installedApp } from './compatibility.mjs'
import { findCommand } from './launch-agent.mjs'
import { variants } from './recovery.mjs'

const read = (path, fallback) =>
  existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback

// Every problem at once, each with its fix, so one pass is enough.
export function problems({ platform, node, cli, app, server, groups }) {
  if (platform !== 'darwin')
    return ['The helper needs macOS. Elsewhere, install a theme file on its own.']
  const out = []
  if (!(parseInt(node, 10) >= 24))
    out.push(`Node.js 24 or later is required. This is ${node}.`)
  if (!cli) out.push('The t3 command is not on your PATH. Install the T3 CLI.')
  if (!app) out.push('T3 Code is not in /Applications. Move it there.')
  if (!server) out.push('T3 Code is not running. Open it.')
  else if (server.orchestrationProtocolVersion !== 2)
    out.push('This T3 Code version is not supported. Update T3 Code.')
  if (!groups)
    out.push('Thread groups are off. Turn on Settings → Labs → Thread groups.')
  return out
}

// Create only what is missing. An existing installation keeps its start date,
// sidebar mode, linked Mac and group IDs.
export function prepare(root, env, { includeExisting = false, now = Date.now() } = {}) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const path = join(root, 'auto-config.json')
  const saved = read(path)
  if (saved && saved.env !== env)
    throw Error(`${path} belongs to another T3 environment. Move it aside to start over.`)
  const config = saved ?? { env, since: now }
  if (includeExisting) config.since = 0
  if (!saved || includeExisting) {
    writeFileSync(path + '.tmp', JSON.stringify(config), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  }
  const groups = join(root, 'groups.json')
  if (!existsSync(groups)) writeFileSync(groups, '{}', { mode: 0o600 })
  return config
}

// Publishing a theme also selects it. Finish on the variant already in use, or
// on Islands when another theme was active.
export async function publishThemes({ root, themes, run, now = Date.now(), wait = 2000 }) {
  const selected = () => /^Environment theme: "([^"]+)"\./m.exec(run('show'))?.[1]
  const before = selected()
  const final = Object.hasOwn(variants, before ?? '') ? before : 'islands'
  const backup = join(root, 'history', 'themes-' + now)
  // T3 refuses a publish while a running helper holds the themes folder.
  const publish = async (...command) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return run('set', ...command)
      } catch (error) {
        if (attempt === 4) throw error
        await delay(wait)
      }
    }
  }
  for (const id of [...Object.keys(variants).filter((id) => id !== final), final]) {
    const published = join(themes, id + '.json')
    if (existsSync(published)) {
      mkdirSync(backup, { recursive: true, mode: 0o700 })
      copyFileSync(published, join(backup, id + '.json'))
    }
    await publish('--id', id, join(root, 'themes', id + '.json'))
  }
  // A running helper can refresh its own selection between two publishes.
  if (selected() !== final) await publish(final)
  if (selected() !== final) throw Error('Could not select ' + variants[final])
  return final
}

export async function waitForHelper(path, after, { timeout = 60000, step = 500 } = {}) {
  const deadline = Date.now() + timeout
  for (;;) {
    let status
    try {
      status = read(path)
    } catch {
      /* The helper is replacing the file. */
    }
    if (status?.state === 'connected' && Date.parse(status.at) >= after)
      return status
    if (Date.now() >= deadline) return null
    await delay(step)
  }
}

async function main() {
  process.umask(0o077)
  const args = process.argv.slice(2)
  const unknown = args.find((arg) => arg !== '--include-existing')
  if (unknown) throw Error('Unknown option ' + unknown)
  const root = join(homedir(), '.local/share/t3-islands')
  const data = join(homedir(), '.t3/userdata')

  let server, app
  try {
    const { origin } = read(join(data, 'server-runtime.json'))
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Not local')
    const response = await fetch(origin + '/.well-known/t3/environment', {
      signal: AbortSignal.timeout(6000),
      redirect: 'error',
    })
    if (response.ok) server = await response.json()
  } catch {
    /* Reported below. */
  }
  try {
    app = installedApp()
  } catch {
    /* Reported below. */
  }
  const found = problems({
    platform: process.platform,
    node: process.versions.node,
    cli: findCommand('t3'),
    app,
    server,
    // T3 leaves the setting out of the file while it is off.
    groups: read(join(data, 'settings.json'), {}).threadGroupsEnabled === true,
  })
  if (found.length)
    throw Error('Fix the following, then run setup again.\n- ' + found.join('\n- '))

  const node = (script, ...rest) =>
    execFileSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...rest], {
      stdio: 'inherit',
    })
  const first = !existsSync(join(root, 'auto-config.json'))
  const config = prepare(root, server.environmentId, {
    includeExisting: args.includes('--include-existing'),
  })
  let theme
  if (!config.groupsOnly) {
    node('../../../src/build.mjs', '--local')
    theme = await publishThemes({
      root,
      themes: join(data, 'themes'),
      run: (...command) =>
        execFileSync('t3', ['theme', ...command], {
          encoding: 'utf8',
          timeout: 20000,
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
    })
  }
  const started = Date.now()
  node('./launch-agent.mjs', 'install')
  const status = await waitForHelper(join(root, 'auto-status.json'), started)
  if (!status)
    throw Error('The helper is installed but has not connected. See ' + join(root, 'auto-status.json'))
  if (status.compatibility.length)
    throw Error(
      'The helper connected, but these checks failed: ' +
        status.compatibility.join(', ') +
        '. See ' +
        join(root, 'compatibility.json'),
    )
  console.log(
    `\nIslands ${status.version} is ready. The helper is connected` +
      (theme ? ` and ${variants[theme]} is selected.` : '. This Mac runs grouping only.'),
  )
  if (first && config.since > 0)
    console.log(
      'New threads are grouped by owner. To group the ones you already have, rerun with --include-existing.',
    )
}

// macOS may pass /var/folders/... in argv while Node loads /private/var/...
// Use the resolved entry path on Node versions predating import.meta.main.
const isMain = import.meta.main ?? (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
if (isMain) {
  try {
    await main()
  } catch (error) {
    // A child process has already printed its own output.
    console.error('\nSetup did not finish. ' + error.message)
    process.exitCode = 1
  }
}
