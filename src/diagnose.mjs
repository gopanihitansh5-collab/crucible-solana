// Explains a mismatch when the only difference is how lines end.
import { sha256 } from './format.mjs'

const CR = 13, LF = 10

/** Windows (CRLF) to Unix (LF). A lone CR is kept, because it is content. */
export function toLF(b) {
  const out = new Uint8Array(b.length)
  let n = 0
  for (let i = 0; i < b.length; i++) if (!(b[i] === CR && b[i + 1] === LF)) out[n++] = b[i]
  return out.slice(0, n)
}

export function toCRLF(b) {
  const lf = toLF(b)
  let count = 0
  for (const x of lf) if (x === LF) count++
  const out = new Uint8Array(lf.length + count)
  let n = 0
  for (const x of lf) { if (x === LF) out[n++] = CR; out[n++] = x }
  return out
}

/** Binary files have no line endings, and CR CR LF would hide a real difference. */
function isPlainText(b) {
  for (let i = 0; i < b.length; i++) if (b[i] === 0 || (b[i] === CR && b[i + 1] === CR && b[i + 2] === LF)) return false
  try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true } catch { return false }
}

/** Only claims a cause after proving it: the converted bytes must hash to the certified value. */
export function diagnose(bytes, expected) {
  if (!isPlainText(bytes)) return null
  for (const [yours, convert] of [['Windows', toLF], ['Unix', toCRLF]]) {
    const fixed = convert(bytes)
    if (fixed.length !== bytes.length && sha256(fixed) === expected) {
      return { cause: 'line-endings', yours, difference: bytes.length - fixed.length, fixed }
    }
  }
  return null
}
