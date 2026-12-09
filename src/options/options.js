/* Options page: generic data-path binding + provider-specific fields. */
const S = globalThis.VATShared;
const $ = (id) => document.getElementById(id);
let settings;

const LANGS = [['auto', 'تلقائي'], ['en', 'English'], ['fr', 'Français'], ['es', 'Español'], ['de', 'Deutsch'],
  ['it', 'Italiano'], ['pt', 'Português'], ['ru', 'Русский'], ['tr', 'Türkçe'], ['fa', 'فارسی'], ['ur', 'اردو'],
  ['hi', 'हिन्दी'], ['id', 'Indonesia'], ['ms', 'Melayu'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['nl', 'Nederlands']];
const OA_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'];

const send = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r)));

function fill(sel, items, value) {
  sel.innerHTML = items.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  if (value != null) sel.value = value;
}
const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
const patchOf = (path, v) => path.split('.').reverse().reduce((acc, k) => ({ [k]: acc }), v);

let toast;
async function save(patch) {
  settings = await S.saveSettings(patch);
  const el = $('saved'); el.classList.add('on'); clearTimeout(toast); toast = setTimeout(() => el.classList.remove('on'), 1200);
  refreshDynamic();
}

function bindAll() {
  document.querySelectorAll('[data-path]').forEach((el) => {
    const path = el.dataset.path; const type = el.dataset.type;
    const v = get(settings, path);
    if (el.type === 'checkbox') el.checked = !!v; else if (v != null) el.value = v;
    const ev = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input';
    let t;
    el.addEventListener(ev, () => {
      let val = el.type === 'checkbox' ? el.checked : el.value;
      if (type === 'int') val = parseInt(val, 10) || 0;
      if (type === 'float') val = parseFloat(val) || 0;
      clearTimeout(t); t = setTimeout(() => save(patchOf(path, val)), ev === 'input' ? 350 : 0);
      updateOutputs();
    });
  });
}

function updateOutputs() {
  const q = (p) => document.querySelector(`[data-path="${p}"]`).value;
  $('tempOut').textContent = q('llm.temperature');
  $('fsOut').textContent = q('display.fontScale') + '%';
  $('bgOut').textContent = Math.round(q('display.bgOpacity') * 100) + '%';
  $('duckOut').textContent = Math.round(q('tts.duck') * 100) + '%';
  $('rateOut').textContent = q('tts.rate') + '×';
}

function refreshDynamic() {
  const pid = settings.llm.provider;
  const P = S.LLM_PROVIDERS[pid];
  $('llmModels').innerHTML = P.models.map((m) => `<option value="${m}">`).join('');
  $('llmModel').value = S.llmModel(settings);
  $('llmBase').value = (settings.llm.baseUrls && settings.llm.baseUrls[pid]) || '';
  $('llmBase').placeholder = P.baseUrl || 'https://your-server/v1';
  $('llmKey').value = settings.keys[pid] || '';
  $('llmKey').disabled = !!P.noKey;
  $('llmKey').placeholder = P.noKey ? 'لا يحتاج مفتاحًا' : '';
  $('keyLink').style.display = P.keyUrl ? '' : 'none';
  if (P.keyUrl) $('keyLink').href = P.keyUrl;
  $('llmHint').textContent = pid === 'ollama' ?
    'Ollama: شغّل الخادم مع السماح للإضافة: OLLAMA_ORIGINS="chrome-extension://*" ollama serve' :
    pid === 'custom' ? 'أي خادم متوافق مع OpenAI (vLLM, LiteLLM, Together, Fireworks...). ضع الرابط حتى /v1.' :
    'النموذج المختار يُستخدم عند اختيار محرك "نموذج لغة كبير" في النافذة المنبثقة.';
  $('llmCard').style.opacity = settings.engine === 'llm' ? '1' : '.6';

  const SP = S.STT_PROVIDERS[settings.stt.provider];
  $('sttModels').innerHTML = SP.models.map((m) => `<option value="${m}">`).join('');
  $('sttModel').placeholder = SP.models[0];
  $('sttBaseRow').classList.toggle('hidden', settings.stt.provider !== 'custom');

  const browser = settings.tts.provider === 'browser';
  $('voiceRow').classList.toggle('hidden', !browser);
  $('oaVoiceRow').classList.toggle('hidden', browser);
  $('oaModelRow').classList.toggle('hidden', browser);
  const ph = S.PHASES.find((p) => p.id === settings.phase);
  $('phaseHelp').textContent = ph.desc;
}

function loadVoices() {
  const vs = speechSynthesis.getVoices().filter((v) => /^ar/i.test(v.lang));
  fill($('voice'), [['', vs.length ? 'تلقائي (أفضل صوت عربي)' : 'لا توجد أصوات عربية مثبتة'], ...vs.map((v) => [v.name, `${v.name} (${v.lang})`])], settings.tts.voice);
}

async function main() {
  settings = await S.getSettings();
  fill($('phase'), S.PHASES.map((p) => [p.id, p.title]));
  fill($('sourceLang'), LANGS);
  fill($('engine'), S.ENGINES.map((e) => [e.id, e.name]));
  fill($('llmProvider'), Object.entries(S.LLM_PROVIDERS).map(([k, p]) => [k, p.name]));
  fill($('dialect'), Object.entries(S.DIALECTS));
  fill($('sttProvider'), Object.entries(S.STT_PROVIDERS).map(([k, p]) => [k, p.name]));
  fill($('oaVoice'), OA_VOICES.map((v) => [v, v]));

  $('keys').innerHTML = S.KEY_FIELDS.map(([k, label]) =>
    `<div><label>${label}</label><input type="password" dir="ltr" autocomplete="off" data-path="keys.${k}" placeholder="—"></div>`).join('');

  loadVoices(); speechSynthesis.onvoiceschanged = loadVoices;
  bindAll(); updateOutputs(); refreshDynamic();

  $('llmModel').addEventListener('change', (e) => save({ llm: { models: { [settings.llm.provider]: e.target.value.trim() } } }));
  $('llmBase').addEventListener('change', (e) => save({ llm: { baseUrls: { [settings.llm.provider]: e.target.value.trim() } } }));
  $('llmKey').addEventListener('change', (e) => {
    save({ keys: { [settings.llm.provider]: e.target.value.trim() } });
    const k = document.querySelector(`[data-path="keys.${settings.llm.provider}"]`); if (k) k.value = e.target.value.trim();
  });

  $('testEngine').onclick = async () => {
    const out = $('testOut'); out.classList.remove('hidden', 'err'); out.textContent = '…جارٍ الاختبار';
    const r = await send({ type: 'testEngine', text: 'Welcome back! Today we will learn how seismic waves travel through the Earth.' });
    if (r && r.ok) out.textContent = `✅ (${r.ms} ms)\n${r.translation}`;
    else { out.classList.add('err'); out.textContent = '⚠️ ' + ((r && r.error) || 'فشل'); }
  };

  $('testVoice').onclick = async () => {
    const text = 'مرحبًا! هذه تجربة للدبلجة الصوتية العربية.';
    if (settings.tts.provider === 'browser') {
      const u = new SpeechSynthesisUtterance(text); u.lang = 'ar-SA'; u.rate = settings.tts.rate;
      const v = speechSynthesis.getVoices().find((x) => x.name === settings.tts.voice); if (v) u.voice = v;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    } else {
      const r = await send({ type: 'tts', text });
      if (r && r.ok) new Audio(r.audio).play(); else alert((r && r.error) || 'فشل');
    }
  };

  const ci = async () => { const r = await send({ type: 'cacheInfo' }); $('cacheInfo').textContent = r && r.ok ? `عدد الترجمات المحفوظة: ${r.count}` : '—'; };
  $('clearCache').onclick = async () => { await send({ type: 'cacheClear' }); ci(); };
  ci();
}
main();
