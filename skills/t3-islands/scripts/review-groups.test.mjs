import test from 'node:test'
import assert from 'node:assert/strict'
import {
  activeLayoutGroups,
  reviewChanges,
  reviewGroup,
} from './review-groups.mjs'
import { workingCommand } from './working.mjs'
import { ownerStyles, reviewCSS, markOwners } from '../../../src/review.mjs'

const id = (n) => 'aaaaaaaa-bbbb-cccc-dddd-' + String(n).padStart(12, '0')
const env = id(1),
  owner = {
    id: id(2),
    name: 'Team',
    icon: { kind: 'lucide', name: 'github', color: 'gray' },
  }
const groups = { [env + '/github.com/team']: owner }
const review = reviewGroup(owner)
const row = { id: id(3), group: owner, unread: true, run: 'first' }
const run = (records, rows, drain = false) =>
  reviewChanges(
    env,
    groups,
    new Map(rows.map((t) => [t.id, t])),
    records,
    drain,
  )

test('only unread rows move, with independent stable disclosures and guarded restoration', () => {
  const records = {}
  const [enter] = run(records, [row, { ...row, id: id(4), unread: false }])
  assert.notEqual(review.id, owner.id)
  assert.deepEqual(review, { ...owner, id: review.id })
  assert.deepEqual(enter, {
    id: row.id,
    before: owner,
    after: review,
    enter: true,
  })
  assert.deepEqual(workingCommand(enter, 'start').expectedGroup, owner)
  const restarted = structuredClone(records)
  assert.deepEqual(run(restarted, [{ ...row, group: review }]), [])
  for (const changes of [
    { unread: false },
    { request: true },
    { excluded: true },
  ]) {
    const [back] = run(restarted, [{ ...row, group: review, ...changes }])
    assert.deepEqual(back, {
      id: row.id,
      before: review,
      after: owner,
      enter: false,
    })
  }
  assert.equal(
    run(restarted, [{ ...row, group: review }], true)[0].after.id,
    owner.id,
  )
  assert.equal(run({}, [{ ...row, id: id(5) }])[0].after.id, review.id)
})

test('manual moves and changed group metadata win, later completions remain eligible', () => {
  for (const group of [null, owner, { ...review, name: 'Custom' }]) {
    const records = {}
    run(records, [row])
    run(records, [{ ...row, group: review }])
    assert.deepEqual(run(records, [{ ...row, group }]), [])
    assert.deepEqual(run(records, [row]), [])
    assert.equal(run(records, [{ ...row, run: 'second' }]).length, 1)
  }
  for (const edit of [
    { child: true },
    { excluded: true },
    { request: true },
    { group: null },
    { group: { ...owner, name: 'Changed' } },
  ])
    assert.deepEqual(run({}, [{ ...row, ...edit }]), [])
})

test('private themes share the owner image and recognize both native toggles', () => {
  const css = ownerStyles(
    markOwners(reviewCSS(), reviewCSS()),
    env,
    groups,
    { 'github.com/team': 'iVBORw0KGgoAAAA' },
    [review.id],
    undefined,
    new Set(),
    4000,
    undefined,
    { [owner.id]: review.id },
  )
  for (const group of [owner, review])
    assert.ok(css.includes('group:active:' + group.id))
  assert.equal(css.match(/data:image\/png/g).length, 1)
  assert.ok(
    css.includes('group:active:' + review.id + '"][aria-expanded="false"]'),
  )
})

test('a dedicated Review header stays above Active without a visible checkmark', () => {
  const css = reviewCSS(
    [owner.id, review.id],
    [review.id],
    [],
    new Set([review.id]),
    undefined,
    new Set([review.id]),
  )
  const toggle = 'button[data-sidebar-row="group:active:' + review.id + '"]'
  assert.ok(
    css.includes(':has(> li > ' + toggle + ') {\n  > li:has(> ' + toggle + ')'),
  )
  assert.ok(!css.includes(':has(> li > ' + toggle + '):not(:has('))
})

test('activeLayoutGroups detects local, linked and Quiet memberships while reviewChanges guards conflicts', () => {
  const quiet = {
    id: id(9),
    name: 'Quiet',
    icon: { kind: 'lucide', name: 'moon', color: 'gray' },
  }
  const threads = new Map([
    [id(3), { id: id(3), group: review, unread: true }],
    [id(4), { id: id(4), group: quiet, unread: false }],
  ])
  const resolved = activeLayoutGroups(env, groups, threads, [], quiet)
  assert.deepEqual(resolved.reviewOwners, { [owner.id]: review.id })
  assert.equal(resolved.quiet, quiet.id)
  assert.deepEqual(resolved.layoutGroups[env + '/review/' + owner.id], review)
  assert.deepEqual(resolved.layoutGroups[env + '/quiet'], quiet)

  const linkedOnly = activeLayoutGroups(
    env,
    groups,
    new Map(),
    [{ group: review.id }],
    quiet,
  )
  assert.deepEqual(linkedOnly.reviewOwners, { [owner.id]: review.id })
  assert.equal(linkedOnly.quiet, undefined)

  // Conflicting metadata on the same owner group ID blocks automatic Review moves.
  const conflicted = run({}, [
    row,
    { ...row, id: id(6), group: { ...owner, name: 'Renamed' } },
  ])
  assert.deepEqual(conflicted, [])
})
