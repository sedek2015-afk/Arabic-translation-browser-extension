/* Controller: picks the main video, owns tracks/units, renders the overlay and
 * answers popup messages. */
(() => {
  const VAT = globalThis.VAT;
  if (VAT.ctrl) return;

  const NATIVE_CSS = [
    [/youtube/, '.ytp-caption-window-container,.caption-window{display:none!important}'],
    [/netflix/, '.player-timedtext{display:none!important}'],
    [/primevideo|amazon\./, '.atvwebplayersdk-captions-overlay{display:none!important}'],
    [/disneyplus/, '.dss-subtitle-renderer-wrapper,.hive-subtitle-renderer-wrapper{display:none!important}'],
    [/max\.com|hbomax/, '[data-testid="CueBoxContainer"]{display:none!important}'],
    [/shahid/, '.shahid-subtitles,.vjs-text-track-display{display:none!important}'],
    [/coursera|udemy|edx|vimeo|ted\.com|dailymotion|twitch/, '.vjs-text-track-display,.vp-captions,[class*="captions-display"]{display:none!important}'],
  ];
  const GENERIC_HIDE = 'video::cue{color:transparent!important;background:transparent!important;text-shadow:none!important}';

  class Controller {
    constructor() {
      this.video = null;
      this.overlay = null;
      this.tracks = new Map();
      this.activeKey = null;
      this.pinnedKey = null;
      this.units = [];
      this.dirty = true;
      this.curIdx = -1;
      this.translator = new VAT.Translator(this);
      this.live = null; // {tr, orig, until}
      this.lastPump = 0;
      this.lastBadge = '';
      this.styleEl = null;
    }

    async init() {
      await VAT.loadSettings();
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== 'local' || !ch.settings) return;
        const prev = VAT.settings;
        VAT.loadSettings().then((s) => {
          const sig = (x) => [x.engine, x.llm.provider, VATShared.llmModel(x), x.dialect, x.glossary, x.customPrompt, x.sourceLang, x.phase >= 3].join('|');
          if (sig(prev) !== sig(s)) { this.translator.reset(); this.translator.builtinFailed = false; }
          if (prev.phase !== s.phase) this.dirty = true;
          if (this.overlay) { this.overlay.last = ''; this.overlay.layout(); }
          this.applyNativeHide();
          this.badge(true);
        });
      });
      window.addEventListener('message', (e) => this.onPageMessage(e));
      window.postMessage({ __vat: 'replay' }, '*');
      document.addEventListener('play', (e) => { if (e.target instanceof HTMLVideoElement) this.pickVideo(e.target); }, true);
      document.addEventListener('fullscreenchange', () => this.overlay && this.overlay.layout());
      setInterval(() => this.pickVideo(), 1500);
      this.pickVideo();
      this.loop();
    }

    /* ---------- sources ---------- */
    onPageMessage(e) {
      if (e.source !== window || !e.data || e.data.__vat !== 'subs') return;
      const { url, text } = e.data;
      if (VAT.youtube && VAT.youtube.accept(url, text)) return;
      if (VAT.settings.phase >= 2 && VAT.generic) VAT.generic.accept(url, text);
    }

    addCues(key, cues, meta = {}) {
      if (!cues || !cues.length) return;
      let tr = this.tracks.get(key);
      const isNew = !tr;
      if (isNew) { tr = new VAT.Track(key, meta); this.tracks.set(key, tr); }
      const n = tr.add(cues);
      if (!n) return;
      // newest track wins unless the user pinned one from the popup
      if (!this.pinnedKey && (isNew || !this.activeKey)) this.setActive(key, false);
      if (key === this.activeKey) this.dirty = true;
      this.badge();
    }

    resetTracks(prefix) {
      for (const k of [...this.tracks.keys()]) if (!prefix || k.startsWith(prefix)) this.tracks.delete(k);
      if (this.activeKey && !this.tracks.has(this.activeKey)) { this.activeKey = null; this.pinnedKey = null; }
      if (!this.activeKey && this.tracks.size) this.activeKey = [...this.tracks.keys()].pop();
      this.dirty = true; this.curIdx = -1;
      this.overlay && this.overlay.hide();
      this.applyNativeHide();
      this.badge(true);
    }

    setActive(key, pin) {
      if (!this.tracks.has(key)) return;
      this.activeKey = key; if (pin) this.pinnedKey = key;
      this.dirty = true; this.curIdx = -1;
      this.applyNativeHide();
      const t = this.tracks.get(key);
      this.notify(`مصدر الترجمة: ${t.label} (${t.cues.length} سطر)${t.isArabic ? ' — عربي أصلاً' : ''}`);
    }

    get activeTrack() { return this.activeKey ? this.tracks.get(this.activeKey) : null; }

    /* ---------- video ---------- */
    allVideos() {
      const out = [...document.querySelectorAll('video')];
      if (!out.length && document.body) {
        const walk = (root, depth) => {
          if (depth > 4) return;
          root.querySelectorAll('*').forEach((el) => {
            if (el.shadowRoot) { el.shadowRoot.querySelectorAll('video').forEach((v) => out.push(v)); walk(el.shadowRoot, depth + 1); }
          });
        };
        walk(document, 0);
      }
      return out;
    }

    pickVideo(prefer) {
      let best = prefer && prefer.isConnected ? prefer : null;
      if (!best) {
        let bestScore = 0;
        for (const v of this.allVideos()) {
          const r = v.getBoundingClientRect();
          if (r.width < 160 || r.height < 90) continue;
          const sc = r.width * r.height * (v.paused ? 1 : 3) * (v.readyState > 0 ? 1.5 : 1);
          if (sc > bestScore) { bestScore = sc; best = v; }
        }
      }
      if (best && best !== this.video) {
        this.video = best;
        if (this.overlay) this.overlay.destroy();
        this.overlay = new VAT.Overlay(best);
        this.overlay.layout();
        VAT.generic && VAT.settings.phase >= 2 && VAT.generic.watchVideo(best);
        VAT.tts && VAT.tts.attach(best);
      } else if (this.video && !this.video.isConnected) {
        this.overlay && this.overlay.destroy();
        this.video = null; this.overlay = null;
      }
      if (this.video && VAT.generic && VAT.settings.phase >= 2) VAT.generic.scanTextTracks(this.video);
    }

    applyNativeHide() {
      const s = VAT.settings;
      const on = s.enabled && s.display.hideNative && !!this.activeTrack;
      let css = '';
      if (on) {
        css = GENERIC_HIDE;
        for (const [rx, c] of NATIVE_CSS) if (rx.test(location.hostname)) css += c;
      }
      if (!this.styleEl) { this.styleEl = document.createElement('style'); this.styleEl.setAttribute('data-vat', ''); }
      this.styleEl.textContent = css;
      if (css && !this.styleEl.isConnected) (document.head || document.documentElement).appendChild(this.styleEl);
    }

    /* ---------- render loop ---------- */
    rebuild() {
      const t = this.activeTrack;
      this.units = t ? VAT.buildUnits(t.cues, t.meta.noGroup ? 1 : VAT.settings.phase) : [];
      if (t && t.isArabic) this.units.forEach((u) => this.translator.memory.set(u.text, u.text));
      this.dirty = false; this.curIdx = -1;
    }

    onTranslated() { this.curIdx = -2; this.badge(); }

    notify(text, error = false) {
      if (this.overlay) this.overlay.status(text, { error, ms: error ? 6000 : 3500 });
      VAT.log(text);
    }

    loop() {
      let lastLayout = 0;
      const frame = (now) => {
        try { this.tick(now, now - lastLayout > 120 && (lastLayout = now)); } catch (e) { VAT.log(e); }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      // keep translating even when the tab is hidden (rAF pauses)
      setInterval(() => { if (document.hidden) this.pumpTranslations(true); }, 1000);
    }

    pumpTranslations(force) {
      const now = Date.now();
      if (!force && now - this.lastPump < 400) return;
      this.lastPump = now;
      if (!this.units.length || !VAT.settings.enabled) return;
      const t = this.video ? this.video.currentTime : 0;
      this.translator.pump(this.units, t);
    }

    tick(now, doLayout) {
      const s = VAT.settings;
      const ov = this.overlay;
      if (!ov || !this.video) return;
      if (doLayout) ov.layout();
      if (!s.enabled) { ov.hide(); return; }
      if (this.dirty) this.rebuild();

      if (this.live && Date.now() < this.live.until) {
        ov.show(this.live.tr, this.live.orig, { live: true, pending: !this.live.tr });
        return;
      }

      if (VAT.youtube && VAT.youtube.adShowing()) {
        if (!this._adNoted) { this._adNoted = true; ov.status('⏸️ إعلان — ستبدأ الترجمة العربية بعد انتهاء الإعلان', { ms: 5000 }); }
        ov.hide(); return;
      }
      this._adNoted = false;

      const t = this.video.currentTime;
      const idx = VAT.findUnit(this.units, t);
      this.pumpTranslations();
      if (idx < 0) { ov.hide(); this.curIdx = -1; return; }
      const u = this.units[idx];
      const tr = this.translator.get(u.text);
      if (!tr && !s.display.showPending) { ov.hide(); return; }
      ov.show(tr || u.text, u.text, { pending: !tr });
      if (idx !== this.curIdx && tr) {
        this.curIdx = idx;
        if (s.phase >= 5 && VAT.tts) VAT.tts.onUnit(u, tr, this.units[idx + 1]);
      }
    }

    badge(force) {
      const t = this.activeTrack;
      const done = this.units.filter((u) => this.translator.memory.has(u.text)).length;
      const sig = `${!!t}|${done}|${VAT.settings.enabled}`;
      if (!force && sig === this.lastBadge) return;
      this.lastBadge = sig;
      clearTimeout(this._badgeT);
      this._badgeT = setTimeout(() => VAT.send({ type: 'status', active: !!t && VAT.settings.enabled, count: done }), 300);
    }

    status() {
      const t = this.activeTrack;
      return {
        hasVideo: !!this.video,
        frame: location.href,
        tracks: [...this.tracks.values()].map((x) => ({ key: x.key, label: x.label, count: x.cues.length, isArabic: x.isArabic })),
        activeKey: this.activeKey,
        units: this.units.length,
        translated: this.units.filter((u) => this.translator.memory.has(u.text)).length,
        lastError: this.translator.lastError,
        live: !!(this.live && Date.now() < this.live.until + 30000),
        ytTracks: VAT.youtube ? VAT.youtube.tracks : null,
        ytChosen: VAT.youtube && VAT.youtube.chosen ? VAT.youtube.chosen.languageCode + '|' + VAT.youtube.chosen.kind : '',
        ytAd: !!(VAT.youtube && VAT.youtube.adShowing()),
        trackLabel: t ? t.label : '',
      };
    }
  }

  VAT.ctrl = new Controller();

  /* ---------- popup / background messages ---------- */
  const H = (VAT.handlers = VAT.handlers || {});
  H['vat:status'] = () => VAT.ctrl.status();
  H['vat:setTrack'] = (m) => { VAT.ctrl.setActive(m.key, true); return VAT.ctrl.status(); };
  H['vat:ytTrack'] = (m) => {
    const t = VAT.youtube && VAT.youtube.tracks.find((x) => x.languageCode === m.languageCode && x.kind === (m.kind || ''));
    if (t) { VAT.ctrl.pinnedKey = null; VAT.youtube.enable(t); }
    return {};
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const h = msg && H[msg.type];
    if (!h) return false;
    // only frames that actually have a video (or live/tracks) answer popup queries
    if (msg.type.startsWith('vat:') && msg.type !== 'vat:live' && !VAT.ctrl.video && !VAT.ctrl.tracks.size) return false;
    if (msg.type === 'vat:export' && !VAT.ctrl.tracks.size) return false;
    Promise.resolve().then(() => h(msg, sender))
      .then((r) => sendResponse({ ok: true, ...(r || {}) }), (e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  });

  VAT.ctrl.init();
})();
