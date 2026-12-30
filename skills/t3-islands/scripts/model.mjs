import { randomUUID } from 'node:crypto'

export const active = ['running', 'waiting', 'preparing', 'queued', 'starting']
export const ownerKey = (p) =>
  p?.owner && p.host ? p.host + '/' + p.owner : ''
export function lane(t) {
  if (t.settled) return 'Done'
  if (t.input || t.needsUserAction) return 'Review'
  if (['failed', 'interrupted', 'cancelled', 'rolled_back'].includes(t.status))
    return 'Blocked'
  if (t.snoozed || t.status === 'idle') return 'Idle'
  if (['preparing', 'queued', 'starting'].includes(t.status)) return 'Queued'
  if (t.status === 'completed') return 'Review'
  return active.includes(t.status) ? 'Doing' : 'Other'
}
export function classify({ projects, threads }) {
  const project = new Map(projects.map((p) => [p.id, p]))
  const children = new Map()
  for (const t of threads) {
    if (t.kind === 'fork') continue
    if (t.parent) {
      if (!children.has(t.parent)) children.set(t.parent, new Set())
      children.get(t.parent).add(t.id)
    }
  }
  const byId = new Map(threads.map((t) => [t.id, t]))
  return threads.map((t) => {
    const ids = new Set([...(children.get(t.id) || []), ...t.pending])
    const subs = [...ids].map(
      (id) =>
        byId.get(id) || { id, title: 'Pending subagent', status: 'queued' },
    )
    const p = project.get(t.project)
    return {
      ...t,
      lane: lane(t),
      repo: p,
      owner: ownerKey(p),
      children: subs,
      child: !!t.parent || t.kind === 'subagent' || t.delegated,
    }
  })
}
const CONFLICT = Symbol('conflict')

function samePlanGroup(a, b) {
  return (
    a.name === b.name &&
    a.icon?.name === b.icon?.name &&
    a.icon?.color === b.icon?.color
  )
}

export function plan(
  data,
  avatars,
  groups,
  consolidate = new Set(),
  includeCurrentOther = false,
) {
  const ops = []
  const colors = [
    'gray',
    'sky',
    'indigo',
    'teal',
    'blue',
    'violet',
    'emerald',
    'amber',
    'rose',
    'cyan',
    'orange',
    'pink',
    'purple',
    'lime',
    'red',
    'green',
    'yellow',
    'fuchsia',
  ]
  const used = new Set()
  const byGroupId = new Map()
  const groupNames = new Set()
  for (const r of data.threads) {
    const g = r.group
    if (!g) continue
    if (g.icon?.color) used.add(g.icon.color)
    if (g.name !== undefined) groupNames.add(g.name)
    const prev = byGroupId.get(g.id)
    if (prev === undefined) byGroupId.set(g.id, g)
    else if (prev !== CONFLICT && !samePlanGroup(prev, g))
      byGroupId.set(g.id, CONFLICT)
  }
  for (const g of Object.values(groups)) {
    if (g.icon?.color) used.add(g.icon.color)
  }
  const project = new Map()
  for (const p of data.projects) {
    project.set(p.id, p)
    const image = avatars[p.host + '/' + p.namespace]
    if (!p.custom && !p.faviconPath && image)
      ops.push({ type: 'icon', id: p.id, after: image, before: null })
  }
  const prefix = data.env + '/'
  const fallback = groups[prefix + 'other']
  for (const t of data.threads) {
    if (
      t.parent ||
      t.kind === 'subagent' ||
      t.delegated ||
      t.settled ||
      t.snoozed ||
      t.pinned
    )
      continue
    const repo = project.get(t.project)
    const owner = ownerKey(repo)
    const other = !owner && !t.group
    const current = t.id === data.current
    if (current && !(includeCurrentOther && other)) continue
    // Only move a thread out of an unchanged, Islands-managed Other group.
    const fromOther =
      fallback &&
      t.group?.id === fallback.id &&
      t.group.name === fallback.name &&
      t.group.icon?.name === fallback.icon.name &&
      t.group.icon?.color === fallback.icon.color
    const move = t.group && (consolidate.has(t.group.id) || fromOther)
    if (
      other ||
      ((!t.group || move) &&
        owner &&
        (repo.provider === 'github' || repo.provider === 'gitlab'))
    ) {
      const key = prefix + (other ? 'other' : owner)
      const existing = groups[key]
      if (existing) {
        const seen = byGroupId.get(existing.id)
        if (
          seen !== undefined &&
          (seen === CONFLICT || !samePlanGroup(seen, existing))
        )
          continue
      } else {
        const color = colors.find((c) => !used.has(c))
        if (!color) continue
        used.add(color)
        const icon = other ? 'folder' : repo.provider
        const name = other ? 'Other' : repo.owner
        if (groupNames.has(name)) continue
        groups[key] = {
          id: randomUUID(),
          name,
          icon: { kind: 'lucide', name: icon, color },
        }
      }
      if (t.group?.id !== groups[key].id)
        ops.push({
          type: 'group',
          id: t.id,
          before: t.group || null,
          after: groups[key],
          ...(current ? { currentOther: true } : {}),
        })
    }
  }
  return ops
}
