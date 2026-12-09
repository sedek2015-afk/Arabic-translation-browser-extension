/* Phase 4 (content side): shows live transcription results and records them as a
 * timed track (so they can be re-watched and exported). */
(() => {
  const VAT = globalThis.VAT;
  const H = (VAT.handlers = VAT.handlers || {});
  let chunkSec = 6;

  H['vat:live'] = (m) => {
    const c = VAT.ctrl;
    if (!c.video) return {};
    if (m.state === 'start') {
      chunkSec = m.chunkSeconds || 6;
      c.live = { tr: '', orig: '🎙️ يستمع…', until: Date.now() + (chunkSec + 8) * 1000 };
      c.notify('🎙️ بدأ التفريغ الصوتي — تظهر الترجمة بعد ثوانٍ');
    } else if (m.state === 'stop') {
      c.live = null; c.notify('⏹️ توقف التفريغ الصوتي');
    } else if (m.error) {
      c.notify('خطأ في التفريغ الصوتي: ' + m.error, true);
    } else if (m.original) {
      const dur = (m.chunkMs || chunkSec * 1000) / 1000;
      c.live = { tr: m.translated, orig: m.original, until: Date.now() + dur * 1000 + 1200 };
      const end = Math.max(0.5, c.video.currentTime - (m.lagMs || 0) / 1000);
      c.translator.memory.set(m.original, m.translated);
      c.addCues('live', [{ start: Math.max(0, end - dur), end, text: m.original }], { label: '🎙️ التفريغ الصوتي', noGroup: true });
      if (VAT.settings.phase >= 5 && VAT.tts) VAT.tts.speakLive(m.translated);
    }
    return {};
  };
})();
