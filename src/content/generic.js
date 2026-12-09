/* Phase 2 sources for ANY site:
 *  - subtitle files captured from the network (VTT / SRT / TTML / DFXP / HLS VTT segments)
 *  - the <video> element's own text tracks (track.cues), incl. <track src> fetched via background */
(() => {
  const VAT = globalThis.VAT;
  const G = (VAT.generic = {});

  function trackKey(url) {
    try {
      const u = new URL(url, location.href);
      // strip query & segment numbers so HLS/DASH subtitle segments merge into one track
      const path = u.pathname.replace(/\d{2,}(?=[^/]*$)/g, '#');
      return 'net:' + u.host + path;
    } catch { return 'net:' + String(url).slice(0, 120); }
  }
  function labelOf(url) {
    try {
      const u = new URL(url, location.href);
      const lang = u.searchParams.get('lang') || u.searchParams.get('language') ||
        (u.pathname.match(/[/_.-]([a-z]{2,3}(?:[-_][A-Za-z]{2,4})?)[/_.-]/) || [])[1] || '';
      const file = decodeURIComponent(u.pathname.split('/').pop() || u.host).slice(0, 40);
      return `ملف ترجمة${lang ? ' (' + lang + ')' : ''}: ${file}`;
    } catch { return 'ملف ترجمة'; }
  }

  G.accept = (url, text) => {
    const cues = VAT.parseAny(text);
    if (!cues.length) return;
    VAT.ctrl.addCues(trackKey(url), cues, { label: labelOf(url), source: 'network' });
  };

  /* ---------- text tracks ---------- */
  const watched = new WeakSet();
  const fetchedSrc = new Set();
  const isSub = (t) => !t.kind || t.kind === 'subtitles' || t.kind === 'captions';

  G.watchVideo = (video) => {
    if (watched.has(video)) return;
    watched.add(video);
    const tt = video.textTracks;
    if (!tt) return;
    const rescan = () => setTimeout(() => G.scanTextTracks(video), 50);
    tt.addEventListener('addtrack', rescan);
    tt.addEventListener('change', rescan);
    video.addEventListener('loadedmetadata', rescan);
  };

  function pickToLoad(list) {
    const pref = VAT.settings.sourceLang !== 'auto' ? VAT.settings.sourceLang : '';
    const score = (t) => (t.mode === 'showing' ? 1000 : 0) + (pref && (t.language || '').startsWith(pref) ? 300 : 0) +
      ((t.language || '').startsWith('en') ? 100 : 0) + (VAT.isArabicText(t.label || '') || t.language === 'ar' ? -50 : 0);
    return list.slice().sort((a, b) => score(b) - score(a))[0];
  }

  G.scanTextTracks = (video) => {
    const tt = video.textTracks;
    if (!tt || !tt.length) return;
    const list = [...tt].filter(isSub);
    if (!list.length) return;
    // make sure at least one track is loading cues
    if (!list.some((t) => t.mode !== 'disabled')) {
      const t = pickToLoad(list);
      if (t) t.mode = 'hidden';
    }
    list.forEach((t, i) => {
      const key = `tt:${i}:${t.language || ''}:${t.label || ''}`;
      if (t.mode !== 'disabled' && t.cues && t.cues.length) {
        const cues = [];
        for (const c of t.cues) {
          const text = VAT.clean(c.text || '');
          if (text) cues.push({ start: c.startTime, end: c.endTime, text });
        }
        VAT.ctrl.addCues(key, cues, { label: `مسار الفيديو: ${t.label || t.language || i + 1}`, source: 'texttrack' });
        if (t.mode === 'showing' && VAT.ctrl.activeKey !== key && !VAT.ctrl.pinnedKey) VAT.ctrl.setActive(key, false);
      }
    });
    // <track src> whose cues didn't load (CORS etc.) -> fetch through background
    video.querySelectorAll('track[src]').forEach((el) => {
      const src = el.src;
      if (!src || fetchedSrc.has(src) || !isSub(el.track || {})) return;
      if (el.track && el.track.cues && el.track.cues.length) return;
      if (el.readyState === 1) return; // still loading
      fetchedSrc.add(src);
      VAT.send({ type: 'fetchText', url: src }).then((r) => {
        if (r && r.ok && r.text) {
          const cues = VAT.parseAny(r.text);
          if (cues.length) VAT.ctrl.addCues('src:' + src, cues, { label: `ملف المسار: ${el.label || el.srclang || src.split('/').pop()}`, source: 'track-src' });
        }
      });
    });
  };
})();
