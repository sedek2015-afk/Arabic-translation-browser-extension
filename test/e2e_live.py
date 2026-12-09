"""Phase 4 e2e: tab audio capture -> offscreen recorder -> mock Whisper -> mock LLM -> overlay.
--allowlisted-extension-id lets tabCapture run without clicking the toolbar button."""
import hashlib, os, sys, time, tempfile, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
from e2e import ROOT, OUT, BASE, CHROME

def ext_id(path):
    h = hashlib.sha256(path.encode()).hexdigest()[:32]
    return ''.join(chr(ord('a') + int(c, 16)) for c in h)

EID = ext_id(ROOT)

def main():
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=CHROME, headless=False,
            args=['--headless=new', f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}',
                  f'--allowlisted-extension-id={EID}', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
            viewport={'width': 1000, 'height': 640})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        assert sw.url.split('/')[2] == EID, (sw.url, EID)
        sw.evaluate('''s => chrome.storage.local.set({settings: s})''', {
            'phase': 4, 'engine': 'llm', 'llm': {'provider': 'custom', 'models': {'custom': 'mock'}, 'baseUrls': {'custom': BASE + '/v1'}},
            'stt': {'provider': 'custom', 'baseUrl': BASE + '/v1', 'chunkSeconds': 3}, 'display': {'bilingual': True}})
        pg = ctx.new_page(); pg.goto(BASE + '/live.html'); pg.wait_for_selector('video')
        pg.evaluate("() => document.querySelector('video').play()")
        time.sleep(1.5)
        tab_id = sw.evaluate("u => chrome.tabs.query({}).then(t => t.find(x => x.url === u).id)", BASE + '/live.html')
        pop = ctx.new_page(); pop.set_viewport_size({'width': 370, 'height': 700})
        pop.goto(f'chrome-extension://{EID}/src/popup/popup.html?tabId={tab_id}'); time.sleep(1)
        pop.click('#liveBtn'); time.sleep(1.2)
        pop.screenshot(path=os.path.join(OUT, 'p4-popup-live.png'), full_page=True)
        print('popup status:', pop.inner_text('#status').replace('\n', ' | '), '| button:', pop.inner_text('#liveBtn'))
        pg.bring_to_front(); time.sleep(8)
        pg.screenshot(path=os.path.join(OUT, 'p4-live.png'))
        pop.bring_to_front(); time.sleep(1.6)
        print('popup status after:', pop.inner_text('#status').replace('\n', ' | '))
        pop.click('#liveBtn'); time.sleep(0.5)
        print('after stop button:', pop.inner_text('#liveBtn'))
        ctx.close()

if __name__ == '__main__':
    main()
