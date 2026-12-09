/* Background service worker (MV3 module). */
import '../shared/catalog.js';
import { translateBatch } from './engines.js';
import { callLLM } from './llm.js';
import * as cache from './cache.js';
import { transcribe } from './stt.js';

const S = globalThis.VATShared;
const handlers = {};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = msg && !msg.target && handlers[msg.type];
  if (!h) return false;
  Promise.resolve()
    .then(() => h(msg, sender))
    .then((r) => sendResponse({ ok: true, ...(r || {}) }))
    .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});

/* ---- translation ---- */
function cacheSig(s, ph, engine) {
  const parts = [engine, s.sourceLang];
  if (engine === 'llm') {
    parts.push(s.llm.provider, S.llmModel(s), s.dialect);
    if (ph >= 3) parts.push('p3', cache.hash((s.glossary || '') + '|' + (s.customPrompt || '')));
  }
  return parts.join('|');
}

handlers.translate = async ({ texts, context, phase, forceEngine }) => {
  const s = await S.getSettings();
  const ph = phase || s.phase;
  const engine = forceEngine || s.engine;
  if (ph < 2) return { translations: await translateBatch(texts, s, { context, phase: ph, forceEngine }) };

  // Phase 2+: persistent cache
  const sig = cacheSig(s, ph, engine);
  const keys = texts.map((t) => sig + '|' + t);
  let hits = [];
  try { hits = await cache.getMany(keys); } catch { hits = []; }
  const missIdx = texts.map((_, i) => i).filter((i) => typeof hits[i] !== 'string');
  if (missIdx.length) {
    const tr = await translateBatch(missIdx.map((i) => texts[i]), s, { context, phase: ph, forceEngine });
    const entries = [];
    missIdx.forEach((i, k) => { hits[i] = tr[k]; if (tr[k]) entries.push([keys[i], tr[k]]); });
    cache.putMany(entries).catch(() => {});
  }
  return { translations: texts.map((t, i) => hits[i] || ''), cached: texts.length - missIdx.length };
};

handlers.cacheInfo = async () => ({ count: await cache.count() });
handlers.cacheClear = async () => { await cache.clear(); return { count: 0 }; };

/* fetch a subtitle file the page could not load (CORS) */
handlers.fetchText = async ({ url }) => {
  if (!/^https?:/i.test(url)) throw new Error('bad url');
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const text = await r.text();
  return { text: text.length > 8e6 ? '' : text };
};

handlers.testEngine = async ({ text }) => {
  const s = await S.getSettings();
  const t0 = Date.now();
  const [tr] = await translateBatch([text || 'Hello, this is a quick translation test.'], s, { phase: s.phase });
  return { translation: tr, ms: Date.now() - t0 };
};

handlers.testLLM = async () => {
  const s = await S.getSettings();
  const raw = await callLLM(s, 'Reply with JSON {"t":["..."]} translating to Arabic.', '["Good morning"]');
  return { raw: String(raw).slice(0, 300) };
};

/* ---- badge ---- */
handlers.status = async ({ active, count }, sender) => {
  const tabId = sender.tab && sender.tab.id;
  if (tabId == null) return {};
  await chrome.action.setBadgeBackgroundColor({ tabId, color: active ? '#0f9d58' : '#777' });
  await chrome.action.setBadgeText({ tabId, text: active ? (count > 999 ? '999+' : String(count || 'ع')) : '' });
  return {};
};

/* ---- phase 4: live transcription of tab audio ---- */
const OFFSCREEN = 'src/offscreen/offscreen.html';
let stt = { active: false, tabId: null, prompt: '', ctx: [], seq: 0, next: 1, results: new Map() };

async function hasOffscreen() {
  if (chrome.offscreen.hasDocument) return chrome.offscreen.hasDocument();
  const ctxs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  return ctxs.length > 0;
}
async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  await chrome.offscreen.createDocument({ url: OFFSCREEN, reasons: ['USER_MEDIA'],
    justification: 'Capture tab audio for live speech-to-text translation' });
}
const toOffscreen = (msg) => chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
const toTab = (tabId, msg) => chrome.tabs.sendMessage(tabId, msg).catch(() => {});

handlers['stt:start'] = async ({ tabId, streamId }) => {
  const s = await S.getSettings();
  if (s.phase < 4) throw new Error('اختر المرحلة 4 أو 5 أولًا');
  const P = S.STT_PROVIDERS[s.stt.provider];
  if (s.stt.provider !== 'custom' && !s.keys[P.keyName]) throw new Error(`أضف مفتاح ${P.name} في الإعدادات لاستخدام التفريغ الصوتي`);
  if (stt.active) await handlers['stt:stop']();
  await ensureOffscreen();
  stt = { active: true, tabId, prompt: '', ctx: [], seq: 0, next: 1, results: new Map() };
  let r;
  for (let i = 0; i < 5; i++) { // the document may need a moment to register its listener
    r = await toOffscreen({ type: 'start', streamId, chunkSeconds: s.stt.chunkSeconds, vad: s.stt.vad }).catch((e) => ({ ok: false, error: e.message }));
    if (r && r.ok) break;
    await new Promise((res) => setTimeout(res, 150));
  }
  if (!r || !r.ok) { stt.active = false; throw new Error((r && r.error) || 'تعذر التقاط الصوت'); }
  toTab(tabId, { type: 'vat:live', state: 'start', chunkSeconds: s.stt.chunkSeconds });
  return {};
};

handlers['stt:stop'] = async () => {
  const tabId = stt.tabId;
  stt.active = false;
  try { await toOffscreen({ type: 'stop' }); } catch {}
  try { if (await hasOffscreen()) await chrome.offscreen.closeDocument(); } catch {}
  if (tabId != null) toTab(tabId, { type: 'vat:live', state: 'stop' });
  return {};
};

handlers['stt:state'] = async () => ({ active: stt.active, tabId: stt.tabId });
handlers['stt:ended'] = async () => handlers['stt:stop']();

async function processChunk(session, { audio, mime, startedAt, endedAt }) {
  const s = await S.getSettings();
  const original = await transcribe(audio, mime, s, session.prompt);
  if (!original) return null;
  session.prompt = (session.prompt + ' ' + original).slice(-300);
  const [translated] = await translateBatch([original], s, { phase: s.phase, context: session.ctx.slice(-3) });
  session.ctx.push({ src: original, tr: translated });
  return { original, translated, chunkMs: endedAt - startedAt, endedAt };
}

handlers['stt:chunk'] = async (m) => {
  if (!stt.active) return {};
  const session = stt;
  const id = ++session.seq;
  session.results.set(id, processChunk(session, m).catch((e) => ({ error: e.message })));
  // deliver results in order
  while (session.results.has(session.next)) {
    const r = await session.results.get(session.next);
    session.results.delete(session.next); session.next++;
    if (!r || session !== stt || !stt.active) continue;
    if (r.error) toTab(session.tabId, { type: 'vat:live', error: r.error });
    else toTab(session.tabId, { type: 'vat:live', ...r, lagMs: Date.now() - r.endedAt });
  }
  return {};
};

chrome.tabs.onRemoved.addListener((tabId) => { if (stt.active && tabId === stt.tabId) handlers['stt:stop'](); });

/* ---- phase 5: OpenAI text-to-speech (browser voices are handled in the page) ---- */
handlers.tts = async ({ text }) => {
  const s = await S.getSettings();
  const key = s.keys.openai;
  if (!key) throw new Error('أضف مفتاح OpenAI في الإعدادات لاستخدام أصوات OpenAI');
  const model = s.tts.openaiModel || 'gpt-4o-mini-tts';
  const body = { model, voice: s.tts.openaiVoice || 'alloy', input: String(text).slice(0, 4000), response_format: 'mp3' };
  if (/gpt-4o/.test(model)) body.instructions = 'Speak natural, clear Arabic in the tone of a professional dubbing artist.';
  const r = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`OpenAI TTS ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { audio: 'data:audio/mpeg;base64,' + btoa(bin) };
};
