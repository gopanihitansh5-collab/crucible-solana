// Optional live check against devnet. Reads only. Run: node tools/live.mjs
import { MEMO_PROGRAM, DEVNET, checkAnchor, clusterName, fetchTx, readMemos, rpc } from '../src/chain.mjs'
console.log('network:', await clusterName(DEVNET))
const sigs = (await rpc(DEVNET, 'getSignaturesForAddress', [MEMO_PROGRAM, { limit: 25 }])).filter((s) => !s.err)
let read = 0, payer
for (const s of sigs.slice(0, 5)) {
  const tx = await fetchTx(DEVNET, s.signature)
  for (const m of tx ? readMemos(tx) : []) {
    const listed = s.memo?.includes(m.text)
    console.log(listed ? 'SAME AS RPC' : 'DIFFERS', 'signers:', m.signers.length, 'bytes:', m.text.length)
    if (!listed) process.exitCode = 1
    read++
  }
  if (tx) { payer ??= tx.transaction.message.accountKeys[0]
    if (checkAnchor(tx, 'a'.repeat(64), payer).ok) { console.log('WRONGLY ACCEPTED'); process.exitCode = 1 } }
}
console.log('memos read:', read); if (!read) process.exitCode = 1
console.log('PAYER', payer)
