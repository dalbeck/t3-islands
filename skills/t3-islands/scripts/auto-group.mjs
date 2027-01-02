// The shell feed includes extra details. Retain only sidebar metadata.
import { createHash } from 'node:crypto'
import { isClosedThread } from './families.mjs'
import { activityTime } from './quiet.mjs'
import { active, plan } from './model.mjs'
import { repositoryName } from './repositories.mjs'

export const FAILURE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export function isUnreadFailure(t, now = Date.now()) {
  return !!(
    t &&
    Number.isFinite(t.unreadFailureUntil) &&
    now < t.unreadFailureUntil
  )
}

export function projectFor(env, p, overrides) {
  const r = p.repositoryIdentity
  const fallback = !r && overrides[env + '/' + p.id]
  const { provider, owner } = r || fallback || {}
  if (!['github', 'gitlab'].includes(provider) || !owner) return { id: p.id }
  const host = r ? r.canonicalKey?.split('/')[0] : fallback.host
  const namespace = r
    ? r.canonicalKey?.split('/').slice(1, -1).join('/')
    : owner
  const repository = repositoryName(r)
  return {
    id: p.id,
    host,
    owner,
    provider,
    namespace,
    repository,
    namedAfterRepo: !!repository && p.title === repository,
    created: Date.parse(p.createdAt),
    custom: !!p.projectIcon,
    faviconPath: p.faviconPath || null,
  }
}

// Match the actionable sidebar states. Do not persist prompts or payloads.
function needsAttention(t) {
  const kind = t.pendingRuntimeRequest?.kind
  return !!(
    (kind && kind !== 'auth_refresh') ||
    ['approval', 'user_input'].includes(t.pendingSubagentRequest) ||
    t.pendingGuestMessageCount > 0 ||
    t.pendingBackgroundTasks?.some((task) => task.needsUserAction === true)
  )
}

// Mirror T3's wake rule. T3 leaves the snooze dates on a thread it already
// shows as awake, whether the timer ended or the thread needs you. A question,
// background action or failure from before the snooze does not wake it.
export function isSnoozed(t, now = Date.now()) {
  if (!(Date.parse(t.snoozedUntil) > now)) return false
  const since = Date.parse(t.snoozedAt)
  const fresh = (at) => !(Date.parse(at) <= since)
  const request = t.pendingRuntimeRequest
  if (request && (request.kind !== 'user_input' || fresh(request.createdAt)))
    return false
  if (t.pendingSubagentRequest || t.pendingGuestMessageCount > 0) return false
  if (
    t.pendingBackgroundTasks?.some(
      (task) => task.needsUserAction === true && fresh(task.needsUserActionAt),
    )
  )
    return false
  if ((t.activityRunStatus ?? t.status) !== 'failed') return true
  const failedAt =
    t.latestRunCompletedAt === undefined ? t.updatedAt : t.latestRunCompletedAt
  return !!t.snoozedAt && !(Date.parse(failedAt) > since)
}

// T3 sends no event when a snooze timer ends. Switch those rows to their awake
// state and return the next time one is due.
export function wakeSnoozed(threads, now = Date.now()) {
  let next = null
  for (const row of threads.values()) {
    if (!row.awake) continue
    if (row.wakesAt <= now) {
      Object.assign(row, row.awake)
      delete row.awake
      delete row.wakesAt
    } else if (next === null || row.wakesAt < next) next = row.wakesAt
  }
  return next
}

// The latest run can differ from the active one during a transition.
// Keep the start in memory so reconciles can cross a threshold without an event.
function runDetails(t) {
  if (
    t.latestRunStopRequested ||
    t.blockedOnThreadWait ||
    t.goal?.status === 'paused' ||
    (t.limitRecovery && t.limitRecovery.runId === t.latestRunId)
  )
    return {}
  if (t.status === 'failed' && !t.activeRunId && !t.activityRunStatus)
    return { runFailed: true }
  if (
    t.status !== 'running' ||
    !t.activeRunId ||
    t.activeRunId !== t.latestRunId ||
    t.latestRunCompletedAt ||
    (t.activityRunStatus && t.activityRunStatus !== 'running')
  )
    return {}
  const runStarted = Date.parse(t.latestRunStartedAt ?? t.activityRunStartedAt)
  if (
    !Number.isFinite(runStarted) ||
    runStarted < Date.parse(t.latestRunRequestedAt)
  )
    return {}
  return { runStarted }
}

// A finished run can still wait on work it started, such as an awaited PR
// watch. T3 then lists the thread as waiting while the feed says completed.
// Mirror its rule: a plain command or monitor does not hold the thread open.
function heldOpen(t) {
  return (
    t.status !== 'failed' &&
    !!t.pendingBackgroundTasks?.some(
      (task) =>
        task.awaited === true ||
        ['subagent', 'background_task'].includes(task.kind),
    )
  )
}

const worktreeCache = new Map()
const scratchPattern = /(?:^|\/)\.t3[^/]*\/scratch(?:\/|$)/i
const worktreeSuffix = /-([a-f0-9]{10})([a-f0-9]{6})$/i

// Scratch threads also have worktreePath. Real T3 checkouts end in a
// generated 16-digit hex ID. Keep only its tail and a private tie-breaker
// that also works for custom checkouts and detached HEADs.
function worktreeKey(path) {
  if (typeof path !== 'string') return
  const cached = worktreeCache.get(path)
  if (cached !== undefined) return cached || undefined
  const key = path.trim().replaceAll('\\', '/').replace(/\/+$/, '')
  let result = ''
  if (key && !scratchPattern.test(key)) {
    const digest = createHash('sha256').update(key).digest('hex')
    const suffix = worktreeSuffix.exec(key)?.[2]
    result = suffix ? suffix.toLowerCase() + digest : digest
  }
  if (worktreeCache.size >= 4096) worktreeCache.clear()
  worktreeCache.set(path, result)
  return result || undefined
}

const movedKey = ({ environmentId, threadId }) => environmentId + ':' + threadId

export function threadFor(t, now = Date.now()) {
  const held = heldOpen(t)
  // Nightly shows Needs you only once the row is otherwise ready. A missing
  // visit (or an unknown end time) cannot acknowledge a blocked run.
  const blocked =
    t.latestRunPermissionDenied === true &&
    t.status === 'completed' &&
    !t.activeRunId &&
    !t.activityRunStatus &&
    !held &&
    !(Date.parse(t.lastVisitedAt) >= Date.parse(t.latestRunCompletedAt))
  const attention = needsAttention(t) || blocked
  const request = !!t.pendingRuntimeRequest || attention
  // Mirror Nightly's unread completion test. Never retain visit history.
  let completed = NaN
  let unread = false
  if (
    t.status === 'completed' &&
    !t.activeRunId &&
    !request
  ) {
    // A quiet scheduled check has no result, but the one before it may still
    // be unread. Older servers omit that time, which leaves the thread read.
    completed = Date.parse(
      t.latestRunQuiet ? t.lastResultAt : t.latestRunCompletedAt,
    )
    unread = completed > Date.parse(t.lastVisitedAt)
  }
  const closed = isClosedThread(t)
  const snoozed = isSnoozed(t, now)
  const wakesAt = Date.parse(t.snoozedUntil)
  const outsideActive = !!(closed || t.pinnedAt || snoozed)
  const activity = activityTime(t)
  // Dynamic 7-day unread-failure expiry evaluated against reconcile's clock.
  // Never persist visit timestamps or failure expiry to disk.
  let unreadFailureUntil
  if (
    t.status === 'failed' &&
    !t.activeRunId &&
    !t.activityRunStatus &&
    !request &&
    !t.latestRunStopRequested &&
    !(t.limitRecovery && t.limitRecovery.runId === t.latestRunId)
  ) {
    const rawFailedAt = Date.parse(
      t.latestRunCompletedAt ??
        t.latestRunStartedAt ??
        t.latestRunRequestedAt ??
        t.createdAt,
    )
    const failedAt = Number.isFinite(rawFailedAt) ? rawFailedAt : activity
    const visited = Date.parse(t.lastVisitedAt)
    if (
      Number.isFinite(failedAt) &&
      (!Number.isFinite(visited) || failedAt > visited)
    ) {
      unreadFailureUntil = failedAt + FAILURE_WINDOW_MS
    }
  }
  return {
    id: t.id,
    project: t.projectId,
    ...(t.captain && { nativeCaptain: true }),
    ...(t.delegatedFrom?.claimId != null && { claimed: true }),
    ...(t.lineage?.relationshipToParent === 'subagent' &&
      !t.lineage.workflowStep && { localParent: t.lineage.parentThreadId }),
    created: Date.parse(t.createdAt),
    group: t.group || null,
    child: !!(
      t.delegatedFrom ||
      t.lineage?.relationshipToParent === 'subagent' ||
      t.lineage?.sideChat ||
      t.lineage?.workflowStep
    ),
    ...(t.pinnedAt && !closed && !snoozed
      ? {
          pinned: true,
          pinnedAt: Date.parse(t.pinnedAt),
          ...(typeof t.pinOrderKey === 'string' && { pinOrder: t.pinOrderKey }),
        }
      : {}),
    excluded: outsideActive || t.createdBy === 'system',
    groupedActive: !!t.group && !outsideActive,
    run: t.activeRunId || t.latestRunId || null,
    ...(request ? {} : runDetails(t)),
    // Give a thread whose timer ended a full week before Quiet takes it.
    activity: wakesAt <= now ? Math.max(activity, wakesAt) : activity,
    background:
      !!t.captain ||
      t.runningSubagentCount > 0 ||
      t.pendingBackgroundTasks?.length > 0 ||
      t.goal?.status === 'active',
    closed,
    settled: closed && !t.archivedAt && !t.deletedAt,
    attention,
    request,
    worktreeKey: worktreeKey(t.worktreePath),
    ...(t.movedFrom && { movedFrom: movedKey(t.movedFrom) }),
    ...(t.handoff?.state === 'departed' && { movedTo: movedKey(t.handoff) }),
    unread,
    unreadSince: unread ? completed : undefined,
    unreadFailureUntil,
    held,
    busy: !!t.activeRunId || active.includes(t.status),
    status: t.status,
    pending: [],
    title: '',
    ...(snoozed && { wakesAt, awake: threadFor(t, wakesAt) }),
  }
}

// Only consider newly created work. Remember a manual decision even if the
// user removes the group later. Never dispatch an ungroup, rename or pin.
export function select({
  env,
  since,
  threads,
  projects,
  handled,
  groups,
  mode = 'bands',
  awaitingEcho,
  inFlight,
  inFlightId,
  pinnedId,
  reservedIds,
}) {
  const candidates = []
  const context = []
  for (const t of threads.values()) {
    if (t.group) context.push({ id: t.id, group: t.group, pinned: true })
    if (!(t.created >= since) || handled.has(t.id)) continue
    if (
      awaitingEcho?.has(t.id) ||
      reservedIds?.has(t.id) ||
      (inFlight?.[t.id] && !inFlight[t.id].skip)
    )
      continue
    // A pinned thread can still need filing once it leaves Pinned.
    if (t.group && t.group.id === pinnedId) continue
    // Keep unrecorded In Flight rows eligible for adoption once their owner
    // resolves instead of marking them handled prematurely.
    if (mode === 'inflight' && inFlightId && t.group?.id === inFlightId)
      continue
    if (t.group || t.child || t.excluded) {
      handled.add(t.id)
      continue
    }
    if (
      !projects.has(t.project) ||
      t.busy ||
      ![
        'completed',
        'failed',
        'cancelled',
        'interrupted',
        'rolled_back',
        'idle',
      ].includes(t.status)
    )
      continue
    candidates.push(t)
  }
  const data = {
    env,
    projects: [...projects.values()],
    threads: [...context, ...candidates],
  }
  return plan(data, {}, groups).filter(
    (op) => op.type === 'group' && op.before === null,
  )
}

export function commandFor(op, commandId) {
  return {
    type: 'thread.group.set',
    commandId,
    threadId: op.id,
    group: op.after,
    expectedGroup: null,
  }
}
