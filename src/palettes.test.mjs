import assert from 'node:assert/strict'
import test from 'node:test'
import { snapshot } from './palettes.mjs'

const t3 = {
  THEME_COLOR_ROLES: ['canvas', 'chrome', 'text'],
  T3_CODE_LIGHT_THEME_COLORS: { canvas: '#fff', chrome: '#fff', text: '#000' },
  T3_CODE_DARK_THEME_COLORS: { canvas: '#000', chrome: '#000', text: '#fff' },
  BUILT_IN_THEMES: [{
    id: 'grove',
    label: 'Grove',
    appearance: 'light',
    colors: { canvas: '#efe', chrome: '#efe', text: '#010' },
    variants: { dark: { canvas: '#010', chrome: '#010', text: '#efe' } },
  }],
}

test('a palette refresh records every role in both modes and keeps the previous order', () => {
  const previous = { grove: { light: { text: '#111', removed: '#222', canvas: '#333' } } }
  const result = snapshot(t3, previous)
  assert.deepEqual(Object.keys(result), ['t3-code', 'grove'])
  assert.deepEqual(result['t3-code'].dark, t3.T3_CODE_DARK_THEME_COLORS)
  assert.deepEqual(Object.entries(result.grove.light), [['text', '#010'], ['canvas', '#efe'], ['chrome', '#efe']])
  assert.deepEqual(result.grove.dark, t3.BUILT_IN_THEMES[0].variants.dark)
})

test('a palette refresh rejects a theme with a missing color', () => {
  const [grove] = t3.BUILT_IN_THEMES
  const partial = { ...t3, BUILT_IN_THEMES: [{ ...grove, colors: { canvas: '#efe', text: '#010' } }] }
  assert.throws(() => snapshot(partial), /grove light has no color for chrome/)
})
