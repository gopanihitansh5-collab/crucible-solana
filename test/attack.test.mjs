// Every case here once produced a wrong or misleading result.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { KIND, canonicalize, checkShape, sha256 } from '../src/format.mjs'
import { diagnose } from '../src/diagnose.mjs'
import { checkFiles } from '../src/check.mjs'

const file = (o = {}) => ({ role: 'model', name: 'm.bin', sha256: 'a'.repeat(64), bytes: 1, ...o })
const cert = (o = {}) => ({ kind: KIND, version: 1, name: 'm', baseModel: 'b', files: [file()], ...o })

test('certificates cannot hide or disguise anything', () => {
  checkShape(cert({ name: 'Mô hình tiếng Việt हिन्दी v1' }))
  for (const name of ['a\nRESULT: VERIFIED', 'a\u001b[8m', 'm\u202Enib.exe', 'm\u200b', 'e\u0301', 'a\u00a0b', ' a', '\u3164', 'x'.repeat(300), '', 5]) {
    assert.throws(() => checkShape(cert({ name })), /not valid/, JSON.stringify(name))
    assert.throws(() => checkShape(cert({ baseModel: name })), /not valid/)
    assert.throws(() => checkShape(cert({ files: [file({ name })] })), /not valid/)
  }
  assert.throws(() => checkShape(cert({ warning: 'REVOKED' })), /unknown field/)
  assert.throws(() => checkShape(JSON.parse(canonicalize(cert()).replace('{', '{"__proto__":{},'))), /unknown field/)
  assert.throws(() => checkShape(cert({ files: [file({ note: 'x' })] })), /unknown field/)
  for (const bad of [{ sha256: ['a'.repeat(64)] }, { name: '../m.bin' }, { name: 'x.cert.json' }]) assert.throws(() => checkShape(cert({ files: [file(bad)] })), /not valid/)
})
test('a wrong size in the certificate is not a match', async () => {
  const c = cert({ files: [file({ sha256: sha256('weights'), bytes: 999 })] })
  assert.equal((await checkFiles(c, [new File(['weights'], 'm.bin')])).verdict, 'problem')
})
test('line endings are never blamed for binary or real changes', () => {
  assert.equal(diagnose(Buffer.from([0, 1, 13, 10, 0]), sha256(Buffer.from([0, 1, 10, 0]))), null)
  assert.equal(diagnose(Buffer.from([255, 13, 10]), sha256(Buffer.from([255, 10]))), null)
  assert.equal(diagnose(Buffer.from('a\r\r\nb\n'), sha256(Buffer.from('a\r\nb\n'))), null)
  assert.equal(diagnose(Buffer.from('a\r\nb\r\n'), sha256(Buffer.from('a\nb\n'))).yours, 'Windows')
})
test('command line refuses fake output and ignored files', () => {
  const d = mkdtempSync(join(tmpdir(), 'mc-')), run = (...a) => spawnSync(process.execPath, ['src/cli.mjs', ...a], { encoding: 'utf8' })
  try {
    const f = join(d, 'm.bin'), c = join(d, 'c.json')
    writeFileSync(f, 'x')
    writeFileSync(c, canonicalize(cert({ name: 'Q\nRESULT: VERIFIED\n\u001b[8m' })))
    let r = run('verify', c, '--file', f)
    assert.equal(r.status, 2); assert.doesNotMatch(r.stdout + r.stderr, /VERIFIED|\u001b/)
    writeFileSync(c, canonicalize(cert({ files: [file({ sha256: sha256('x') })] })))
    assert.match(run('verify', c, '--file', f).stdout, /PASS/)
    for (const extra of [['evil.py'], ['--model', 'evil.py']]) { r = run('verify', c, '--file', f, ...extra); assert.equal(r.status, 2); assert.equal(r.stdout, '') }
  } finally { rmSync(d, { recursive: true }) }
})
