// Hashing runs here so large files never freeze the page.
import { hashChunks } from '../src/format.mjs'
import { checkFiles, readFile } from '../src/check.mjs'

let last = 0
const progress = (name, n, size) => { if (Date.now() - last > 100) { last = Date.now(); postMessage({ progress: [name, n, size] }) } }
onmessage = async ({ data }) => {
  try {
    postMessage({ result: data.cert ? await checkFiles(data.cert, data.files, progress) : await hashChunks(readFile(data.file), (n) => progress(data.file.name, n, data.file.size)) })
  } catch (e) { postMessage({ error: e.message }) }
}
