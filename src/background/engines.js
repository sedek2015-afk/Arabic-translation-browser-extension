/* Translation engines. Every engine maps string[] -> string[] (Arabic). */
import { llmTranslate } from './llm.js';

function chunk(arr, maxItems, maxChars) {
  const out = []; let cur = []; let len = 0;
  for (const t of arr) {
    if (cur.length && (cur.length >= maxItems || len + t.length > maxChars)) { out.push(cur); cur = []; len = 0; }
    cur.push(t); len += t.length + 1;
  }
  if (cur.length) out.push(cur);
  return out;
}

async function pmap(items, fn, limit = 4) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

async function jsonFetch(url, opts, label) {
  const r = await fetch(url, opts);
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`${label} ${r.status}: ${t.slice(0, 200)}`);
  }
  return r.json();
}

/* ---------- Google (free web endpoint) ---------- */
async function googleOne(text, sl) {
  const j = await jsonFetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=ar&dt=t`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'q=' + encodeURIComponent(text),
  }, 'Google');
  return (j[0] || []).map((x) => x[0] || '').join('');
}
async function googleFree(texts, s) {
  const sl = !s.sourceLang || s.sourceLang === 'auto' ? 'auto' : s.sourceLang;
  const out = [];
  for (const c of chunk(texts, 60, 4000)) {
    const tr = await googleOne(c.join('\n'), sl);
    const parts = tr.split('\n');
    if (parts.length === c.length) out.push(...parts.map((x) => x.trim()));
    else out.push(...(await pmap(c, (t) => googleOne(t, sl))).map((x) => x.trim()));
  }
  return out;
}

/* ---------- Microsoft ---------- */
let msTok = { t: null, exp: 0 };
async function msEdgeToken() {
  if (msTok.t && Date.now() < msTok.exp) return msTok.t;
  const r = await fetch('https://edge.microsoft.com/translate/auth');
  if (!r.ok) throw new Error('Microsoft auth ' + r.status);
  msTok = { t: await r.text(), exp: Date.now() + 8 * 60 * 1000 };
  return msTok.t;
}
async function msCall(base, headers, texts, s) {
  const from = s.sourceLang && s.sourceLang !== 'auto' ? `&from=${s.sourceLang}` : '';
  const out = [];
  for (const c of chunk(texts, 100, 9000)) {
    const j = await jsonFetch(`${base}/translate?api-version=3.0&to=ar${from}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(c.map((Text) => ({ Text }))),
    }, 'Microsoft');
    out.push(...j.map((x) => x.translations?.[0]?.text || ''));
  }
  return out;
}
async function msFree(texts, s) {
  const tok = await msEdgeToken();
  return msCall('https://api-edge.cognitive.microsofttranslator.com', { Authorization: 'Bearer ' + tok }, texts, s);
}
async function msAzure(texts, s) {
  const key = s.keys.microsoft; if (!key) throw new Error('أدخل مفتاح Azure Translator في الإعدادات');
  const h = { 'Ocp-Apim-Subscription-Key': key };
  if (s.microsoftRegion) h['Ocp-Apim-Subscription-Region'] = s.microsoftRegion;
  return msCall('https://api.cognitive.microsofttranslator.com', h, texts, s);
}

/* ---------- DeepL ---------- */
async function deepl(texts, s) {
  const key = s.keys.deepl; if (!key) throw new Error('أدخل مفتاح DeepL في الإعدادات');
  const host = key.trim().endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const out = [];
  for (const c of chunk(texts, 50, 25000)) {
    const body = { text: c, target_lang: 'AR' };
    if (s.sourceLang && s.sourceLang !== 'auto') body.source_lang = s.sourceLang.toUpperCase();
    const j = await jsonFetch(`${host}/v2/translate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'DeepL-Auth-Key ' + key.trim() },
      body: JSON.stringify(body),
    }, 'DeepL');
    out.push(...j.translations.map((t) => t.text));
  }
  return out;
}

/* ---------- Google Cloud ---------- */
async function googleCloud(texts, s) {
  const key = s.keys.googleCloud; if (!key) throw new Error('أدخل مفتاح Google Cloud في الإعدادات');
  const out = [];
  for (const c of chunk(texts, 120, 25000)) {
    const body = { q: c, target: 'ar', format: 'text' };
    if (s.sourceLang && s.sourceLang !== 'auto') body.source = s.sourceLang;
    const j = await jsonFetch(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }, 'Google Cloud');
    out.push(...j.data.translations.map((t) => t.translatedText));
  }
  return out;
}

/* ---------- LLM (batched, limited concurrency) ---------- */
async function llm(texts, s, opts) {
  const size = Math.max(1, Math.min(80, +s.llm.batchSize || 25));
  const batches = chunk(texts, size, 6000);
  const res = await pmap(batches, (b, i) => llmTranslate(b, s, { ...opts, context: i === 0 ? opts.context : null }), 2);
  return res.flat();
}

export const ENGINE_FNS = {
  'google-free': googleFree,
  'microsoft-free': msFree,
  microsoft: msAzure,
  deepl,
  'google-cloud': googleCloud,
  llm,
  'chrome-builtin': googleFree, // the built-in translator runs in the page; this is its fallback
};

/* Phase 3 glossary for non-LLM engines: pre-substitute source terms with their
 * Arabic equivalent (MT engines keep Arabic words untouched). LLMs get the glossary
 * in the prompt instead (llm.js). */
function applyGlossary(texts, s) {
  const pairs = (s.glossary || '').split('\n').map((l) => l.split('=')).filter((p) => p.length === 2)
    .map(([a, b]) => [a.trim(), b.trim()]).filter(([a, b]) => a && b)
    .sort((x, y) => y[0].length - x[0].length);
  if (!pairs.length) return texts;
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = pairs.map(([a, b]) => [new RegExp(`(^|[^\\p{L}\\p{N}])${esc(a)}(?=$|[^\\p{L}\\p{N}])`, 'giu'), b]);
  return texts.map((t) => rx.reduce((acc, [r, b]) => acc.replace(r, (m, pre) => pre + b), t));
}

export async function translateBatch(texts, s, opts = {}) {
  const engine = opts.forceEngine || s.engine;
  const fn = ENGINE_FNS[engine] || googleFree;
  const input = (opts.phase || s.phase) >= 3 && engine !== 'llm' ? applyGlossary(texts, s) : texts;
  const out = await fn(input, s, opts);
  return texts.map((t, i) => (out[i] == null ? '' : String(out[i])));
}
