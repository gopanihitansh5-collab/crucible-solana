// Compares files with a certificate. Runs in the browser and in Node. Files are never sent anywhere.
import { KIND, hashChunks, parseCert } from './format.mjs'
import { diagnose } from './diagnose.mjs'

const DIAGNOSE_LIMIT = 50 * 1024 * 1024

export async function* readFile(file) {
  const r = file.stream().getReader()
  for (;;) { const { done, value } = await r.read(); if (done) return; yield value }
}

// Browsers rename repeat downloads, so a certificate is recognised by its content as well as its name.
function looksLikeCert(name, text) {
  if (/\.cert\.json$/i.test(name)) return true
  try { return JSON.parse(text)?.kind === KIND } catch { return false }
}

/** Finds the one certificate among the given files. */
export async function splitCert(files) {
  const certs = [], rest = []
  for (const f of files) {
    const text = /\.json$/i.test(f.name) && f.size < 1_000_000 ? await f.text() : null
    if (text === null || !looksLikeCert(f.name, text)) { rest.push(f); continue }
    try { certs.push({ name: f.name, cert: parseCert(text) }) }
    catch { throw new Error(`${f.name} cannot be read as a certificate. It may have been edited. Download it again from where you got it.`) }
  }
  if (certs.length > 1) throw new Error('Add one certificate at a time.')
  return { cert: certs[0]?.cert ?? null, certName: certs[0]?.name ?? null, files: rest }
}

export async function checkFiles(cert, files, onProgress) {
  const byName = new Map()
  for (const f of files) {
    if (byName.has(f.name)) throw new Error(`Two files are named ${f.name}.`)
    byName.set(f.name, f)
  }
  const rows = []
  for (const want of cert.files) {
    const f = byName.get(want.name)
    byName.delete(want.name)
    if (!f) { rows.push({ name: want.name, role: want.role, status: 'missing', want }); continue }
    const got = await hashChunks(readFile(f), (n) => onProgress?.(f.name, n, f.size))
    const same = got.sha256 === want.sha256 && got.bytes === want.bytes
    const tooBig = !same && f.size > DIAGNOSE_LIMIT
    const why = same || tooBig ? null : diagnose(new Uint8Array(await f.arrayBuffer()), want.sha256)
    rows.push({ name: want.name, role: want.role, status: same ? 'match' : 'changed', want, got, why, tooBig })
  }
  for (const name of byName.keys()) rows.push({ name, status: 'extra' })
  const n = (s) => rows.filter((r) => r.status === s).length
  const verdict = n('changed') || n('extra') ? 'problem' : n('missing') ? 'incomplete' : 'match'
  return { rows, verdict, matched: n('match'), changed: n('changed'), missing: n('missing'), extra: n('extra') }
}
