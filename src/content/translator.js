/* Translation scheduler: translates the units around the playhead first, then
 * (for free engines) the rest of the file in the background. */
(() => {
  const VAT = globalThis.VAT;

  /* ---- built-in browser Translator (Chrome 138+) ---- */
  let btSeq = 0;
  const btWait = new Map();
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__vat !== 'bt-result') return;
    const w = btWait.get(e.data.id); if (!w) return;
    btWait.delete(e.data.id);
    e.data.error ? w.reject(new Error(e.data.error)) : w.resolve(e.data.out);
  });
  const isolatedTranslators = new Map();
  VAT.builtinTranslate = async (texts) => {
    const src = VAT.settings.sourceLang;
    if (globalThis.Translator && src && src !== 'auto') {
      let t = isolatedTranslators.get(src);
      if (!t) { t = await globalThis.Translator.create({ sourceLanguage: src, targetLanguage: 'ar' }); isolatedTranslators.set(src, t); }
      const out = []; for (const x of texts) out.push(await t.translate(x)); return out;
    }
    // bridge to the page world (hook-main.js)
    return new Promise((resolve, reject) => {
      const id = ++btSeq;
      btWait.set(id, { resolve, reject });
      window.postMessage({ __vat: 'bt-translate', id, texts, src }, '*');
      setTimeout(() => { if (btWait.has(id)) { btWait.delete(id); reject(new Error('Translator timeout')); } }, 60000);
    });
  };

  class Translator {
    constructor(ctrl) {
      this.ctrl = ctrl;
      this.memory = new Map(); // source text -> Arabic
      this.pending = new Set();
      this.inflight = 0;
      this.failures = 0;
      this.pauseUntil = 0;
      this.lastError = '';
      this.builtinFailed = false;
    }
    reset() { this.memory.clear(); this.pending.clear(); this.failures = 0; this.pauseUntil = 0; this.lastError = ''; this.fallback = null; }
    get(text) { return this.memory.get(text); }

    async request(texts, context) {
      const s = VAT.settings;
      if (s.engine === 'chrome-builtin' && !this.builtinFailed) {
        try { return { ok: true, translations: await VAT.builtinTranslate(texts) }; }
        catch (e) {
          this.builtinFailed = true;
          this.ctrl.notify('المترجم المدمج غير متاح (' + e.message + ') — سيتم استخدام Google', true);
        }
      }
      if (this.fallback) return VAT.send({ type: 'translate', texts, context, phase: s.phase, forceEngine: 'google-free' });
      const r = await VAT.send({ type: 'translate', texts, context, phase: s.phase,
        forceEngine: s.engine === 'chrome-builtin' ? 'google-free' : undefined });
      // A paid engine / LLM failed for a non-transient reason (bad key, unknown model,
      // no credit...): keep subtitles flowing with Google and tell the user why.
      if (r && !r.ok && s.engine !== 'google-free' && /\b(400|401|402|403|404)\b|مفتاح|key|model|اختر|أدخل/i.test(r.error || '')) {
        this.fallback = r.error;
        this.ctrl.notify('⚠️ ' + r.error + ' — تم التحويل مؤقتًا إلى Google المجاني', true);
        return VAT.send({ type: 'translate', texts, context, phase: s.phase, forceEngine: 'google-free' });
      }
      return r;
    }

    /* pick the next batch to translate */
    pickBatch(units, t, all) {
      const s = VAT.settings;
      const isLLM = s.engine === 'llm';
      const size = isLLM ? Math.max(1, +s.llm.batchSize || 25) : 60;
      const need = (u) => !this.memory.has(u.text) && !this.pending.has(u.text);
      let cand = units.filter((u) => need(u) && u.end >= t - 1 && u.start <= t + 180);
      if (!cand.length && (all || !isLLM)) {
        cand = units.filter(need).sort((a, b) => Math.abs(a.start - t) - Math.abs(b.start - t));
      } else cand.sort((a, b) => a.start - b.start);
      const seen = new Set(); const batch = [];
      for (const u of cand) { if (seen.has(u.text)) continue; seen.add(u.text); batch.push(u); if (batch.length >= size) break; }
      return batch;
    }

    contextFor(units, first) {
      if (VAT.settings.phase < 3 || !first) return null;
      const i = units.indexOf(first); if (i <= 0) return null;
      return units.slice(Math.max(0, i - 4), i).map((u) => ({ src: u.text, tr: this.memory.get(u.text) || '' }));
    }

    async pump(units, t, all = false) {
      if (!units.length || this.inflight >= 2 || Date.now() < this.pauseUntil) return false;
      const batch = this.pickBatch(units, t, all);
      if (!batch.length) return false;
      const texts = batch.map((u) => u.text);
      texts.forEach((x) => this.pending.add(x));
      this.inflight++;
      try {
        const r = await this.request(texts, this.contextFor(units, batch[0]));
        if (!r || !r.ok) throw new Error((r && r.error) || 'فشل الترجمة');
        r.translations.forEach((tr, i) => this.memory.set(texts[i], tr || texts[i]));
        this.failures = 0; this.lastError = this.fallback ? this.fallback + ' (تم التحويل إلى Google المجاني)' : '';
        this.ctrl.onTranslated();
      } catch (e) {
        this.failures++;
        this.lastError = e.message;
        this.pauseUntil = Date.now() + Math.min(30000, 1500 * 2 ** this.failures);
        this.ctrl.notify('خطأ في الترجمة: ' + e.message, true);
      } finally {
        texts.forEach((x) => this.pending.delete(x));
        this.inflight--;
      }
      return true;
    }

    /* translate everything (used before export) */
    async translateAll(units, onProgress) {
      const total = new Set(units.map((u) => u.text)).size;
      for (let guard = 0; guard < 10000; guard++) {
        const left = units.filter((u) => !this.memory.has(u.text)).length;
        onProgress && onProgress(total - new Set(units.filter((u) => !this.memory.has(u.text)).map((u) => u.text)).size, total);
        if (!left) return true;
        if (this.failures > 4) throw new Error(this.lastError || 'فشل الترجمة');
        const started = await this.pump(units, 0, true);
        if (!started) await new Promise((r) => setTimeout(r, 300));
      }
      return false;
    }
  }
  VAT.Translator = Translator;
})();
