// A local, per-user T3 protocol v2 client. No AI runs, polling of thread
// history, stored credentials or writes to T3's data files.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  projectFor,
  threadFor,
  wakeSnoozed,
  select,
  commandFor,
} from './auto-group.mjs'

import {
  IN_FLIGHT_GROUP,
  LEGACY_ATTENTION_GROUP,
  buildInFlightLayout,
  drainLegacyAttention,
  inFlightPlan,
  orphanTracker,
} from './in-flight.mjs'
import { completionState, completionTracker } from './completion.mjs'
import { prHealth, rowDetails } from './indicators.mjs'
import { PINNED_GROUP, buildPinnedLayout, lendRows, pinnedPlan } from './pinned.mjs'
import { quietChanges } from './quiet.mjs'
import {
  ECHO_TIMEOUT_MS,
  finalizeWorkingReleases,
  reconcileAwaitingEcho,
  recordEchoOnExit,
  workingChanges,
  workingCommand,
  sameGroup,
} from './working.mjs'
import {
  groupID,
  threadID,
  isLaunch,
  launchParent,
  assignedWorkers,
  nativeSignals,
  visibleFamilies,
  sidebarSignals,
  attentionSignals,
} from './families.mjs'
import { publishCaptains } from './captains.mjs'
import { sharedSuffixes } from './compact.mjs'
import {
  activeLayoutGroups,
  reviewOwners,
  reviewPlan,
} from './review-groups.mjs'
import { linkedRefresh, withoutMovedCopies } from './linked.mjs'
import {
  linkedCaptains,
  linkedLaunchTracker,
  linkedSignals,
} from './linked-launches.mjs'
import { repositories } from './repositories.mjs'
import { normalizeSidebarMode } from '../../../src/review.mjs'

import { namespaces, resolveLogos, projectLogo } from './project-branding.mjs'
import {
  installedApp,
  inspect,
  safety,
  featureReport,
  notify,
  warn,
} from './compatibility.mjs'
import { recoverThemes } from './recovery.mjs'
import { updateCommand, updateTracker } from './update.mjs'
import { currentVersion } from './version.mjs'
process.umask(0o077)
const version = currentVersion()
const root = join(homedir(), '.local/share/t3-islands')
const file = (name) => join(root, name + '.json')
const read = (name, fallback) =>
  fallback !== undefined && !existsSync(file(name))
    ? fallback
    : JSON.parse(readFileSync(file(name), 'utf8'))
function save(name, data) {
  const path = file(name)
  writeFileSync(path + '.tmp', JSON.stringify(data))
  renameSync(path + '.tmp', path)
}
const check = process.argv.includes('--check')
const managed = process.argv.includes('--managed')
const drain = process.argv.includes('--restore-working')
const {
  env,
  since,
  groupsOnly = false,
  quietGroup,
  linkedEnvironmentId,
  sidebarMode: rawSidebarMode = 'bands',
  updateCheck = true,
} = read('auto-config')
const sidebarMode = normalizeSidebarMode(rawSidebarMode)
const retiredSidebarMode =
  rawSidebarMode === 'calm' || rawSidebarMode === 'anchored'
    ? rawSidebarMode
    : undefined
const themes = join(homedir(), '.t3/userdata/themes')
let compatibility = read('compatibility', {}),
  allowed = safety([], groupsOnly),
  installed,
  lastScan = 0
function verify(protocol = 2, connected = false, failure = null) {
  if (!managed) return
  const now = Date.now()
  try {
    const app = installedApp()
    if (!installed || installed.stamp !== app.stamp) installed = inspect(app)
  } catch {
    installed = { missing: ['bundle'] }
  }
  const missing = installed.missing.filter(
    (key) => !groupsOnly || ['bundle', 'grouping', 'families'].includes(key),
  )
  // Keep a shell failure visible across launchd retries until a healthy
  // subscription completes. Avoid repeating the same notification.
  if (
    failure ||
    (!connected &&
      compatibility.missing?.includes('shell') &&
      installed.stamp === compatibility.stamp)
  )
    missing.push('shell')
  if (protocol !== 2) missing.push('protocol')
  const recovery = groupsOnly
    ? null
    : recoverThemes({
        root,
        themes,
        missing,
        apply: connected && !check && !drain,
      })
  if (recovery && !recovery.ok) missing.push('themes')
  allowed = safety(missing, groupsOnly)
  const report = {
    ...installed,
    recovery,
    features: featureReport(missing, groupsOnly),
    missing,
    protocol,
    connected,
    checkedAt: new Date(now).toISOString(),
    allowed,
  }
  if (check)
    console.log(
      'Compatibility',
      installed.version || 'unavailable',
      missing.length ? missing.join(', ') : 'passed',
    )
  else {
    save('compatibility', report)
    if (
      missing.length &&
      (compatibility.stamp !== report.stamp ||
        JSON.stringify(missing) !== JSON.stringify(compatibility.missing))
    )
      warn()
  }
  compatibility = report
  lastScan = now
}
if (typeof groupsOnly !== 'boolean' || !env || !Number.isFinite(since))
  throw Error('Missing local configuration')
const cli = (...args) =>
  execFileSync('t3', ['auth', 'session', ...args], {
    encoding: 'utf8',
    timeout: 12000,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
const roles = read('captains', { env })
if (roles.env !== env) throw Error('Captain environment mismatch')
const parents = roles.parents ?? {}
const launchWitnesses = roles.launchWitnesses ?? {}
const linkedParents = (roles.linkedParents ??= {})
let families = roles.families ?? []
let sidebar = roles.sidebar ?? {
  captains: [],
  children: [],
  review: [],
  counts: {},
  progress: {},
}
let familiesJson = JSON.stringify(families)
let sidebarJson = JSON.stringify(sidebar)
function persistRoles(resetRefresh = true) {
  delete roles.ids
  save('captains', {
    ...roles,
    env,
    parents,
    launchWitnesses,
    families,
    sidebar,
  })
  if (resetRefresh) refreshAfter = 0
}
function persistWitnesses() {
  if (check) return
  if (groupsOnly) {
    save('captains', { ...roles, env, parents, launchWitnesses })
    return
  }
  persistRoles(false)
}
let markerStatus = 'idle'
let refreshAfter = 0
const updates = updateTracker({
  version,
  state: read('update', {}),
  save: (state) => save('update', state),
  notify: (latest) =>
    notify(`Islands ${latest} is available. Run ${updateCommand} in Terminal.`),
  changed: () => {
    refreshAfter = 0
    refreshCaptains()
  },
})
// Added when publishing only. The saved sidebar state never mentions it.
function withUpdate() {
  const update = updateCheck === true && updates.available()
  return update ? { ...sidebar, update } : sidebar
}
function refreshCaptains() {
  if (
    check ||
    !allowed.theme ||
    (!managed && !families.length) ||
    Date.now() < refreshAfter
  )
    return
  // Detect a palette change without re-publishing unaffected themes.
  refreshAfter = Date.now() + 60000
  try {
    markerStatus = publishCaptains(
      root,
      join(homedir(), '.t3/userdata/themes'),
      env,
      families,
      undefined,
      managed
        ? { groups: read('groups'), marks: read('marks', {}), sidebar: withUpdate() }
        : undefined,
    )
  } catch {
    // A theme error must not interrupt grouping or the event connection.
    markerStatus = 'retry'
  }
}
const stamp = () => new Date().toISOString()
let linked
const report = (state) => {
  if (!check)
    save('auto-status', {
      version,
      state,
      groupsOnly,
      sidebarMode,
      ...(retiredSidebarMode ? { retiredSidebarMode } : {}),
      linked: linked?.status,
      at: stamp(),
      assigned: ledger.assignments.length,
      quiet: Object.values(ledger.quiet.records).filter((v) => v.placed).length,
      working: Object.values(ledger.working).filter((v) => !v.skip).length,
      inFlight: Object.values(ledger.inFlight).filter((v) => !v.skip).length,
      attention: Object.values(ledger.attention).filter((v) => !v.skip).length,
      pinned: Object.values(ledger.pinned).filter((v) => !v.skip).length,
      captains: new Set([
        ...families.map((family) => family.parent),
        ...sidebar.captains,
        ...(sidebar.native ?? []),
      ]).size,
      families: families.length,
      markers: markerStatus,
      logos: ledger.logos?.length || 0,
      compatibility: compatibility.missing || [],
      update: (updateCheck === true && updates.available()) || null,
    })
}
const ledger = read('auto-history', { env, handled: [], assignments: [] })
if (ledger.env !== env) throw Error('Environment mismatch')
const handled = new Set(ledger.handled)
const protectedIds = new Set(ledger.protectedProjects || [])
ledger.working ??= {}
ledger.inFlight ??= {}
ledger.inFlightSeq ??= 0
ledger.pinned ??= {}
ledger.review ??= {}
ledger.attention ??= {}
ledger.quiet ??= { records: {}, group: quietGroup }
ledger.logos ??= []
ledger.logoSince ??= Date.now()
function persist() {
  if (check) return
  ledger.handled = [...handled]
  ledger.protectedProjects = [...protectedIds]
  save('auto-history', ledger)
}

async function connect() {
  const { origin } = JSON.parse(
    readFileSync(join(homedir(), '.t3/userdata/server-runtime.json'), 'utf8'),
  )
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
    throw Error('Expected local T3')
  const request = async (path, init = {}) => {
    const res = await fetch(origin + path, {
      ...init,
      signal: AbortSignal.timeout(6000),
      redirect: 'error',
    })
    if (!res.ok) throw Error('T3 unavailable')
    return res.json()
  }
  const info = await request('/.well-known/t3/environment')
  verify(info.orchestrationProtocolVersion ?? null)
  if (info.environmentId !== env || info.orchestrationProtocolVersion !== 2)
    throw Error('Unexpected environment or protocol')
  const scopes = [
    'orchestration:read',
    ...(check ? [] : ['orchestration:operate']),
  ]
  const auth = JSON.parse(
    cli(
      'issue',
      ...scopes.flatMap((s) => ['--scope', s]),
      '--ttl',
      check ? '3m' : '2h',
      '--label',
      'T3 Islands • Automatic grouping',
      '--json',
    ),
  )
  try {
    if (
      auth.scopes.length !== scopes.length ||
      !scopes.every((s) => auth.scopes.includes(s))
    )
      throw Error('Unexpected scopes')
    const { ticket } = await request('/api/auth/websocket-ticket/rpc', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + auth.token },
    })
    const url = new URL('/ws', origin)
    url.protocol = 'ws:'
    url.searchParams.set('orchestrationProtocol', '2')
    url.searchParams.set('wsTicket', ticket)
    // The shell omits the sender of a top-level launch. Resolve only new
    // agent-created threads. Discard bodies immediately after finding the
    // first user message, and never mark anything read or delivered.
    async function projection(id) {
      const data = await request(
        '/api/orchestration/threads/' + encodeURIComponent(id),
        {
          headers: {
            authorization: 'Bearer ' + auth.token,
            'x-t3-orchestration-protocol': '2',
          },
        },
      )
      return data.projection
    }
    await listen(new WebSocket(url), projection, origin)
  } finally {
    await linked?.close()
    cli('revoke', auth.sessionId)
  }
}

// A linked Mac that stops answering must not hold a Captain in place.
const linkedFreshMs = 300000

function listen(ws, projection, origin) {
  const threads = new Map(),
    projects = new Map(),
    pending = new Map(),
    awaitingEcho = new Map(),
    inFlightDwell = new Map(),
    visitTime = new Map(),
    takeoverWait = new Map()
  const completion = completionTracker(threads, parents)
  const linkedLaunches =
    managed &&
    !check &&
    !groupsOnly &&
    !drain &&
    sidebarMode === 'inflight' &&
    groupID.test(linkedEnvironmentId)
      ? linkedLaunchTracker({
          environmentId: linkedEnvironmentId,
          threads,
          parents: linkedParents,
          lookup: projection,
          changed: () => {
            updateFamilies(true)
            schedule()
          },
        })
      : undefined
  const orphans = orphanTracker({
    env,
    threads,
    parents,
    getManagedIds: () => {
      const g = read('groups')
      const ids = new Set([
        IN_FLIGHT_GROUP.id,
        PINNED_GROUP.id,
        LEGACY_ATTENTION_GROUP.id,
        ...(ledger.quiet.group?.id ? [ledger.quiet.group.id] : []),
      ])
      for (const { owner, review } of reviewOwners(env, g)) {
        ids.add(owner.id)
        ids.add(review.id)
      }
      return ids
    },
    launchWitnesses,
    workingRecords: ledger.working,
    onWitness: () => {
      persistWitnesses()
      schedule()
    },
  })
  let serial = 1,
    ready = false,
    receivedSnapshot = false,
    debounce,
    deadline,
    settleTimer,
    settleTarget = null,
    refresh,
    heartbeat,
    closed = false,
    latchedRead = []
  function armSettle(at) {
    clearTimeout(settleTimer)
    settleTimer = null
    settleTarget = null
    if (at === null || at === undefined || closed) return
    settleTarget = at
    settleTimer = setTimeout(
      () => {
        settleTimer = null
        settleTarget = null
        schedule()
      },
      // A longer delay overflows and fires at once. Snoozes can last months.
      Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1),
    )
  }
  function dropActiveThread(id) {
    completion.invalidate(id)
    threads.delete(id)
    const pendingEcho = awaitingEcho.get(id)
    if (pendingEcho && !pendingEcho.enter && pendingEcho.ledger?.[id]) {
      delete pendingEcho.ledger[id]
      maybePersist()
    }
    awaitingEcho.delete(id)
    inFlightDwell.delete(id)
    visitTime.delete(id)
  }
  let lastResponse = Date.now()
  const send = (message) => ws.send(JSON.stringify(message) + '\n')
  const rpc = (id, tag, payload) =>
    send({ _tag: 'Request', id, tag, payload, headers: [] })
  const overrides = read('owner-overrides', {})
  let worker
  const retry = new Map()
  function syncLogos() {
    if (!managed || check || !allowed.projects || worker) return
    const names = namespaces(projects)
    const known = read('logo-sync', {})
    const key = JSON.stringify(names)
    if (known.key === key && Date.now() < known.next) return
    worker = resolveLogos(names, (err) => {
      worker = null
      if (closed) return
      save('logo-sync', { key, next: Date.now() + (err ? 900000 : 86400000) })
      refreshAfter = 0
      schedule()
    })
  }
  let batchPersist = false
  let persistDirty = false
  function maybePersist() {
    if (batchPersist) persistDirty = true
    else persist()
  }
  const project = (p) => {
    if (
      !check &&
      managed &&
      !groupsOnly &&
      (p.projectIcon || p.faviconPath) &&
      !protectedIds.has(p.id)
    ) {
      protectedIds.add(p.id)
      maybePersist()
    }
    if (p.archivedAt || p.deletedAt) projects.delete(p.id)
    else projects.set(p.id, projectFor(env, p, overrides))
  }
  const launches = new Set()
  const attempts = new Map()
  let looking = false
  async function resolveLaunches() {
    if (check || !allowed.families || looking || closed || !ready) return
    looking = true
    try {
      for (const id of launches) {
        if (closed) return
        if (!threads.has(id) || Object.hasOwn(parents, id)) {
          launches.delete(id)
          continue
        }
        const previous = attempts.get(id)
        if (previous && previous.after > Date.now()) continue
        let sender
        try {
          sender = launchParent(id, await projection(id))
        } catch {
          /* retry separately from grouping */
        }
        if (closed) return
        if (sender === undefined) {
          const delay = Math.min(300000, (previous?.delay || 5000) * 2)
          attempts.set(id, { after: Date.now() + delay, delay })
          continue
        }
        parents[id] = sender
        launches.delete(id)
        updateFamilies(true)
        schedule()
      }
    } finally {
      looking = false
    }
  }
  const segPattern = /^[a-z0-9_.-]{1,255}$/i
  const validSeg = (s) =>
    typeof s === 'string' && segPattern.test(s) && s !== '.' && s !== '..'
  const readLinkedRows = (rows = read('linked-repositories', [])) =>
    rows.filter(
      (r) =>
        groupID.test(r.environmentId) &&
        threadID.test(r.threadId) &&
        ([IN_FLIGHT_GROUP.id, PINNED_GROUP.id].includes(r.group)
          ? r.label === undefined || validSeg(r.label)
          : validSeg(r.label)) &&
        (r.owner === undefined || validSeg(r.owner)),
    )
  function heldCaptains(now) {
    if (!(now - Date.parse(linked?.status.at) < linkedFreshMs)) return
    return linkedCaptains(
      withoutMovedCopies(threads, readLinkedRows()).linked,
      linkedParents,
    )
  }
  function updateFamilies(changed = false, groups = read('groups')) {
    if (check) return
    if (groupsOnly) {
      if (changed) save('captains', { ...roles, env, parents, launchWitnesses })
      return
    }
    const now = Date.now()
    const snapshot = read('linked-repositories', [])
    const allLinked = readLinkedRows(snapshot)
    const { threads: listed, linked: linkedRows } = withoutMovedCopies(
      threads,
      allLinked,
    )
    const next = visibleFamilies(listed, parents)
    const signals = {
      ...sidebar,
      ...sidebarSignals(listed, parents, sidebarMode),
      progress: completion.progress(),
    }
    // The board labels cached remote states. Live sidebar totals need a
    // recent heartbeat from the configured machine.
    const claims = now - Date.parse(linked?.status.at) < linkedFreshMs
      ? snapshot.filter((r) => r.environmentId === linkedEnvironmentId)
      : []
    nativeSignals(env, listed, claims, signals)
    if (managed) {
      delete signals.quiet
      delete signals.attentionGroup
      delete signals.inFlight
      delete signals.pinned
      delete signals.inFlightGroup
      delete signals.latchedRead
      delete signals.summary
      delete signals.rails
      delete signals.approvalIds
      delete signals.sharedSuffixes
      signals.mode = sidebarMode
      signals.attention = attentionSignals(
        env,
        groups,
        listed,
        sidebarMode,
        IN_FLIGHT_GROUP.id,
      )
      const quiet = ledger.quiet.group
      delete signals.linkedEnvironments
      const environments = new Set(linkedRows.map((r) => r.environmentId))
      environments.delete(env)
      if (environments.size)
        signals.linkedEnvironments = [...environments].sort()
      const resolved = activeLayoutGroups(
        env,
        groups,
        listed,
        linkedRows,
        quiet,
        sidebarMode === 'inflight' ? IN_FLIGHT_GROUP : undefined,
      )
      const layoutGroups = resolved.layoutGroups
      signals.reviewOwners = resolved.reviewOwners
      if (resolved.quiet) signals.quiet = resolved.quiet
      if (sidebarMode === 'inflight') {
        signals.inFlight = buildInFlightLayout(
          env,
          listed,
          linkedRows,
          next,
          ledger.inFlight,
          linkedParents,
        )
        Object.assign(
          signals,
          linkedSignals(signals, listed, linkedRows, linkedParents, next),
        )
        signals.inFlightGroup = IN_FLIGHT_GROUP.id
        const pinned = buildPinnedLayout({
          env,
          threads: listed,
          parents,
          projects,
          linked: linkedRows,
          linkedParents,
          now,
        })
        if (pinned) {
          signals.pinned = pinned
          signals.inFlight = lendRows(signals.inFlight, pinned)
          // The shelf draws the shield of a Captain whose children it holds.
          const led = new Set(pinned.families.map((f) => f.parent))
          signals.captains = signals.captains.filter((id) => !led.has(id))
        }
        if (latchedRead.length) signals.latchedRead = latchedRead
        const approvalIds = []
        for (const t of listed.values()) {
          if (t.closed || t.child || !threadID.test(t.id)) continue
          if (t.excluded && !t.pinned) continue
          if (
            t.attention &&
            (!t.group ||
              sameGroup(t.group, IN_FLIGHT_GROUP) ||
              sameGroup(t.group, PINNED_GROUP))
          )
            approvalIds.push(t.id)
        }
        if (approvalIds.length) signals.approvalIds = approvalIds.sort()
      }
      signals.details = rowDetails(
        listed,
        parents,
        signals.quiet,
        now,
        sidebarMode === 'inflight',
      )
      signals.repos = repositories(
        env,
        layoutGroups,
        listed,
        projects,
        next,
        ledger.working,
        allowed.groups ? { since, handled } : undefined,
        linkedRows,
        sidebarMode,
        sidebarMode === 'inflight' ? IN_FLIGHT_GROUP.id : undefined,
        now,
      )
      // Short row selectors must stay unique among all rows, including those
      // that no generated rule mentions.
      const shared = sharedSuffixes([
        ...[...threads.keys()].map((id) => env + ':' + id),
        ...allLinked.map((r) => r.environmentId + ':' + r.threadId),
      ])
      if (shared.length) signals.sharedSuffixes = shared
    }
    const nextFamiliesJson = JSON.stringify(next)
    const nextSidebarJson = JSON.stringify(signals)
    if (
      changed ||
      nextFamiliesJson !== familiesJson ||
      nextSidebarJson !== sidebarJson
    ) {
      families = next
      sidebar = signals
      familiesJson = nextFamiliesJson
      sidebarJson = nextSidebarJson
      persistRoles()
    }
  }
  // Track manual grouping immediately, even when two changes arrive in
  // the same debounce window. Subsequent manual ungrouping must stick.
  function remember(t) {
    if (!check && !drain && isLaunch(t) && !Object.hasOwn(parents, t.id))
      launches.add(t.id)
    completion.invalidate(t.id)
    const row = threadFor(t)
    row.namedFamily = !!t.title && t.group?.name === t.title
    if (!groupsOnly) {
      row.completion = completionState(t)
      row.health = prHealth(t)
    }
    threads.set(row.id, row)
    const visited = Date.parse(t.lastVisitedAt)
    visitTime.set(row.id, Number.isFinite(visited) ? visited : 0)
    if (
      row.group &&
      row.group.id !== IN_FLIGHT_GROUP.id &&
      row.group.id !== PINNED_GROUP.id &&
      row.group.id !== LEGACY_ATTENTION_GROUP.id &&
      row.created >= since &&
      !handled.has(row.id)
    ) {
      handled.add(row.id)
      maybePersist()
    }
  }
  function reconcile() {
    if (closed || !ready || pending.size) return
    const now = Date.now()
    let earliest = null
    const noteDeadline = (at) => {
      if (
        at !== null &&
        at !== undefined &&
        (earliest === null || at < earliest)
      )
        earliest = at
    }
    noteDeadline(wakeSnoozed(threads, now))
    const echo = reconcileAwaitingEcho(awaitingEcho, threads, now)
    if (echo.dirty) persist()
    if (echo.timedOut) return close(true)
    noteDeadline(echo.nextDeadline)
    const groups = read('groups')
    const reservedIds = assignedWorkers(threads)
    if (!check && managed && allowed.groups) {
      if (finalizeWorkingReleases(threads, ledger.working, awaitingEcho))
        persist()
      // Step 3: Drain any prototype calm-mode ledgers before ordinary planners.
      const hasLegacy =
        Object.keys(ledger.attention).length > 0 ||
        Object.values(ledger.review).some(
          (r) => r && !r.skip && !r.placed && r.via === 'attention',
        )
      if (hasLegacy) {
        const priorAttn = JSON.stringify(ledger.attention)
        const priorRev = JSON.stringify(ledger.review)
        const legacy = drainLegacyAttention({
          threads,
          reservedIds,
          attentionRecords: ledger.attention,
          reviewRecords: ledger.review,
          awaitingEcho,
        })
        for (const id of legacy.blockedLegacyIds) reservedIds.add(id)
        if (
          priorAttn !== JSON.stringify(ledger.attention) ||
          priorRev !== JSON.stringify(ledger.review)
        )
          persist()
        if (legacy.moves.length) {
          armSettle(earliest)
          for (const move of legacy.moves) {
            const id = String(++serial)
            pending.set(id, {
              ...(move.target === 'review'
                ? { reviewMove: move }
                : { legacyAttentionMove: move }),
              started: Date.now(),
            })
            rpc(
              id,
              'orchestration.dispatchCommand',
              workingCommand(move, randomUUID()),
            )
          }
          return
        }
      }
      // Pinned comes first. Its threads are off limits to the other planners.
      if (sidebarMode === 'inflight' || Object.keys(ledger.pinned).length) {
        const state = () =>
          JSON.stringify([
            ledger.pinned,
            ledger.inFlight,
            ledger.quiet.records,
            ledger.working,
          ])
        const prior = state()
        const plan = pinnedPlan({
          env,
          threads,
          parents: allowed.families ? parents : undefined,
          groups,
          projects,
          records: ledger.pinned,
          inFlight: ledger.inFlight,
          quiet: ledger.quiet,
          working: ledger.working,
          handled,
          since,
          awaitingEcho,
          reservedIds,
          drain: drain || sidebarMode !== 'inflight',
        })
        for (const id of plan.reserved) reservedIds.add(id)
        if (prior !== state()) persist()
        if (plan.moves.length) {
          armSettle(earliest)
          for (const pinnedMove of plan.moves) {
            const id = String(++serial)
            pending.set(id, { pinnedMove, started: Date.now() })
            rpc(
              id,
              'orchestration.dispatchCommand',
              workingCommand(pinnedMove, randomUUID()),
            )
          }
          return
        }
      }
      const temporaryLedgers = {
        quiet: ledger.quiet.records,
        working: ledger.working,
        review: ledger.review,
        attention: ledger.attention,
        inFlight: ledger.inFlight,
      }
      if (sidebarMode === 'inflight') {
        // Step 4: Drain any leftover Review twins from bands mode.
        if (Object.keys(ledger.review).length > 0) {
          const priorReview = JSON.stringify(ledger.review)
          const priorWorking = JSON.stringify(ledger.working)
          const revDrain = reviewPlan({
            env,
            groups,
            threads,
            records: ledger.review,
            workingRecords: ledger.working,
            awaitingEcho,
            reservedIds,
            mode: 'inflight',
            drain: true,
          })
          if (
            priorReview !== JSON.stringify(ledger.review) ||
            priorWorking !== JSON.stringify(ledger.working)
          )
            persist()
          if (revDrain.moves.length) {
            armSettle(earliest)
            for (const reviewMove of revDrain.moves) {
              const id = String(++serial)
              pending.set(id, { reviewMove, started: Date.now() })
              rpc(
                id,
                'orchestration.dispatchCommand',
                workingCommand(reviewMove, randomUUID()),
              )
            }
            return
          }
        }
        // Step 5a: In Flight planner (normal + drain).
        const priorInf = JSON.stringify(ledger.inFlight)
        const priorSeq = ledger.inFlightSeq
        const priorHandled = handled.size
        const infPlan = inFlightPlan({
          env,
          groups,
          threads,
          projects,
          parents: allowed.families ? parents : undefined,
          records: ledger.inFlight,
          ledger,
          handled,
          since,
          launches,
          awaitingEcho,
          reservedIds,
          temporaryLedgers,
          inFlightDwell,
          visitTime,
          takeoverWait,
          allowedFamilies: allowed.families,
          mode: 'inflight',
          drain,
          now,
          heldCaptains: heldCaptains(now),
        })
        latchedRead = drain ? [] : infPlan.dwellingIds
        noteDeadline(infPlan.nextDeadline)
        if (
          priorInf !== JSON.stringify(ledger.inFlight) ||
          priorSeq !== ledger.inFlightSeq ||
          handled.size !== priorHandled
        )
          persist()
        if (infPlan.moves.length) {
          armSettle(earliest)
          for (const inFlightMove of infPlan.moves) {
            const id = String(++serial)
            pending.set(id, { inFlightMove, started: Date.now() })
            rpc(
              id,
              'orchestration.dispatchCommand',
              workingCommand(inFlightMove, randomUUID()),
            )
          }
          return
        }
        // Step 5b: Drain legacy Working records + consolidate launch groups.
        const beforeWorking = JSON.stringify(ledger.working)
        const beforeWitnesses = JSON.stringify(launchWitnesses)
        const moves = workingChanges(
          env,
          threads,
          groups,
          ledger.working,
          drain,
          allowed.families ? parents : undefined,
          projects,
          {
            evictWorking: false,
            awaitingEcho,
            launchWitnesses,
            reservedIds,
            temporaryLedgers,
            inFlightGroup: IN_FLIGHT_GROUP,
          },
        )
        if (beforeWitnesses !== JSON.stringify(launchWitnesses))
          persistWitnesses()
        if (moves.length || beforeWorking !== JSON.stringify(ledger.working))
          persist()
        if (moves.length) {
          armSettle(earliest)
          for (const move of moves) {
            const id = String(++serial)
            pending.set(id, { move, started: Date.now() })
            rpc(
              id,
              'orchestration.dispatchCommand',
              workingCommand(move, randomUUID()),
            )
          }
          return
        }
      } else {
        latchedRead = []
        // Step 4: Drain any leftover In Flight rows when in bands mode.
        const hasInFlight =
          Object.keys(ledger.inFlight).length > 0 ||
          [...threads.values()].some(
            (t) => !t.closed && sameGroup(t.group, IN_FLIGHT_GROUP),
          )
        if (hasInFlight) {
          const priorInf = JSON.stringify(ledger.inFlight)
          const infDrain = inFlightPlan({
            env,
            groups,
            threads,
            projects,
            parents: allowed.families ? parents : undefined,
            records: ledger.inFlight,
            ledger,
            awaitingEcho,
            reservedIds,
            temporaryLedgers,
            inFlightDwell,
            takeoverWait,
            mode: 'bands',
            drain: true,
            now,
          })
          if (priorInf !== JSON.stringify(ledger.inFlight)) persist()
          if (infDrain.moves.length) {
            armSettle(earliest)
            for (const inFlightMove of infDrain.moves) {
              const id = String(++serial)
              pending.set(id, { inFlightMove, started: Date.now() })
              rpc(
                id,
                'orchestration.dispatchCommand',
                workingCommand(inFlightMove, randomUUID()),
              )
            }
            return
          }
        } else if (ledger.inFlightSeq > 0 && awaitingEcho.size === 0) {
          ledger.inFlightSeq = 0
          persist()
        }
        // Step 5: Exact bands precedence (reviewPlan -> workingChanges).
        const priorReview = JSON.stringify(ledger.review)
        const priorWorkingForRev = JSON.stringify(ledger.working)
        const revPlan = reviewPlan({
          env,
          groups,
          threads,
          records: ledger.review,
          workingRecords: ledger.working,
          awaitingEcho,
          reservedIds,
          mode: 'bands',
          drain,
        })
        if (
          priorReview !== JSON.stringify(ledger.review) ||
          priorWorkingForRev !== JSON.stringify(ledger.working)
        )
          persist()
        if (revPlan.moves.length) {
          armSettle(earliest)
          for (const reviewMove of revPlan.moves) {
            const id = String(++serial)
            pending.set(id, { reviewMove, started: Date.now() })
            rpc(
              id,
              'orchestration.dispatchCommand',
              workingCommand(reviewMove, randomUUID()),
            )
          }
          return
        }
        const beforeWorking = JSON.stringify(ledger.working)
        const beforeWitnesses = JSON.stringify(launchWitnesses)
        const moves = workingChanges(
          env,
          threads,
          groups,
          ledger.working,
          drain,
          allowed.families ? parents : undefined,
          projects,
          {
            evictWorking: !drain,
            awaitingEcho,
            launchWitnesses,
            reservedIds,
            temporaryLedgers,
          },
        )
        if (beforeWitnesses !== JSON.stringify(launchWitnesses))
          persistWitnesses()
        if (moves.length || beforeWorking !== JSON.stringify(ledger.working))
          persist()
        if (moves.length) {
          armSettle(earliest)
          for (const move of moves) {
            const id = String(++serial)
            pending.set(id, { move, started: Date.now() })
            rpc(
              id,
              'orchestration.dispatchCommand',
              workingCommand(move, randomUUID()),
            )
          }
          return
        }
      }
      // Prune stale launch witnesses once synchronized and not draining.
      if (!drain && Object.keys(launchWitnesses).length > 0) {
        const activeGroupIds = new Set()
        for (const t of threads.values()) {
          if (!t.closed && t.group?.id) activeGroupIds.add(t.group.id)
        }
        for (const w of Object.values(ledger.working)) {
          if (w?.group?.id) activeGroupIds.add(w.group.id)
        }
        let pruned = false
        for (const gid of Object.keys(launchWitnesses)) {
          if (!activeGroupIds.has(gid)) {
            delete launchWitnesses[gid]
            pruned = true
          }
        }
        if (pruned) persistWitnesses()
      }
    }
    if (
      managed &&
      allowed.groups &&
      (drain || ((groupsOnly || allowed.theme) && allowed.families))
    ) {
      const before = JSON.stringify(ledger.quiet)
      const moves = quietChanges({
        env,
        threads,
        groups,
        parents,
        working: ledger.working,
        review: ledger.review,
        inFlight: ledger.inFlight,
        attention: ledger.attention,
        awaitingEcho,
        reservedIds,
        quiet: ledger.quiet,
        mode: sidebarMode,
        now,
        installedAt: groupsOnly ? since : undefined,
        drain,
        pendingLinks: launches.size > 0,
      })
      if (check) {
        console.log(
          'Quiet preview:',
          moves.filter((m) => m.enter).length,
          'enter,',
          moves.filter((m) => !m.enter).length,
          'return,',
          threads
            .values()
            .filter((t) => sameGroup(t.group, ledger.quiet.group))
            .toArray().length,
          'currently grouped.',
        )
      } else {
        if (before !== JSON.stringify(ledger.quiet)) persist()
        if (moves.length) {
          armSettle(earliest)
          for (const quietMove of moves) {
            const id = String(++serial)
            pending.set(id, { quietMove, started: Date.now() })
            rpc(
              id,
              'orchestration.dispatchCommand',
              workingCommand(quietMove, randomUUID()),
            )
          }
          return
        }
      }
    }
    if (drain) {
      if (awaitingEcho.size > 0) {
        armSettle(earliest)
        return
      }
      const inFlightRemaining =
        Object.entries(ledger.inFlight).some(
          ([id, v]) => !v.skip && threads.has(id),
        ) ||
        [...threads.values()].some(
          (t) => !t.closed && sameGroup(t.group, IN_FLIGHT_GROUP),
        )
      if (
        !inFlightRemaining &&
        Object.keys(ledger.inFlight).length === 0 &&
        ledger.inFlightSeq > 0
      ) {
        ledger.inFlightSeq = 0
        persist()
      }
      updateFamilies(false, groups)
      refreshAfter = 0
      refreshCaptains()
      // Only active sidebar rows appear in threads; archived or settled rows
      // absent from the shell should not block uninstall while the ledger
      // remains on disk for repair on a later install.
      return close(
        inFlightRemaining ||
          Object.entries(ledger.pinned).some(
            ([id, v]) => !v.skip && threads.has(id),
          ) ||
          Object.entries(ledger.working).some(
            ([id, v]) => !v.skip && threads.has(id),
          ) ||
          Object.entries(ledger.attention).some(
            ([id, v]) => !v.skip && threads.has(id),
          ) ||
          Object.entries(ledger.review).some(
            ([id, v]) => !v.skip && threads.has(id),
          ) ||
          Object.entries(ledger.quiet.records).some(
            ([id, v]) => !v.skip && threads.has(id),
          ),
      )
    }
    armSettle(earliest)
    updateFamilies(Object.hasOwn(roles, 'ids'), groups)
    if (!check && !groupsOnly && allowed.families)
      completion.refresh((tag, payload) => {
        const id = String(++serial)
        rpc(id, tag, payload)
        return id
      })
    void resolveLaunches().catch(() => close(true))
    if (allowed.families)
      void linkedLaunches?.refresh(readLinkedRows(), now)?.catch(() => close(true))
    if (!check && managed && allowed.groups && allowed.families)
      orphans.refresh((tag, payload) => {
        const id = String(++serial)
        rpc(id, tag, payload)
        return id
      }, now)
    syncLogos()
    const original = JSON.stringify(groups)
    const count = handled.size
    const changes = allowed.groups
      ? select({
          env,
          since,
          threads,
          projects,
          handled,
          groups,
          mode: sidebarMode,
          awaitingEcho,
          inFlight: ledger.inFlight,
          inFlightId: IN_FLIGHT_GROUP.id,
          pinnedId: PINNED_GROUP.id,
          reservedIds,
        })
      : []
    if (check) {
      if (groupsOnly && (!allowed.groups || !allowed.families))
        return close(true)
      console.log(
        'Islands ' + version + ' connected to T3 v2.',
        'mode ' + sidebarMode + ',',
        projects.size,
        'projects,',
        threads.size,
        'sidebar records,',
        changes.length,
        'eligible new threads.',
      )
      return close()
    }
    if (handled.size !== count) persist()
    if (JSON.stringify(groups) !== original) {
      save('groups', groups)
      refreshAfter = 0
    }
    refreshCaptains()
    if (managed && allowed.projects) {
      const images = read('avatars', {})
      for (const p of projects.values()) {
        if ((retry.get(p.id) || 0) > Date.now()) continue
        const logo = projectLogo(
          p,
          root,
          images,
          protectedIds,
          ledger.logoSince,
        )
        if (!logo) continue
        const id = String(++serial)
        pending.set(id, { logo, started: Date.now() })
        rpc(id, 'orchestration.dispatchCommand', {
          ...logo,
          commandId: randomUUID(),
        })
      }
    }
    for (const change of changes) {
      const id = String(++serial)
      pending.set(id, { change, started: Date.now() })
      rpc(id, 'orchestration.dispatchCommand', commandFor(change, randomUUID()))
    }
  }
  function schedule() {
    if (!debounce && !closed)
      debounce = setTimeout(
        () => {
          debounce = null
          try {
            reconcile()
          } catch {
            close(true)
          }
        },
        check ? 0 : drain ? 150 : 1500,
      )
  }
  function update(event) {
    switch (event.kind) {
      case 'snapshot':
        if (event.snapshot.schemaVersion !== 2) {
          verify(2, false, 'shell')
          throw Error('Unknown snapshot')
        }
        // T3 sends the initial list and subsequent partial identity snapshots.
        // Merge every batch and wait for the synchronization marker.
        receivedSnapshot = true
        event.snapshot.projects.forEach(project)
        event.snapshot.threads.forEach(remember)
        break
      case 'synchronized':
        if (!receivedSnapshot) throw Error('Missing initial snapshot')
        ready = true
        if (managed && !check) {
          verify(2, true)
          persist()
        }
        if (
          !linked &&
          managed &&
          !check &&
          !groupsOnly &&
          !drain &&
          linkedEnvironmentId !== env &&
          groupID.test(linkedEnvironmentId)
        ) {
          linked = linkedRefresh({
            origin,
            localEnv: env,
            environmentId: linkedEnvironmentId,
            read,
            save,
            groups: () =>
              new Set([
                ...(sidebarMode === 'inflight'
                  ? [IN_FLIGHT_GROUP.id, PINNED_GROUP.id]
                  : []),
                ...reviewOwners(env, read('groups')).flatMap(
                  ({ owner, review }) => [owner.id, review.id],
                ),
              ]),
            changed: schedule,
          })
          void linked.tick()
        }
        clearTimeout(deadline)
        report('connected')
        break
      case 'project.updated':
        project(event.project)
        break
      case 'project.removed':
        projects.delete(event.projectId)
        break
      case 'thread.updated':
        if (event.location === 'active') remember(event.thread)
        else dropActiveThread(event.thread.id)
        break
      case 'thread.removed':
        dropActiveThread(event.threadId)
        break
      case 'cursor':
        return
      default:
        verify(2, false, 'shell')
        throw Error('Unknown shell event')
    }
    schedule()
  }
  function receive(message) {
    lastResponse = Date.now()
    if (message._tag === 'Pong') {
      if (ready && (managed || launches.size)) schedule()
      report('connected')
      return
    }
    if (message._tag === 'Chunk' && message.requestId === '1') {
      batchPersist = true
      try {
        for (const event of message.values) update(event)
      } finally {
        batchPersist = false
        if (persistDirty) {
          persistDirty = false
          persist()
        }
      }
      send({ _tag: 'Ack', requestId: '1' })
      return
    }
    if (completion.receive(message) || orphans.receive(message)) {
      schedule()
      return
    }
    const entry = pending.get(message.requestId)
    if (!entry || message._tag !== 'Exit') return close(true)
    const { change } = entry
    pending.delete(message.requestId)
    if (
      entry.pinnedMove ||
      entry.quietMove ||
      entry.reviewMove ||
      entry.inFlightMove ||
      entry.legacyAttentionMove ||
      entry.move
    ) {
      if (message.exit._tag !== 'Success') return close(true)
      const move =
        entry.pinnedMove ||
        entry.inFlightMove ||
        entry.legacyAttentionMove ||
        entry.reviewMove ||
        entry.quietMove ||
        entry.move
      const kind = entry.pinnedMove
        ? 'pinned'
        : entry.inFlightMove
          ? 'inFlight'
          : entry.legacyAttentionMove
            ? 'attention'
            : entry.reviewMove
              ? 'review'
              : entry.quietMove
                ? 'quiet'
                : 'working'
      const targetLedger =
        kind === 'quiet'
          ? ledger.quiet.records
          : kind !== 'working'
            ? ledger[kind]
            : ledger.working[move.id]
              ? ledger.working
              : null
      const enter = kind === 'working' ? !move.after : !!move.enter
      // Clear any non-skip In Flight record after launch-group consolidation
      // moves a thread to its owner so it re-enters cleanly on the next echo.
      if (
        kind === 'working' &&
        !targetLedger &&
        move.before &&
        !move.before.icon &&
        ledger.inFlight[move.id] &&
        !ledger.inFlight[move.id].skip
      ) {
        delete ledger.inFlight[move.id]
      }
      const res = recordEchoOnExit(awaitingEcho, threads, move.id, {
        ledger: targetLedger,
        kind,
        enter,
        before: move.before,
        expected: move.after,
      })
      if (kind === 'inFlight' || kind === 'pinned') {
        if (
          move.after &&
          !sameGroup(move.after, IN_FLIGHT_GROUP) &&
          !sameGroup(move.after, PINNED_GROUP)
        )
          handled.add(move.id)
      } else {
        handled.add(move.id)
      }
      persist()
      if (res.deadline !== null) {
        let minEcho = res.deadline
        for (const e of awaitingEcho.values()) {
          if (e.at + ECHO_TIMEOUT_MS < minEcho) minEcho = e.at + ECHO_TIMEOUT_MS
        }
        if (settleTarget !== null && settleTarget < minEcho)
          minEcho = settleTarget
        armSettle(minEcho)
      }
      report('connected')
      schedule()
      return
    }
    if (entry.logo) {
      const { projectId, faviconPath } = entry.logo
      if (message.exit._tag === 'Success') {
        protectedIds.add(projectId)
        ledger.logos.push({ projectId, faviconPath, at: stamp() })
        persist()
      } else retry.set(projectId, Date.now() + 900000)
      schedule()
      return
    }
    if (message.exit._tag !== 'Success') return close(true)
    ledger.assignments.push({
      id: change.id,
      group: change.after.id,
      at: stamp(),
    })
    handled.add(change.id)
    persist()
    report('connected')
    schedule()
  }
  let resolve, reject
  const done = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  function close(failed = false) {
    if (closed) return
    closed = true
    worker?.kill()
    linkedLaunches?.stop()
    clearTimeout(debounce)
    clearTimeout(deadline)
    clearTimeout(settleTimer)
    clearTimeout(refresh)
    clearInterval(heartbeat)
    inFlightDwell.clear()
    visitTime.clear()
    takeoverWait.clear()
    orphans.clear()
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
    ws.close()
    if (failed) reject(Error('Connection stopped'))
    else resolve()
  }
  const stop = () => close()
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  deadline = setTimeout(() => close(true), 20000)
  refresh = setTimeout(stop, 110 * 60000)
  heartbeat = setInterval(() => {
    if (
      Date.now() - lastResponse > 75000 ||
      [...pending.values()].some((p) => Date.now() - p.started > 20000)
    )
      return close(true)
    if (managed && ready && !check) {
      void linked?.tick()
      if (updateCheck === true) void updates.tick()
      try {
        if (
          installedApp().stamp !== installed?.stamp ||
          Date.now() - lastScan >= 300000
        )
          verify(2, true)
      } catch {
        verify(2, true)
      }
    }
    if (ws.readyState === WebSocket.OPEN) send({ _tag: 'Ping' })
  }, 30000)
  ws.onopen = () =>
    rpc('1', 'orchestration.subscribeShell', {
      requestCompletionMarker: true,
      omitIdleSubagents: true,
      omitOlderSettled: true,
      compactShell: false,
      compactIds: false,
      acceptShellDeltas: false,
    })
  ws.onmessage = ({ data }) => {
    if (closed) return
    try {
      // T3 batches messages that queue behind a frame into one JSON array.
      for (const line of data.trim().split('\n'))
        if (line) for (const message of [JSON.parse(line)].flat()) receive(message)
    } catch {
      close(true)
    }
  }
  ws.onerror = ws.onclose = () => close(true)
  return done
}
try {
  await connect()
  report('stopped')
} catch {
  report('waiting for T3')
  if (check)
    console.error('Cannot read the configured local T3 v2 environment.')
  process.exitCode = 1
}
