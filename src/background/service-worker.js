/* Background service worker (MV3 module). */
import '../shared/catalog.js';
import { translateBatch } from './engines.js';
import { callLLM } from './llm.js';
import * as cache from './cache.js';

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
