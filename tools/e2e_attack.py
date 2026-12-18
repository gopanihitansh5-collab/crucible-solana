# python tools/e2e_attack.py : browser versions of attacks that once gave a false "match"
import hashlib, json, pathlib, sys, threading, functools, http.server
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
Q.extensions_map = {**Q.extensions_map, '.js': 'text/javascript'}
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root / 'dist')))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'
A, C = 'one\ntwo\n', 'red\nblue\n'
entry = lambda n, t: {'role': 'dataset', 'name': n, 'sha256': hashlib.sha256(t.encode()).hexdigest(), 'bytes': len(t)}
CERT = json.dumps({'kind': 'crucible-model-cert', 'version': 1, 'name': 'T', 'baseModel': 'b', 'files': [entry('a.txt', A), entry('c.txt', C)]}, sort_keys=True, separators=(',', ':'))
DROP = '''(drops) => { for (const files of drops) { const d = new DataTransfer(); for (const [n, t] of files) d.items.add(new File([t], n)); document.querySelector('.drop').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })) } }'''
bad = []
def ok(name, cond, got=''):
    print('PASS' if cond else 'FAIL', name, '' if cond else got)
    if not cond: bad.append(name)
cert, a, c = ['t.cert.json', CERT], ['a.txt', A], ['c.txt', C]
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    def fresh():
        pg = b.new_context().new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e))); pg.goto(URL); pg.wait_for_selector('.drop'); return pg
    h1 = lambda pg: pg.locator('h1').inner_text()
    def settle(pg): pg.wait_for_timeout(900); return h1(pg)
    pg = fresh(); pg.evaluate(DROP, [[cert, a, c]]); ok('good files match', settle(pg) == 'All 2 files match', h1(pg))
    pg.click('.mark'); pg.wait_for_selector('.hero'); pg.evaluate(DROP, [[cert, a]]); ok('old files are forgotten after going home', settle(pg) == '1 file still to add', h1(pg))
    pg.locator('.drop').wait_for(); pg.evaluate(DROP, [[c]]); ok('missing file can be added', settle(pg) == 'All 2 files match', h1(pg))
    pg = fresh(); pg.goto(URL + '#/check'); pg.wait_for_selector('text=Drop the certificate'); pg.evaluate(DROP, [[cert, a, c], [['a.txt', 'evil']]]); ok('quick second drop wins', settle(pg) == '1 file changed', h1(pg))
    pg = fresh(); pg.goto(URL + '#/check'); pg.wait_for_selector('text=Drop the certificate'); pg.evaluate(DROP, [[a, c]]); settle(pg)
    pg.evaluate(DROP, [[['x.cert.json', '{}'], ['a.txt', 'evil']]]); settle(pg); ok('broken certificate is explained', 'cannot be read' in pg.inner_text('main'))
    pg.evaluate(DROP, [[cert]]); settle(pg); ok('nothing old is checked after an error', 'match' not in h1(pg).lower(), h1(pg))
    pg = fresh(); pg.evaluate(DROP, [[cert, ['a.txt', A.replace('\n', '\r\n')], ['c.txt', C.replace('\n', '\r\n')]]]); ok('two Windows files', settle(pg) == 'Only line endings changed', h1(pg))
    for _ in range(2): pg.click('text=Restore the original and recheck'); settle(pg)
    t = pg.inner_text('main'); ok('both restored files are offered', 'Save a.txt' in t and 'Save c.txt' in t and h1(pg) == 'The files match after restoring', h1(pg))
    pg = fresh(); pg.goto(URL + '#/create'); pg.wait_for_selector('.drop'); pg.fill('input[type=text] >> nth=0', 'N'); pg.fill('input[type=text] >> nth=1', 'B')
    pg.evaluate(DROP, [[['s.bin', 'x']]]); pg.wait_for_selector('text=Remove')
    frozen = pg.evaluate('''async () => { const big = new File([new Uint8Array(300e6)], 'big.bin'); const d = new DataTransfer(); d.items.add(big)
      let worst = 0, last = performance.now(), run = true; const tick = () => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; if (run) setTimeout(tick, 10) }; tick()
      document.querySelector('.drop').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 30))
      ;[...document.querySelectorAll('button')].find(b => b.textContent === 'Create certificate').click(); const msg = document.querySelector('.err').textContent
      while (!document.querySelector('[aria-label="Remove big.bin"]')) await new Promise(r => setTimeout(r, 50)); run = false; return [msg, Math.round(worst)] }''')
    ok('cannot create while a file is being read', 'Still reading' in frozen[0], frozen); ok(f'300 MB file does not freeze the page (worst pause {frozen[1]} ms)', frozen[1] < 500)
    ok('no page errors', not pg.errs, pg.errs); b.close()
print('FAILED: ' + ', '.join(bad) if bad else 'ALL PASSED'); sys.exit(bool(bad))
