// List the T3 files our CSS depends on that changed since the last review.
// The helper's own check finds missing names. It cannot see markup that moved.
//
//   node src/nightly.mjs [tag]          compare, using the installed Nightly by default
//   node src/nightly.mjs [tag] --save   record that Nightly as reviewed
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const record = new URL('./nightly.json', import.meta.url)
const repo = 'pingdotgg/t3code'

export function installedTag() {
  const plist = '/Applications/T3 Code (Nightly).app/Contents/Info.plist'
  const args = ['-extract', 'CFBundleShortVersionString', 'raw', plist]
  return 'v' + execFileSync('/usr/bin/plutil', args, { encoding: 'utf8' }).trim()
}

// Fetch the file list alone. It needs no login and has no hourly limit.
function hashes(tag) {
  const dir = mkdtempSync(join(tmpdir(), 'islands-nightly-'))
  const git = (...args) =>
    execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 26 })
  try {
    git('init', '-q', '--bare')
    git('fetch', '-q', '--depth=1', '--filter=blob:none', '--no-tags',
      `https://github.com/${repo}.git`, 'refs/tags/' + tag)
    const lines = git('ls-tree', '-r', '-z', 'FETCH_HEAD').split('\0').filter(Boolean)
    return new Map(lines.map((line) => {
      const [meta, path] = line.split('\t')
      return [path, meta.split(' ')[2]]
    }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function main() {
  const args = process.argv.slice(2)
  const save = args.includes('--save')
  const tag = args.find((arg) => !arg.startsWith('--')) ?? installedTag()
  const reviewed = JSON.parse(readFileSync(record, 'utf8'))
  const paths = Object.keys(reviewed.files)
  const current = hashes(tag)
  const shas = paths.map((path) => current.get(path))
  if (save) {
    const gone = paths.filter((_, i) => !shas[i])
    if (gone.length) throw Error('Replace these moved files in nightly.json first:\n' + gone.join('\n'))
    const files = Object.fromEntries(paths.map((path, i) => [path, shas[i]]))
    writeFileSync(record, JSON.stringify({ tag, files }, null, 2) + '\n')
    console.log(`Recorded ${tag} as reviewed`)
    return
  }
  const changed = paths.filter((path, i) => shas[i] !== reviewed.files[path])
  if (!changed.length) {
    console.log(`No reviewed markup changed between ${reviewed.tag} and ${tag}`)
    return
  }
  console.log(`Changed between ${reviewed.tag} and ${tag}. Compare each with our selectors:`)
  for (const path of changed) console.log((shas[paths.indexOf(path)] ? '  ' : '  gone: ') + path)
  console.log(`https://github.com/${repo}/compare/${reviewed.tag}...${tag}`)
  process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
