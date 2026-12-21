import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  readdirSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { normalizeSidebarMode } from '../../../src/review.mjs'
import { describe } from './version.mjs'

export function hasPendingRestore(ledger = {}, config = {}) {
  if (
    (Number.isSafeInteger(ledger.inFlightSeq) && ledger.inFlightSeq > 0) ||
    normalizeSidebarMode(config?.sidebarMode) === 'inflight'
  )
    return true
  return [
    ...Object.values(ledger.working || {}),
    ...Object.values(ledger.inFlight || {}),
    ...Object.values(ledger.review || {}),
    ...Object.values(ledger.attention || {}),
    ...Object.values(ledger.quiet?.records || {}),
  ].some((v) => !v.skip)
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.umask(0o077)
  if (process.platform !== 'darwin') throw Error('Requires macOS')
  const agents = join(homedir(), 'Library/LaunchAgents')
  // Reuse an existing installation so upgrades do not run two watchers.
  const existing = existsSync(agents)
    ? readdirSync(agents).find((name) =>
        /^com\.[a-zA-Z0-9_-]+\.t3-islands\.grouping\.plist$/.test(name),
      )
    : undefined
  const label = existing?.slice(0, -'.plist'.length) ?? 'org.t3-islands.grouping'
  const domain = 'gui/' + process.getuid()
  const root = join(homedir(), '.local/share/t3-islands')
  const bin = join(root, 'agent', 'skills', 't3-islands', 'scripts')
  const plist = join(agents, label + '.plist')
  const ctl = (...args) =>
    execFileSync('/bin/launchctl', args, { stdio: 'ignore' })
  const action = process.argv[2]
  if (!['install', 'remove', 'check'].includes(action))
    throw Error('Expected install, remove or check')
  const run = (script) =>
    execFileSync(process.execPath, [script, '--check', '--managed'], {
      stdio: 'inherit',
    })
  if (action === 'check') run(join(bin, 'watch.mjs'))
  else {
    if (action === 'install') {
      const config = join(root, 'auto-config.json')
      const saved = existsSync(config) ? JSON.parse(readFileSync(config)) : null
      const { env } = saved?.groupsOnly
        ? saved
        : JSON.parse(readFileSync(join(root, 'snapshot.json')))
      if (!env || (saved && saved.env !== env))
        throw Error('Wrong T3 environment')
      if (!saved)
        writeFileSync(config, JSON.stringify({ env, since: Date.now() }), {
          flag: 'wx',
        })
      run(fileURLToPath(new URL('./watch.mjs', import.meta.url)))
    }
    const loaded = () => {
      try {
        ctl('print', domain + '/' + label)
        return true
      } catch {
        return false
      }
    }
    if (loaded()) {
      ctl('bootout', domain + '/' + label)
      // bootout returns before the previous client finishes revoking its session.
      const deadline = Date.now() + 20000
      while (loaded()) {
        if (Date.now() >= deadline)
          throw Error('Previous helper is still exiting')
        await delay(200)
      }
    }
    if (action === 'remove') {
      const history = join(root, 'auto-history.json')
      const configPath = join(root, 'auto-config.json')
      const ledger = existsSync(history)
        ? JSON.parse(readFileSync(history))
        : {}
      const config = existsSync(configPath)
        ? JSON.parse(readFileSync(configPath))
        : {}
      if (hasPendingRestore(ledger, config)) {
        try {
          execFileSync(
            process.execPath,
            [join(bin, 'watch.mjs'), '--managed', '--restore-working'],
            { timeout: 30000 },
          )
        } catch {
          ctl('bootstrap', domain, plist)
          throw Error(
            'Could not restore outstanding groups. Helper restarted to recover them.',
          )
        }
      }
      rmSync(plist, { force: true })
      console.log('Automatic grouping disabled. Existing groups retained.')
    } else {
      mkdirSync(bin, { recursive: true })
      mkdirSync(agents, { recursive: true })
      const source = join(root, 'agent', 'src')
      mkdirSync(source, { recursive: true })
      copyFileSync(
        new URL('../../../src/review.mjs', import.meta.url),
        join(source, 'review.mjs'),
      )
      for (const f of [
        'watch.mjs',
        'in-flight.mjs',
        'linked.mjs',
        'review-groups.mjs',
        'auto-group.mjs',
        'model.mjs',
        'captains.mjs',
        'compact.mjs',
        'indicators.mjs',
        'families.mjs',
        'completion.mjs',
        'repositories.mjs',
        'working.mjs',
        'quiet.mjs',
        'avatars.mjs',
        'project-branding.mjs',
        'compatibility.mjs',
        'recovery.mjs',
        'version.mjs',
      ])
        copyFileSync(new URL(f, import.meta.url), join(bin, f))
      const version = describe()
      writeFileSync(
        join(root, 'agent', 'version.json'),
        JSON.stringify({ version }) + '\n',
      )
      const node = [
        '/opt/homebrew/opt/node@24/bin/node',
        '/opt/homebrew/bin/node',
        '/usr/local/bin/node',
        process.execPath,
      ].find(existsSync)
      const xml = (s) =>
        s
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
      writeFileSync(
        plist,
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(join(bin, 'watch.mjs'))}</string><string>--managed</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(dirname(node))}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>30</integer>
<key>ProcessType</key><string>Background</string>
</dict></plist>\n`,
      )
      execFileSync('/usr/bin/plutil', ['-lint', plist])
      ctl('bootstrap', domain, plist)
      console.log('Installed automatic grouping, Islands ' + version)
    }
  }
}
