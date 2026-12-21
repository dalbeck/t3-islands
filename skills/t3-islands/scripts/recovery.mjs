// Only the CLI may change published themes. Keep backups outside T3 userdata.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  cssLimit,
  inspect,
  installedApp,
  managedCSS,
  safety,
} from './compatibility.mjs'

export const variants = {
  islands: 'Islands',
  'islands-tinted': 'Islands Tinted',
  'islands-t3-code': 'Islands · T3 Code',
  'islands-t3-chat': 'Islands · T3 Chat',
  'islands-grove': 'Islands · Grove',
  'islands-ocean': 'Islands · Ocean',
  'islands-ember': 'Islands · Ember',
  'islands-iris': 'Islands · Iris',
}

// Each private build ships both complete 61-role palettes. Retain added
// roles and customized colors, but reject empty or truncated palettes.
function palette(colors) {
  return (
    colors &&
    !Array.isArray(colors) &&
    typeof colors === 'object' &&
    Object.keys(colors).length >= 61 &&
    colors.canvas &&
    colors.text &&
    colors.sidebar &&
    Object.values(colors).every(
      (value) =>
        typeof value === 'string' &&
        /^(?:#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})|(?:oklch|rgba?|hsla?|color)\([^;{}]+\))$/i.test(
          value.trim(),
        ),
    )
  )
}

function readTheme(dir, id) {
  const path = join(dir, id + '.json')
  let raw
  try {
    if (!lstatSync(dir).isDirectory() || !lstatSync(path).isFile())
      return { state: 'unsafe' }
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    return { state: error.code === 'ENOENT' ? 'missing' : 'unreadable' }
  }
  let theme
  try {
    theme = JSON.parse(raw)
  } catch {
    return { state: 'corrupt', raw }
  }
  const css = theme?.css
  const cssSize = typeof css === 'string' ? css.length : null
  // A readable document can be a deliberate replacement or a newer schema.
  // Flag it without rolling back the user's edits, even if checks fail.
  let state = 'healthy'
  if (theme?.name !== variants[id]) state = 'unmanaged'
  else if (
    theme.version !== 1 ||
    theme.appearance !== 'dark' ||
    !palette(theme.colors) ||
    !palette(theme.variants?.light)
  )
    state = 'invalid-palette'
  else if (cssSize > cssLimit) state = 'oversize'
  else if (
    !managedCSS(css) ||
    !css.includes('data-sidebar-row') ||
    !css.includes('data-chat-header')
  )
    state = 'invalid-css'
  return { state, raw, cssSize }
}

function backup(dir, id, raw) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw Error('Unsafe backup directory')
  const path = join(dir, id + '.json')
  const temp = path + '.' + randomUUID()
  try {
    writeFileSync(temp, raw, { mode: 0o600, flag: 'wx' })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

function cli(...args) {
  return execFileSync('t3', ['theme', ...args], {
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, T3CODE_HOME: join(homedir(), '.t3') },
  })
}

function repair(themes, dir, plan, run, restored) {
  const selected = () =>
    /^Environment theme: "([^"]+)"\./m.exec(run('show'))?.[1]
  const original = selected()
  // Publishing also selects. Never try to round-trip an unknown, stock or
  // unset preference. First ensure the original can be reselected by ID.
  if (!Object.hasOwn(variants, original)) return 'inactive'
  if (!plan.has(original) && readTheme(themes, original).state !== 'healthy')
    return 'selection-unavailable'
  for (const id of new Set([original, ...plan.keys()])) {
    if (!plan.has(id)) continue
    const { current, source } = plan.get(id)
    if (selected() !== original) return 'selection-changed'
    const target = readTheme(themes, id)
    if (
      target.state !== current.state ||
      target.raw !== current.raw ||
      readTheme(dir, id).raw !== source.raw
    )
      return 'file-changed'
    try {
      run('set', '--id', id, join(dir, id + '.json'))
    } finally {
      // A command can time out after publishing. Respect any intervening choice.
      if (id !== original) {
        // Recheck before retrying a timed-out selection command. It may
        // have succeeded, or the user may already have switched away.
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            if (selected() === id) run('set', original)
            break
          } catch (error) {
            if (attempt) throw error
          }
        }
      }
    }
    if (selected() !== original) return 'selection-changed'
    if (readTheme(themes, id).raw !== source.raw) return 'verification-failed'
    restored.push(id)
  }
}

export function recoverThemes({
  root,
  themes,
  missing,
  apply = false,
  run = cli,
}) {
  const dir = join(root, 'last-known-good')
  const plan = new Map()
  const restored = []
  const files = {}
  const enabled = apply && safety(missing).theme
  let error
  for (const id of Object.keys(variants)) {
    const current = readTheme(themes, id)
    let source = readTheme(dir, id)
    if (enabled && current.state === 'healthy' && source.raw !== current.raw) {
      try {
        backup(dir, id, current.raw)
        source = current
      } catch {
        error = 'backup-failed'
      }
    }
    const backedUp = source.state === 'healthy'
    files[id] = {
      state: current.state,
      cssSize: current.cssSize ?? null,
      backedUp,
    }
    if (!enabled || !backedUp) continue
    // A validated snapshot establishes prior ownership. Refuse to replace
    // malformed files that identify another palette under a reused ID.
    if (
      current.state === 'missing' ||
      (current.state === 'corrupt' &&
        (source.raw.startsWith(current.raw) ||
          /"name"\s*:\s*"([^"]+)"/.exec(current.raw)?.[1] === variants[id]))
    )
      plan.set(id, { current, source })
  }
  if (plan.size && !error) {
    try {
      error = repair(themes, dir, plan, run, restored)
    } catch {
      error = 'cli-failed'
    }
    for (const id of plan.keys()) {
      const { state, cssSize } = readTheme(themes, id)
      Object.assign(files[id], { state, cssSize: cssSize ?? null })
    }
  }
  const ok =
    !error && Object.values(files).every((file) => file.state === 'healthy')
  return { ok, cssLimit, files, restored, error }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv[2] !== 'restore') throw Error('Expected restore')
  const root = join(homedir(), '.local/share/t3-islands')
  const themes = join(homedir(), '.t3/userdata/themes')
  const { missing } = inspect(installedApp())
  const report = recoverThemes({ root, themes, missing, apply: true })
  console.log(JSON.stringify({ missing, ...report }, null, 2))
  if (!report.ok || !safety(missing).theme) process.exitCode = 1
}
