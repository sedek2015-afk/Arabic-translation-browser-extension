/* Phase 3: merge subtitle fragments into full sentences before translation.
 * A sentence split over several cues ("Today we are going to talk about" /
 * "how seismic waves travel...") is translated as one unit, which matters a lot
 * for Arabic word order. The merged unit is displayed over the whole span. */
(() => {
  const VAT = globalThis.VAT;
  const END = /[.!?؟。！？…]["'”’)\]»]*\s*$/;
  const MAX_CUES = 4, MAX_CHARS = 230, MAX_SPAN = 10, MAX_GAP = 1.2;

  function shouldJoin(cur, c) {
    if (END.test(cur.text) && !/\.\.\.$/.test(cur.text)) return false;
    if (c.start - cur.end > MAX_GAP) return false;
    if (cur.n >= MAX_CUES) return false;
    if (cur.text.length + c.text.length > MAX_CHARS) return false;
    if (c.end - cur.start > MAX_SPAN) return false;
    if (/^[-–—♪]/.test(c.text)) return false; // new speaker / music
    return true;
  }

  VAT.smart = {
    group(cues) {
      const units = [];
      let cur = null;
      for (const c of cues) {
        if (cur && shouldJoin(cur, c)) {
          cur.text += ' ' + c.text;
          cur.end = Math.max(cur.end, c.end);
          cur.n++;
        } else {
          if (cur) units.push(cur);
          cur = { start: c.start, end: c.end, text: c.text, n: 1 };
        }
      }
      if (cur) units.push(cur);
      return units;
    },
  };
})();
