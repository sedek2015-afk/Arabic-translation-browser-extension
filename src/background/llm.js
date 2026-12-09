/* LLM translation: OpenAI-compatible, Anthropic and Gemini APIs. */
const S = globalThis.VATShared;

function buildSystem(s, phase) {
  const dialect = S.DIALECTS[s.dialect] || S.DIALECTS.msa;
  const lines = [
    'You are a professional subtitle translator.',
    `Translate every subtitle item into Arabic (${dialect}).`,
    'Rules:',
    '- Return exactly the same number of items, in the same order.',
    '- Natural, concise subtitle style; keep the meaning, tone and register.',
    '- Keep proper names, numbers and brand names; do not add notes or explanations.',
    '- Output ONLY JSON in the form {"t":["...","..."]} with no extra text.',
  ];
  if (phase >= 3) {
    lines.push('- Items may be sentence fragments or ASR text without punctuation; use the provided context for coherence and fix obvious ASR errors silently.');
    const gl = (s.glossary || '').split('\n').map((l) => l.trim()).filter((l) => l && l.includes('='));
    if (gl.length) {
      lines.push('Mandatory glossary (source = Arabic):');
      gl.slice(0, 200).forEach((l) => lines.push('  ' + l));
    }
    if (s.customPrompt && s.customPrompt.trim()) lines.push('Extra instructions: ' + s.customPrompt.trim());
  }
  return lines.join('\n');
}

function buildUser(texts, context) {
  let u = '';
  if (context && context.length) {
    u += 'Previous lines (context only, do NOT translate):\n';
    context.forEach((c) => { u += `- ${c.src}${c.tr ? '  =>  ' + c.tr : ''}\n`; });
    u += '\n';
  }
  u += `Translate these ${texts.length} items:\n` + JSON.stringify(texts);
  return u;
}

export function parseArray(raw, n) {
  if (!raw) return null;
  let s = String(raw).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const tryParse = (x) => { try { return JSON.parse(x); } catch { return undefined; } };
  let j = tryParse(s);
  if (j === undefined) {
    const o = s.match(/\{[\s\S]*\}/);
    const a = s.match(/\[[\s\S]*\]/);
    j = (o && tryParse(o[0])) ?? (a && tryParse(a[0]));
  }
  if (j && !Array.isArray(j)) j = j.t || j.translations || j.items || j.result || Object.values(j).find(Array.isArray);
  if (!Array.isArray(j)) return null;
  const arr = j.map((x) => (typeof x === 'string' ? x : (x && (x.t || x.text || x.translation)) || ''));
  return arr.length === n ? arr.map((x) => String(x).trim()) : null;
}

async function http(url, opts, label) {
  const r = await fetch(url, opts);
  const text = await r.text();
  if (!r.ok) {
    let msg = text;
    try { const j = JSON.parse(text); msg = j.error?.message || j.error || j.message || text; } catch {}
    throw new Error(`${label} ${r.status}: ${String(msg).slice(0, 240)}`);
  }
  try { return JSON.parse(text); } catch { throw new Error(`${label}: رد غير صالح`); }
}

export async function callLLM(s, system, user) {
  const pid = s.llm.provider;
  const P = S.LLM_PROVIDERS[pid] || S.LLM_PROVIDERS.openai;
  const model = S.llmModel(s);
  const key = (s.keys && s.keys[pid]) || '';
  const base = ((s.llm.baseUrls && s.llm.baseUrls[pid]) || P.baseUrl || '').replace(/\/+$/, '');
  const temp = Number.isFinite(+s.llm.temperature) ? +s.llm.temperature : 0.2;
  if (!base) throw new Error('أدخل رابط الخادم للمزوّد المخصص في الإعدادات');
  if (!model) throw new Error('اختر اسم النموذج في الإعدادات');
  if (!P.noKey && !key && pid !== 'custom') throw new Error(`أدخل مفتاح ${P.name} في صفحة الإعدادات`);

  if (P.type === 'anthropic') {
    const j = await http(`${base}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model, max_tokens: 8192, temperature: temp, system,
        messages: [{ role: 'user', content: user }] }),
    }, P.name);
    return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  }

  if (P.type === 'gemini') {
    const j = await http(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: temp, responseMimeType: 'application/json' },
      }),
    }, P.name);
    return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  }

  // OpenAI-compatible
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  if (pid === 'openrouter') { headers['HTTP-Referer'] = 'https://github.com/sedek2015-afk/Arabic-translation-browser-extension'; headers['X-Title'] = 'Arabic Video Translator'; }
  const body = { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  if (!/^(o\d|gpt-5)/i.test(model)) body.temperature = temp; // reasoning models reject temperature
  const j = await http(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) }, P.name);
  const c = j.choices?.[0]?.message?.content;
  return Array.isArray(c) ? c.map((x) => x.text || '').join('') : (c || '');
}

export async function llmTranslate(texts, s, opts = {}) {
  const phase = opts.phase || s.phase;
  const system = buildSystem(s, phase);
  const raw = await callLLM(s, system, buildUser(texts, phase >= 3 ? opts.context : null));
  const arr = parseArray(raw, texts.length);
  if (arr) return arr;
  if (texts.length === 1) return [String(raw).replace(/^\{?"?t"?:?\s*\[?"?|"?\]?\}?$/g, '').trim()];
  // count mismatch: split and retry
  const mid = Math.ceil(texts.length / 2);
  const a = await llmTranslate(texts.slice(0, mid), s, { ...opts, context: opts.context });
  const b = await llmTranslate(texts.slice(mid), s, { ...opts, context: null });
  return a.concat(b);
}
