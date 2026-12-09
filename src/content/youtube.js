/* Phase 1 source: YouTube caption tracks. */
(() => {
  const VAT = globalThis.VAT;
  const isYT = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname);
  if (!isYT) return;

  const yt = (VAT.youtube = { tracks: [], videoId: null, chosen: null });

  function currentVideoId() {
    const u = new URL(location.href);
    return u.searchParams.get('v') ||
      (u.pathname.match(/\/(?:shorts|embed|live)\/([\w-]{6,})/) || [])[1] || yt.videoId;
  }

  function score(t, pref) {
    let s = 0;
    if (t.languageCode === 'ar' && !t.kind) s += 1000; // already Arabic: no translation needed
    if (pref && t.languageCode.startsWith(pref)) s += 300;
    if (t.languageCode.startsWith('en')) s += 100;
    if (!t.kind) s += 50; // manual > auto-generated
    return s;
  }

  function choose(list) {
    const pref = VAT.settings.sourceLang !== 'auto' ? VAT.settings.sourceLang : '';
    return list.slice().sort((a, b) => score(b, pref) - score(a, pref))[0];
  }

  yt.attempts = 0; yt.lastEnable = 0;
  VAT.youtube.adShowing = () => !!document.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting');
  VAT.youtube.request = () => window.postMessage({ __vat: 'yt-request' }, '*');
  VAT.youtube.enable = (t) => {
    if (!t) return;
    yt.chosen = t;
    yt.lastEnable = Date.now(); yt.attempts++;
    window.postMessage({ __vat: 'yt-enable', languageCode: t.languageCode, kind: t.kind, baseUrl: t.baseUrl }, '*');
  };
  const hasCaptionsFor = (vid) => [...VAT.ctrl.tracks.keys()].some((k) => k.startsWith(`yt:${vid}:`));

  /* Watchdog: if captions for the current video haven't arrived (ad, slow player,
   * player reset), enable them again once no ad is playing. */
  setInterval(() => {
    const vid = currentVideoId();
    if (!VAT.ctrl || !VAT.settings.enabled || !yt.tracks.length || yt.videoId !== vid) return;
    if (VAT.youtube.adShowing() || hasCaptionsFor(vid)) return;
    if (Date.now() - yt.lastEnable < 7000 || yt.attempts >= 8) return;
    VAT.youtube.enable(yt.chosen || choose(yt.tracks));
  }, 2000);

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data) return;
    const d = e.data;
    if (d.__vat === 'yt-tracks') {
      if (d.videoId && d.videoId !== currentVideoId()) return;
      const changed = d.videoId !== yt.videoId;
      yt.videoId = d.videoId;
      yt.tracks = d.tracks || [];
      if (changed) { yt.chosen = null; yt.attempts = 0; VAT.ctrl && VAT.ctrl.resetTracks('yt'); }
      if (!yt.tracks.length) { VAT.ctrl && VAT.ctrl.notify('لا توجد ترجمات لهذا الفيديو — استخدم المرحلة 4 (التفريغ الصوتي)'); return; }
      if (changed || !yt.chosen) VAT.youtube.enable(choose(yt.tracks));
    }
  });

  /* Captured timedtext response -> track */
  VAT.youtube.accept = (url, text) => {
    if (!/timedtext/.test(url)) return false;
    let u; try { u = new URL(url, location.href); } catch { return true; }
    const v = u.searchParams.get('v');
    const vid = currentVideoId();
    if (v && vid && v !== vid) return true;
    const lang = u.searchParams.get('lang') || '';
    const tlang = u.searchParams.get('tlang') || '';
    const kind = u.searchParams.get('kind') || '';
    const cues = VAT.parseAny(text);
    if (!cues.length) return true;
    const label = `YouTube: ${tlang ? tlang + ' (ترجمة يوتيوب)' : lang}${kind === 'asr' ? ' (تلقائية)' : ''}`;
    VAT.ctrl.addCues(`yt:${v || vid}:${lang}:${kind}:${tlang}`, cues, { label, source: 'youtube' });
    return true;
  };

  document.addEventListener('yt-navigate-finish', () => {
    yt.chosen = null; yt.attempts = 0;
    VAT.ctrl && VAT.ctrl.resetTracks('yt');
    setTimeout(VAT.youtube.request, 900);
  });
  setTimeout(VAT.youtube.request, 1200);
  setInterval(() => { if (!yt.tracks.length || yt.videoId !== currentVideoId()) VAT.youtube.request(); }, 4000);
})();
