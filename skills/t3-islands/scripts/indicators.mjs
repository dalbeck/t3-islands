import { groupID, threadID } from './families.mjs'

const minute = 60000
const day = 86400000
const runLabels = { halfHour: '30m+', hour: '1h+', failed: 'Run failed' }
const health = {
  failing: 'CI failed',
  changes: 'Changes requested',
  conflict: 'Conflict',
  ready: 'PR ready',
}

// Use only T3's existing snapshots. A partial stack can report trouble,
// but can never report a clean bill of health.
export function prHealth(t) {
  const list = t.pullRequests
  let count = 0
  let openCount = 0
  let allReady = true
  let hasChanges = false
  let hasConflict = false
  const visit = (p) => {
    const s = p?.snapshot
    const state = s?.state
    if (state === 'merged' || state === 'closed') return false
    count++
    if (state !== 'open') return false
    openCount++
    if (s.checksState === 'failing') return true
    if (s.reviewDecision === 'changes-requested') hasChanges = true
    if (s.mergeability === 'conflicting') hasConflict = true
    if (
      allReady &&
      !(
        s.isDraft === false &&
        s.reviewDecision === 'approved' &&
        s.checksState === 'passing' &&
        s.mergeability === 'mergeable'
      )
    )
      allReady = false
    return false
  }
  if (list?.length) {
    for (let i = 0; i < list.length; i++) {
      if (visit(list[i])) return 'failing'
    }
  } else if (visit(t.linkedPullRequest ?? t.branchPullRequest)) {
    return 'failing'
  }
  if (hasChanges) return 'changes'
  if (hasConflict) return 'conflict'
  if (openCount && openCount === count && allReady) return 'ready'
}

// Shared checkouts share a label. Disambiguate equal short IDs independently
// of shell event order, without passing the full keys into the theme.
function worktreeLabels(keys) {
  const labels = new Map()
  const seen = new Map()
  for (const key of [...keys].sort()) {
    const short = key.slice(0, 6)
    const n = (seen.get(short) ?? 0) + 1
    seen.set(short, n)
    labels.set(key, n === 1 ? short : short + '-' + n)
  }
  return labels
}

const reviewBuckets = [12, 6, 3, 1, 0]
function reviewAge(elapsed) {
  if (!Number.isSafeInteger(elapsed) || elapsed < 0) return
  if (elapsed >= day) return Math.floor(elapsed / day) + 'd'
  const hours = reviewBuckets.find((h) => elapsed >= h * 60 * minute)
  return hours ? hours + 'h+' : '<1h'
}

// Keep the private snapshot stable across refreshes. Never retain PR titles,
// branch names, URLs, visit times or messages in the theme.
export function rowDetails(
  threads,
  parents,
  quiet,
  now = Date.now(),
  pins = false,
) {
  const result = {}
  const open = (row) =>
    row && !row.child && (!row.excluded || (pins && row.pinned))
  const keys = new Set()
  for (const [id, row] of threads) {
    if (open(row) && threadID.test(id) && row.worktreeKey)
      keys.add(row.worktreeKey)
  }
  const labels = worktreeLabels(keys)
  for (const [id, row] of threads) {
    if (!open(row) || !threadID.test(id)) continue
    if (row.worktreeKey)
      (result[id] ??= {}).worktree = labels.get(row.worktreeKey)
    if (row.unread && !row.held) {
      const age = reviewAge(now - row.unreadSince)
      if (age) (result[id] ??= {}).reviewAge = age
    }
    const elapsed = now - row.runStarted
    if (row.runFailed) (result[id] ??= {}).run = 'failed'
    else if (elapsed >= 30 * minute)
      (result[id] ??= {}).run = elapsed >= 60 * minute ? 'hour' : 'halfHour'
    if (row.health) (result[id] ??= {}).health = row.health
    if (
      quiet &&
      row.group?.id === quiet &&
      !row.busy &&
      !row.request &&
      !row.unread
    ) {
      const days = Math.floor((now - row.activity) / day)
      if (Number.isSafeInteger(days) && days >= 7)
        (result[id] ??= {}).days = days
    }
  }
  for (const [child, parent] of Object.entries(parents)) {
    const row = threads.get(child)
    if (
      child === parent ||
      !threadID.test(parent) ||
      !threadID.test(child) ||
      !open(threads.get(parent)) ||
      !open(row) ||
      (row.request && !row.attention)
    )
      continue
    let key
    if (row.attention) key = 'attention'
    else if (row.status === 'running' || row.held) key = 'working'
    else if (row.unread) key = 'review'
    if (key) {
      const entry = (result[parent] ??= {})
      entry[key] = (entry[key] ?? 0) + 1
    }
  }
  return result
}

function label(
  count,
  {
    attention = 0,
    working = 0,
    review = 0,
    days,
    run,
    health: state,
    reviewAge,
    worktree,
  } = {},
  progress,
) {
  const parts = []
  let completion
  if (progress) {
    const { done, total } = progress
    if (
      !Number.isSafeInteger(done) ||
      !Number.isSafeInteger(total) ||
      total < 1 ||
      done < 0 ||
      done > total
    )
      throw Error('Invalid Captain progress')
    if (done && total - done === (count ?? 0))
      completion =
        done === total ? 'All complete' : done + '/' + total + ' complete'
  }
  if (count !== undefined) {
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      ![attention, working, review].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      attention + working + review > count
    )
      throw Error('Invalid Captain count')
    parts.push(
      '↳ ' +
        (completion ?? count) +
        (attention ? '  ! ' + attention : '') +
        (working ? '  ◌ ' + working : '') +
        (review ? '  ● ' + review : ''),
    )
  } else if (completion) parts.push('↳ ' + completion)
  if (
    typeof reviewAge === 'string' &&
    /^(?:<1h|(?:1|3|6|12)h\+|[1-9]\d{0,7}d)$/.test(reviewAge)
  )
    parts.push(reviewAge)
  else if (Number.isSafeInteger(days) && days >= 7) parts.push(days + 'd')
  if (Object.hasOwn(runLabels, run)) parts.push(runLabels[run])
  if (Object.hasOwn(health, state)) parts.push(health[state])
  if (
    typeof worktree === 'string' &&
    /^[a-f0-9]{6}(?:-[1-9]\d{0,5})?$/.test(worktree)
  )
    parts.push('WT ' + worktree)
  return parts.join(' · ')
}

// One shared style for the wide environment slot. Group equal values and
// let the text yield to native actions on narrow rows.
export function detailCSS(
  env,
  { counts = {}, details = {}, progress = {}, pinned, inFlight } = {},
) {
  const groups = new Map()
  for (const id of new Set([
    ...Object.keys(counts),
    ...Object.keys(details),
    ...Object.keys(progress),
  ])) {
    if (!threadID.test(id) || !groupID.test(env))
      throw Error('Invalid Captain count reference')
    const text = label(counts[id], details[id], progress[id])
    if (!text) continue
    if (!groups.has(text)) groups.set(text, [])
    groups.get(text).push('[data-thread-item="' + env + ':' + id + '"]')
  }
  if (!groups.size) return ''
  const rules = [...groups].map(
    ([text, refs]) =>
      `&:is(${refs.join(',')}) { --islands-detail: "${text}"; }`,
  )
  return `
[data-slot="sidebar"] li[data-thread-item^="${env}:"]:is([data-sidebar-section="active"],[data-sidebar-section="working"]${pinned || inFlight?.pinned ? ',[data-sidebar-section="pinned"]' : ''}) {
  ${rules.join('\n')}
  [data-sidebar-row] span.flex.items-center.text-secondary-label.text-xs:has(> span.min-w-0.truncate:last-child)::after {
    content: var(--islands-detail,none);
    white-space: pre;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
    font: 500 .72rem/1.25 var(--font-mono, monospace);
  }
}`
}
