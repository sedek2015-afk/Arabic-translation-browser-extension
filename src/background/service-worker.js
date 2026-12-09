/* Background service worker (MV3 module). */
import '../shared/catalog.js';
import { translateBatch } from './engines.js';
import { callLLM } from './llm.js';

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
handlers.translate = async ({ texts, context, phase, forceEngine }) => {
  const s = await S.getSettings();
  const ph = phase || s.phase;
  const translations = await translateBatch(texts, s, { context, phase: ph, forceEngine });
  return { translations };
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
