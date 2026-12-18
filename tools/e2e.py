# python tools/e2e.py [outdir] : drives the built site in Chrome, checks behaviour, saves screenshots
import sys, pathlib, threading, functools, http.server
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else root / 'shots'); out.mkdir(exist_ok=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
Q.extensions_map = {**Q.extensions_map, '.js': 'text/javascript'}
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root / 'dist')))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'
ex = root / 'example' / 'files'; cert = root / 'example' / 'run4.cert.json'
trio = [str(ex / n) for n in ('train.jsonl', 'config.json', 'manifest-4.json')]
bad = []
def ok(name, cond):
    print('PASS' if cond else 'FAIL', name)
    if not cond: bad.append(name)
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    for tag, w, hgt in (('desktop', 1440, 900), ('phone', 390, 844)):
        c = b.new_context(viewport={'width': w, 'height': hgt}); pg = c.new_page(); errs = []; hosts = set()
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.on('request', lambda r: hosts.add(r.url.split('/')[2]) if r.url.startswith('http') else None)
        def shot(n):
            pg.wait_for_timeout(250); pg.screenshot(path=str(out / f'{tag}_{n}.png'), full_page=True)
            ok(f'{tag} {n}: no sideways scroll', pg.evaluate('document.documentElement.scrollWidth<=innerWidth'))
        h1 = lambda: pg.locator('h1').inner_text()
        pg.goto(URL); pg.wait_for_selector('.pair .sheet'); pg.evaluate('document.fonts.ready'); shot('1_home')
        pg.goto(URL + '#/check'); pg.wait_for_timeout(100); shot('2_check')
        pick = pg.locator('input[type=file]')
        pick.set_input_files(str(cert)); pg.wait_for_selector('text=is ready'); pg.locator('input[type=file]').set_input_files(trio)
        pg.wait_for_selector('text=All 3 files match'); ok(f'{tag} real files match', True); shot('3_match')
        pg.goto(URL + '#/example'); pg.wait_for_selector('text=Only invisible characters changed'); ok(f'{tag} windows copy explained', '61 bytes' in pg.inner_text('main')); shot('4_changed')
        pg.click('text=Restore the original and recheck'); pg.wait_for_selector('text=The files match after restoring'); ok(f'{tag} restore says disk is unchanged', 'still changed' in pg.inner_text('main'))
        pg.click('text=One letter changed'); pg.wait_for_selector('text=The contents are different'); ok(f'{tag} real edit not excused', pg.locator('text=Only invisible characters changed').count() == 0)
        pg.goto(URL + '#/create'); pg.wait_for_selector('text=Create a certificate'); pg.click('button:has-text("Create certificate")'); ok(f'{tag} empty form refused', 'Add a name' in pg.inner_text('main'))
        pg.fill('input[type=text] >> nth=0', 'My model <b>v1</b>'); pg.fill('input[type=text] >> nth=1', 'Base')
        pg.locator('input[type=file]').set_input_files(trio); pg.wait_for_selector('td >> text=Remove >> nth=2'); shot('5_create')
        pg.click('button:has-text("Create certificate")'); pg.wait_for_selector('text=Check it yourself'); ok(f'{tag} markup stays text', pg.locator('main b').count() == 0 and '<b>' in h1()); shot('6_certificate')
        link = pg.url; pg.goto('about:blank'); pg.goto(link); pg.wait_for_selector('text=Check it yourself'); ok(f'{tag} share link opens', True)
        pg.goto(URL + '#/c/broken'); pg.wait_for_selector('text=This link is damaged'); ok(f'{tag} damaged link handled', True)
        ok(f'{tag} no errors {errs[:2]}', not errs); ok(f'{tag} only contacted own server', len(hosts) == 1); c.close()
    b.close()
print('FAILED: ' + ', '.join(bad) if bad else 'ALL PASSED'); sys.exit(bool(bad))
