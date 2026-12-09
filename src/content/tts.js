/* Phase 5: Arabic voice dubbing. Speaks each translated line, speeds up speech to
 * fit the line's duration and lowers (ducks) the original video volume meanwhile.
 * Providers: browser voices (Edge has natural Arabic voices) or OpenAI TTS. */
(() => {
  const VAT = globalThis.VAT;
  let video = null, savedVol = null, audioEl = null, speaking = 0;
  const audioCache = new Map(); // text -> Promise<dataURL>

  const cfg = () => VAT.settings.tts;
  const on = () => VAT.settings.phase >= 5 && cfg().enabled && VAT.settings.enabled;

  function duck() {
    if (!video) return;
    if (savedVol == null) savedVol = video.volume;
    video.volume = Math.max(0, Math.min(1, savedVol * (+cfg().duck)));
  }
  function unduck() {
    if (video && savedVol != null) video.volume = savedVol;
    savedVol = null;
  }
  function stopAll() {
    speaking++;
    try { speechSynthesis.cancel(); } catch (e) {}
    if (audioEl) { audioEl.pause(); audioEl = null; }
    unduck();
  }

  function bestVoice() {
    const vs = speechSynthesis.getVoices();
    const chosen = cfg().voice && vs.find((v) => v.name === cfg().voice);
    if (chosen) return chosen;
    const ar = vs.filter((v) => /^ar/i.test(v.lang));
    return ar.find((v) => /natural|online|neural/i.test(v.name)) || ar.find((v) => /google/i.test(v.name)) || ar[0] || null;
  }

  function fitRate(text, maxSec) {
    const base = +cfg().rate || 1;
    const est = text.length / 14 / base; // ~14 Arabic chars/second at rate 1
    if (!maxSec || est <= maxSec) return base;
    return Math.min(2, base * (est / maxSec));
  }

  function fetchAudio(text) {
    if (!audioCache.has(text)) {
      audioCache.set(text, VAT.send({ type: 'tts', text }).then((r) => {
        if (!r || !r.ok) throw new Error((r && r.error) || 'TTS failed');
        return r.audio;
      }));
      if (audioCache.size > 60) audioCache.delete(audioCache.keys().next().value);
    }
    return audioCache.get(text);
  }

  async function speak(text, maxSec) {
    if (!on() || !text) return;
    stopAll();
    const my = ++speaking;
    const rate = fitRate(text, maxSec);
    duck();
    const done = () => { if (my === speaking) unduck(); };
    if (cfg().provider === 'openai') {
      try {
        const url = await fetchAudio(text);
        if (my !== speaking) return;
        audioEl = new Audio(url);
        audioEl.playbackRate = rate;
        audioEl.onended = done; audioEl.onerror = done;
        await audioEl.play();
      } catch (e) { done(); VAT.ctrl.notify('خطأ في الدبلجة: ' + e.message, true); }
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ar-SA';
    const v = bestVoice(); if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = rate;
    u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
  }

  VAT.tts = {
    attach(v) {
      video = v; savedVol = null;
      v.addEventListener('pause', stopAll);
      v.addEventListener('seeking', stopAll);
    },
    onUnit(unit, tr, next) {
      if (!on() || !video || video.paused) return;
      speak(tr, Math.max(1, unit.end - unit.start));
      if (cfg().provider === 'openai' && next) {
        const ntr = VAT.ctrl.translator.get(next.text);
        if (ntr) fetchAudio(ntr).catch(() => {});
      }
    },
    speakLive(tr) { if (on()) speak(tr, (VAT.settings.stt.chunkSeconds || 6) + 1); },
    stop: stopAll,
  };

  chrome.storage.onChanged.addListener((ch) => {
    if (ch.settings && !(ch.settings.newValue && ch.settings.newValue.tts && ch.settings.newValue.tts.enabled)) stopAll();
  });
})();
