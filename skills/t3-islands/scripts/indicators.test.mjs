import test from 'node:test'
import assert from 'node:assert/strict'
import { prHealth, rowDetails, detailCSS } from './indicators.mjs'
import { threadFor } from './auto-group.mjs'
import { sidebarSignals } from './families.mjs'

const id = (n) => 'aaaaaaaa-bbbb-cccc-dddd-' + String(n).padStart(12, '0')
const env = id(1),
  parent = id(2),
  child = id(3),
  review = id(4),
  quiet = id(5)
const ref = (changes) => ({
  snapshot: {
    state: 'open',
    isDraft: false,
    reviewDecision: 'approved',
    checksState: 'passing',
    mergeability: 'mergeable',
    ...changes,
  },
})

test('only explicitly approved clean open stacks can say ready', () => {
  const status = (...refs) => prHealth({ pullRequests: refs })
  assert.equal(status(ref(), ref({ state: 'merged' })), 'ready')
  for (const changes of [
    { isDraft: true },
    { reviewDecision: null },
    { checksState: 'pending' },
    { mergeability: 'unknown' },
    { isDraft: undefined },
    { reviewDecision: 'review-required' },
  ]) {
    assert.equal(status(ref(), ref(changes)), undefined)
  }
  assert.equal(status(ref(), {}), undefined)
  assert.equal(
    status(ref({ state: 'closed', checksState: 'failing' })),
    undefined,
  )
  assert.equal(status(), undefined)
  assert.equal(prHealth({ branchPullRequest: ref() }), 'ready')
  assert.equal(
    prHealth({ linkedPullRequest: ref({ mergeability: 'conflicting' }) }),
    'conflict',
  )
  const changes = ref({ reviewDecision: 'changes-requested' })
  assert.equal(status(ref(), changes), 'changes')
  assert.equal(
    status(changes, ref({ checksState: 'failing', isDraft: true })),
    'failing',
  )
})

test('direct working and unread children follow their Captain across groups and clear on visit', () => {
  const links = {
    [child]: parent,
    [review]: parent,
    [id(8)]: parent,
    [id(9)]: parent,
  }
  const rows = new Map([
    [parent, {}],
    [child, { status: 'running' }],
    [review, { group: { id: quiet }, unread: true }],
    [id(8), { excluded: true, unread: true }],
    [id(9), { child: true, status: 'running' }],
  ])
  const signals = () => ({
    ...sidebarSignals(rows, links),
    details: rowDetails(rows, links, quiet),
  })
  assert.deepEqual(signals().details, { [parent]: { working: 1, review: 1 } })
  assert.match(detailCSS(env, signals()), /↳ 2  ◌ 1  ● 1/)
  rows.get(child).request = true
  rows.get(review).unread = false
  assert.deepEqual(signals().details, {})
  assert.match(detailCSS(env, signals()), /↳ 2"/)
  rows.get(parent).excluded = true
  assert.equal(detailCSS(env, signals()), '')
})

test('Quiet ages use complete days only, tolerate missing times and combine with PR signals', () => {
  const day = 86400000,
    now = 100 * day
  const row = {
    group: { id: quiet },
    activity: now - 8 * day + 1,
    health: 'failing',
  }
  const rows = new Map([
    [parent, row],
    [child, { ...row, activity: NaN }],
    [review, { activity: now - 20 * day }],
  ])
  const details = rowDetails(rows, {}, quiet, now)
  assert.deepEqual(details, {
    [parent]: { days: 7, health: 'failing' },
    [child]: { health: 'failing' },
  })
  assert.match(detailCSS(env, { details }), /7d · CI failed/)
  assert.equal(rowDetails(rows, {}, quiet, now + 1)[parent].days, 8)
  assert.equal(rowDetails(rows, {}, undefined, now)[parent].days, undefined)
  row.busy = true
  assert.equal(rowDetails(rows, {}, quiet, now)[parent].days, undefined)
})

test('metadata is allowlisted, scoped to this environment and shares its styling', () => {
  const css = detailCSS(env, {
    details: { [child]: { days: 30 }, [review]: { days: 30 } },
  })
  assert.equal(css.match(/30d/g).length, 1)
  assert.ok(css.includes(env + ':' + child) && css.includes(env + ':' + review))
  assert.doesNotMatch(css, /settled|snoozed/)
  assert.equal(
    detailCSS(env, {
      details: {
        [child]: { days: 'bad', health: '";color:red;', run: '";color:red;' },
      },
    }),
    '',
  )
  assert.throws(() => detailCSS(env, { details: { bad: { days: 7 } } }))
  assert.throws(() =>
    detailCSS(env, {
      counts: { [parent]: 1 },
      details: { [parent]: { working: 2 } },
    }),
  )
})

test('separate detail values produce distinct selectors with real whitespace', () => {
  const css = detailCSS(env, {
    details: { [parent]: { days: 8 }, [child]: { health: 'changes' } },
  })
  assert.match(css, /8d"; \}\s+&:is\(/)
  assert.match(css, /Changes requested/)
})

const started = '2026-12-18T00:00:00Z'
const minute = 60000
test('Review ages advance in coarse buckets from completion and clear on visit', () => {
  const hour = 60 * minute
  const completed = {
    id: review,
    status: 'completed',
    lastVisitedAt: '2026-12-10',
    latestRunCompletedAt: started,
    latestUserMessageAt: '2026-12-17',
    group: { id: quiet },
    worktreePath: '/secret/repo-0123456789abcdef',
  }
  const css = (ms, fields) => {
    const row = threadFor({ ...completed, ...fields })
    row.health = 'ready'
    const details = rowDetails(
      new Map([[review, row]]),
      {},
      quiet,
      Date.parse(started) + ms,
    )
    return detailCSS(env, { details })
  }
  assert.doesNotMatch(css(-1), /<1h/)
  assert.equal(css(0), css(hour - 1))
  assert.match(css(0), /"<1h · PR ready · WT abcdef"/)
  for (const h of [1, 3, 6, 12])
    assert.ok(css(h * hour).includes('"' + h + 'h+'))
  assert.equal(css(12 * hour), css(24 * hour - 1))
  assert.match(css(24 * hour), /"1d/)
  assert.match(css(8 * 24 * hour), /"8d · PR ready/)
  const visited = css(hour, { lastVisitedAt: started })
  assert.doesNotMatch(visited, /1h|secret|2026/)
  assert.match(visited, /PR ready · WT abcdef/)
})

test('worktree IDs distinguish collisions, share labels and ignore hidden rows', () => {
  const tree = (root) =>
    threadFor({ worktreePath: '/' + root + '/private-0000000000fedcba' })
  const rows = new Map([
    [parent, tree('first')],
    [child, tree('second')],
    [review, tree('first')],
    [id(7), { ...tree('third'), excluded: true }],
    [id(8), { ...tree('fourth'), child: true }],
  ])
  const details = rowDetails(rows, {})
  assert.deepEqual(details, rowDetails(new Map([...rows].reverse()), {}))
  assert.equal(Object.keys(details).length, 3)
  assert.equal(details[parent].worktree, details[review].worktree)
  assert.notEqual(details[parent].worktree, details[child].worktree)
  const css = detailCSS(env, { details })
  assert.equal(css.match(/WT fedcba/g).length, 2)
  assert.match(css, /WT fedcba-2/)
  assert.doesNotMatch(css, /private|\bfirst\b|\bsecond\b/)
  assert.match(css, /pointer-events: none/)
  assert.match(css, /text-overflow: ellipsis/)
})

test('untrusted metadata cannot inject CSS or expose arbitrary names', () => {
  for (const value of [
    'abcdef"; } body { color:red',
    '1h+\\',
    'abcdef\n',
    'private/path',
    ['abcdef'],
    '1234567',
  ]) {
    assert.equal(
      detailCSS(env, {
        details: { [parent]: { worktree: value, reviewAge: value } },
      }),
      '',
    )
  }
})

const running = {
  id: parent,
  status: 'running',
  activeRunId: 'private-run',
  latestRunId: 'private-run',
  latestRunStartedAt: started,
}

test('only duration buckets reach the sidebar and a new run resets the clock', () => {
  const rows = new Map([[parent, threadFor(running)]])
  const at = (ms) => rowDetails(rows, {}, quiet, Date.parse(started) + ms)
  assert.deepEqual(at(30 * minute - 1), {})
  const half = at(30 * minute)
  assert.deepEqual(half, { [parent]: { run: 'halfHour' } })
  assert.match(detailCSS(env, { details: half }), /"30m\+"/)
  assert.deepEqual(at(60 * minute - 1), half)
  const hour = at(60 * minute)
  assert.deepEqual(hour, { [parent]: { run: 'hour' } })
  assert.match(detailCSS(env, { details: hour }), /"1h\+"/)
  assert.deepEqual(at(180 * minute), hour)
  rows.set(
    parent,
    threadFor({
      ...running,
      activeRunId: 'next',
      latestRunId: 'next',
      latestRunStartedAt: '2026-12-18T03:00:00Z',
    }),
  )
  assert.deepEqual(at(180 * minute), {})
})

test('stale, blocked and paused runs have no duration', () => {
  const now = Date.parse(started) + 60 * minute
  for (const fields of [
    { activeRunId: null },
    { activeRunId: 'next' },
    { latestRunStartedAt: null },
    { latestRunStartedAt: 'bad' },
    { latestRunStartedAt: '2026-12-19' },
    { latestRunRequestedAt: '2026-12-18T00:01:00Z' },
    { latestRunCompletedAt: started },
    { latestRunStopRequested: true },
    { blockedOnThreadWait: true },
    { activityRunStatus: 'waiting' },
    { status: 'waiting' },
    { status: 'queued' },
    { goal: { status: 'paused' } },
    { pendingRuntimeRequest: { kind: 'approval' } },
    { pendingSubagentRequest: 'user_input' },
    { settledAt: started },
  ]) {
    const row = threadFor({ ...running, ...fields })
    assert.deepEqual(rowDetails(new Map([[parent, row]]), {}, quiet, now), {})
  }
})

test('only an explicit failure adds Run failed alongside PR and Captain metadata', () => {
  const details = (fields) => {
    const row = threadFor({
      id: parent,
      status: 'failed',
      latestRunId: 'private-run',
      latestRunCompletedAt: started,
      lastError: 'private error',
      ...fields,
    })
    row.health = 'failing'
    return rowDetails(new Map([[parent, row]]), {}, quiet)
  }
  const failed = details({})
  assert.deepEqual(failed, { [parent]: { run: 'failed', health: 'failing' } })
  assert.match(
    detailCSS(env, { counts: { [parent]: 2 }, details: failed }),
    /↳ 2 · Run failed · CI failed/,
  )
  for (const fields of [
    { status: 'interrupted' },
    { status: 'cancelled' },
    { status: 'completed' },
    { status: 'rolled_back' },
    { latestRunStopRequested: true },
    { activeRunId: 'next' },
    { limitRecovery: { runId: 'private-run' } },
  ]) {
    assert.deepEqual(details(fields), { [parent]: { health: 'failing' } })
  }
})

test('Captain progress preserves active signals and survives the last settlement', () => {
  const css = (done, total, count) =>
    detailCSS(env, {
      counts: count ? { [parent]: count } : {},
      details: count ? { [parent]: { working: 1, review: 1 } } : {},
      progress: { [parent]: { done, total } },
    })
  assert.match(css(2, 5, 3), /↳ 2\/5 complete  ◌ 1  ● 1/)
  assert.match(css(5, 5), /↳ All complete/)
  assert.match(css(0, 3, 3), /↳ 3  ◌ 1  ● 1/)
  assert.doesNotMatch(css(5, 5, 3), /complete/)
  assert.throws(() => css('2', 3))
  assert.throws(() => css(4, 3))
})

test('Captain counts an unseen denial once with other actionable children', () => {
  const links = { [child]: parent, [review]: parent }
  const blocked = {
    id: child, status: 'completed', latestRunCompletedAt: '2026-12-26',
    latestRunPermissionDenied: true,
  }
  const rows = new Map([
    [parent, {}],
    [child, threadFor(blocked)],
    [review, threadFor({ id: review, pendingRuntimeRequest: { kind: 'approval' } })],
  ])
  const css = () => detailCSS(env, {
    ...sidebarSignals(rows, links),
    details: rowDetails(rows, links, quiet),
  })
  assert.match(css(), /↳ 2  ! 2"/)
  rows.set(child, threadFor({ ...blocked, lastVisitedAt: '2026-12-26' }))
  assert.match(css(), /↳ 2  ! 1"/)
})
