import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'

// Run the host CLIs outside the event loop. Pass only repository namespaces.
export function namespaces(projects) {
  const unique = new Map()
  for (const { host, provider, namespace } of projects.values()) {
    if (host && namespace && ['github', 'gitlab'].includes(provider))
      unique.set(host + '/' + namespace, { host, provider, namespace })
  }
  return [...unique.values()].sort((a, b) =>
    (a.host + '/' + a.namespace).localeCompare(b.host + '/' + b.namespace),
  )
}
export function resolveLogos(names, callback) {
  const worker = execFile(
    process.execPath,
    [fileURLToPath(new URL('./avatars.mjs', import.meta.url)), '--automatic'],
    { timeout: 180000 },
    callback,
  )
  worker.stdin.on('error', () => {})
  worker.stdin.end(JSON.stringify(names))
  return worker
}
export function projectLogo(p, root, images, protectedIds, since) {
  if (
    !p ||
    protectedIds.has(p.id) ||
    p.custom ||
    p.faviconPath ||
    !(p.created >= since)
  )
    return
  const path = images[p.host + '/' + p.namespace]
  if (
    !path ||
    ![join(root, 'icons'), join(root, 'marks')].includes(dirname(path)) ||
    !/^[\w-]+\.png$/.test(basename(path)) ||
    !existsSync(path)
  )
    return
  return { type: 'project.update', projectId: p.id, faviconPath: path }
}
