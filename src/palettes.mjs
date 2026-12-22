// Refresh src/t3-palettes.json from T3's palette source.
// T3 fills in some roles from others, so read the resolved colors, not the text.
//
//   node src/palettes.mjs [tag]   uses the installed Nightly by default
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { installedTag } from './nightly.mjs'

const record = new URL('./t3-palettes.json', import.meta.url)
const source = 'packages/shared/src/themePalettes.ts'

// Keep the previous order of themes and roles, so a diff shows only real changes.
export function snapshot(t3, previous = {}) {
  const roles = t3.THEME_COLOR_ROLES
  const themes = {
    't3-code': {
      label: 'T3 Code',
      light: t3.T3_CODE_LIGHT_THEME_COLORS,
      dark: t3.T3_CODE_DARK_THEME_COLORS,
    },
  }
  for (const theme of t3.BUILT_IN_THEMES) {
    themes[theme.id] = {
      label: theme.label,
      light: theme.appearance === 'light' ? theme.colors : theme.variants?.light,
      dark: theme.appearance === 'dark' ? theme.colors : theme.variants?.dark,
    }
  }
  const colors = (id, mode) => {
    const before = Object.keys(previous[id]?.[mode] ?? {})
    const order = [...new Set([...before.filter((role) => roles.includes(role)), ...roles])]
    return Object.fromEntries(order.map((role) => {
      const color = themes[id][mode]?.[role]
      if (typeof color !== 'string' || !color) throw Error(`${id} ${mode} has no color for ${role}`)
      return [role, color]
    }))
  }
  return Object.fromEntries(Object.keys(themes).map((id) => [
    id,
    { label: themes[id].label, light: colors(id, 'light'), dark: colors(id, 'dark') },
  ]))
}

async function main() {
  const tag = process.argv[2] ?? installedTag()
  const response = await fetch(`https://raw.githubusercontent.com/pingdotgg/t3code/${tag}/${source}`, {
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw Error(`Cannot read the palettes for ${tag}: HTTP ${response.status}`)
  const dir = mkdtempSync(join(tmpdir(), 'islands-palettes-'))
  try {
    const file = join(dir, 'themePalettes.mts')
    writeFileSync(file, await response.text())
    const before = readFileSync(record, 'utf8')
    const after = JSON.stringify(snapshot(await import(pathToFileURL(file)), JSON.parse(before)), null, 2) + '\n'
    if (after === before) {
      console.log(`The palettes already match ${tag}`)
      return
    }
    writeFileSync(record, after)
    console.log(`Updated the palettes to ${tag}. Run node src/build.mjs next.`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
