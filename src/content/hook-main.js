/* Runs in the PAGE (MAIN world) at document_start.
 * 1) Captures subtitle responses (VTT/SRT/TTML/YouTube timedtext) loaded by the
 *    site's own player via fetch/XHR and forwards them to the isolated content script.
 * 2) Bridges the browser's built-in Translator API when it is not exposed to the
 *    isolated world. */
(() => {
  if (window.__vatHooked) return;
  window.__vatHooked = true;

  const RX_URL = /timedtext|\.vtt(\?|$|#)|\.srt(\?|$|#)|\.ttml|\.dfxp|\.xml(\?|$)|subtitle|caption|\/subs?\/|texttrack/i;
  const RX_CT = /text\/vtt|x-subrip|ttml|dfxp|text\/srt|text\/xml|application\/xml|text\/plain|json/i;
  const RX_SKIP_CT = /video|audio|image|font|mp4|mpegurl|dash|javascript|css|html/i;
  const MAX = 6e6;
  const buf = [];

  function looksLikeSubs(t) {
    if (!t || t.length < 12) return false;
    const h = t.slice(0, 800).replace(/^\uFEFF/, '').trimStart();
    return h.startsWith('WEBVTT') ||
      /<tt[\s>]|<tt:tt[\s>]/i.test(h) ||
      /"wireMagic"\s*:\s*"pb3"|^\{\s*"events"\s*:/.test(h) ||
      /^\d+\s*\r?\n\s*\d{1,2}:\d\d:\d\d[,.]\d{1,3}\s*-->/.test(h) ||
      /<transcript>|<timedtext/i.test(h);
  }
  function emit(url, text) {
    if (!looksLikeSubs(text)) return;
    const item = { url: String(url || location.href), text };
    buf.push(item); if (buf.length > 300) buf.shift();
    window.postMessage({ __vat: 'subs', url: item.url, text }, '*');
  }

  // fetch
  const ofetch = window.fetch;
  if (ofetch) {
    window.fetch = function (input, init) {
      const p = ofetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && (input.url || input.href)) || '';
        p.then((r) => {
          try {
            const ct = r.headers.get('content-type') || '';
            if (RX_SKIP_CT.test(ct) && !RX_URL.test(url)) return;
            if (!(RX_URL.test(url) || RX_CT.test(ct))) return;
            const len = +r.headers.get('content-length') || 0;
            if (len > MAX) return;
            r.clone().text().then((t) => emit(r.url || url, t)).catch(() => {});
          } catch (e) {}
        }, () => {});
      } catch (e) {}
      return p;
    };
  }

  // XHR
  const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__vatUrl = u; return XO.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', function () {
      try {
        const url = this.responseURL || String(this.__vatUrl || '');
        const ct = this.getResponseHeader('content-type') || '';
        const rt = this.responseType;
        if (rt === 'arraybuffer' && this.response && this.response.byteLength < MAX) {
          const head = new TextDecoder().decode(new Uint8Array(this.response, 0, Math.min(400, this.response.byteLength)));
          if (looksLikeSubs(head)) emit(url, new TextDecoder().decode(this.response));
          return;
        }
        if (RX_SKIP_CT.test(ct) && !RX_URL.test(url)) return;
        if (!(RX_URL.test(url) || RX_CT.test(ct))) return;
        let t = null;
        if (rt === '' || rt === 'text') t = this.responseText;
        else if (rt === 'json' && this.response) t = JSON.stringify(this.response);
        else if (rt === 'document' && this.response) t = new XMLSerializer().serializeToString(this.response);
        if (t && t.length < MAX) emit(url, t);
      } catch (e) {}
    });
    return XS.apply(this, arguments);
  };

  // Built-in Translator bridge
  const translators = new Map();
  async function builtinTranslate(texts, src) {
    const T = window.Translator;
    if (!T) throw new Error('Translator API غير متاح في هذا المتصفح');
    let source = src;
    if (!source || source === 'auto') {
      source = 'en';
      if (window.LanguageDetector) {
        try {
          const d = await window.LanguageDetector.create();
          const r = await d.detect(texts.join(' ').slice(0, 1000));
          if (r && r[0] && r[0].detectedLanguage && r[0].detectedLanguage !== 'und') source = r[0].detectedLanguage;
        } catch (e) {}
      }
    }
    if (source === 'ar') return texts;
    let tr = translators.get(source);
    if (!tr) {
      const av = await T.availability({ sourceLanguage: source, targetLanguage: 'ar' });
      if (av === 'unavailable') throw new Error('اللغة غير مدعومة في المترجم المدمج: ' + source);
      tr = await T.create({ sourceLanguage: source, targetLanguage: 'ar' });
      translators.set(source, tr);
    }
    const out = [];
    for (const t of texts) out.push(await tr.translate(t));
    return out;
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data) return;
    const d = e.data;
    if (d.__vat === 'replay') {
      buf.forEach((i) => window.postMessage({ __vat: 'subs', url: i.url, text: i.text }, '*'));
    } else if (d.__vat === 'bt-translate') {
      builtinTranslate(d.texts, d.src).then(
        (out) => window.postMessage({ __vat: 'bt-result', id: d.id, out }, '*'),
        (err) => window.postMessage({ __vat: 'bt-result', id: d.id, error: String(err && err.message || err) }, '*'));
    }
  });
})();
