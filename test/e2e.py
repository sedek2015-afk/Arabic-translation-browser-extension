"""End-to-end test: loads the unpacked extension in Chrome (for Testing), points the
LLM engine at the local mock server and screenshots the Arabic overlay.
Usage: node test/mock-server.mjs &  python3 test/e2e.py [phase]"""
import json, os, sys, time, tempfile
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'test', 'out'); os.makedirs(OUT, exist_ok=True)
PHASE = int(sys.argv[1]) if len(sys.argv) > 1 else 2
BASE = 'http://localhost:8787'
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')

def settings(extra=None):
    s = {'enabled': True, 'phase': PHASE, 'engine': 'llm',
         'llm': {'provider': 'custom', 'models': {'custom': 'mock-model'}, 'baseUrls': {'custom': BASE + '/v1'}},
         'display': {'bilingual': True}, 'glossary': 'P-waves = الموجات الأولية'}
    if extra: s.update(extra)
    return s

def run(extra=None, pages=('track.html', 'custom-player.html'), tag=''):
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=CHROME, headless=False,
            args=['--headless=new', f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}',
                  '--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
            viewport={'width': 1000, 'height': 640})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=15000)
        ext_id = sw.url.split('/')[2]
        sw.evaluate('s => chrome.storage.local.set({settings: s})', settings(extra))
        results = {}
        for name in pages:
            pg = ctx.new_page()
            logs = []
            pg.on('console', lambda m: logs.append(m.text))
            pg.goto(f'{BASE}/{name}')
            pg.wait_for_selector('video')
            pg.evaluate("v => { const x=document.querySelector('video'); x.currentTime=6.2; x.play(); }", None)
            time.sleep(3.5)
            pg.evaluate("() => { const x=document.querySelector('video'); x.pause(); x.currentTime=15; }")
            time.sleep(1.5)
            shot = os.path.join(OUT, f'p{PHASE}{tag}-{name.replace(".html","")}.png')
            pg.screenshot(path=shot)
            # read overlay text through the extension's isolated world is not possible; use the popup status
            results[name] = {'shot': shot, 'errors': [l for l in logs if 'VAT' in l or 'rror' in l][:5]}
            pg.close()
        # popup + options screenshots
        pp = ctx.new_page(); pp.set_viewport_size({'width': 370, 'height': 640})
        pp.goto(f'chrome-extension://{ext_id}/src/popup/popup.html'); time.sleep(1)
        pp.screenshot(path=os.path.join(OUT, f'p{PHASE}{tag}-popup.png'), full_page=True)
        op = ctx.new_page(); op.set_viewport_size({'width': 1000, 'height': 900})
        op.goto(f'chrome-extension://{ext_id}/src/options/options.html'); time.sleep(1)
        op.screenshot(path=os.path.join(OUT, f'p{PHASE}{tag}-options.png'), full_page=False)
        ctx.close()
        return results

if __name__ == '__main__':
    print(json.dumps(run(), indent=1, ensure_ascii=False))
