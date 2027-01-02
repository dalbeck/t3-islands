// Inspect installed files read-only. Never evaluate the desktop bundle.
import {
  openSync,
  readSync,
  closeSync,
  statSync,
  readFileSync,
  existsSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export const checks = {
  sidebar: [
    'sidebar-container',
    'sidebar-inner',
    'data-sidebar-row',
    'data-sidebar-section',
    'data-sidebar-parent',
    'data-thread-item',
    'sidebar-row-outline',
    'settled-header',
    'absolute start-3',
    'min-w-0 text-start text-sm',
    'flex items-center gap-1.5 text-secondary-label text-xs',
    'min-w-0 truncate',
  ],
  review: [
    'm7.5 12 3 3 6-6',
    'text-success-foreground',
    'lastVisitedAt',
    'latestRunCompletedAt',
    'latestRunQuiet',
  ],
  panels: [
    'data-chat-column',
    'data-chat-header',
    'data-preview-panel-mode',
    'data-right-panel-tabbar',
    'data-right-panel-tab-list',
    'data-chat-canvas',
    'data-right-panel-surface-content',
    'data-workspace-area',
  ],
  conversation: [
    'data-chat-composer-stack',
    'composer-shell',
    'data-timeline-root',
    'data-work-entry-id',
    'data-message-role',
    'data-user-message-bubble',
    'chat-markdown-codeblock',
  ],
  diff: [
    'data-diff-file-key',
    'data-surface-subheader',
    'data-pull-request-summary-scroll',
  ],
  controls: [
    'data-thread-terminal-drawer',
    'data-command-palette',
    'data-settings-page-scroll',
  ],
  grouping: [
    'orchestration.subscribeShell',
    'orchestration.dispatchCommand',
    'thread.group.set',
    'expectedGroup',
    'requestCompletionMarker',
  ],
  projects: [
    'project.update',
    'faviconPath',
    'projectIcon',
    'repositoryIdentity',
  ],
  families: [
    'senderThreadId',
    'userMessageId',
    'runningSubagentCount',
    '/api/orchestration/threads/:threadId',
  ],
}
const regexMeta = /[.*+?^${}()|[\]\\]/g
const escapeRegex = (s) => s.replace(regexMeta, '\\$&')

function buildMatchers(needed) {
  const byFirst = new Map()
  for (const term of needed) {
    const ch = term[0]
    let list = byFirst.get(ch)
    if (!list) {
      list = []
      byFirst.set(ch, list)
    }
    list.push(term)
  }
  const groups = [...byFirst.values()]
  const matchers = []
  for (let i = 0; i < groups.length; i += 3) {
    const chunk = groups.slice(i, i + 3).flat()
    const dataTerms = []
    const otherTerms = []
    for (const term of chunk) {
      if (term.startsWith('data-')) dataTerms.push(term)
      else otherTerms.push(term)
    }
    const parts = []
    if (dataTerms.length) {
      parts.push(
        'data-(?:' + dataTerms.map((t) => escapeRegex(t.slice(5))).join('|') + ')',
      )
    }
    for (const term of otherTerms) parts.push(escapeRegex(term))
    matchers.push(new RegExp(parts.join('|'), 'g'))
  }
  return matchers
}

// Optional native cues can disappear without making theme writes unsafe.
// Check the pane attribute assignment separately from T3's focus selector.
const cues = {
  captainHandoffs: ['captainsEnabled', 'thread.captain.assign', 'claimId', 'data-thread-move-over'],
  groupSurfaces: ['group/thread-group relative', 'data-sidebar-parent', 'absolute start-3', 'sidebar-row-outline'],
  projectFolders: ['data-project-folder', 'sidebar-row-folder', 'folder-multiline'],
  activeTerminal: ['"data-active-terminal":'],
  goal: ['thread status: working on a goal', 'icon:`working`,className:`text-info-foreground`'],
  settingUp: ['`Setting up`', 'status===`preparing`'],
  limited: ['thread status: usage limited', '`usage_limit`?`limited`', 'icon:`failed`,className:`text-warning-foreground`'],
}

function missingHooks(sources, required = checks) {
  const needed = new Set(Object.values(required).flat())
  const threshold = 8
  let matchers = null
  for (const data of sources) {
    const str = typeof data === 'string' ? data : data.toString('latin1')
    if (needed.size <= threshold || str.length < 4096) {
      let hasData
      for (const term of needed) {
        if (term.startsWith('data-')) {
          if (hasData === undefined) hasData = str.includes('data-')
          if (!hasData) continue
        }
        if (str.includes(term)) needed.delete(term)
      }
    } else {
      matchers ??= buildMatchers(needed)
      let shrank = false
      for (let i = 0; i < matchers.length; i++) {
        const re = matchers[i]
        re.lastIndex = 0
        let match
        while ((match = re.exec(str))) {
          if (needed.delete(match[0])) {
            shrank = true
            if (!needed.size) break
          }
        }
        if (!needed.size) break
      }
      if (shrank) matchers = null
    }
    if (!needed.size) break
  }
  return Object.fromEntries(
    Object.entries(required)
      .map(([key, terms]) => [key, terms.filter((term) => needed.has(term))])
      .filter(([, terms]) => terms.length),
  )
}
export function findMissing(sources) {
  return Object.keys(missingHooks(sources))
}
export function featureReport(missing, groupsOnly = false) {
  const keys = [...Object.keys(checks), 'bundle', 'protocol', 'shell', 'themes']
  return Object.fromEntries(
    keys.map((key) => [
      key,
      groupsOnly &&
      !['grouping', 'families', 'bundle', 'protocol', 'shell'].includes(key)
        ? 'disabled'
        : Object.hasOwn(checks, key) && missing.includes('bundle')
          ? 'unknown'
          : missing.includes(key)
            ? 'failed'
            : 'passed',
    ]),
  )
}
function bundleRank(name, isClient) {
  const stem = name.replace(/-[A-Za-z0-9_-]{8}\.m?js$/, '')
  if (/^(?:main|index|server|app|src|runtime)/i.test(stem))
    return isClient ? 0 : 1
  if (/worker/i.test(stem)) return 5
  if (/[A-Z]/.test(stem) && !/^[a-z]{2}-[A-Z]{2}$/.test(stem))
    return isClient ? 2 : 3
  return 4
}

function* bundles(path) {
  const fd = openSync(path, 'r')
  function read(at, length) {
    if (length > 64000000) throw Error('Unexpected bundle size')
    const bytes = Buffer.allocUnsafe(length)
    if (readSync(fd, bytes, 0, length, at) !== length)
      throw Error('Incomplete update')
    return bytes
  }
  try {
    const header = read(0, 16)
    const start = 8 + header.readUInt32LE(4)
    const tree = JSON.parse(read(16, header.readUInt32LE(12)).toString())
    const dist = tree.files.apps.files.server.files.dist.files
    const entries = []
    for (const [name, entry] of Object.entries(dist.client.files.assets.files)) {
      if (entry.offset && /\.(m?js)$/.test(name) && entry.size >= 5000)
        entries.push([bundleRank(name, true), entry])
    }
    for (const [name, entry] of Object.entries(dist)) {
      if (entry.offset && /\.(m?js)$/.test(name) && entry.size >= 5000)
        entries.push([bundleRank(name, false), entry])
    }
    entries.sort((a, b) => a[0] - b[0])
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i][1]
      yield read(start + Number(entry.offset), entry.size)
    }
  } finally {
    closeSync(fd)
  }
}

function appVersion(appDir) {
  const plistPath = join(appDir, 'Info.plist')
  try {
    const raw = readFileSync(plistPath)
    if (raw.subarray(0, 6).toString('latin1') !== 'bplist') {
      const match =
        /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(
          raw.toString('utf8'),
        )
      if (match) return match[1].trim()
    }
  } catch {
    /* Fall back to plutil for binary or non-standard plists. */
  }
  return execFileSync(
    '/usr/bin/plutil',
    ['-extract', 'CFBundleShortVersionString', 'raw', plistPath],
    { encoding: 'utf8', timeout: 5000 },
  ).trim()
}

export function installedApp() {
  const apps = ['T3 Code (Nightly)', 'T3 Code']
  const app = apps
    .map((name) => '/Applications/' + name + '.app/Contents')
    .find((p) => existsSync(join(p, 'Resources/app.asar')))
  if (!app) throw Error('Application unavailable')
  const path = join(app, 'Resources/app.asar'),
    info = statSync(path)
  return {
    path,
    app,
    stamp: [path, info.ino, info.size, info.mtimeMs].join(':'),
  }
}
export function inspect(app) {
  const version = appVersion(app.app)
  return { version, stamp: app.stamp, ...inspectHooks(bundles(app.path)) }
}

export function inspectHooks(sources) {
  const hooks = missingHooks(sources, { ...checks, ...cues })
  const nativeCues = {}
  for (const key of Object.keys(cues)) {
    nativeCues[key] = hooks[key] ? 'missing' : 'passed'
    delete hooks[key]
  }
  return {
    nativeCues,
    missing: Object.keys(hooks),
    missingHooks: hooks,
  }
}

export function safety(missing, groupsOnly = false) {
  const blocked = (...keys) => keys.some((k) => missing.includes(k))
  return {
    theme:
      !groupsOnly &&
      !blocked(
        'sidebar',
        'review',
        'panels',
        'conversation',
        'diff',
        'controls',
        'bundle',
        'protocol',
        'shell',
        'themes',
      ),
    groups: !blocked('grouping', 'bundle', 'protocol', 'shell'),
    projects:
      !groupsOnly &&
      !blocked('projects', 'grouping', 'bundle', 'protocol', 'shell'),
    families: !blocked('families', 'bundle', 'protocol', 'shell'),
  }
}
export const cssLimit = 100000
export function managedCSS(css) {
  if (
    typeof css !== 'string' ||
    css.length > cssLimit ||
    !css.includes('--islands-frame:')
  )
    return false
  return block(css, 'managed owners') && block(css, 'captain markers', true)
}
function block(css, label, optional = false) {
  const start = '/* Islands ' + label + ' */'
  const end = '/* End Islands ' + label + ' */'
  const from = css.indexOf(start)
  const to = css.indexOf(end)
  if (optional && from < 0 && to < 0) return true
  return (
    from >= 0 &&
    to > from &&
    from === css.lastIndexOf(start) &&
    to === css.lastIndexOf(end)
  )
}
export function checkThemes(dir, ids) {
  return ids.every((id) => {
    try {
      return managedCSS(JSON.parse(readFileSync(join(dir, id + '.json'))).css)
    } catch {
      return false
    }
  })
}
export function warn() {
  notify(
    'Compatibility check needs attention. See ~/.local/share/t3-islands/compatibility.json',
  )
}
// Pass only fixed text here. It becomes part of an AppleScript string.
export function notify(message) {
  if (/["\\\n]/.test(message)) throw Error('Invalid notification')
  try {
    execFileSync(
      '/usr/bin/osascript',
      [
        '-e',
        `display notification "${message}" with title "T3 Islands"`,
      ],
      { timeout: 5000, stdio: 'ignore' },
    )
  } catch {
    /* The report and sidebar work even with notifications disabled. */
  }
}
