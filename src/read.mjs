// Reading Solana records. No wallet code, so the web page can use it too.
export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
export const DEVNET = 'https://api.devnet.solana.com'
export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const CLUSTERS = {
  [DEVNET_GENESIS]: 'devnet (test network)',
  '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d': 'mainnet',
}
const PREFIX = 'crucible-cert:1:sha256:'

export function memoFor(hash) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('not a SHA-256 hash')
  return PREFIX + hash
}

export const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function base58Decode(s) {
  const bytes = []
  for (const ch of s) {
    let carry = ALPHABET.indexOf(ch)
    if (carry < 0) throw new Error('not base58')
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 255; carry >>= 8 }
    while (carry) { bytes.push(carry & 255); carry >>= 8 }
  }
  for (const ch of s) { if (ch !== '1') break; bytes.push(0) }
  return Uint8Array.from(bytes.reverse())
}

/** Memos in a successful transaction, each with the wallets that signed for that memo. */
export function readMemos(tx) {
  if (!tx?.meta || tx.meta.err !== null) return []
  const { accountKeys, header, instructions } = tx.transaction.message
  return instructions
    .filter((ix) => accountKeys[ix.programIdIndex] === MEMO_PROGRAM)
    .map((ix) => ({
      text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(base58Decode(ix.data)),
      signers: ix.accounts.filter((i) => i < header.numRequiredSignatures).map((i) => accountKeys[i]),
    }))
}

/** Which wallets recorded this certificate in this transaction? Says nothing about who owns them. */
export function findAnchor(tx, hash) {
  if (!tx) return { ok: false, reason: 'transaction not found' }
  if (!tx.meta || tx.meta.err !== null) return { ok: false, reason: 'transaction failed on-chain' }
  const matches = readMemos(tx).filter((m) => m.text === memoFor(hash))
  if (!matches.length) return { ok: false, reason: 'this certificate is not in that transaction' }
  const signers = [...new Set(matches.flatMap((m) => m.signers))]
  if (!signers.length) return { ok: false, reason: 'no wallet signed this record' }
  return { ok: true, signers, time: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null }
}

/** Pure decision: does this transaction anchor this hash, signed by this issuer? */
export function checkAnchor(tx, hash, issuer) {
  const r = findAnchor(tx, hash)
  if (!r.ok && r.reason !== 'no wallet signed this record') return r
  if (!r.ok || !r.signers.includes(issuer)) return { ok: false, reason: 'signed by a different wallet' }
  return { ok: true, time: r.time }
}

/** Accepts a transaction ID or an explorer link. */
export function parseTxId(text) {
  const id = text.match(/[1-9A-HJ-NP-Za-km-z]{64,88}/)?.[0]
  return id && base58Decode(id).length === 64 ? id : null
}

export async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw new Error(`Solana RPC answered ${res.status}`)
  const body = await res.json()
  if (body.error) throw new Error(`Solana RPC: ${body.error.message}`)
  return body.result
}

export async function fetchTx(url, sig) {
  const tx = await rpc(url, 'getTransaction', [sig, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 1 }])
  if (tx && tx.transaction.signatures[0] !== sig) throw new Error('Solana RPC returned a different transaction')
  return tx
}

export const clusterName = async (url) => CLUSTERS[await rpc(url, 'getGenesisHash')] ?? 'unknown network'
