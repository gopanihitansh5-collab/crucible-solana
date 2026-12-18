// node tools/build.mjs [--serve] : builds the site into dist/
import { build, context } from 'esbuild'
import { cpSync, mkdirSync, rmSync } from 'node:fs'

rmSync('dist', { recursive: true, force: true })
mkdirSync('dist/example', { recursive: true })
cpSync('web/index.html', 'dist/index.html')
cpSync('example/run4.cert.json', 'dist/example/run4.cert.json')
cpSync('example/run4.record.json', 'dist/example/run4.record.json')
cpSync('example/files', 'dist/example', { recursive: true })

const opts = {
  entryPoints: ['web/app.js', 'web/worker.js', 'web/app.css'], bundle: true, minify: true, format: 'esm', target: 'es2022',
  outdir: 'dist', loader: { '.woff2': 'file', '.woff': 'file' }, logLevel: 'warning',
}
if (process.argv.includes('--serve')) {
  const c = await context(opts)
  await c.watch()
  const s = await c.serve({ servedir: 'dist', host: '127.0.0.1', port: 4173 })
  console.log(`http://127.0.0.1:${s.port}`)
} else {
  await build(opts)
  console.log('built dist/')
}
