import { captainThemeCompiler } from '../skills/t3-islands/scripts/captains.mjs'
import { compactRules } from '../skills/t3-islands/scripts/compact.mjs'
import { reviewCSS, markOwners, normalizeSidebarMode } from './review.mjs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { branding } from './branding.mjs'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

// Snapshot of T3's MIT-licensed palette definitions. See T3-LICENSE.txt.
const presets = JSON.parse(readFileSync(new URL('./t3-palettes.json', import.meta.url), 'utf8'))
const style = readFileSync(new URL('./islands.css', import.meta.url), 'utf8')

// Use T3 color roles for all surfaces, including those outside the reach of CSS.
function palette(dark, tinted) {
  const canvas = dark ? '#191A1C' : '#FFFFFF'
  const chrome = tinted ? (dark ? '#33353B' : '#E8E8EB') : (dark ? '#26282C' : '#E9EAEE')
  const sidebar = tinted ? (dark ? '#212326' : '#F7F6F8') : canvas
  const inset = dark ? '#212326' : '#F7F8F9'
  const raised = dark ? '#26282C' : '#FFFFFF'
  const text = dark ? '#D1D3D9' : '#191A1C'
  const sub = dark ? '#9FA2A8' : '#5F6269'
  const border = dark ? '#33353B' : '#DDDFE4'
  const active = dark ? '#2A4371' : '#D0DFFE'
  const selected = dark ? '#233558' : '#E3EBFE'
  const accent = '#3871E1'
  const focus = dark ? '#71A1FE' : '#2F5EB9'
  return {
    canvas, chrome,
    toolbar: chrome, toolbarForeground: text, toolbarBorder: chrome,
    toolbarControl: sidebar, toolbarControlForeground: text,
    toolbarControlHover: dark ? '#40434A' : '#D1D3D9',
    surface: inset, surfaceRaised: raised, surfaceOverlay: raised,
    text, textMuted: sub, border, input: dark ? '#4C4F56' : '#C3C5CB',
    focus, accent, accentForeground: '#FFFFFF',
    secondary: dark ? '#33353B' : '#E9EAEE', secondaryForeground: text,
    muted: inset, mutedForeground: sub, placeholder: sub, secondaryLabel: sub, iconMuted: sub,
    error: dark ? '#E4656E' : '#A4414A',
    errorForeground: dark ? '#FF9B9F' : '#80383E',
    errorSurface: dark ? '#3F1E21' : '#FFE5E5',
    warning: dark ? '#E4AD5F' : '#875817',
    warningForeground: dark ? '#ECBC7B' : '#694820',
    warningSurface: dark ? '#322517' : '#FDE7C9',
    update: accent, updateForeground: dark ? '#92B7FF' : '#2E4D89', updateSurface: selected,
    accentSurface: selected, accentSurfaceForeground: dark ? '#BDD3FF' : '#2E4D89',
    messageSurface: chrome, messageForeground: text,
    messageAction: accent, messageActionForeground: '#FFFFFF', messageActionHover: '#2F5EB9',
    codeBackground: inset, codeForeground: text,
    searchMatchBackground: dark ? '#583E21' : '#FADBB3', searchMatchForeground: dark ? '#FADBB3' : '#44321D',
    searchMatchActiveBackground: dark ? '#E4AD5F' : '#ECBC7B', searchMatchActiveForeground: '#191A1C',
    sidebar, sidebarForeground: text, sidebarMutedForeground: sub,
    sidebarControlSurface: dark ? '#26282C' : '#FFFFFF',
    sidebarRowHover: dark ? '#2B2D30' : '#E9EAEE',
    sidebarRowActive: active, sidebarRowSelected: selected, sidebarBorder: chrome,
    terminalBackground: canvas, terminalForeground: text, terminalCursor: focus, terminalSelection: active,
    terminalScrollbar: dark ? '#40434A' : '#D1D3D9', terminalScrollbarHover: dark ? '#5F6269' : '#9FA2A8',
  }
}

// T3 uses the same color for chrome and canvas. Keep every role intact and
// draw the Islands gutters with a contrasting divider from the same palette.
function frame(colors, mode, preset) {
  if (colors.chrome !== colors.canvas) return colors.chrome
  if (preset === 't3-code') return colors.border
  if (preset === 't3-chat') {
    return mode === 'dark' ? colors.toolbarBorder : `color-mix(in oklab, ${colors.toolbarBorder} 75%, ${colors.canvas})`
  }
  const weight = mode === 'light' ? 80 : 60
  return `color-mix(in oklab, ${colors.border} ${weight}%, ${colors.canvas})`
}

// A pseudo-element heading cannot host a child SVG. Use the same small
// inline line drawings for those headings and the native shelf labels.
const icons = {
  working: 'M2 12h5l3-9 4 18 3-9h5',
  review: 'M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 0-6 0a3 3 0 1 0 6 0',
  active: 'M3 6h6l2 2h10v12H3ZM3 11h18',
  settled: 'M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M8 12l3 3 5-6',
  attention: 'M18 9a6 6 0 0 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 21q2 2 4 0',
  snoozed: 'M21 13a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 8v5l3 2M2 5l3-3M22 5l-3-3',
}

function sectionIcons(ink) {
  if (!/^(?:#[a-f0-9]{6}|oklch\([\d.]+ [\d.]+ [\d.]+\))$/i.test(ink)) throw Error('Invalid section icon color')
  return Object.entries(icons).map(([name, path]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
    return `  --islands-${name}: url("data:image/svg+xml,${encodeURIComponent(svg)}");`
  }).join('\n')
}

// Tinted tools share the inset color, which would hide a block in the details
// card. Use the untinted canvas there.
function block(colors, preset) {
  return !preset && colors.sidebar !== colors.canvas ? colors.canvas : colors.surface
}

function variables(selector, colors, mode, preset) {
  return `${selector} {
  --islands-row-active: ${colors.sidebarRowActive};
  --islands-hover: ${colors.sidebarRowHover};
  --islands-frame: ${frame(colors, mode, preset)};
  --islands-tools: ${colors.sidebar};
  --islands-inset: ${colors.surface};
  --islands-block: ${block(colors, preset)};
  --islands-edge: ${colors.input};
${sectionIcons(colors.sidebarMutedForeground)}
}\n`
}

export function buildTheme(tinted, groups = []) {
  const name = tinted ? 'Islands Tinted' : 'Islands'
  return assemble(name, palette(true, tinted), palette(false, tinted), null, groups)
}

// The terminal renderer and search highlights consume native roles directly.
// The two selection shades per palette keep terminal text readable.
const selections = {
  islands: ['#39568B', '#BACFF5'],
  't3-code': ['#394963', '#B9CBEA'],
  't3-chat': ['#583851', '#EABAD6'],
  grove: ['#306747', '#B7DFC9'],
  ocean: ['#305C79', '#B4D7EE'],
  ember: ['#794631', '#F3C8AE'],
  iris: ['#54417C', '#D7C7F5'],
}

function readingColors(colors, preset, dark) {
  return {
    ...colors,
    searchMatchActiveBackground: preset ? colors.accent : colors.focus,
    searchMatchActiveForeground: preset ? colors.accentForeground : colors.canvas,
    terminalSelection: selections[preset || 'islands'][dark ? 0 : 1],
    terminalScrollbar: colors.terminalScrollbarHover,
    terminalScrollbarHover: colors.textMuted,
  }
}

// T3 marks selected diff lines in blue. Match the palette only where its accent
// is clearly apart from green additions and red deletions. Blue & orange has
// its own color, chosen for color blindness.
const diffSelections = new Set(['islands', 't3-code', 'ocean', 'iris'])

function diffSelection(preset) {
  return diffSelections.has(preset || 'islands')
    ? `
:root:not([data-diff-color-scheme="blue-orange"]) {
  --diff-selection: var(--ring);
}
`
    : ''
}

function assemble(name, dark, light, preset, groups) {
  const header = preset ? `
@media (min-width: 768px) and (forced-colors: none) {
  [data-chat-header] {
    background-color: var(--islands-frame) !important;
  }
}
` : ''
  return {
    version: 1,
    name,
    appearance: 'dark',
    colors: readingColors(dark, preset, true),
    variants: { light: readingColors(light, preset, false) },
    css: variables(':root.dark', dark, 'dark', preset)
      + variables(':root:not(.dark)', light, 'light', preset) + '\n' + style + diffSelection(preset) + branding + reviewCSS(groups) + header,
  }
}

// Nobody edits a private build by hand. Drop the comments and spacing of the
// portable rules there, and mark the block that the helper keeps up to date.
export function privateCSS(css) {
  const review = reviewCSS()
  const at = css.indexOf(review)
  if (at < 0) throw Error('Unexpected Review styles')
  return markOwners(
    compactRules(css.slice(0, at)) + review + compactRules(css.slice(at + review.length)),
    review,
  )
}

export function buildPresets(groups = []) {
  return Object.entries(presets).map(([preset, {label, dark, light}]) => [
    'islands-' + preset, assemble('Islands · ' + label, dark, light, preset, groups),
  ])
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = process.argv.includes('--local')
  const state = join(homedir(), '.local/share/t3-islands')
  if (local) process.umask(0o077)
  const out = local ? join(state, 'themes') : fileURLToPath(new URL('../themes/', import.meta.url))
  mkdirSync(out, { recursive: true })
  let roles, groups, env, marks, sidebar
  if (local) {
    // Setup writes the configuration. A board snapshot also names the environment.
    const source = ['auto-config.json', 'snapshot.json'].find((file) => existsSync(join(state, file)))
    if (!source) throw Error('This Mac is not set up yet. Run node skills/t3-islands/scripts/setup.mjs')
    env = JSON.parse(readFileSync(join(state, source), 'utf8')).env
    const roleFile = join(state, 'captains.json')
    if (existsSync(roleFile)) {
      roles = JSON.parse(readFileSync(roleFile, 'utf8'))
      if (roles.env !== env) throw Error('Captain environment mismatch')
    }
    const configPath = join(state, 'auto-config.json')
    const hasConfig = existsSync(configPath)
    const configMode = hasConfig
      ? normalizeSidebarMode(
          JSON.parse(readFileSync(configPath, 'utf8')).sidebarMode,
        )
      : undefined
    const baseSidebar = roles?.sidebar
      ? {
          ...roles.sidebar,
          ...(roles.sidebar.mode !== undefined
            ? { mode: normalizeSidebarMode(roles.sidebar.mode) }
            : {}),
        }
      : undefined
    sidebar = baseSidebar
      ? { ...baseSidebar, ...(hasConfig ? { mode: configMode } : {}) }
      : hasConfig
        ? { mode: configMode }
        : undefined
    if (existsSync(join(state, 'marks.json'))) marks = JSON.parse(readFileSync(join(state, 'marks.json'), 'utf8'))
    const groupFile = join(state, 'groups.json')
    groups = existsSync(groupFile) ? JSON.parse(readFileSync(groupFile, 'utf8')) : {}
  }
  const themes = [
    ['islands', buildTheme(false)],
    ['islands-tinted', buildTheme(true)],
    ...buildPresets(),
  ]
  const applyCaptains = local
    ? captainThemeCompiler(env, roles?.families, sidebar, { groups, marks })
    : null
  for (const [id, theme] of themes) {
    if (applyCaptains) {
      theme.css = applyCaptains(privateCSS(theme.css))
    }
    if (theme.css.length > 100000) throw Error('Theme CSS exceeds the T3 limit')
    writeFileSync(join(out, id + '.json'), JSON.stringify(theme, null, 2) + '\n')
  }
}
