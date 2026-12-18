import { KIND, ROLES, canonicalize, certHash, checkShape, hashChunks, parseCert } from '../src/format.mjs'
import { splitCert } from '../src/check.mjs'
import { toCRLF } from '../src/diagnose.mjs'
import { DEVNET, fetchTx, findAnchor, parseTxId } from '../src/read.mjs'
import { engraveFrame, seal } from './engrave.mjs'

const main = document.getElementById('main'), live = document.getElementById('live')
const ROLE = { model: 'Model', dataset: 'Training data', config: 'Settings', record: 'Original record' }
const bytes = (n) => `${n.toLocaleString('en-US')} bytes`
const files = (n) => (n === 1 ? '1 file' : `${n} files`)

// ---------- small DOM helpers. Text always goes in as text, so a hostile file name cannot add markup.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (k === 'value') e.value = v
    else e.setAttribute(k, v === true ? '' : v)
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false && x !== ''))
  return e
}
const sheet = (cls, ...kids) => { const s = h('section', { class: `sheet ${cls}` }, ...kids); engraveFrame(s); return s }
const button = (text, onclick, cls) => h('button', { type: 'button', class: cls, onclick }, text)
const ICON = { ok: 'M5 12l5 6 9-12', bad: 'M12 3L2 21h20zM12 10v5M12 17.5v1', off: 'M12 4a8 8 0 100 16 8 8 0 000-16' }
function say(tone, text) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path')
  s.setAttribute('viewBox', '0 0 24 24')
  s.setAttribute('aria-hidden', 'true')
  for (const [k, v] of [['d', ICON[tone]], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2.4']]) p.setAttribute(k, v)
  s.append(p)
  return h('span', { class: `say ${tone}` }, s, text)
}
let moved = false
function show(title, ...nodes) {
  document.title = `${title} | Crucible`
  main.replaceChildren(...nodes)
  scrollTo(0, 0)
  const h1 = main.querySelector('h1')
  h1?.setAttribute('tabindex', '-1')
  if (moved) h1?.focus({ preventScroll: true })
  moved = true
}
const page = (title, ...kids) => show(title, h('div', { class: 'wrap' }, ...kids))
function save(data, name) {
  const a = h('a', { href: URL.createObjectURL(new Blob([data])), download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash }

// ---------- files stay in this tab's memory
let held = { cert: null, files: [] }, error = '', busy = 0
const empty = () => ({ cert: null, files: [] })

/** Runs one job in its own worker. stop() ends it at once. */
function work(job, onProgress) {
  const w = new Worker('worker.js', { type: 'module' })
  const done = new Promise((resolve, reject) => {
    w.onmessage = ({ data }) => { if (data.progress) return onProgress?.(...data.progress); w.terminate(); data.error ? reject(new Error(data.error)) : resolve(data.result) }
    w.onerror = () => { w.terminate(); reject(new Error('worker failed')) }
    w.postMessage(job)
  })
  return { done, stop: () => w.terminate() }
}
let checking = null

function dropArea(text, onFiles, cls) {
  const input = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { onFiles([...input.files]); input.value = '' } })
  const d = h('div', { class: 'drop' }, h('strong', {}, text), button('Choose files', () => input.click(), cls), input)
  d.addEventListener('dragover', () => d.classList.add('over'))
  d.addEventListener('dragleave', () => d.classList.remove('over'))
  d.addEventListener('drop', (e) => { d.classList.remove('over'); onFiles([...e.dataTransfer.files]) })
  return d
}
// A file dropped beside the target must not replace the page.
for (const t of ['dragover', 'drop']) addEventListener(t, (e) => e.preventDefault())

// One at a time, in the order dropped, so an older drop can never overwrite a newer one.
let queue = Promise.resolve()
const addFiles = (list) => (queue = queue.then(() => takeFiles(list)))
const startFresh = (list) => (queue = queue.then(() => { held = empty(); return takeFiles(list) }))

async function takeFiles(list) {
  if (!list.length) return
  error = ''
  try {
    const s = await splitCert(list)
    const names = new Set(s.files.map((f) => f.name))
    if (names.size !== s.files.length) throw new Error('Two of those files have the same name.')
    if (s.cert) held.cert = s.cert
    held.files = [...held.files.filter((f) => !names.has(f.name)), ...s.files]
  } catch (e) { error = `${e.message} Nothing was kept, so add all the files again.`; held = empty() }
  go('#/check')
}

function checkPage() {
  const { cert, files: fs } = held
  if (cert && fs.length && !error) return runCheck(cert, fs)
  const hint = cert ? `The certificate for ${cert.name} is ready. Now add its files.`
    : fs.length ? `${files(fs.length)} ready. Now add the certificate, a file ending in .cert.json.`
    : 'Add the certificate and the model files.'
  page('Check files', sheet('hero', h('h1', {}, 'Check files'),
    error && h('p', { class: 'err', role: 'alert' }, error), h('p', {}, hint),
    dropArea(cert ? 'Drop the model files here' : 'Drop the certificate and files here', addFiles),
    h('p', {}, 'Your files never leave this computer.'), h('a', { href: '#/example' }, 'Use a real example')))
}

async function runCheck(cert, fs, extra = {}) {
  const run = ++busy, status = h('p', {}, 'Starting')
  const slow = setTimeout(() => run === busy && page('Checking', h('div', { class: 'stack' }, h('h1', {}, 'Checking files'), status)), 250)
  try {
    checking?.stop()
    checking = work({ cert, files: fs }, (name, n, size) => { status.textContent = `${name}: ${size ? Math.floor((n / size) * 100) : 100}%` })
    const r = await checking.done
    if (run === busy) resultPage(cert, fs, r, extra)
  } catch {
    if (run === busy) { error = 'A file could not be read. Add the files again.'; held = empty(); go('#/check') }
  } finally { clearTimeout(slow) }
}

const WORD = { match: ['ok', 'Matches'], changed: ['bad', 'Changed'], missing: ['off', 'Not added'], extra: ['bad', 'Not in certificate'] }

function resultPage(cert, fs, r, { tabs, restored = [] } = {}) {
  const harmless = r.changed > 0 && !r.extra && !r.missing && r.rows.every((x) => x.status === 'match' || x.why)
  const title = harmless ? 'Only line endings changed' : r.changed ? `${files(r.changed)} changed`
    : r.extra ? `${files(r.extra)} not in the certificate`
    : r.missing ? `${files(r.missing)} still to add`
    : restored.length ? 'The files match after restoring'
    : r.matched === 1 ? 'The file matches' : `All ${r.matched} files match`
  const first = r.rows.find((x) => x.status === 'changed')
  live.textContent = title
  const repair = () => runCheck(cert, fs.map((f) => (f.name === first.name ? new File([first.why.fixed], f.name) : f)), { tabs, restored: [...restored, { name: first.name, data: first.why.fixed }] })
  const side = (tone, heading, x, label) => sheet('', seal(x.sha256, { tone, label }), h('h3', {}, heading), h('span', {}, bytes(x.bytes)), h('code', {}, x.sha256.slice(0, 16)))
  page(title,
    h('h1', { class: r.verdict === 'problem' && !harmless && 'bad' }, title),
    h('p', {}, `Compared with the certificate for ${cert.name}.`),
    tabs && h('p', {}, 'These are the training files behind a real model. The model file itself is not in this example.'),
    tabs && h('div', { class: 'row tabs', role: 'group', 'aria-label': 'Example files' }, tabs.map(([label, run, on]) => h('button', { type: 'button', class: 'plain', 'aria-pressed': String(on), onclick: run }, label))),
    h('div', { class: 'two' },
      h('div', { class: 'stack' },
        first && (first.why
          ? h('div', { class: 'note' }, h('h2', {}, 'Only invisible characters changed'), h('p', {}, `The words in ${first.name} are the same. ${first.why.yours === 'Windows' ? 'Windows marks the end of each line differently, which added' : 'Your copy lost the Windows marks at the end of each line, which removed'} ${bytes(Math.abs(first.why.difference))}.`), button('Restore the original and recheck', repair))
          : h('div', { class: 'note' }, h('h2', {}, 'The contents are different'), h('p', {}, first.tooBig ? `${first.name} is not the file in the certificate. It is too large to test whether only its line endings changed.` : `${first.name} is not the file in the certificate. Get it again from its original source.`))),
        first && h('div', { class: 'pair' }, side('ok', 'In the certificate', first.want, 'Seal of the certified file'), side('bad', 'Your file', first.got, 'Seal of your file, which is different')),
        r.extra > 0 && h('div', { class: 'note' }, h('h2', {}, 'The certificate does not list every file you added'), h('p', {}, `Not listed: ${r.rows.filter((x) => x.status === 'extra').map((x) => x.name).join(', ')}. If you renamed a file, give it back its original name and add it again.`)),
        r.missing > 0 && !tabs && dropArea('Add the missing files', addFiles),
        restored.length > 0 && h('div', { class: 'note' }, h('h2', {}, 'The files on your computer are still changed'), h('p', {}, 'Only the copies in this page were restored. Save each one to replace yours.'), restored.map((x) => button(`Save ${x.name}`, () => save(x.data, x.name), 'plain'))),
        h('table', {}, h('tbody', {},
          r.rows.map((x) => h('tr', {}, h('th', { scope: 'row', class: 'mono' }, x.name), h('td', { class: 'num' }, x.got || x.want ? bytes((x.got ?? x.want).bytes) : ''), h('td', {}, say(...WORD[x.status])))),
          h('tr', {}, h('th', { scope: 'row' }, 'Solana record'), h('td', { class: 'num' }), h('td', {}, word(certHash(cert), true))))),
        solanaBox(cert),
        button('Start over', () => { held = empty(); error = ''; go('#/check') })),
      certSheet(cert)))
}

// ---------- Solana. Contacted only when someone asks for it, and only with a transaction ID.
const records = new Map(), knownTx = new Map() // both by certificate hash
const word = (hash, inTable) => h('span', { 'data-record': hash, 'data-table': inTable }, records.has(hash) ? say('ok', inTable ? 'Found' : 'Recorded on Solana devnet') : say('off', inTable ? 'Not checked' : 'Solana record not checked'))

function solanaBox(cert) {
  const hash = certHash(cert), box = h('div', { class: 'note solana' })
  const found = ({ tx, signers, time }) => box.replaceChildren(h('h2', {}, 'This certificate is on Solana'),
    h('p', {}, `Recorded on devnet, the test network${time ? `, on ${new Date(time).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}` : ''}. Signed by this wallet:`),
    ...signers.map((x) => h('code', {}, x)),
    h('p', {}, 'Solana does not say who owns a wallet. Ask the model’s maker for their address and compare it.'),
    h('a', { href: `https://explorer.solana.com/tx/${tx}?cluster=devnet`, target: '_blank', rel: 'noopener noreferrer' }, 'See the record on Solana Explorer'))
  if (records.has(hash)) { found(records.get(hash)); return box }
  const input = h('input', { type: 'text', value: knownTx.get(hash) ?? '', autocomplete: 'off', spellcheck: 'false' }), msg = h('p', { class: 'err', role: 'alert' })
  const go = button('Check on Solana', async () => {
    const tx = parseTxId(input.value)
    msg.textContent = ''
    if (!tx) { msg.textContent = 'Paste a Solana transaction link or ID.'; return }
    go.disabled = true
    go.textContent = 'Checking'
    try {
      const r = findAnchor(await fetchTx(DEVNET, tx), hash)
      if (r.ok) {
        records.set(hash, { tx, ...r })
        found(records.get(hash))
        live.textContent = 'This certificate is on Solana'
        for (const e of document.querySelectorAll(`[data-record="${hash}"]`)) e.replaceWith(word(hash, e.hasAttribute('data-table')))
        const t = box.querySelector('h2')
        t.setAttribute('tabindex', '-1')
        t.focus({ preventScroll: true })
        return
      }
      msg.textContent = { 'transaction not found': 'Solana devnet has no transaction with this ID.', 'transaction failed on-chain': 'That transaction failed, so it records nothing.', 'this certificate is not in that transaction': 'That transaction does not record this certificate.' }[r.reason] ?? 'No wallet signed that record.'
    } catch { msg.textContent = 'Solana did not answer, so nothing was checked. Try again in a moment.' }
    go.disabled = false
    go.textContent = 'Check on Solana'
  }, 'plain')
  box.append(h('h2', {}, 'Who signed this certificate?'), h('p', {}, 'A Solana record shows which wallet signed it, and when. Without one, anyone could have made it.'),
    h('label', {}, 'Solana transaction', input), msg, go, h('p', {}, 'This sends only the transaction ID, never your files.'))
  return box
}

function certSheet(cert) {
  const hash = certHash(cert)
  const fields = [['Name', cert.name], ['Base model', cert.baseModel], ...cert.files.map((f) => [ROLE[f.role], `${f.name}, ${bytes(f.bytes)}`])]
  return sheet('paper', h('h2', {}, 'Certificate of AI Model Files'),
    h('dl', {}, fields.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('div', { class: 'foot' }, h('div', {}, h('div', { class: 'off' }, 'Fingerprint'), h('code', {}, hash)), seal(hash, { label: 'Seal drawn from this certificate' })),
    word(hash))
}

// ---------- the certificate travels inside the link, after the #, so no server ever receives it
const pack = (c) => btoa(Array.from(new TextEncoder().encode(canonicalize(c)), (x) => String.fromCharCode(x)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unpack = (s) => parseCert(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))))
const fileName = (c) => (c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model') + '.cert.json'

function certPage(code) {
  let cert
  try { cert = unpack(code) } catch {
    return page('Link damaged', h('div', { class: 'stack' }, h('h1', {}, 'This link is damaged'), h('p', {}, 'The certificate in this link cannot be read. Ask for the link again.'), h('a', { href: '#/' }, 'Go to the start')))
  }
  const copied = h('span', { role: 'status' })
  const copy = async () => {
    try { await navigator.clipboard.writeText(location.href); copied.textContent = 'Link copied' } catch { copied.textContent = 'Copy the address from your browser' }
  }
  page(`Certificate for ${cert.name}`, h('h1', {}, `Certificate for ${cert.name}`), h('div', { class: 'two' }, certSheet(cert), h('div', { class: 'stack' },
    h('h2', {}, 'Check it yourself'), h('p', {}, 'Compare your files with this certificate.'),
    button('Check files', () => { held = { cert, files: [] }; error = ''; go('#/check') }),
    button('Copy link', copy, 'link'), copied, button('Download certificate', () => save(canonicalize(cert) + '\n', fileName(cert)), 'link'),
    solanaBox(cert),
    h('h3', {}, 'What this proves'), h('p', {}, 'Files that match are the same as the ones this certificate lists.'),
    h('h3', {}, 'What it does not prove'), h('p', {}, 'That the model is good, that the training was honest, or who owns the wallet that signed it.'))))
}

// ---------- create
const draft = { name: '', base: '', files: [], reading: 0 }
function guessRole(n) {
  if (/\.(safetensors|bin|gguf|pt|pth|onnx)$/i.test(n)) return 'model'
  if (/\.(jsonl|csv|parquet|txt)$/i.test(n)) return 'dataset'
  return /config|\.ya?ml$/i.test(n) ? 'config' : 'record'
}
function createPage() {
  const msg = h('p', { class: 'err', role: 'alert' }), preview = h('div'), list = h('tbody'), table = h('table', { class: 'edit' }, list)
  const build = () => checkShape({ kind: KIND, version: 1, name: draft.name.trim(), baseModel: draft.base.trim(), files: draft.files })
  const paint = () => {
    let s
    try { s = certSheet(build()) } catch { s = sheet('paper', h('h2', {}, 'Certificate of AI Model Files'), h('p', {}, 'Your certificate appears here once you add a name, a base model and a file.')) }
    preview.replaceChildren(s)
  }
  const refresh = () => {
    table.hidden = !draft.files.length
    list.replaceChildren(...draft.files.map((f, i) => h('tr', {}, h('th', { scope: 'row', class: 'mono' }, f.name), h('td', { class: 'num' }, bytes(f.bytes)), h('td', {},
      h('select', { 'aria-label': `Type of ${f.name}`, onchange: (e) => { f.role = e.target.value; paint() } }, ROLES.map((r) => h('option', { value: r, selected: r === f.role }, ROLE[r]))),
      h('button', { type: 'button', class: 'link', 'aria-label': `Remove ${f.name}`, onclick: () => { draft.files.splice(i, 1); refresh(); (list.querySelectorAll('button')[Math.min(i, draft.files.length - 1)] ?? main.querySelector('.drop button')).focus() } }, 'Remove')))))
    paint()
  }
  const add = async (fs) => {
    msg.textContent = ''
    draft.reading++
    for (const f of fs) {
      live.textContent = `Reading ${f.name}`
      try {
        const got = await work({ file: f }).done
        if (draft.files.some((x) => x.name === f.name)) msg.textContent = `${f.name} is already in the list.`
        else draft.files.push({ role: guessRole(f.name), name: f.name, ...got })
      } catch { msg.textContent = `${f.name} could not be read.` }
    }
    draft.reading--
    live.textContent = draft.reading ? '' : 'Files read'
    if (list.isConnected) refresh()
    else if (location.hash === '#/create') createPage()
  }
  const field = (label, key, hint) => h('label', {}, label, h('input', { type: 'text', value: draft[key], placeholder: hint, maxlength: '120', autocomplete: 'off', oninput: (e) => { draft[key] = e.target.value; paint() } }))
  const create = () => {
    if (!draft.name.trim() || !draft.base.trim() || !draft.files.length) { msg.textContent = 'Add a name, a base model and at least one file.'; return }
    if (draft.reading) { msg.textContent = 'Still reading a file. Try again in a moment.'; return }
    try { go('#/c/' + pack(build())) } catch (e) { msg.textContent = `${e.message.replace('certificate is not valid: ', 'This cannot be certified: ')}.` }
  }
  page('Create a certificate', h('h1', {}, 'Create a certificate'), h('div', { class: 'two' },
    h('div', { class: 'stack' }, field('Name', 'name', 'My model, version 1'), field('Base model', 'base', 'Qwen2.5-0.5B-Instruct'), table, dropArea('Drop the files to certify', add), msg,
      button('Create certificate', create), h('p', {}, 'Nothing is uploaded or published. Recording it on Solana needs the command-line tool for now.')), preview))
  refresh()
}

// ---------- the real run 4 example
let sample
async function loadSample() {
  if (sample) return sample
  const get = async (n) => { const r = await fetch(`example/${n}`); if (!r.ok) throw new Error('missing'); return new Uint8Array(await r.arrayBuffer()) }
  const cert = parseCert(new TextDecoder().decode(await get('run4.cert.json')))
  const rec = JSON.parse(new TextDecoder().decode(await get('run4.record.json')))
  if (rec.certificate === certHash(cert)) knownTx.set(rec.certificate, rec.transaction)
  return (sample = { cert, data: await Promise.all(cert.files.map(async (f) => [f.name, await get(f.name)])) })
}
const CHANGE = { original: (b) => b, windows: toCRLF, edited: (b) => { const c = b.slice(); c[c.indexOf(97)] = 98; return c } }
async function examplePage(kind = 'windows') {
  const mine = ++busy
  let s
  try { s = await loadSample() } catch {
    if (mine !== busy) return
    return page('Example', h('div', { class: 'stack' }, h('h1', {}, 'The example did not load'), h('p', {}, 'Check your connection, then try again.'), button('Try again', () => examplePage(kind))))
  }
  if (mine !== busy) return
  const fs = s.data.map(([n, b]) => new File([n === 'train.jsonl' ? CHANGE[kind](b) : b], n))
  const tab = (label, k) => [label, () => examplePage(k), k === kind]
  return runCheck(s.cert, fs, { tabs: [tab('Windows copy', 'windows'), tab('One letter changed', 'edited'), tab('Original files', 'original')] })
}

function home() {
  const pair = h('div', { class: 'pair' })
  show('Are these the original files?',
    h('div', { class: 'wrap' }, sheet('hero', h('h1', {}, 'Are these the original files?'),
      h('p', {}, 'A certificate lists the exact files behind an AI model. Add it with your files to see if anything changed.'),
      h('a', { href: '#/example', class: 'btn' }, 'See a changed file get caught'), dropArea('Or drop your own files here', startFresh, 'plain'), h('p', {}, 'Your files never leave this computer.'))),
    h('section', { class: 'story' }, h('div', { class: 'wrap' }, h('div', {}, h('h2', {}, 'Same words. Different file.'),
      h('p', {}, 'Windows changed only the line endings of this training file. Crucible caught it. Each seal is drawn from the file’s fingerprint.')), pair)),
    h('p', { class: 'big' }, 'It shows whether files changed. It does not show whether the model is good.'))
  loadSample().then(async (s) => {
    const want = s.cert.files[0], got = await hashChunks([toCRLF(s.data[0][1])])
    const side = (tone, word, x) => sheet('', seal(x.sha256, { tone }), h('code', {}, want.name), h('span', {}, bytes(x.bytes)), say(tone, word))
    pair.append(side('ok', 'Matches', want), side('bad', 'Changed', got))
  }).catch(() => {})
}

function route() {
  busy++
  checking?.stop()
  const r = location.hash.replace(/^#\/?/, '')
  for (const a of document.querySelectorAll('nav a')) {
    if (a.getAttribute('href') === `#/${r}`) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  if (r === 'check') checkPage()
  else if (r === 'create') createPage()
  else if (r === 'example') examplePage()
  else if (r.startsWith('c/')) certPage(r.slice(2))
  else home()
}
addEventListener('hashchange', route)
route()
