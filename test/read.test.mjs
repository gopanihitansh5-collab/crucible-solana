import test from 'node:test'
import assert from 'node:assert/strict'
import { MEMO_PROGRAM, base58Encode, findAnchor, checkAnchor, memoFor, parseTxId } from '../src/chain.mjs'

const hash = 'a'.repeat(64), wallet = 'W', payer = 'P'
const tx = ({ text = memoFor(hash), err = null, accounts = [1], signatures = 2 } = {}) => ({
  blockTime: 1, meta: { err },
  transaction: { message: { accountKeys: [payer, wallet, MEMO_PROGRAM], header: { numRequiredSignatures: signatures }, instructions: [{ programIdIndex: 2, accounts, data: base58Encode(Buffer.from(text)) }] } },
})
test('names only wallets that signed this exact memo', () => {
  assert.deepEqual(findAnchor(tx(), hash).signers, [wallet])
  assert.equal(findAnchor(tx({ accounts: [] }), hash).ok, false) // paying the fee is not signing the memo
  assert.equal(findAnchor(tx({ signatures: 1 }), hash).ok, false)
  assert.equal(findAnchor(tx({ err: {} }), hash).ok, false)
  assert.equal(findAnchor(null, hash).ok, false)
  for (const text of [memoFor('b'.repeat(64)), memoFor(hash) + ' ', '\ufeff' + memoFor(hash)]) assert.equal(findAnchor(tx({ text }), hash).ok, false)
  assert.equal(checkAnchor(tx(), hash, payer).ok, false)
  assert.equal(checkAnchor(tx({ accounts: [] }), hash, payer).reason, 'signed by a different wallet')
})
test('reads a transaction ID from a link', () => {
  const id = base58Encode(Uint8Array.from({ length: 64 }, (_, i) => i + 1))
  for (const t of [id, ` ${id} `, `https://explorer.solana.com/tx/${id}?cluster=devnet`, `https://solscan.io/tx/${id}`]) assert.equal(parseTxId(t), id)
  for (const t of ['', 'hello', id.slice(0, 70), 'https://example.com/']) assert.equal(parseTxId(t), null)
})
