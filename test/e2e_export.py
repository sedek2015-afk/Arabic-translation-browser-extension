"""Phase 5 e2e: export Arabic SRT/VTT from the popup; dubbing enabled (browser voice)."""
import os, sys, time, tempfile
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
from e2e import ROOT, OUT, BASE, CHROME
from e2e_live import ext_id
EID = ext_id(ROOT)
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=CHROME, headless=False, accept_downloads=True,
        args=['--headless=new', f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
        viewport={'width': 1000, 'height': 640})
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate('s => chrome.storage.local.set({settings: s})', {'phase': 5, 'engine': 'llm',
        'llm': {'provider': 'custom', 'models': {'custom': 'mock'}, 'baseUrls': {'custom': BASE + '/v1'}},
        'tts': {'enabled': True, 'provider': 'browser'}})
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/track.html'); pg.wait_for_selector('video')
    pg.evaluate("() => { const v=document.querySelector('video'); v.muted=false; v.play(); }"); time.sleep(4)
    print('voices:', pg.evaluate("() => speechSynthesis.getVoices().filter(v=>/^ar/.test(v.lang)).length"))
    tab_id = sw.evaluate("u => chrome.tabs.query({}).then(t => t.find(x => x.url === u).id)", BASE + '/track.html')
    pop = ctx.new_page(); pop.set_viewport_size({'width': 370, 'height': 760})
    pop.goto(f'chrome-extension://{EID}/src/popup/popup.html?tabId={tab_id}'); time.sleep(1.5)
    pop.screenshot(path=os.path.join(OUT, 'p5-popup.png'), full_page=True)
    for fmt, btn in (('srt', '#expSrt'), ('vtt', '#expVtt')):
        with pop.expect_download() as d: pop.click(btn)
        path = os.path.join(OUT, d.value.suggested_filename); d.value.save_as(path)
        print('saved', os.path.basename(path)); print(open(path, encoding='utf-8').read()[:330]); print('...')
    print('page errors:', errs)
    ctx.close()
