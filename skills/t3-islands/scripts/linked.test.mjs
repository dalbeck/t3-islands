import test from 'node:test'
import assert from 'node:assert/strict'
import { threadFor } from './auto-group.mjs'
import { buildInFlightLayout, IN_FLIGHT_GROUP } from './in-flight.mjs'
import { linkedRefresh, linkedRows, withoutMovedCopies } from './linked.mjs'

const id = (n) => 'aaaaaaaa-bbbb-cccc-dddd-' + String(n).padStart(12, '0')
const environmentId = id(1)
const group = { id: id(2) }
const thread = { threadId: id(3), group, projectId: id(4), title: 'private' }
const project = {
  id: id(4),
  repositoryIdentity: {
    provider: 'gitlab',
    canonicalKey: 'git.example/org/subgroup/tools.git',
  },
}

test('linked refresh handles additions, moves, offline recovery and empty groups without touching other Macs', async () => {
  let active = [thread],
    offline = false,
    changed = 0,
    closed = 0
  const unrelated = { environmentId: id(8) }
  let saved = [unrelated]
  const worker = linkedRefresh({
    environmentId,
    groups: () => new Set([group.id, id(5)]),
    read: () => saved,
    save: (_, rows) => {
      saved = rows
    },
    changed: () => changed++,
    open: async () => ({
      close: async () => closed++,
      list: async (kind, args) => {
        assert.equal(args.environmentId, environmentId)
        if (kind === 'thread') {
          assert.equal(args.archived, false)
          return { threads: active, nextCursor: null }
        }
        if (offline) throw Error('offline')
        return { projects: [project], nextCursor: null }
      },
    }),
  })
  const first = worker.tick()
  assert.equal(first, worker.tick())
  await first
  assert.deepEqual(saved, [
    unrelated,
    {
      environmentId,
      threadId: thread.threadId,
      group: group.id,
      label: 'tools',
    },
  ])
  active.push({ ...thread, threadId: id(6) })
  await worker.tick()
  active.reverse()
  await worker.tick()
  assert.equal(changed, 2)
  active = [{ ...thread, group: { id: id(5) } }]
  offline = true
  await worker.tick()
  assert.equal(worker.status.state, 'retry')
  assert.equal(saved.length, 3)
  offline = false
  await worker.tick()
  assert.equal(saved[1].group, id(5))
  assert.equal(saved.length, 2)
  active = []
  await worker.tick()
  assert.deepEqual(saved, [unrelated])
  assert.equal(changed, 4)
  await worker.close()
  assert.equal(closed, 1)
})

test('linked lists handle pagination, overlapping pages and unsupported rows', async () => {
  const list = async (kind, { cursor }) =>
    kind === 'project'
      ? { projects: [project], nextCursor: null }
      : cursor
        ? {
            threads: [thread, { ...thread, threadId: id(8), group: null }],
            nextCursor: null,
          }
        : {
            threads: [
              thread,
              { ...thread, threadId: id(9), pinned: true },
              { ...thread, threadId: id(10), archivedAt: '2026-12-20' },
            ],
            nextCursor: 2,
          }
  const rows = await linkedRows(list, environmentId, new Set([group.id]))
  assert.equal(rows.length, 1)
  await assert.rejects(
    linkedRows(
      async () => ({ threads: [], nextCursor: 0 }),
      environmentId,
      new Set(),
    ),
    /Incomplete/,
  )
})

test('a thread moved between Macs takes one In Flight slot, on the Mac where it continues', () => {
  const here = id(8)
  const local = id(5)
  const remote = id(6)
  const shell = (extra) => {
    const t = threadFor({
      id: local,
      status: 'running',
      lineage: {},
      group: IN_FLIGHT_GROUP,
      ...extra,
    })
    return new Map([[t.id, t]])
  }
  const linked = [
    { environmentId, threadId: remote, group: IN_FLIGHT_GROUP.id, label: 'app' },
  ]
  const slots = (threads, rows) => {
    const shown = withoutMovedCopies(threads, rows)
    return buildInFlightLayout(here, shown.threads, shown.linked).items
  }
  const localRow = { key: here + ':' + local, slot: 1, last: true }
  const remoteRow = { key: environmentId + ':' + remote, slot: 1, last: true }
  const movedFrom = { environmentId, threadId: remote }
  const handoff = { state: 'departed', environmentId, threadId: remote }

  assert.deepEqual(slots(shell({ movedFrom }), linked), [localRow])
  assert.deepEqual(slots(shell({ handoff }), linked), [remoteRow])
  // T3 keeps the copy while it cannot list the thread it continues as.
  assert.deepEqual(slots(shell({ handoff }), []), [localRow])
  assert.deepEqual(
    slots(shell({ handoff: { ...handoff, state: 'departing' } }), []),
    [localRow],
  )
  assert.equal(slots(shell({ handoff: { ...handoff, state: 'failed' } }), linked).length, 2)
  // An archived continuation is not listed, so it hides nothing.
  const archived = shell({ movedFrom, archivedAt: '2026-01-01T00:00:00Z' })
  assert.deepEqual(withoutMovedCopies(archived, linked).linked, linked)
  const settled = shell({ movedFrom, settledOverride: 'settled' })
  assert.deepEqual(withoutMovedCopies(settled, linked).linked, [])
})
