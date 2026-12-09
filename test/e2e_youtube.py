"""YouTube e2e against a local mock of the YouTube player (ad first, captions need the
player's PO token). www.youtube.com is mapped to the local HTTPS mock server.
Usage: TLS_KEY=key.pem TLS_CERT=cert.pem node test/mock-server.mjs &  python3 test/e2e_youtube.py [ad_seconds]"""
import os, sys, time, tempfile
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
from e2e import ROOT, OUT, BASE, CHROME

AD = int(sys.argv[1]) if len(sys.argv) > 1 else 6
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=CHROME, headless=False,
        args=['--headless=new', f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}',
              '--host-resolver-rules=MAP www.youtube.com:443 127.0.0.1:8788', '--ignore-certificate-errors', '--no-proxy-server',
              '--autoplay-policy=no-user-gesture-required', '--no-sandbox'], viewport={'width': 1000, 'height': 640})
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate('s => chrome.storage.local.set({settings: s})', {'phase': 2, 'engine': 'llm',
        'llm': {'provider': 'custom', 'models': {'custom': 'mock'}, 'baseUrls': {'custom': BASE + '/v1'}}, 'display': {'bilingual': True}})
    pg = ctx.new_page()
    pg.goto(f'https://www.youtube.com/watch?v=TESTVID01&ad={AD}')
    time.sleep(max(1, AD - 2))
    pg.screenshot(path=os.path.join(OUT, f'yt-ad{AD}-during-ad.png'))
    time.sleep(AD + 3 - max(1, AD - 2) + 6)  # ~6 s into the main video
    pg.screenshot(path=os.path.join(OUT, f'yt-ad{AD}-after-ad.png'))
    print('video t =', round(pg.evaluate("() => document.querySelector('video').currentTime"), 1))
    ctx.close()
