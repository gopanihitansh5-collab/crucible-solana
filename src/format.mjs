// Runs in Node and in the browser.
// Certificate format: which files went into a model, pinned by SHA-256.
import { sha256 as H } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'

export const KIND = 'crucible-model-cert'
export const ROLES = ['model', 'dataset', 'config', 'record']
const HEX64 = /^[0-9a-f]{64}$/

/** One text form per value: keys sorted, no whitespace. Throws on anything JSON would silently change. */
export function canonicalize(v) {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('number is not finite')
    return JSON.stringify(v)
  }
  if (Array.isArray(v)) return '[' + v.map(canonicalize).join(',') + ']'
  if (typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}'
  }
  throw new Error(`cannot store a ${typeof v}`)
}

export const sha256 = (data) => bytesToHex(H(typeof data === 'string' ? utf8ToBytes(data) : data))

/** Hash chunks as they arrive, so a multi-gigabyte model never has to fit in memory. */
export async function hashChunks(chunks, onProgress) {
  const h = H.create()
  let bytes = 0
  for await (const c of chunks) { h.update(c); bytes += c.length; onProgress?.(bytes) }
  return { sha256: bytesToHex(h.digest()), bytes }
}

// Text a person will read must look like what it is: no control, invisible, direction-changing or look-alike spacing characters.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|[^\S ]/u
function plainText(v, what, max) {
  const bad = (m) => { throw new Error(`certificate is not valid: ${what} ${m}`) }
  if (typeof v !== 'string' || !v) bad('is missing')
  if (v.length > max) bad('is too long')
  if (HIDDEN.test(v) || v !== v.trim() || v !== v.normalize('NFC')) bad('has hidden or unusual characters')
}
function onlyKeys(o, allowed, what) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new Error(`certificate is not valid: ${what} has an unknown field`)
}

export function checkShape(c) {
  const bad = (m) => { throw new Error(`certificate is not valid: ${m}`) }
  if (!c || typeof c !== 'object' || Array.isArray(c)) bad('not an object')
  if (c.kind !== KIND) bad('wrong kind')
  if (c.version !== 1) bad('unknown version')
  onlyKeys(c, ['kind', 'version', 'name', 'baseModel', 'files'], 'it')
  plainText(c.name, 'name', 120)
  plainText(c.baseModel, 'base model', 120)
  if (!Array.isArray(c.files) || c.files.length === 0) bad('no files')
  const seen = new Set()
  for (const f of c.files) {
    if (!f || typeof f !== 'object' || !ROLES.includes(f.role)) bad('unknown file role')
    onlyKeys(f, ['role', 'name', 'sha256', 'bytes'], 'a file')
    plainText(f.name, 'a file name', 255)
    if (/[/\\]/.test(f.name)) bad('a file name contains a folder')
    if (/\.cert\.json$/i.test(f.name)) bad('a certificate cannot list another certificate')
    if (typeof f.sha256 !== 'string' || !HEX64.test(f.sha256)) bad(`bad hash for ${f.name}`)
    if (!Number.isSafeInteger(f.bytes) || f.bytes < 0) bad(`bad size for ${f.name}`)
    if (seen.has(f.name)) bad(`two files named ${f.name}`)
    seen.add(f.name)
  }
  return c
}

export const certHash = (c) => sha256(canonicalize(checkShape(c)))

/** The saved text must be the exact canonical form, so what a person reads is what was hashed. */
export function parseCert(text) {
  let c
  try { c = JSON.parse(text) } catch { throw new Error('certificate is not valid: not JSON') }
  checkShape(c)
  if (text.replace(/\r?\n$/, '') !== canonicalize(c)) throw new Error('certificate is not valid: text was edited or reformatted')
  return c
}
