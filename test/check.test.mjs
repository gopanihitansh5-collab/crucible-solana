import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { canonicalize, hashChunks, parseCert, sha256 } from '../src/format.mjs'
import { diagnose, toCRLF, toLF } from '../src/diagnose.mjs'
import { checkFiles, splitCert } from '../src/check.mjs'

const dir = 'example/files/', names = ['train.jsonl', 'config.json', 'manifest-4.json']
const cert = parseCert(readFileSync('example/run4.cert.json', 'utf8'))
const real = (n, b = readFileSync(dir + n)) => new File([b], n)

test('browser hash equals Node hash, whatever the chunk size', async () => {
  const b = randomBytes(200_003), want = createHash('sha256').update(b).digest('hex')
  assert.equal(sha256(b), want)
  for (const size of [1000, 65_536, 200_003]) {
    const chunks = []; for (let i = 0; i < b.length; i += size) chunks.push(b.subarray(i, i + size))
    assert.deepEqual(await hashChunks(chunks), { sha256: want, bytes: b.length })
  }
})
test('real run 4 files match', async () => {
  const r = await checkFiles(cert, names.map((n) => real(n)))
  assert.equal(r.verdict, 'match'); assert.equal(r.matched, 3)
})
test('the real Windows bug: 11,756 bytes, explained as line endings', async () => {
  const win = toCRLF(readFileSync(dir + 'train.jsonl'))
  assert.equal(win.length, 11756)
  const r = await checkFiles(cert, [real('train.jsonl', win), real('config.json'), real('manifest-4.json')])
  const row = r.rows[0]
  assert.equal(r.verdict, 'problem'); assert.equal(row.status, 'changed')
  assert.equal(row.why.yours, 'Windows'); assert.equal(row.why.difference, 61)
  assert.equal(sha256(row.why.fixed), row.want.sha256)
})
test('a real edit is never blamed on line endings, even with Windows endings too', () => {
  const b = Buffer.from(readFileSync(dir + 'train.jsonl')); b[40] ^= 1
  assert.equal(diagnose(b, cert.files[0].sha256), null)
  assert.equal(diagnose(toCRLF(b), cert.files[0].sha256), null)
})
test('a lone carriage return is content', () => {
  assert.deepEqual([...toLF(Buffer.from('a\rb\r\nc\n'))], [...Buffer.from('a\rb\nc\n')])
  assert.deepEqual([...toCRLF(Buffer.from('a\r\nb\n'))], [...Buffer.from('a\r\nb\r\n')])
})
test('missing, extra and duplicate files never pass', async () => {
  assert.equal((await checkFiles(cert, [real('train.jsonl')])).verdict, 'incomplete')
  assert.equal((await checkFiles(cert, [])).verdict, 'incomplete')
  assert.equal((await checkFiles(cert, [...names.map((n) => real(n)), new File(['x'], 'x.py')])).verdict, 'problem')
  await assert.rejects(checkFiles(cert, [real('config.json'), real('config.json')]), /Two files/)
})
test('finds the certificate among the files', async () => {
  const c = new File([canonicalize(cert) + '\n'], 'run4.cert.json')
  const s = await splitCert([real('config.json'), c])
  assert.equal(s.cert.name, 'Crucible run 4'); assert.equal(s.files.length, 1)
  for (const name of ['run4.cert (1).json', 'certificate.json']) assert.equal((await splitCert([new File([c], name)])).cert.name, 'Crucible run 4')
  for (const bad of ['{}', canonicalize(cert).replace('run 4', 'run 5').replace('{', '{ ')]) await assert.rejects(splitCert([new File([bad], 'x.cert.json')]), /cannot be read/)
  await assert.rejects(splitCert([c, c]), /one certificate/)
  assert.equal((await splitCert([real('config.json')])).cert, null)
})
