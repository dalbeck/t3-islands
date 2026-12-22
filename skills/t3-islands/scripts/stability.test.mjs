import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FAILURE_WINDOW_MS,
  isUnreadFailure,
  select,
  threadFor,
} from './auto-group.mjs'
import { captainThemeCompiler, withCaptains } from './captains.mjs'
import {
  attentionSignals,
  isClosedThread,
  isLaunch,
  sidebarSignals,
  visibleFamilies,
} from './families.mjs'
import {
  IN_FLIGHT_FOCUS_DWELL_MS,
  IN_FLIGHT_GROUP,
  IN_FLIGHT_SWITCHED_GRACE_MS,
  LEGACY_ATTENTION_GROUP,
  TAKEOVER_WAIT_MS,
  activeInFlight,
  buildInFlightLayout,
  drainLegacyAttention,
  inFlightCoreCSS,
  inFlightDetailCSS,
  inFlightPlan,
  inFlightRowCSS,
  orphanTracker,
} from './in-flight.mjs'
import { rowDetails } from './indicators.mjs'
import { hasPendingRestore } from './launch-agent.mjs'
import { quietChanges } from './quiet.mjs'
import { inlineCSS, repositories, validInlineLabel } from './repositories.mjs'
import {
  activeLayoutGroups,
  reviewGroup,
  reviewPlan,
} from './review-groups.mjs'
import {
  ECHO_TIMEOUT_MS,
  finalizeWorkingReleases,
  groupNameHash,
  reconcileAwaitingEcho,
  recordEchoOnExit,
  workingChanges,
} from './working.mjs'
import { buildTheme } from '../../../src/build.mjs'
import {
  markOwners,
  normalizeSidebarMode,
  reviewCSS,
} from '../../../src/review.mjs'

const env = '11111111-1111-4111-8111-111111111111'
const remoteEnv = '22222222-2222-4222-8222-222222222222'
const ownerA = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'ExampleTeam',
  icon: { kind: 'lucide', name: 'github', color: 'blue' },
}
const ownerB = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  name: 'demo-team',
  icon: { kind: 'lucide', name: 'github', color: 'cyan' },
}
const ownerOther = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  name: 'Other',
  icon: { kind: 'lucide', name: 'folder', color: 'gray' },
}
const groups = {
  [env + '/github.com/ExampleTeam']: ownerA,
  [env + '/github.com/demo-team']: ownerB,
  [env + '/other']: ownerOther,
}

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const makeThread = (n, over = {}) => ({
  id: uuid(n),
  project: 'p1',
  created: 2000,
  group: ownerA,
  child: false,
  excluded: false,
  groupedActive: true,
  closed: false,
  run: 'r1',
  activity: 2000,
  background: false,
  attention: false,
  request: false,
  unread: false,
  busy: false,
  status: 'completed',
  pending: [],
  title: '',
  ...over,
})

const projects = new Map([
  [
    'p1',
    {
      id: 'p1',
      provider: 'github',
      host: 'github.com',
      owner: 'ExampleTeam',
      repository: 'media-library',
      namedAfterRepo: false,
    },
  ],
  [
    'p2',
    {
      id: 'p2',
      provider: 'github',
      host: 'github.com',
      owner: 'demo-team',
      repository: 'media-library',
      namedAfterRepo: false,
    },
  ],
  ['pOther', { id: 'pOther' }],
])

test('IN_FLIGHT_GROUP has valid Nightly schema icon and normalizeSidebarMode migrates retired modes safely', () => {
  assert.equal(IN_FLIGHT_GROUP.id, 'f392db99-e301-8bc2-a265-72a6d178da98')
  assert.deepEqual(IN_FLIGHT_GROUP.icon, {
    kind: 'lucide',
    name: 'activity',
    color: 'gray',
  })
  assert.equal(normalizeSidebarMode(undefined), 'bands')
  assert.equal(normalizeSidebarMode('bands'), 'bands')
  assert.equal(normalizeSidebarMode('inflight'), 'inflight')
  assert.equal(normalizeSidebarMode('calm'), 'bands')
  assert.equal(normalizeSidebarMode('anchored'), 'bands')
  assert.throws(() => normalizeSidebarMode('unknown'), /Invalid sidebarMode/)
})

test('In Flight full lifecycle stays in one slot through running -> approval -> unread -> read dwell -> Turn 2, with 180s focus vs 45s switched-away grace', () => {
  const t1 = makeThread(1, { status: 'running', busy: true, run: 'r1' })
  const t2 = makeThread(2, {
    group: ownerB,
    project: 'p2',
    status: 'completed',
    unread: false,
    run: 'r1',
  })
  const threads = new Map([
    [t1.id, t1],
    [t2.id, t2],
  ])
  const ledger = { inFlight: {}, inFlightSeq: 0 }
  const dwell = new Map()
  const visitTime = new Map([
    [t1.id, 1000],
    [t2.id, 500],
  ])
  const runPlan = (now) =>
    inFlightPlan({
      env,
      groups,
      threads,
      projects,
      parents: {},
      records: ledger.inFlight,
      ledger,
      inFlightDwell: dwell,
      visitTime,
      mode: 'inflight',
      now,
    })

  // 1. Running thread enters In Flight once.
  const m1 = runPlan(10_000)
  assert.equal(m1.moves.length, 1)
  assert.equal(m1.moves[0].after.id, IN_FLIGHT_GROUP.id)
  const seq1 = ledger.inFlight[t1.id].seq
  assert.equal(seq1, 1)
  t1.group = IN_FLIGHT_GROUP
  ledger.inFlight[t1.id].placed = true

  // 2. Approval, resume, unread completion all produce 0 moves and keep seq=1.
  t1.attention = true
  t1.request = true
  t1.busy = false
  t1.status = 'idle'
  assert.equal(runPlan(12_000).moves.length, 0)
  t1.attention = false
  t1.request = false
  t1.busy = true
  t1.status = 'running'
  assert.equal(runPlan(14_000).moves.length, 0)
  t1.busy = false
  t1.status = 'completed'
  t1.unread = true
  assert.equal(runPlan(16_000).moves.length, 0)
  assert.equal(ledger.inFlight[t1.id].seq, seq1)

  // 3. User clicks to read: stays for 180s focus dwell (dimmed in dwellingIds).
  t1.unread = false
  visitTime.set(t1.id, 20_000)
  const readRes = runPlan(20_500)
  assert.equal(readRes.moves.length, 0)
  assert.deepEqual(readRes.dwellingIds, [t1.id])
  assert.equal(readRes.nextDeadline, 20_500 + IN_FLIGHT_FOCUS_DWELL_MS)

  // 4. User sends Turn 2 during dwell: cancels dwell immediately, keeps seq=1.
  t1.status = 'running'
  t1.busy = true
  t1.run = 'r2'
  const turn2 = runPlan(40_000)
  assert.equal(turn2.moves.length, 0)
  assert.deepEqual(turn2.dwellingIds, [])
  assert.equal(ledger.inFlight[t1.id].seq, seq1)
  assert.equal(ledger.inFlight[t1.id].run, 'r2')

  // 5. Turn 2 completes & is read, then user switches to t2 within 800ms
  //    (inside 1.5s debounce): clock-consistent visitTime detects the switch
  //    and schedules 45s grace instead of 180s!
  t1.busy = false
  t1.status = 'completed'
  t1.unread = false
  visitTime.set(t1.id, 50_000)
  visitTime.set(t2.id, 50_800)
  const switched = runPlan(51_500)
  assert.equal(switched.moves.length, 0)
  assert.equal(switched.nextDeadline, 51_500 + IN_FLIGHT_SWITCHED_GRACE_MS)

  // 6. After 45s grace expires, restores directly to ownerA.
  const exit = runPlan(51_500 + IN_FLIGHT_SWITCHED_GRACE_MS)
  assert.deepEqual(exit.moves, [
    { id: t1.id, before: IN_FLIGHT_GROUP, after: ownerA, enter: false },
  ])
})

test('Captain co-retention holds parent while child is active/entering and synchronizes family dwell exit', () => {
  const cap = makeThread(10, {
    group: IN_FLIGHT_GROUP,
    status: 'completed',
    unread: false,
  })
  const kid = makeThread(11, {
    group: IN_FLIGHT_GROUP,
    status: 'running',
    busy: true,
  })
  const threads = new Map([
    [cap.id, cap],
    [kid.id, kid],
  ])
  const parents = { [kid.id]: cap.id }
  const ledger = {
    inFlight: {
      [cap.id]: { group: ownerA, placed: true, seq: 1, run: 'r1' },
      [kid.id]: { group: ownerA, placed: true, seq: 2, run: 'r1' },
    },
    inFlightSeq: 2,
  }
  const dwell = new Map()
  const visitTime = new Map([
    [cap.id, 1000],
    [kid.id, 500],
  ])

  // While child is running, read+idle Captain is held unconditionally (not dimmed).
  const r1 = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    parents,
    records: ledger.inFlight,
    ledger,
    inFlightDwell: dwell,
    visitTime,
    mode: 'inflight',
    now: 10_000,
  })
  assert.equal(r1.moves.length, 0)
  assert.deepEqual(r1.dwellingIds, [])

  // Child finishes and user clicks child (focusedId === kid): Captain gets 45s
  // own deadline while child gets 180s focus deadline -> Captain synchronizes to
  // 180s so the tree is NOT ripped apart at t=45s!
  kid.busy = false
  kid.status = 'completed'
  visitTime.set(kid.id, 20_000)
  const r2 = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    parents,
    records: ledger.inFlight,
    ledger,
    inFlightDwell: dwell,
    visitTime,
    mode: 'inflight',
    now: 20_000,
  })
  assert.equal(r2.moves.length, 0)
  assert.deepEqual(r2.dwellingIds, [cap.id, kid.id])

  // At 20_000 + 45_000, BOTH stay put (Captain synchronized to child's 180s).
  const r3 = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    parents,
    records: ledger.inFlight,
    ledger,
    inFlightDwell: dwell,
    visitTime,
    mode: 'inflight',
    now: 20_000 + IN_FLIGHT_SWITCHED_GRACE_MS,
  })
  assert.equal(r3.moves.length, 0)

  // At 20_000 + 180_000, BOTH exit together cleanly.
  const r4 = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    parents,
    records: ledger.inFlight,
    ledger,
    inFlightDwell: dwell,
    visitTime,
    mode: 'inflight',
    now: 20_000 + IN_FLIGHT_FOCUS_DWELL_MS,
  })
  assert.deepEqual(r4.moves.map((m) => m.id).sort(), [cap.id, kid.id])
})

test('Turn 1 via:loose never prematurely marks handled; crash before RPC leaves select() eligible; manual drag-out marks handled', () => {
  const t1 = makeThread(20, {
    group: null,
    groupedActive: false,
    status: 'running',
    busy: true,
    created: 5000,
  })
  const threads = new Map([[t1.id, t1]])
  const ledger = { inFlight: {}, inFlightSeq: 0 }
  const handled = new Set()

  // Case B claims Turn 1 loose thread without adding to handled pre-dispatch.
  const enter = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    parents: {},
    records: ledger.inFlight,
    ledger,
    handled,
    since: 1000,
    launches: new Set(),
    mode: 'inflight',
    now: 10_000,
  })
  assert.equal(enter.moves.length, 1)
  assert.equal(enter.moves[0].before, null)
  assert.equal(enter.moves[0].after.id, IN_FLIGHT_GROUP.id)
  assert.equal(handled.has(t1.id), false)
  assert.equal(ledger.inFlight[t1.id].via, 'loose')

  // Simulate crash before RPC landed: thread finished & was read while loose.
  t1.busy = false
  t1.status = 'completed'
  t1.unread = false
  const recover = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    parents: {},
    records: ledger.inFlight,
    ledger,
    handled,
    since: 1000,
    launches: new Set(),
    mode: 'inflight',
    now: 15_000,
  })
  assert.equal(recover.moves.length, 0)
  assert.equal(ledger.inFlight[t1.id], undefined)
  assert.equal(handled.has(t1.id), false)

  // select() remains eligible and files the still-loose completed thread!
  const ops = select({
    env,
    since: 1000,
    threads,
    projects,
    handled,
    groups,
    mode: 'inflight',
    inFlight: ledger.inFlight,
    inFlightId: IN_FLIGHT_GROUP.id,
  })
  assert.equal(ops.length, 1)
  assert.equal(ops[0].after.id, ownerA.id)

  // Genuine manual drag-out from placed In Flight to loose marks handled & skip.
  const t2 = makeThread(21, {
    group: null,
    groupedActive: false,
    status: 'running',
    busy: true,
    created: 5000,
  })
  const threads2 = new Map([[t2.id, t2]])
  const ledger2 = {
    inFlight: { [t2.id]: { group: ownerA, placed: true, seq: 1, run: 'r1' } },
    inFlightSeq: 1,
  }
  const handled2 = new Set()
  inFlightPlan({
    env,
    groups,
    threads: threads2,
    projects,
    parents: {},
    records: ledger2.inFlight,
    ledger: ledger2,
    handled: handled2,
    since: 1000,
    mode: 'inflight',
    now: 20_000,
  })
  assert.equal(handled2.has(t2.id), true)
  assert.equal(ledger2.inFlight[t2.id].skip, true)
})

test('Captain launch from inside In Flight handles all 3 outcomes (Outcome 1a/1b takeover, Outcome 2 orphanTracker, Outcome 3 adoption)', () => {
  // Outcome 1a: Captain P + sibling child C1 in In Flight moved by T3 into
  // icon-less launch group L alongside new child C2 while C2 is in launches.
  const launchL = { id: uuid(900), name: 'Captain task' }
  const cap = makeThread(30, {
    group: launchL,
    namedFamily: true,
    status: 'running',
    busy: true,
  })
  const c1 = makeThread(31, {
    group: launchL,
    namedFamily: false,
    status: 'running',
    busy: true,
  })
  const c2 = makeThread(32, {
    group: launchL,
    namedFamily: false,
    status: 'running',
    busy: true,
  })
  const threads1 = new Map([
    [cap.id, cap],
    [c1.id, c1],
    [c2.id, c2],
  ])
  const parents1 = { [c1.id]: cap.id }
  const launches1 = new Set([c2.id])
  const takeoverWait = new Map()
  const ledger1 = {
    inFlight: {
      [cap.id]: { group: ownerA, placed: true, seq: 1, run: 'r1' },
      [c1.id]: { group: ownerA, placed: true, seq: 2, run: 'r1' },
    },
    inFlightSeq: 2,
  }

  // While C2 is still in launches, takeover waits (does not emit or skip!).
  const waitRes = inFlightPlan({
    env,
    groups,
    threads: threads1,
    projects,
    parents: parents1,
    records: ledger1.inFlight,
    ledger: ledger1,
    launches: launches1,
    takeoverWait,
    mode: 'inflight',
    now: 10_000,
  })
  assert.equal(waitRes.moves.length, 0)
  assert.equal(waitRes.nextDeadline, 10_000 + TAKEOVER_WAIT_MS)
  assert.equal(ledger1.inFlight[cap.id].skip, undefined)
  assert.equal(ledger1.inFlight[c1.id].skip, undefined)

  // Once resolveLaunches resolves parents[c2] = cap.id, Outcome 1a exempts L's
  // own takeover records, sees consolidation is valid, and deletes BOTH cap and
  // c1 records without skip so workingChanges consolidates L -> ownerA!
  launches1.delete(c2.id)
  parents1[c2.id] = cap.id
  const readyRes = inFlightPlan({
    env,
    groups,
    threads: threads1,
    projects,
    parents: parents1,
    records: ledger1.inFlight,
    ledger: ledger1,
    launches: launches1,
    takeoverWait,
    mode: 'inflight',
    now: 12_000,
  })
  assert.equal(readyRes.moves.length, 0)
  assert.equal(ledger1.inFlight[cap.id], undefined)
  assert.equal(ledger1.inFlight[c1.id], undefined)
  assert.equal(takeoverWait.size, 0)

  const consolidations = workingChanges(
    env,
    threads1,
    groups,
    {},
    false,
    parents1,
    projects,
    {
      evictWorking: false,
      temporaryLedgers: { inFlight: ledger1.inFlight },
      inFlightGroup: IN_FLIGHT_GROUP,
    },
  )
  assert.equal(consolidations.length, 3)
  assert.ok(consolidations.every((m) => m.after.id === ownerA.id))

  // Outcome 1b: mixed-owner launch group cannot consolidate -> Captain keeps
  // saved.group (ownerA) and re-enters In Flight idempotently!
  const capMixed = makeThread(33, {
    group: launchL,
    namedFamily: true,
    status: 'running',
    busy: true,
    project: 'p1',
  })
  const kidOtherOwner = makeThread(34, {
    group: launchL,
    namedFamily: false,
    status: 'running',
    busy: true,
    project: 'p2',
  })
  const threadsMixed = new Map([
    [capMixed.id, capMixed],
    [kidOtherOwner.id, kidOtherOwner],
  ])
  const ledgerMixed = {
    inFlight: {
      [capMixed.id]: { group: ownerA, placed: true, seq: 1, run: 'r1' },
    },
    inFlightSeq: 1,
  }
  const checkMixed = () =>
    inFlightPlan({
      env,
      groups,
      threads: threadsMixed,
      projects,
      parents: { [kidOtherOwner.id]: capMixed.id },
      records: ledgerMixed.inFlight,
      ledger: ledgerMixed,
      launches: new Set(),
      mode: 'inflight',
      now: 20_000,
    })
  const mixedRes = checkMixed()
  assert.deepEqual(mixedRes.moves, [
    {
      id: capMixed.id,
      before: launchL,
      after: IN_FLIGHT_GROUP,
      enter: true,
    },
  ])
  capMixed.busy = false
  capMixed.status = 'completed'
  assert.deepEqual(checkMixed().moves, mixedRes.moves)
  assert.equal(ledgerMixed.inFlight[capMixed.id].group.id, ownerA.id)

  // Outcome 2: Captain stays in In Flight while child gets icon-less launch
  // group L alone -> orphanTracker verifies via WS RPC (no Layer 1 witness needed!).
  const capStay = makeThread(35, {
    group: IN_FLIGHT_GROUP,
    status: 'running',
    busy: true,
  })
  const kidAlone = makeThread(36, {
    group: launchL,
    status: 'running',
    busy: true,
  })
  const threads2 = new Map([
    [capStay.id, capStay],
    [kidAlone.id, kidAlone],
  ])
  const witnesses2 = {}
  let witnessed = 0
  const tracker = orphanTracker({
    env,
    threads: threads2,
    parents: { [kidAlone.id]: capStay.id },
    getManagedIds: () => new Set([ownerA.id, ownerB.id, IN_FLIGHT_GROUP.id]),
    launchWitnesses: witnesses2,
    workingRecords: {},
    onWitness: () => witnessed++,
  })
  const sent = []
  tracker.refresh((tag, payload) => {
    const req = String(sent.length + 1)
    sent.push({ req, tag, payload })
    return req
  }, 1000)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].tag, 'orchestration.getThreadProjection')
  assert.deepEqual(sent[0].payload, { threadId: capStay.id, fields: [] })
  // Receive real WS Exit shape (message.exit.value.thread, NOT .projection.thread).
  assert.equal(
    tracker.receive(
      {
        _tag: 'Exit',
        requestId: sent[0].req,
        exit: {
          _tag: 'Success',
          value: { thread: { id: capStay.id, title: launchL.name } },
        },
      },
      1200,
    ),
    true,
  )
  assert.equal(witnessed, 1)
  assert.equal(witnesses2[launchL.id].captain, capStay.id)
  assert.equal(
    witnesses2[launchL.id].hash,
    groupNameHash(env, launchL.id, launchL.name),
  )

  // Outcome 3: Child inherits IN_FLIGHT_GROUP directly -> adopted with parent's
  // owner; unrecorded row with missing project stays unhandled (never Other!).
  const cap3 = makeThread(37, {
    group: IN_FLIGHT_GROUP,
    status: 'running',
    busy: true,
  })
  const inherited = makeThread(38, {
    group: IN_FLIGHT_GROUP,
    status: 'running',
    busy: true,
    created: 5000,
  })
  const missingProj = makeThread(39, {
    group: IN_FLIGHT_GROUP,
    project: 'not-loaded-yet',
    status: 'running',
    busy: true,
    created: 5000,
  })
  const subagent = makeThread(40, {
    group: IN_FLIGHT_GROUP,
    child: true,
    status: 'completed',
  })
  const threads3 = new Map([
    [cap3.id, cap3],
    [inherited.id, inherited],
    [missingProj.id, missingProj],
    [subagent.id, subagent],
  ])
  const ledger3 = {
    inFlight: { [cap3.id]: { group: ownerA, placed: true, seq: 1, run: 'r1' } },
    inFlightSeq: 1,
  }
  const handled3 = new Set()
  const res3 = inFlightPlan({
    env,
    groups,
    threads: threads3,
    projects,
    parents: { [inherited.id]: cap3.id },
    records: ledger3.inFlight,
    ledger: ledger3,
    handled: handled3,
    since: 1000,
    mode: 'inflight',
    now: 30_000,
  })
  assert.equal(ledger3.inFlight[inherited.id].group.id, ownerA.id)
  assert.equal(ledger3.inFlight[inherited.id].placed, true)
  assert.equal(handled3.has(inherited.id), true)
  // Missing-project unrecorded row is NOT falsely assigned Other and NOT marked handled.
  assert.equal(ledger3.inFlight[missingProj.id], undefined)
  assert.equal(handled3.has(missingProj.id), false)
  // select() also skips unrecorded In Flight rows without marking handled!
  select({
    env,
    since: 1000,
    threads: threads3,
    projects,
    handled: handled3,
    groups,
    mode: 'inflight',
    inFlight: ledger3.inFlight,
    inFlightId: IN_FLIGHT_GROUP.id,
  })
  assert.equal(handled3.has(missingProj.id), false)
  // Unrecorded t.child is restored immediately.
  assert.deepEqual(res3.moves, [
    { id: subagent.id, before: IN_FLIGHT_GROUP, after: ownerA, enter: false },
  ])
})

test('Orphaned launch-group consolidation handles settled-in-snapshot Captains, explicit active override, structural rejection vs transient backoff', () => {
  // Explicit settledOverride === 'active' overrides stale settledAt in both
  // threadFor/isClosedThread and isLaunch.
  const reopenedRaw = {
    id: uuid(50),
    projectId: 'p1',
    createdAt: '2026-12-18T10:00:00.000Z',
    createdBy: 'agent',
    creationSource: 'mcp',
    settledAt: '2026-12-18T11:00:00.000Z',
    unsettledAt: null,
    settledOverride: 'active',
    status: 'completed',
  }
  assert.equal(isClosedThread(reopenedRaw), false)
  assert.equal(isLaunch(reopenedRaw), true)
  assert.equal(threadFor(reopenedRaw).closed, false)

  // Recently settled Captain stays in threads (omitOlderSettled) with closed=true;
  // orphanTracker verifies via WS RPC and workingChanges consolidates the child!
  const orphanGroup = {
    id: uuid(901),
    name: 'Image preview keyboard shortcuts',
  }
  const settledCap = makeThread(51, {
    group: orphanGroup,
    closed: true,
    excluded: true,
    groupedActive: false,
  })
  const orphanChild = makeThread(52, {
    group: orphanGroup,
    status: 'completed',
    unread: false,
  })
  const threads = new Map([
    [settledCap.id, settledCap],
    [orphanChild.id, orphanChild],
  ])
  const parents = { [orphanChild.id]: settledCap.id }
  const witnesses = {}
  const tracker = orphanTracker({
    env,
    threads,
    parents,
    getManagedIds: () => new Set([ownerA.id, IN_FLIGHT_GROUP.id]),
    launchWitnesses: witnesses,
    workingRecords: {},
  })
  const sent = []
  tracker.refresh((tag, payload) => {
    const id = String(sent.length + 1)
    sent.push({ id, tag, payload })
    return id
  }, 1000)
  assert.equal(sent.length, 1)

  // First simulate transient non-closed (pinned/snoozed) -> must NOT reject!
  tracker.receive(
    {
      _tag: 'Exit',
      requestId: sent[0].id,
      exit: {
        _tag: 'Success',
        value: {
          thread: {
            id: settledCap.id,
            title: orphanGroup.name,
            group: orphanGroup,
            settledAt: null,
          },
        },
      },
    },
    1100,
  )
  assert.equal(witnesses[orphanGroup.id], undefined)

  tracker.refresh(() => 'partial', 40_000)
  assert.ok(
    tracker.receive(
      {
        _tag: 'Exit',
        requestId: 'partial',
        exit: { _tag: 'Success', value: { thread: { id: settledCap.id } } },
      },
      40_100,
    ),
  )
  assert.equal(witnesses[orphanGroup.id], undefined)

  // After backoff, Captain is genuinely settled -> persists opaque witness!
  tracker.refresh((tag, payload) => {
    const id = String(sent.length + 1)
    sent.push({ id, tag, payload })
    return id
  }, 110_000)
  assert.equal(sent.length, 2)
  tracker.receive(
    {
      _tag: 'Exit',
      requestId: sent[1].id,
      exit: {
        _tag: 'Success',
        value: {
          thread: {
            id: settledCap.id,
            title: orphanGroup.name,
            group: orphanGroup,
            settledAt: '2026-12-18T21:16:04.400Z',
          },
        },
      },
    },
    60_100,
  )
  assert.equal(witnesses[orphanGroup.id].captain, settledCap.id)
  assert.equal(witnesses[orphanGroup.id].rejected, undefined)

  // workingChanges consolidates orphanChild into ownerA!
  const moves = workingChanges(
    env,
    threads,
    groups,
    {},
    false,
    parents,
    projects,
    { evictWorking: false, launchWitnesses: witnesses },
  )
  assert.deepEqual(moves, [
    { id: orphanChild.id, before: orphanGroup, after: ownerA },
  ])

  // Structural mismatch (user renamed custom group) persists rejected:true.
  const customGroup = { id: uuid(902), name: 'My Custom Group' }
  const customChild = makeThread(53, { group: customGroup })
  const threadsCustom = new Map([[customChild.id, customChild]])
  const customWitnesses = {}
  const tracker2 = orphanTracker({
    env,
    threads: threadsCustom,
    parents: { [customChild.id]: settledCap.id },
    getManagedIds: () => new Set([ownerA.id]),
    launchWitnesses: customWitnesses,
    workingRecords: {},
  })
  const sent2 = []
  tracker2.refresh((tag, payload) => {
    const id = String(sent2.length + 1)
    sent2.push({ id, tag, payload })
    return id
  }, 1000)
  tracker2.receive(
    {
      _tag: 'Exit',
      requestId: sent2[0].id,
      exit: {
        _tag: 'Success',
        value: {
          thread: {
            id: settledCap.id,
            title: 'Different Title',
            group: orphanGroup,
            settledAt: '2026-12-18T21:16:04.400Z',
          },
        },
      },
    },
    1100,
  )
  assert.equal(customWitnesses[customGroup.id].rejected, true)
})

test('Prototype legacy migration drains both interrupted handoffs, promotes landed Review twins, and reserves conflict-blocked records', () => {
  const twinA = reviewGroup(ownerA)
  const t1 = makeThread(60, { group: LEGACY_ATTENTION_GROUP })
  const t2 = makeThread(61, { group: twinA })
  const t3 = makeThread(62, { group: LEGACY_ATTENTION_GROUP })
  const t4 = makeThread(63, { group: twinA })
  const threads = new Map([
    [t1.id, t1],
    [t2.id, t2],
    [t3.id, t3],
    [t4.id, t4],
  ])
  const attentionRecords = {
    [t1.id]: { group: ownerA, placed: true, run: 'r1' },
    [t2.id]: { group: ownerA, placed: false, run: 'r1', via: 'review' },
  }
  const reviewRecords = {
    // Still in LEGACY_ATTENTION_GROUP -> restores via target:'review'
    [t3.id]: { group: ownerA, placed: false, run: 'r1', via: 'attention' },
    // Already landed in twinA before crash -> promotes to placed:true!
    [t4.id]: { group: ownerA, placed: false, run: 'r1', via: 'attention' },
  }
  const res = drainLegacyAttention({
    threads,
    attentionRecords,
    reviewRecords,
  })
  assert.deepEqual(res.moves, [
    {
      id: t1.id,
      before: LEGACY_ATTENTION_GROUP,
      after: ownerA,
      enter: false,
      target: 'attention',
    },
    {
      id: t2.id,
      before: twinA,
      after: ownerA,
      enter: false,
      target: 'attention',
    },
    {
      id: t3.id,
      before: LEGACY_ATTENTION_GROUP,
      after: ownerA,
      enter: false,
      target: 'review',
    },
  ])
  assert.equal(reviewRecords[t4.id].placed, true)
  assert.equal(reviewRecords[t4.id].via, undefined)

  // When owner metadata conflicts, blockedLegacyIds keeps reviewPlan from
  // deleting the recovery record!
  const conflictOwner = { ...ownerA, name: 'RenamedOwner' }
  const tConf1 = makeThread(64, { group: ownerA })
  const tConf2 = makeThread(65, { group: conflictOwner })
  const tLegacy = makeThread(66, { group: LEGACY_ATTENTION_GROUP })
  const confThreads = new Map([
    [tConf1.id, tConf1],
    [tConf2.id, tConf2],
    [tLegacy.id, tLegacy],
  ])
  const confReview = {
    [tLegacy.id]: { group: ownerA, placed: false, run: 'r1', via: 'attention' },
  }
  const mig = drainLegacyAttention({
    threads: confThreads,
    attentionRecords: {},
    reviewRecords: confReview,
  })
  assert.equal(mig.moves.length, 0)
  assert.equal(mig.blockedLegacyIds.has(tLegacy.id), true)
  reviewPlan({
    env,
    groups,
    threads: confThreads,
    records: confReview,
    reservedIds: mig.blockedLegacyIds,
    mode: 'bands',
  })
  assert.equal(confReview[tLegacy.id].via, 'attention')
})

test('Drain restores pinned/unrecorded In Flight rows, clears already-restored records, and hasPendingRestore covers all 5 ledgers + config/seq', () => {
  assert.equal(hasPendingRestore({}, { sidebarMode: 'bands' }), false)
  assert.equal(hasPendingRestore({}, { sidebarMode: 'inflight' }), true)
  assert.equal(
    hasPendingRestore({ inFlightSeq: 1 }, { sidebarMode: 'bands' }),
    true,
  )
  assert.equal(
    hasPendingRestore({ attention: { x: { group: ownerA, placed: true } } }),
    true,
  )
  assert.equal(
    hasPendingRestore({ inFlight: { x: { group: ownerA, placed: true } } }),
    true,
  )
  assert.equal(
    hasPendingRestore({ inFlight: { x: { skip: true, run: 'r1' } } }),
    false,
  )

  const pinned = makeThread(70, { group: IN_FLIGHT_GROUP, excluded: true })
  const restored = makeThread(71, { group: ownerA })
  const unrecordedOwned = makeThread(72, {
    group: IN_FLIGHT_GROUP,
    project: 'p1',
  })
  const unrecordedUnknown = makeThread(73, {
    group: IN_FLIGHT_GROUP,
    project: 'missing',
  })
  const threads = new Map([
    [pinned.id, pinned],
    [restored.id, restored],
    [unrecordedOwned.id, unrecordedOwned],
    [unrecordedUnknown.id, unrecordedUnknown],
  ])
  const ledger = {
    inFlight: {
      [pinned.id]: { group: ownerA, placed: true, seq: 1, run: 'r1' },
      [restored.id]: { group: ownerA, placed: true, seq: 2, run: 'r1' },
    },
    inFlightSeq: 2,
  }
  const out = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    parents: {},
    records: ledger.inFlight,
    ledger,
    mode: 'inflight',
    drain: true,
    now: 50_000,
  })
  assert.equal(ledger.inFlight[restored.id], undefined)
  assert.deepEqual(
    out.moves.map((m) => [m.id, m.after?.id ?? null]),
    [
      [pinned.id, ownerA.id],
      [unrecordedOwned.id, ownerA.id],
      [unrecordedUnknown.id, null],
    ],
  )
})

test('Dynamic 7-day unreadFailure enters In Flight, disqualifies Quiet, expires at day 7, and clears on visit', () => {
  const base = Date.parse('2026-12-10T00:00:00.000Z')
  const rawFail = {
    id: uuid(75),
    projectId: 'p1',
    createdAt: '2026-12-01T00:00:00.000Z',
    latestRunCompletedAt: '2026-12-10T00:00:00.000Z',
    lastVisitedAt: '2026-12-09T00:00:00.000Z',
    status: 'failed',
    group: ownerA,
  }
  const row = threadFor(rawFail)
  assert.equal(isUnreadFailure(row, base + FAILURE_WINDOW_MS - 1000), true)
  assert.equal(isUnreadFailure(row, base + FAILURE_WINDOW_MS + 1), false)
  assert.equal(activeInFlight(row, base + 1000), true)
  assert.equal(activeInFlight(row, base + FAILURE_WINDOW_MS + 1), false)

  // Quiet excludes active unread failure in inflight mode, and excludes
  // non-skip review records in bands mode.
  const quiet = {
    group: {
      id: uuid(950),
      name: 'Quiet',
      icon: { kind: 'lucide', name: 'moon', color: 'gray' },
    },
    records: {},
  }
  const oldFailed = {
    ...row,
    activity: base - FAILURE_WINDOW_MS - 1000,
    group: quiet.group,
  }
  quiet.records[oldFailed.id] = { group: ownerA, placed: true }
  const qMoves = quietChanges({
    env,
    threads: new Map([[oldFailed.id, oldFailed]]),
    groups,
    parents: {},
    working: {},
    quiet,
    mode: 'inflight',
    now: base + 1000,
  })
  assert.equal(qMoves.length, 1)
  assert.equal(qMoves[0].after.id, ownerA.id)

  // Visiting clears unreadFailure immediately, even without run timestamps.
  const noRunTs = threadFor({
    id: uuid(76),
    projectId: 'p1',
    createdAt: '2026-12-10T00:00:00.000Z',
    lastVisitedAt: '2026-12-10T00:01:00.000Z',
    status: 'failed',
    group: ownerA,
  })
  assert.equal(isUnreadFailure(noRunTs, base + 2000), false)
})

test('Contiguous In Flight layout, qualified owner/repo inline labels, ownerFamilies isolation, split markers, borderless rows and 100k tiered fallback', () => {
  // P (seq 1), X (seq 2), C (seq 3, child of P) -> contiguous P(1), C(2), X(3), remote(4, last)
  const cap = makeThread(80, {
    group: IN_FLIGHT_GROUP,
    project: 'p1',
    status: 'running',
    busy: true,
  })
  const other = makeThread(81, {
    group: IN_FLIGHT_GROUP,
    project: 'p2',
    attention: true,
    request: true,
    status: 'idle',
  })
  const kid = makeThread(82, {
    group: IN_FLIGHT_GROUP,
    project: 'p1',
    status: 'completed',
    unread: true,
  })
  const parkedKid = makeThread(83, {
    group: ownerA,
    project: 'p1',
    status: 'completed',
  })
  const splitCap = makeThread(84, {
    group: IN_FLIGHT_GROUP,
    project: 'p1',
    status: 'running',
    busy: true,
  })
  const threads = new Map([
    [cap.id, cap],
    [other.id, other],
    [kid.id, kid],
    [parkedKid.id, parkedKid],
    [splitCap.id, splitCap],
  ])
  const parents = { [kid.id]: cap.id, [parkedKid.id]: splitCap.id }
  const families = visibleFamilies(threads, parents)
  const records = {
    [cap.id]: { group: ownerA, placed: true, seq: 1, run: 'r1' },
    [other.id]: { group: ownerB, placed: true, seq: 2, run: 'r1' },
    [kid.id]: { group: ownerA, placed: true, seq: 3, run: 'r1' },
    [splitCap.id]: { group: ownerA, placed: true, seq: 4, run: 'r1' },
  }
  const linked = [
    {
      environmentId: remoteEnv,
      threadId: uuid(85),
      group: IN_FLIGHT_GROUP.id,
      // repo-less remote row must still receive a slot!
    },
  ]

  const layout = buildInFlightLayout(env, threads, linked, families, records)
  assert.deepEqual(
    layout.items.map((i) => [i.key, i.slot, !!i.last]),
    [
      [env + ':' + cap.id, 1, false],
      [env + ':' + kid.id, 2, false],
      [env + ':' + other.id, 3, false],
      [env + ':' + splitCap.id, 4, false],
      [remoteEnv + ':' + uuid(85), 5, true],
    ],
  )
  assert.deepEqual(layout.families, [{ parent: cap.id, children: [kid.id] }])

  // Split signals: splitCap gets inline shield (no co-located child); cap does
  // NOT get inline shield (already has co-located tree child kid -> no double shield!).
  const sig = sidebarSignals(threads, parents, 'inflight')
  assert.deepEqual(sig.captains, [splitCap.id])
  assert.deepEqual(sig.children, [parkedKid.id])

  // Inline labels qualify colliding owner/repo and cover Captain child kid.
  const resolved = activeLayoutGroups(
    env,
    groups,
    threads,
    linked,
    undefined,
    IN_FLIGHT_GROUP,
  )
  const repos = repositories(
    env,
    resolved.layoutGroups,
    threads,
    projects,
    families,
    {},
    undefined,
    linked,
    'inflight',
    IN_FLIGHT_GROUP.id,
  )
  const byId = new Map(repos.inline.map((x) => [x.id, x.repo]))
  assert.equal(byId.get(cap.id), 'ExampleTeam/media-library')
  // The child shares its Captain's project, so it repeats neither name.
  assert.deepEqual(
    repos.inline.find((x) => x.id === kid.id),
    { id: kid.id, group: IN_FLIGHT_GROUP.id, repeat: true },
  )
  const crossRepo = repositories(
    env,
    resolved.layoutGroups,
    new Map(threads).set(kid.id, { ...kid, project: 'p2' }),
    projects,
    families,
    {},
    undefined,
    linked,
    'inflight',
    IN_FLIGHT_GROUP.id,
  )
  assert.equal(
    crossRepo.inline.find((x) => x.id === kid.id).repo,
    'demo-team/media-library',
  )
  // Its name keeps the space before its details. Other rows are unaffected.
  const shrink = inlineCSS(crossRepo.inline, (id) => `[data-id="${id}"]`, {
    test: () => true,
  })
    .split('\n')
    .filter((line) => line.includes('flex-shrink: 99'))
  assert.equal(shrink.length, 1)
  assert.ok(shrink[0].includes(kid.id) && !shrink[0].includes(cap.id))
  assert.equal(byId.get(other.id), 'demo-team/media-library')
  assert.equal(repos.totals[IN_FLIGHT_GROUP.id].attention, 1)
  assert.equal(repos.totals[IN_FLIGHT_GROUP.id].running, 2)
  assert.equal(repos.totals[IN_FLIGHT_GROUP.id].unread, 1)

  // validInlineLabel allows 1 or 2 segments and rejects . / .. / injection.
  assert.equal(validInlineLabel('media-library'), '"media-library"')
  assert.equal(validInlineLabel('Org/repo'), '"Org/repo"')
  assert.throws(() => validInlineLabel('../etc'))
  assert.throws(() => validInlineLabel('a/b/c'))
  assert.throws(() => validInlineLabel('bad"quote'))
  assert.ok(
    inlineCSS(repos.inline, (id) => `[data-thread-item="${env}:${id}"]`, {
      test: () => true,
    }).includes('"ExampleTeam/media-library"'),
  )

  // Detail CSS sets --inflight-slot on li:has(...), --islands-family-rail: visible,
  // explicit last-child stem termination, and li::before rounding.
  const detail = inFlightDetailCSS(env, layout, '/* shield */')
  assert.match(
    detail,
    new RegExp(
      `li\\[data-sidebar-section="active"\\]:has\\(\\[data-sidebar-parent="group:active:${IN_FLIGHT_GROUP.id}"\\]\\) \\{\\s*&\\[data-thread-item="${env}:${cap.id}"\\] \\{ --inflight-slot: 1; \\}`,
    ),
  )
  assert.ok(detail.includes('--islands-family-rail: visible'))
  assert.equal(detail.match(/padding-block-end: 10px;/g)?.length, 1)
  assert.ok(
    detail.includes(
      '--inflight-slot: 5; --inflight-end: var(--radius-md, 0.375rem); padding-block-end: 10px;',
    ),
  )
  // Only the final child turns the stem into an elbow. Earlier branches
  // overlap the stem, so the rail fades as one group and strokes never stack.
  const tree = inFlightDetailCSS(env, {
    ...layout,
    families: [{ parent: cap.id, children: [kid.id, other.id] }],
  })
  const lastBranch = `&[data-thread-item="${env}:${other.id}"] {\n  > span.start-3[aria-hidden="true"]`
  const [branches, elbow] = tree.split(lastBranch)
  assert.match(branches, /color: var\(--sidebar-foreground\);\s*opacity: \.2;/)
  assert.match(branches, /&::after \{[^}]*inset-inline-start: 0;/)
  assert.doesNotMatch(branches, /&::after \{[^}]*border-inline-start:|border-end-start-radius:/)
  assert.match(elbow, /&::before \{ content: none !important;/)
  assert.match(elbow, /&::after \{[^}]*border-inline-start: 1px solid currentColor;/)
  assert.match(elbow, /border-end-start-radius: \.25rem;/)

  // Compiled CSS against real shipped Islands base:
  // - no generic --branch-slot override for In Flight families
  // - no inset status borders
  // - amber attention wash uses background-image: linear-gradient
  // - Active::after hairline divider present below In Flight
  // - <= 100,000 characters
  const base = markOwners(buildTheme(false).css, reviewCSS())
  const compiled = withCaptains(
    base,
    env,
    families,
    {
      mode: 'inflight',
      inFlight: layout,
      inFlightGroup: IN_FLIGHT_GROUP.id,
      captains: sig.captains,
      children: sig.children,
      repos,
      approvalIds: [other.id],
      latchedRead: [splitCap.id],
      attention: attentionSignals(
        env,
        groups,
        threads,
        'inflight',
        IN_FLIGHT_GROUP.id,
      ),
    },
    { groups: resolved.layoutGroups, marks: {} },
  )
  assert.ok(compiled.length <= 100000)
  assert.ok(
    inFlightCoreCSS(IN_FLIGHT_GROUP.id).includes(
      `:has([data-sidebar-parent="group:active:${IN_FLIGHT_GROUP.id}"]) {\n  padding-inline-end: 10px;`,
    ),
  )
  assert.doesNotMatch(detail, /:has\(> li(?:[^()]|:is\([^)]*\))*:has\(/)
  assert.ok(
    detail.includes(
      `:has(> li[data-thread-item="${env}:${cap.id}"][data-sidebar-section="active"] [data-sidebar-parent="group:active:${IN_FLIGHT_GROUP.id}"])`,
    ),
  )
  assert.ok(!compiled.includes('--branch-slot'))
  assert.doesNotMatch(compiled, /--islands-rail\b|inset\s+2\.5px\s+0\s+0/)
  assert.ok(compiled.includes('background-image:linear-gradient('))
  assert.ok(
    compiled.includes(
      `button[data-sidebar-row="group:active:${IN_FLIGHT_GROUP.id}"])::after`,
    ),
  )

  // Zero managed owners still emits --islands-inflight-base!
  const zeroOwnerCss = reviewCSS([], [], [], new Set(), undefined, new Set(), {
    mode: 'inflight',
    inFlightID: IN_FLIGHT_GROUP.id,
  })
  assert.ok(zeroOwnerCss.includes('--islands-inflight-base:'))

  // Unbounded 1,100 split children still keep inFlightCoreCSS via tiered fallback
  // and stay <= 100,000 characters!
  const manySplit = Array.from({ length: 1100 }, (_, i) => uuid(5000 + i))
  const tiered = withCaptains(
    base,
    env,
    [],
    {
      mode: 'inflight',
      inFlight: layout,
      inFlightGroup: IN_FLIGHT_GROUP.id,
      captains: [],
      children: manySplit,
    },
    { groups: resolved.layoutGroups, marks: {} },
  )
  assert.ok(tiered.length <= 100000)
  assert.ok(tiered.includes(`group:active:${IN_FLIGHT_GROUP.id}`))
  assert.ok(tiered.includes('--islands-inflight-base'))

  // Exact 100,000-character custom theme is preserved cleanly without overflow.
  const pad = '/* ' + 'x'.repeat(100000 - base.length - 7) + ' */\n'
  const exact100k = base + pad
  assert.equal(exact100k.length, 100000)
  const compileExact = captainThemeCompiler(
    env,
    [],
    { mode: 'inflight', inFlight: layout, inFlightGroup: IN_FLIGHT_GROUP.id },
    { groups: {}, marks: {} },
  )
  const outExact = compileExact(exact100k)
  assert.ok(outExact.length <= 100000)
  const huge = {
    ...layout,
    items: Array.from({ length: 3100 }, (_, i) => ({
      slot: i + 1,
      key: env + ':' + uuid(i),
    })),
  }
  const sidebar = { mode: 'inflight', inFlight: huge }
  const fallback = withCaptains(base, env, [], sidebar, {
    groups: {},
    marks: {},
  })
  assert.match(fallback, /var\(--inflight-slot,\s*1\)/)
  assert.equal(
    withCaptains('x'.repeat(100000), env, [], sidebar).length,
    100000,
  )
})

test('Direct bands Working -> Review handoff, finalizeWorkingReleases, and unified awaitingEcho work across all ledgers', () => {
  const t = makeThread(90, {
    group: null,
    status: 'completed',
    unread: true,
    run: 'r1',
  })
  const threads = new Map([[t.id, t]])
  const working = {
    [t.id]: { group: ownerA, run: 'r1', released: false },
  }
  const review = {}
  const awaitingEcho = new Map()

  assert.equal(finalizeWorkingReleases(threads, working, awaitingEcho), true)
  assert.equal(working[t.id].released, true)

  const plan = reviewPlan({
    env,
    groups,
    threads,
    records: review,
    workingRecords: working,
    awaitingEcho,
    mode: 'bands',
  })
  assert.equal(plan.moves.length, 1)
  assert.equal(plan.moves[0].after.id, reviewGroup(ownerA).id)
  assert.equal(working[t.id], undefined)
  assert.equal(review[t.id].via, 'working')

  // Exit before echo registers awaitingEcho; echo arrival finalizes placed:true.
  const rec = recordEchoOnExit(
    awaitingEcho,
    threads,
    t.id,
    {
      ledger: review,
      kind: 'review',
      enter: true,
      before: null,
      expected: reviewGroup(ownerA),
    },
    1000,
  )
  assert.equal(rec.deadline, 1000 + ECHO_TIMEOUT_MS)
  assert.equal(review[t.id].placed, false)

  t.group = reviewGroup(ownerA)
  const done = reconcileAwaitingEcho(awaitingEcho, threads, 2000)
  assert.equal(done.dirty, true)
  assert.equal(done.timedOut, false)
  assert.equal(review[t.id].placed, true)
  assert.equal(review[t.id].via, undefined)
  assert.equal(awaitingEcho.size, 0)
})

test('renamed In Flight is a manual move during uninstall and mode changes', () => {
  const t = makeThread(77, { group: { ...IN_FLIGHT_GROUP, name: 'Custom' } })
  for (const mode of ['inflight', 'bands']) {
    const records = { [t.id]: { group: ownerA, placed: true, seq: 1 } }
    const result = inFlightPlan({
      env,
      groups,
      projects,
      threads: new Map([[t.id, t]]),
      parents: {},
      records,
      ledger: { inFlight: records, inFlightSeq: 1 },
      mode,
      drain: mode === 'inflight',
    })
    assert.deepEqual(result.moves, [])
    assert.deepEqual(records, {})
  }
})

test('linked bridge validates IDs before saving repo-less In Flight rows', async () => {
  const bridge = eval(
    readFileSync(new URL('./linked.js', import.meta.url), 'utf8'),
  )
  let saved
  const result = await bridge(
    {
      mcp__t3_code__t3_environment_links: async () => ({
        structuredContent: {
          environmentId: env,
          links: [{ environmentId: remoteEnv, status: 'reachable' }],
        },
      }),
      mcp__t3_code__t3_project_list: async () => ({
        structuredContent: { projects: [] },
      }),
      mcp__t3_code__t3_thread_list: async () => ({
        structuredContent: {
          threads: [uuid(1), 'invalid ID'].map((threadId) => ({
            threadId,
            group: IN_FLIGHT_GROUP,
          })),
        },
      }),
      exec_command: async ({ cmd }) => {
        if (cmd.includes('test -f')) return { exit_code: 1 }
        if (cmd.includes('printf')) saved = cmd
        return { exit_code: 0, output: '{}' }
      },
    },
    remoteEnv,
  )
  assert.deepEqual(result, { rows: 1, repositories: 0 })
  assert.ok(saved.includes(uuid(1)))
  assert.ok(!saved.includes('invalid ID'))
})

test('settlement restores the recorded group without touching unrelated history', () => {
  const settled = (n, extra = {}) =>
    threadFor({
      id: uuid(n),
      group: IN_FLIGHT_GROUP,
      settledAt: '2026-01-01T00:00:00Z',
      ...extra,
    })
  const rows = [
    settled(1),
    settled(2, { settledOverride: 'settled', settledAt: null }),
    settled(3, { archivedAt: '2026-01-02T00:00:00Z' }),
    settled(4, { deletedAt: '2026-01-02T00:00:00Z' }),
    settled(5, { group: ownerB }),
    settled(6),
    settled(7),
    settled(8),
  ]
  const threads = new Map(rows.map((t) => [t.id, t]))
  const records = Object.fromEntries(
    rows.slice(0, 7).map((t) => [t.id, { group: ownerA, placed: true }]),
  )
  records[uuid(2)] = { group: null, placed: false }
  records[uuid(6)] = { skip: true }
  const plan = inFlightPlan({
    env,
    groups,
    threads,
    projects,
    records,
    mode: 'inflight',
    awaitingEcho: new Map([[uuid(7), { kind: 'inFlight', enter: true }]]),
  })
  assert.deepEqual(plan.moves, [
    { id: uuid(1), before: IN_FLIGHT_GROUP, after: ownerA, enter: false },
    { id: uuid(2), before: IN_FLIGHT_GROUP, after: null, enter: false },
  ])
  assert.equal(records[uuid(5)], undefined)
  assert.ok(records[uuid(1)].placed)
})

test('awaited background work stays In Flight, but plain commands and watches do not', () => {
  const row = (tasks, over = {}) =>
    threadFor({
      id: uuid(1),
      projectId: 'p1',
      createdAt: new Date(2000).toISOString(),
      status: 'completed',
      latestRunCompletedAt: '2026-10-01',
      lastVisitedAt: '2026-10-02',
      pendingBackgroundTasks: tasks,
      group: ownerA,
      ...over,
    })
  for (const task of [
    { kind: 'monitor', awaited: true },
    { kind: 'subagent' },
    { kind: 'background_task' },
  ]) {
    assert.equal(activeInFlight(row([task])), true)
    assert.equal(row([task]).busy, false)
  }
  for (const kind of ['command', 'monitor'])
    assert.equal(activeInFlight(row([{ kind }])), false)
  assert.equal(activeInFlight(row(undefined)), false)
  assert.equal(
    activeInFlight(
      row([{ kind: 'subagent' }], {
        status: 'failed',
        latestRunStopRequested: true,
      }),
    ),
    false,
  )
  // Held rows count as running, not as something to review.
  const held = row([{ kind: 'monitor', awaited: true }], {
    lastVisitedAt: '2026-09-30',
  })
  const now = Date.parse('2026-10-03')
  assert.equal(rowDetails(new Map([[held.id, held]]), {}, undefined, now)[held.id], undefined)
  const { totals } = repositories(
    env,
    { [env + '/github.com/ExampleTeam']: ownerA },
    new Map([[held.id, held]]),
    projects,
    [],
    {},
    undefined,
    [],
    'inflight',
    IN_FLIGHT_GROUP.id,
  )
  assert.deepEqual(totals[ownerA.id], { running: 1 })
})

test('In Flight wraps titles, keeps running work bright and follows the palette accent', () => {
  const css = inFlightRowCSS(IN_FLIGHT_GROUP.id)
  assert.match(css, /color-mix\(in srgb, var\(--ring\)/)
  assert.match(
    css,
    /&\.opacity-70 \{\s+opacity: 1;\s+span\.text-sm\.truncate \{ color: var\(--sidebar-foreground\); \}/,
  )
  assert.match(css, /-webkit-line-clamp: 2;/)
  // Only the In Flight group may change.
  for (const rule of css.match(/^\[data-slot[^{]*/gm))
    assert.ok(rule.includes('group:active:' + IN_FLIGHT_GROUP.id))
})
