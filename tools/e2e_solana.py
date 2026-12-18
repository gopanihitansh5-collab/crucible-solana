# python tools/e2e_solana.py : Solana checks in Chrome. The first one reads the real devnet record, the rest use altered answers.
import copy, functools, http.server, json, pathlib, sys, threading, urllib.request
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent; out = root / 'shots'; out.mkdir(exist_ok=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
Q.extensions_map = {**Q.extensions_map, '.js': 'text/javascript'}
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root / 'dist')))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'; RPC = 'https://api.devnet.solana.com/'
rec = json.loads((root / 'example/run4.record.json').read_text()); bad = []
def ok(name, cond, got=''):
    print('PASS' if cond else 'FAIL', name, '' if cond else got)
    if not cond: bad.append(name)
req = urllib.request.Request(RPC, json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'getTransaction', 'params': [rec['transaction'], {'encoding': 'json', 'commitment': 'finalized', 'maxSupportedTransactionVersion': 1}]}).encode(), {'Content-Type': 'application/json', 'User-Agent': 'python'})
real = json.load(urllib.request.urlopen(req, timeout=30))
def changed(f): r = copy.deepcopy(real); f(r['result']); return json.dumps(r)
def unsign(t): t['transaction']['message']['instructions'][0]['accounts'] = []
def other_memo(t): t['transaction']['message']['instructions'][0]['data'] = '2NEpo7TZRRrLZSi2U'
CASES = [
    ('altered memo', changed(other_memo), 'does not record this certificate'), ('failed transaction', changed(lambda t: t['meta'].update(err={'x': 1})), 'That transaction failed'),
    ('memo nobody signed', changed(unsign), 'No wallet signed'), ('different transaction returned', changed(lambda t: t['transaction'].update(signatures=['x'])), 'did not answer'),
    ('unknown transaction', '{"jsonrpc":"2.0","id":1,"result":null}', 'no transaction with this ID'), ('server error', None, 'did not answer')]
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    for tag, w in (('desktop', 1440), ('phone', 390)):
        pg = b.new_context(viewport={'width': w, 'height': 900}).new_page(); asked = []; errs = []
        pg.on('request', lambda r: asked.append(r.post_data) if 'solana.com' in r.url else None); pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.goto(URL + '#/example'); pg.wait_for_selector('text=Check on Solana'); pg.wait_for_timeout(300); ok(f'{tag} nothing sent before the click', not asked, asked)
        pg.screenshot(path=str(out / f'{tag}_7_solana_before.png'), full_page=True)
        pg.click('text=Check on Solana'); pg.wait_for_selector('text=This certificate is on Solana', timeout=25000); t = pg.inner_text('main')
        ok(f'{tag} real record found with its signer', rec['issuer'] in t and 'Recorded on Solana devnet' in t and 'Found' in t)
        ok(f'{tag} changed file still reported', pg.locator('h1').inner_text() == 'Only line endings changed'); ok(f'{tag} only the transaction ID was sent', len(asked) == 1 and json.loads(asked[0])['params'][0] == rec['transaction'] and 'train' not in asked[0], asked)
        ok(f'{tag} no sideways scroll', pg.evaluate('document.documentElement.scrollWidth<=innerWidth')); pg.wait_for_timeout(200); pg.screenshot(path=str(out / f'{tag}_8_solana_found.png'), full_page=True); ok(f'{tag} no errors', not errs, errs)
    for name, body, want in CASES:
        pg = b.new_context().new_page(); pg.route(RPC + '**', lambda r, _q, body=body: r.fulfill(status=200 if body else 429, body=body or 'busy', headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json'}))
        pg.goto(URL + '#/example'); pg.click('text=Check on Solana'); pg.wait_for_function("document.querySelector('.solana .err')?.textContent"); t = pg.inner_text('.solana')
        ok(f'refused: {name}', want in t and 'is on Solana' not in t and 'Recorded on Solana' not in pg.inner_text('main'), t)
    pg.fill('.solana input', 'hello'); pg.click('text=Check on Solana'); ok('nonsense ID refused', 'Paste a Solana' in pg.inner_text('.solana')); b.close()
print('FAILED: ' + ', '.join(bad) if bad else 'ALL PASSED'); sys.exit(bool(bad))
