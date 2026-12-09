/* Speech-to-text providers (phase 4). */
const S = globalThis.VATShared;

// Typical Whisper hallucinations on music/silence
const HALLU = /^(thank you\.?|thanks for watching!?|thank you for watching\.?|you|bye\.?|subtitles by.*|amara\.org.*|\.+|♪+|\[music\]|\(music\)|ترجمة نانسي قنقر|اشتركوا في القناة)$/i;

function b64ToBytes(b64) {
  const bin = atob(b64); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

export async function transcribe(b64, mime, s, prompt) {
  const pid = s.stt.provider;
  const P = S.STT_PROVIDERS[pid] || S.STT_PROVIDERS.groq;
  const key = (s.keys && s.keys[P.keyName]) || '';
  const model = S.sttModel(s);
  const lang = (s.stt.language || '').trim();
  const blob = new Blob([b64ToBytes(b64)], { type: mime });
  if (!key && pid !== 'custom') throw new Error(`أدخل مفتاح ${P.name} في الإعدادات (قسم المفاتيح)`);

  let text = '';
  if (pid === 'deepgram') {
    const q = new URLSearchParams({ model, smart_format: 'true', punctuate: 'true' });
    if (lang) q.set('language', lang); else q.set('detect_language', 'true');
    const r = await fetch(`${P.url}?${q}`, { method: 'POST', headers: { Authorization: 'Token ' + key, 'Content-Type': mime }, body: blob });
    if (!r.ok) throw new Error(`Deepgram ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    text = j.results?.channels?.[0]?.alternatives?.[0]?.transcript || '';
  } else {
    const url = pid === 'custom' ? (s.stt.baseUrl || '').replace(/\/+$/, '') + '/audio/transcriptions' : P.url;
    const fd = new FormData();
    fd.append('file', blob, 'chunk.webm');
    fd.append('model', model);
    fd.append('response_format', 'json');
    fd.append('temperature', '0');
    if (lang) fd.append('language', lang);
    if (prompt) fd.append('prompt', prompt.slice(-220));
    const headers = key ? { Authorization: 'Bearer ' + key } : {};
    const r = await fetch(url, { method: 'POST', headers, body: fd });
    if (!r.ok) throw new Error(`${P.name} ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    text = j.text || '';
  }
  text = text.replace(/\s+/g, ' ').trim();
  return HALLU.test(text) ? '' : text;
}
