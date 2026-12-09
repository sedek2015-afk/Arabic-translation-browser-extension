/* Isolated-world core: namespace, messaging, subtitle parsers, tracks, units. */
(() => {
  const VAT = (globalThis.VAT = globalThis.VAT || {});
  VAT.debug = false;
  VAT.log = (...a) => { if (VAT.debug) console.log('[VAT]', ...a); };

  VAT.send = (msg) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (r) => {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
        resolve(r || { ok: false, error: 'no response' });
      });
    } catch (e) { resolve({ ok: false, error: String(e) }); }
  });

  VAT.settings = VATShared.DEFAULTS;
  VAT.loadSettings = async () => { VAT.settings = await VATShared.getSettings(); return VAT.settings; };

  /* ---------------- parsers ---------------- */
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
  function clean(t) {
    return String(t)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => {
        if (ENT[e]) return ENT[e];
        if (e[0] === '#') { const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(n) ? String.fromCodePoint(n) : m; }
        return m;
      })
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/\s*\n\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  VAT.clean = clean;

  function ts(s) {
    const p = String(s).trim().replace(',', '.').split(':');
    let sec = 0;
    for (const x of p) sec = sec * 60 + parseFloat(x);
    return sec;
  }

  function parseVTTorSRT(text) {
    const out = [];
    const blocks = text.replace(/\r/g, '').replace(/^﻿/, '').split(/\n\s*\n/);
    for (const b of blocks) {
      const lines = b.split('\n');
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, rest] = lines[i].split('-->');
      const start = ts(a);
      const end = ts(rest.trim().split(/\s+/)[0]);
      const t = clean(lines.slice(i + 1).join('\n'));
      if (t && isFinite(start) && isFinite(end)) out.push({ start, end: Math.max(end, start + 0.3), text: t });
    }
    return out;
  }

  function parseJSON3(text) {
    let j; try { j = JSON.parse(text); } catch { return []; }
    const out = [];
    for (const e of j.events || []) {
      if (!e.segs) continue;
      const t = clean(e.segs.map((s) => s.utf8 || '').join(''));
      if (!t) continue;
      const start = (e.tStartMs || 0) / 1000;
      out.push({ start, end: start + (e.dDurationMs || 2000) / 1000, text: t });
    }
    return out;
  }

  function parseXML(text) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    const root = doc.documentElement;
    if (!root || root.nodeName === 'parsererror') return [];
    const out = [];
    // YouTube srv1 <transcript><text start dur> / srv3 <timedtext><body><p t d>
    if (/transcript|timedtext/i.test(root.nodeName)) {
      for (const n of doc.querySelectorAll('text, p')) {
        let start, dur;
        if (n.hasAttribute('start')) { start = +n.getAttribute('start'); dur = +(n.getAttribute('dur') || 2); }
        else if (n.hasAttribute('t')) { start = +n.getAttribute('t') / 1000; dur = +(n.getAttribute('d') || 2000) / 1000; }
        else continue;
        const t = clean(n.textContent);
        if (t) out.push({ start, end: start + dur, text: t });
      }
      return out;
    }
    // TTML / DFXP
    const attr = (el, name) => el.getAttribute(name) ?? el.getAttribute('ttp:' + name) ??
      el.getAttributeNS('http://www.w3.org/ns/ttml#parameter', name);
    const tickRate = parseFloat(attr(root, 'tickRate')) || 10000000;
    const frameRate = parseFloat(attr(root, 'frameRate')) || 30;
    const tt = (v) => {
      if (!v) return NaN;
      v = v.trim();
      if (/^[\d.]+t$/.test(v)) return parseFloat(v) / tickRate;
      if (/^[\d.]+ms$/.test(v)) return parseFloat(v) / 1000;
      if (/^[\d.]+s$/.test(v)) return parseFloat(v);
      if (/^[\d.]+m$/.test(v)) return parseFloat(v) * 60;
      if (/^[\d.]+h$/.test(v)) return parseFloat(v) * 3600;
      const p = v.split(':');
      if (p.length === 4) return +p[0] * 3600 + +p[1] * 60 + +p[2] + +p[3] / frameRate;
      return ts(v);
    };
    const textOf = (node) => {
      let s = '';
      node.childNodes.forEach((c) => {
        if (c.nodeType === 3) s += c.nodeValue;
        else if (c.nodeType === 1) s += /(^|:)br$/i.test(c.nodeName) ? ' ' : textOf(c);
      });
      return s;
    };
    for (const p of doc.getElementsByTagNameNS('*', 'p')) {
      const start = tt(p.getAttribute('begin'));
      let end = tt(p.getAttribute('end'));
      if (!isFinite(end)) end = start + (tt(p.getAttribute('dur')) || 2);
      const t = clean(textOf(p));
      if (t && isFinite(start)) out.push({ start, end, text: t });
    }
    return out;
  }

  VAT.parseAny = (text) => {
    if (!text) return [];
    const h = text.slice(0, 600).replace(/^﻿/, '').trimStart();
    try {
      if (h[0] === '{') return parseJSON3(text);
      if (h[0] === '<') return parseXML(text);
      return parseVTTorSRT(text);
    } catch (e) { VAT.log('parse error', e); return []; }
  };

  /* ---------------- tracks ---------------- */
  const AR = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g;
  VAT.isArabicText = (s) => {
    const letters = (s.match(/\p{L}/gu) || []).length;
    return letters > 0 && (s.match(AR) || []).length / letters > 0.5;
  };

  class Track {
    constructor(key, meta = {}) {
      this.key = key; this.meta = meta; this.label = meta.label || key;
      this.cues = []; this.updated = 0; this.isArabic = false; this._seen = new Set();
    }
    add(cues) {
      let n = 0;
      for (const c of cues) {
        const k = c.start.toFixed(2) + '|' + c.text;
        if (this._seen.has(k)) continue;
        this._seen.add(k); this.cues.push({ start: c.start, end: c.end, text: c.text }); n++;
      }
      if (n) {
        this.cues.sort((a, b) => a.start - b.start);
        // trim overlaps (rolling ASR captions) so only one line is active at a time
        for (let i = 0; i < this.cues.length - 1; i++) {
          const a = this.cues[i], b = this.cues[i + 1];
          if (a.end > b.start && b.start > a.start + 0.2) a.end = b.start;
        }
        this.updated = Date.now();
        this.isArabic = VAT.isArabicText(this.cues.slice(0, 40).map((c) => c.text).join(' '));
      }
      return n;
    }
  }
  VAT.Track = Track;

  /* units = what gets translated & displayed. Phase < 3: one per cue.
   * Phase >= 3 is provided by smart.js (sentence merging). */
  VAT.buildUnits = (cues, phase) => {
    if (phase >= 3 && VAT.smart) return VAT.smart.group(cues);
    return cues.map((c) => ({ start: c.start, end: c.end, text: c.text }));
  };

  VAT.findUnit = (units, t) => {
    let lo = 0, hi = units.length - 1, idx = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (units[m].start <= t) { idx = m; lo = m + 1; } else hi = m - 1; }
    for (let i = idx; i >= 0 && i > idx - 4; i--) if (units[i].end > t) return i;
    return -1;
  };
})();
