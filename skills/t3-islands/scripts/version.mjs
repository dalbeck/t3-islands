// Which Islands this is. Raise `release` in the pull request that prepares a
// release, then tag the merged commit with the same number.
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const release = '0.1.0'

const checkout = fileURLToPath(new URL('../../../', import.meta.url))

function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
}

// An exact release reads "0.1.0". Any other commit adds its short hash, and
// uncommitted changes add "dirty", so two builds never look alike by accident.
export function describe(root = checkout) {
  try {
    // A copy inside another repository must not report that repository's commit.
    if (realpathSync(git(root, 'rev-parse', '--show-toplevel')) !== realpathSync(root))
      return release
    const dirty = !!git(root, 'status', '--porcelain', '--untracked-files=no')
    const tags = git(root, 'tag', '--points-at', 'HEAD').split('\n')
    if (!dirty && tags.includes('v' + release)) return release
    const commit = git(root, 'rev-parse', '--short=7', 'HEAD')
    return release + '+' + commit + (dirty ? '.dirty' : '')
  } catch {
    // A downloaded archive has no Git history.
    return release
  }
}

// The installer stamps its copy, which has no checkout to ask later.
export function currentVersion(root = checkout) {
  try {
    const { version } = JSON.parse(
      readFileSync(join(root, 'version.json'), 'utf8'),
    )
    if (typeof version === 'string' && version) return version
  } catch {}
  return describe(root)
}
