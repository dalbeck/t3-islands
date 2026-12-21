// Size helpers for private CSS. T3 rejects a theme above 100,000 characters.
// Everything here must leave the matched rows and declarations unchanged.

const svg = '"data:image/svg+xml,'

// Percent-encoding every character costs more than the drawing itself. Inside
// a double-quoted CSS string a data URL only needs these characters escaped.
function packSVG(token) {
  if (!token.startsWith(svg)) return token
  try {
    return (
      svg +
      decodeURIComponent(token.slice(svg.length, -1))
        .replaceAll('"', "'")
        .replace(/[%#<>\\\n\r]/g, encodeURIComponent) +
      '"'
    )
  } catch {
    return token
  }
}

// Quoted strings (SVG, labels, attribute selectors) and descendant/combinator
// spaces are significant. Selectors never have a space after a colon.
export function compactRules(css) {
  return css
    .replace(
      /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:\s*\/\*[\s\S]*?\*\/\s*)+|[\s;]*}\s*|\s*[{;,>]\s*|:\s+|\s+/g,
      (token) => {
        if (token.startsWith('"')) return packSVG(token)
        if (token.startsWith("'")) return token
        if (token.includes('/*')) return ' '
        if (token.includes('}')) return '}'
        return token.trim() || ' '
      },
    )
    .trim()
}

const list = '[data-slot="sidebar"] ul[role="presentation"]'

// Consecutive rules for the thread list share one parent. `&` stands for a
// single selector, so order and specificity stay the same.
export function nestRules(css) {
  let out = ''
  let run = []
  const flush = () => {
    out += run.length > 1 ? `${list}{${run.join('')}}` : run.map((r) => list + (r[0] === '&' ? r.slice(1) : r)).join('')
    run = []
  }
  let depth = 0
  let from = 0
  let body = 0
  // Split at the end of each top-level rule. Skip over quoted strings.
  for (const { 0: token, index } of css.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token === '{' && depth++ === 0) body = index
    if (token !== '}' || --depth) continue
    const rule = css.slice(from, index + 1).trimStart()
    const selector = css.slice(from, body).trim()
    from = index + 1
    const rest = rule.slice(list.length)
    // A selector list would need every part rewritten. Leave it alone.
    if (rule.startsWith(list) && !topLevelComma(selector) && rest[0] !== '{')
      run.push(rest[0] === '>' ? rest : '&' + rest)
    else {
      flush()
      out += rule
    }
  }
  flush()
  return out + css.slice(from)
}

function topLevelComma(selector) {
  let depth = 0
  for (const [token] of selector.matchAll(/"(?:[^"\\]|\\.)*"|[(),]/g)) {
    if (token === '(') depth++
    else if (token === ')') depth--
    else if (token === ',' && !depth) return true
  }
  return false
}

// T3's IDs end in 12 random hexadecimal digits (a UUID or a digest). That is
// enough to select one row, and a third of the full "environment:thread" value.
const suffixLength = 12
export const shortRefLength = '[data-thread-item$=""]'.length + suffixLength
const suffix = (key) => key.slice(-suffixLength).toLowerCase()

// Suffixes shared by different rows, such as the same thread on two Macs.
export function sharedSuffixes(keys) {
  const owners = new Map()
  const shared = new Set()
  for (const key of keys) {
    const end = suffix(key)
    if (!owners.has(end)) owners.set(end, key)
    else if (owners.get(end) !== key) shared.add(end)
  }
  return [...shared].sort()
}

// Shorten exact thread selectors as the last step, so that no generator has to
// know about it. Rows with a shared or unusual ending keep the exact value.
export function refShortener(keys, reserved = []) {
  const shared = new Set([...reserved, ...sharedSuffixes(keys)])
  const known = new Set(keys)
  return (css) =>
    css.replace(/\[data-thread-item="([^"]+)"\]/g, (exact, key) => {
      const end = suffix(key)
      return known.has(key) &&
        !shared.has(end) &&
        /^[a-f0-9]+$/.test(end) &&
        key.endsWith(end)
        ? `[data-thread-item$="${end}"]`
        : exact
    })
}

// The final step for every generated block.
export function packer(keys, reserved) {
  const shorten = refShortener(keys, reserved)
  return (css) =>
    // A single attribute needs no :is().
    shorten(nestRules(compactRules(css))).replace(/:is\((\[[^\][]+\])\)/g, '$1')
}

// Drop metadata that never reaches the screen. Keep the color chunks, and keep
// EXIF if it could hold an orientation. Pixels are copied byte for byte.
const metadata = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME', 'pHYs'])
export function stripPNG(data) {
  const bytes = Buffer.from(data, 'base64')
  const chunks = [bytes.subarray(0, 8)]
  for (let at = 8; at < bytes.length; ) {
    if (at + 12 > bytes.length) return data
    const end = at + 12 + bytes.readUInt32BE(at)
    if (end > bytes.length) return data
    const type = bytes.toString('latin1', at + 4, at + 8)
    const chunk = bytes.subarray(at, end)
    const plainExif =
      type === 'eXIf' && !chunk.includes('\x01\x12', 8, 'latin1') &&
      !chunk.includes('\x12\x01', 8, 'latin1')
    if (!metadata.has(type) && !plainExif) chunks.push(chunk)
    at = end
  }
  return Buffer.concat(chunks).toString('base64')
}
