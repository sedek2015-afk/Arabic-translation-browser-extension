/* Phase 5: export the Arabic subtitles as SRT or WebVTT. */
(() => {
  const VAT = globalThis.VAT;
  const H = (VAT.handlers = VAT.handlers || {});

  const pad = (n, w = 2) => String(n).padStart(w, '0');
  function stamp(sec, sep) {
    const ms = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
    return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
  }

  VAT.buildSubtitleFile = (units, getTr, format, bilingual) => {
    const rows = units.filter((u) => getTr(u.text));
    const text = (u) => (bilingual ? `${getTr(u.text)}\n${u.text}` : getTr(u.text));
    if (format === 'vtt') {
      return 'WEBVTT\nKind: subtitles\nLanguage: ar\n\n' +
        rows.map((u, i) => `${i + 1}\n${stamp(u.start, '.')} --> ${stamp(u.end, '.')}\n${text(u)}\n`).join('\n');
    }
    return rows.map((u, i) => `${i + 1}\n${stamp(u.start, ',')} --> ${stamp(u.end, ',')}\n${text(u)}\n`).join('\n');
  };

  H['vat:export'] = async ({ format = 'srt' }) => {
    const c = VAT.ctrl;
    if (VAT.settings.phase < 5) throw new Error('التصدير متاح في المرحلة 5');
    if (c.dirty) c.rebuild();
    if (!c.units.length) throw new Error('لا توجد ترجمة في هذه الصفحة للتصدير');
    await c.translator.translateAll(c.units, (d, t) => c.overlay && c.overlay.status(`⏳ ترجمة الملف كاملًا: ${d}/${t}`, { ms: 0 }));
    c.overlay && c.overlay.status('✅ تم تجهيز ملف الترجمة');
    const body = VAT.buildSubtitleFile(c.units, (t) => c.translator.get(t), format, VAT.settings.display.bilingual);
    const name = (document.title || 'video').replace(/[\\/:*?"<>|#&'%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'video';
    return { text: body, filename: `${name}.ar.${format}` };
  };
})();
