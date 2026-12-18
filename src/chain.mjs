// Anchoring on Solana with the existing Memo program: no contract of our own.
import { PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js'
import { ALPHABET, DEVNET_GENESIS, MEMO_PROGRAM, memoFor, rpc } from './read.mjs'
export * from './read.mjs'

export function buildAnchorTx(hash, issuer) {
  const key = new PublicKey(issuer)
  const tx = new Transaction().add(new TransactionInstruction({
    programId: new PublicKey(MEMO_PROGRAM),
    keys: [{ pubkey: key, isSigner: true, isWritable: false }],
    data: Buffer.from(memoFor(hash), 'utf8'),
  }))
  tx.feePayer = key
  return tx
}

export function base58Encode(bytes) {
  const digits = []
  for (const b of bytes) {
    let carry = b
    for (let i = 0; i < digits.length; i++) { carry += digits[i] * 256; digits[i] = carry % 58; carry = Math.floor(carry / 58) }
    while (carry) { digits.push(carry % 58); carry = Math.floor(carry / 58) }
  }
  for (const b of bytes) { if (b) break; digits.push(0) }
  return digits.reverse().map((d) => ALPHABET[d]).join('')
}

/** Signs and sends one memo. Refuses any network except devnet. */
export async function publish(url, hash, key, onSigned) {
  if (await rpc(url, 'getGenesisHash') !== DEVNET_GENESIS) throw new Error('publishing is only allowed on devnet')
  const tx = buildAnchorTx(hash, key.publicKey)
  const { value: { blockhash, lastValidBlockHeight } } = await rpc(url, 'getLatestBlockhash', [{ commitment: 'finalized' }])
  tx.recentBlockhash = blockhash
  tx.sign(key)
  const raw = tx.serialize().toString('base64'), sig = base58Encode(tx.signature)
  const test = await rpc(url, 'simulateTransaction', [raw, { encoding: 'base64', sigVerify: true }])
  if (test.value.err) throw new Error(`test run failed: ${JSON.stringify(test.value.err)}`)
  onSigned(sig)
  await rpc(url, 'sendTransaction', [raw, { encoding: 'base64' }])
  for (;;) {
    const s = (await rpc(url, 'getSignatureStatuses', [[sig]])).value[0]
    if (s?.err) throw new Error(`transaction failed: ${JSON.stringify(s.err)}`)
    if (s?.confirmationStatus === 'finalized') return sig
    if (!s && (await rpc(url, 'getBlockHeight')) > lastValidBlockHeight) throw new Error('transaction expired without being recorded')
    await new Promise((r) => setTimeout(r, 2000))
  }
}
