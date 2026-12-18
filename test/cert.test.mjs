import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { KIND, canonicalize, certHash, hashFile, parseCert } from '../src/cert.mjs'
import { MEMO_PROGRAM, base58Decode, base58Encode, buildAnchorTx, checkAnchor, memoFor } from '../src/chain.mjs'
import bs58 from 'bs58'

const cert = () => ({ kind: KIND, version: 1, name: 'm', baseModel: 'b', files: [{ role: 'config', name: 'c.json', sha256: 'a'.repeat(64), bytes: 3 }] })
const ISSUER = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T', OTHER = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'
const H = certHash(cert())
// accounts 0 and 1 signed; 2 did not
const tx = ({ text = memoFor(H), accounts = [1], err = null, program = MEMO_PROGRAM } = {}) => ({
  blockTime: 1_790_000_000, meta: { err },
  transaction: { message: { accountKeys: [OTHER, ISSUER, 'So11111111111111111111111111111111111111112', program], header: { numRequiredSignatures: 2 }, instructions: [{ programIdIndex: 3, accounts, data: bs58.encode(Buffer.from(text)) }] } },
})

test('key order does not change the hash, any value does', () => {
  const { files, ...rest } = cert()
  assert.equal(certHash({ files, ...rest }), H)
  assert.notEqual(certHash({ ...cert(), name: 'n' }), H)
})
test('refuses values JSON would silently change', () => {
  for (const v of [NaN, Infinity, undefined, 1n]) assert.throws(() => canonicalize({ v }))
})
test('refuses edited, duplicate-key and malformed certificates', () => {
  const text = canonicalize(cert())
  assert.equal(certHash(parseCert(text + '\n')), H)
  assert.throws(() => parseCert(JSON.stringify(cert(), null, 2)), /edited/)
  assert.throws(() => parseCert(text.replace('{', '{"name":"fake",')), /edited/)
  assert.throws(() => certHash({ ...cert(), files: [] }), /no files/)
  assert.throws(() => certHash({ ...cert(), files: [...cert().files, ...cert().files] }), /two files/)
})
test('accepts a correct anchor', () => assert.equal(checkAnchor(tx(), H, ISSUER).ok, true))
test('rejects every wrong anchor', () => {
  const cases = [
    [null, /not found/], [tx({ err: { InstructionError: [0, 'x'] } }), /failed/],
    [tx({ text: memoFor('b'.repeat(64)) }), /not in that/], [tx({ text: 'x' + memoFor(H) }), /not in that/],
    [tx({ program: OTHER }), /not in that/], [tx({ accounts: [0] }), /different wallet/],
    [tx({ accounts: [] }), /different wallet/],
  ]
  for (const [t, why] of cases) { const r = checkAnchor(t, H, ISSUER); assert.equal(r.ok, false); assert.match(r.reason, why) }
})
test('an issuer listed on the memo without signing is rejected', () => {
  const t = tx(); t.transaction.message.header.numRequiredSignatures = 1
  assert.equal(checkAnchor(t, H, ISSUER).ok, false)
})
test('the transaction we build passes our own check', () => {
  const m = buildAnchorTx(H, ISSUER); m.recentBlockhash = '1'.repeat(32)
  const c = m.compileMessage()
  const t = { meta: { err: null }, transaction: { message: { accountKeys: c.accountKeys.map(String), header: c.header, instructions: c.instructions } } }
  assert.equal(checkAnchor(t, H, ISSUER).ok, true)
})
test('base58 matches the reference library', () => {
  for (const b of [[], [0], [0, 0, 1], [255, 254, 0], [...Buffer.from(memoFor(H))]]) { assert.deepEqual([...base58Decode(bs58.encode(Buffer.from(b)))], b); assert.equal(base58Encode(b), bs58.encode(Buffer.from(b))) }
})
test('command line: one changed byte fails, missing checks are never VERIFIED', async () => {
  const d = mkdtempSync(join(tmpdir(), 'mc-')), run = (...a) => spawnSync(process.execPath, ['src/cli.mjs', ...a], { encoding: 'utf8' })
  try {
    const f = join(d, 'model.bin'), c = join(d, 'cert.json')
    writeFileSync(f, 'weights')
    assert.equal((await hashFile(f)).bytes, 7)
    assert.equal(run('make', '--name', 'x', '--base', 'y', '--model', f, '--out', c).status, 0)
    assert.equal(run('make', '--name', 'x', '--base', 'y', '--model', f, '--out', c).status, 2)
    let r = run('verify', c, '--file', f)
    assert.equal(r.status, 2); assert.match(r.stdout, /INCOMPLETE/)
    writeFileSync(f, 'weightz')
    r = run('verify', c, '--file', f)
    assert.equal(r.status, 1); assert.match(r.stdout, /FAILED/)
  } finally { rmSync(d, { recursive: true }) }
})
