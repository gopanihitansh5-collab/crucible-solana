#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'
import { Keypair } from '@solana/web3.js'
import { KIND, ROLES, canonicalize, certHash, checkShape, hashFile, parseCert } from './cert.mjs'
import { DEVNET, buildAnchorTx, checkAnchor, clusterName, fetchTx, memoFor, publish, rpc } from './chain.mjs'

const HELP = `model-cert: birth certificates for AI models, anchored on Solana

  make    --name <name> --base <base model> [--model f] [--dataset f] [--config f] [--record f] --out cert.json
  dry-run cert.json --issuer <wallet address>      run it on devnet without sending anything
  new-key --key my.key.json                         make a devnet test wallet
  publish cert.json --key my.key.json --out record.json   devnet only, public and permanent
  verify  cert.json [--file f ...] [--tx <signature> --issuer <wallet address>]

  Exit codes: 0 everything checked, 1 a check failed, 2 not everything was checked or an error`

const multi = { type: 'string', multiple: true }
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' }, base: { type: 'string' }, out: { type: 'string' }, file: multi,
    tx: { type: 'string' }, issuer: { type: 'string' }, key: { type: 'string' }, rpc: { type: 'string', default: DEVNET },
    ...Object.fromEntries(ROLES.map((r) => [r, multi])),
  },
})

const [cmd, certPath] = positionals
// Never let text from a file control the terminal.
const printable = (s) => String(s).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?')

async function make() {
  if (!o.name || !o.base || !o.out) throw new Error('make needs --name, --base and --out')
  if (existsSync(o.out)) throw new Error(`${o.out} already exists`)
  const files = []
  for (const role of ROLES) for (const p of o[role] ?? []) files.push({ role, name: basename(p), ...(await hashFile(p)) })
  const cert = checkShape({ kind: KIND, version: 1, name: o.name, baseModel: o.base, files })
  writeFileSync(o.out, canonicalize(cert) + '\n')
  console.log(`Certificate saved: ${o.out}`)
  for (const f of files) console.log(`  ${f.role.padEnd(8)} ${f.name}  ${f.bytes} bytes  ${f.sha256.slice(0, 16)}…`)
  console.log(`Memo to anchor: ${memoFor(certHash(cert))}`)
  return 0
}

async function dryRun(cert) {
  if (!o.issuer) throw new Error('dry-run needs --issuer')
  const tx = buildAnchorTx(certHash(cert), o.issuer)
  tx.recentBlockhash = '11111111111111111111111111111111'
  const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64')
  const { value } = await rpc(o.rpc, 'simulateTransaction', [raw, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true }])
  console.log(`Network: ${await clusterName(o.rpc)}`)
  for (const l of value.logs ?? []) console.log('  ' + l)
  console.log(value.err ? `FAILED: ${JSON.stringify(value.err)}` : 'DRY RUN OK. Nothing was sent or saved on-chain.')
  return value.err ? 1 : 0
}

function newKey() {
  if (!o.key?.endsWith('.key.json')) throw new Error('--key must end in .key.json, so Git ignores it')
  const k = Keypair.generate()
  writeFileSync(o.key, JSON.stringify([...k.secretKey]), { flag: 'wx', mode: 0o600 })
  console.log(`Devnet test wallet: ${k.publicKey.toBase58()}\nSecret saved in ${o.key}. Never put real money in it.`)
  return 0
}

async function publishCert(cert) {
  if (!o.key || !o.out) throw new Error('publish needs --key and --out')
  if (existsSync(o.out)) throw new Error(`${o.out} already exists, so this may already be published`)
  const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(o.key, 'utf8'))))
  const hash = certHash(cert)
  // Saved before sending: if the network drops, we can look the transaction up instead of sending twice.
  const tx = await publish(o.rpc, hash, key, (sig) => writeFileSync(o.out, JSON.stringify({ network: 'devnet', certificate: hash, issuer: key.publicKey.toBase58(), transaction: sig }, null, 2) + '\n', { flag: 'wx' }))
  console.log(`Published on devnet: ${tx}\nhttps://explorer.solana.com/tx/${tx}?cluster=devnet`)
  return 0
}

async function verify(cert) {
  let failed = false, gaps = false
  const say = (mark, text) => console.log(`  ${mark.padEnd(7)} ${text}`)
  console.log(`${cert.name} (base: ${cert.baseModel})`)
  const given = new Map()
  for (const p of o.file ?? []) {
    if (given.has(basename(p))) throw new Error(`two files named ${basename(p)}`)
    given.set(basename(p), p)
  }
  for (const f of cert.files) {
    const p = given.get(f.name)
    given.delete(f.name)
    if (!p) { gaps = true; say('SKIPPED', `${f.role} ${f.name}: file not given`); continue }
    const got = await hashFile(p), ok = got.sha256 === f.sha256 && got.bytes === f.bytes
    if (!ok) failed = true
    say(ok ? 'PASS' : 'FAIL', `${f.role} ${f.name}${ok ? '' : ': file is not the certified one'}`)
  }
  for (const name of given.keys()) { failed = true; say('FAIL', `${printable(name)} is not in this certificate`) }
  if (o.tx && o.issuer) {
    const r = checkAnchor(await fetchTx(o.rpc, o.tx), certHash(cert), o.issuer)
    if (!r.ok) failed = true
    const net = r.ok ? await clusterName(o.rpc) : null
    if (net === 'unknown network') { gaps = true; say('WARNING', 'this is not a known Solana network') }
    say(r.ok ? 'PASS' : 'FAIL', r.ok ? `anchored on ${net} at ${r.time ?? 'unknown time'} by ${o.issuer}` : `Solana: ${r.reason}`)
  } else { gaps = true; say('SKIPPED', 'Solana: needs both --tx and --issuer') }
  console.log(failed ? 'RESULT: FAILED' : gaps ? 'RESULT: INCOMPLETE, not everything was checked' : 'RESULT: VERIFIED')
  if (!failed && !gaps) console.log('This shows the files are unchanged and who signed. It does not show the model is good or the training was honest.')
  return failed ? 1 : gaps ? 2 : 0
}

try {
  if (positionals.length > (cmd === 'make' ? 1 : 2)) throw new Error('unexpected extra files. Put --file before each one')
  if (cmd !== 'make' && ROLES.some((r) => o[r])) throw new Error('use --file when checking')
  if (cmd === 'make') process.exitCode = await make()
  else if (cmd === 'new-key') process.exitCode = newKey()
  else if (['verify', 'dry-run', 'publish'].includes(cmd) && certPath) {
    process.exitCode = await ({ verify, 'dry-run': dryRun, publish: publishCert })[cmd](parseCert(readFileSync(certPath, 'utf8')))
  } else { console.log(HELP); process.exitCode = cmd ? 2 : 0 }
} catch (e) { console.error(`ERROR: ${printable(e.message)}`); process.exitCode = 2 }
