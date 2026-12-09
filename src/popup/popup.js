/* Popup: phase / engine / model selection, status, live STT, export, TTS toggle. */
const S = globalThis.VATShared;
const $ = (id) => document.getElementById(id);
let settings, tab;

const send = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r)));
const toTab = (msg) => new Promise((res) => {
  if (!tab) return res(null);
  chrome.tabs.sendMessage(tab.id, msg, (r) => res(chrome.runtime.lastError ? null : r));
});
const save = async (patch) => { settings = await S.saveSettings(patch); render(); };

function fillSelect(sel, items, value) {
  sel.innerHTML = '';
  for (const [v, label] of items) { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); }
  if (value != null) sel.value = value;
}

function render() {
  $('enabled').checked = settings.enabled;
  // phases
  const ph = $('phases'); ph.innerHTML = '';
  for (const p of S.PHASES) {
    const b = document.createElement('button');
    b.className = p.id === settings.phase ? 'on' : '';
    b.innerHTML = `<b>${p.id}</b>${p.short}`;
    b.title = p.desc;
    b.onclick = () => save({ phase: p.id });
    ph.appendChild(b);
  }
  const cur = S.PHASES.find((p) => p.id === settings.phase);
  $('phaseDesc').textContent = `${cur.title}: ${cur.desc}${settings.phase > 1 ? ' (تشمل كل ميزات المراحل السابقة)' : ''}`;

  fillSelect($('engine'), S.ENGINES.map((e) => [e.id, e.name]), settings.engine);
  const isLLM = settings.engine === 'llm';
  $('llmBox').classList.toggle('hidden', !isLLM);
  if (isLLM) {
    fillSelect($('llmProvider'), Object.entries(S.LLM_PROVIDERS).map(([k, p]) => [k, p.name]), settings.llm.provider);
    const P = S.LLM_PROVIDERS[settings.llm.provider];
    $('llmModels').innerHTML = P.models.map((m) => `<option value="${m}">`).join('');
    $('llmModel').value = S.llmModel(settings);
  }
  $('dialectRow').classList.toggle('hidden', !(isLLM && settings.phase >= 3));
  fillSelect($('dialect'), Object.entries(S.DIALECTS).map(([k, v]) => [k, 'اللهجة: ' + v]), settings.dialect);
  // key warning
  let warn = '';
  const eng = S.ENGINES.find((e) => e.id === settings.engine);
  if (eng && eng.needs.some((k) => !settings.keys[k])) warn = 'هذا المحرك يحتاج مفتاح API — أضفه من الإعدادات.';
  if (isLLM) {
    const P = S.LLM_PROVIDERS[settings.llm.provider];
    if (!P.noKey && settings.llm.provider !== 'custom' && !settings.keys[settings.llm.provider]) warn = `أضف مفتاح ${P.name} من صفحة الإعدادات.`;
  }
  $('keyWarn').textContent = warn; $('keyWarn').classList.toggle('hidden', !warn);
  $('prepBuiltin').classList.toggle('hidden', settings.engine !== 'chrome-builtin');

  $('p4').classList.toggle('hidden', settings.phase < 4);
  $('p5').classList.toggle('hidden', settings.phase < 5);
  $('ttsOn').checked = !!settings.tts.enabled;
}

async function refreshStatus() {
  const st = await toTab({ type: 'vat:status' });
  const el = $('status');
  el.classList.remove('err');
  if (!st || !st.ok) {
    el.textContent = tab && /^https?:/.test(tab.url || '') ?
      'لم يُعثر على فيديو في هذه الصفحة بعد.\nشغّل الفيديو ثم أعد فتح النافذة (أو حدّث الصفحة بعد تثبيت الإضافة).' :
      'افتح صفحة فيها فيديو.';
    $('trackRow').classList.add('hidden'); $('ytRow').classList.add('hidden'); $('prog').classList.add('hidden');
    return;
  }
  let lines = [];
  lines.push(st.hasVideo ? '🎬 تم العثور على فيديو' : '🎬 لا يوجد فيديو ظاهر');
  if (st.ytAd) lines.push('⏸️ إعلان يعمل الآن — ستبدأ الترجمة بعد انتهائه');
  if (st.trackLabel) lines.push(`📄 ${st.trackLabel}`);
  else if (st.ytTracks && st.ytTracks.length && !st.ytAd) lines.push('⏳ جارٍ تحميل ترجمة يوتيوب…');
  else if (settings.phase === 1 && !/youtube/.test(st.frame)) lines.push('المرحلة 1 تعمل على يوتيوب فقط — اختر المرحلة 2+ لأي موقع.');
  else lines.push('لا توجد ترجمة مكتشفة بعد — فعّل الترجمة (CC) في المشغل' + (settings.phase >= 4 ? ' أو استخدم التفريغ الصوتي.' : '، أو اختر المرحلة 4.'));
  if (st.units) lines.push(`✅ تُرجم ${st.translated} من ${st.units}`);
  if (st.live) lines.push('🔴 التفريغ الصوتي يعمل');
  if (st.lastError) { lines.push('⚠️ ' + st.lastError); el.classList.add('err'); }
  el.textContent = lines.join('\n');

  const prog = $('prog');
  prog.classList.toggle('hidden', !st.units);
  if (st.units) prog.firstElementChild.style.width = Math.round((100 * st.translated) / st.units) + '%';

  const tr = st.tracks || [];
  $('trackRow').classList.toggle('hidden', tr.length < 2);
  if (tr.length >= 2) {
    fillSelect($('track'), tr.map((t) => [t.key, `${t.label} — ${t.count}${t.isArabic ? ' (عربي)' : ''}`]), st.activeKey);
  }
  const yt = st.ytTracks || [];
  $('ytRow').classList.toggle('hidden', yt.length < 2);
  if (yt.length >= 2) {
    const cur = tr.find((t) => t.key === st.activeKey);
    fillSelect($('ytTrack'), yt.map((t) => [t.languageCode + '|' + t.kind, t.name + (t.kind === 'asr' ? ' (تلقائية)' : '')]));
    if (cur && cur.key.startsWith('yt:')) { const m = cur.key.split(':'); $('ytTrack').value = m[2] + '|' + m[3]; }
    else if (st.ytChosen) $('ytTrack').value = st.ytChosen;
  }
}

async function refreshLive() {
  if (settings.phase < 4) return;
  const r = await send({ type: 'stt:state' });
  const on = r && r.ok && r.active && r.tabId === tab.id;
  const b = $('liveBtn');
  b.textContent = on ? '⏹️ إيقاف التفريغ الصوتي' : '🎙️ ابدأ التفريغ الصوتي';
  b.classList.toggle('stop', !!on);
  b.dataset.on = on ? '1' : '';
}

async function exportSubs(format) {
  const btn = format === 'srt' ? $('expSrt') : $('expVtt');
  const old = btn.textContent; btn.disabled = true; btn.textContent = '…جارٍ الترجمة الكاملة';
  const r = await toTab({ type: 'vat:export', format });
  btn.disabled = false; btn.textContent = old;
  if (!r || !r.ok) { $('status').textContent = '⚠️ ' + ((r && r.error) || 'لا توجد ترجمة للتصدير'); $('status').classList.add('err'); return; }
  const blob = new Blob([r.text], { type: format === 'srt' ? 'application/x-subrip' : 'text/vtt' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = r.filename || `arabic.${format}`;
  document.body.appendChild(a); a.click(); a.remove();
}

async function main() {
  settings = await S.getSettings();
  const forced = +new URLSearchParams(location.search).get('tabId'); // used by the e2e test
  [tab] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  render();

  $('enabled').onchange = (e) => save({ enabled: e.target.checked });
  $('engine').onchange = (e) => save({ engine: e.target.value });
  $('llmProvider').onchange = (e) => save({ llm: { provider: e.target.value } });
  $('llmModel').onchange = (e) => save({ llm: { models: { [settings.llm.provider]: e.target.value.trim() } } });
  $('dialect').onchange = (e) => save({ dialect: e.target.value });
  $('track').onchange = (e) => toTab({ type: 'vat:setTrack', key: e.target.value }).then(refreshStatus);
  $('ytTrack').onchange = (e) => { const [languageCode, kind] = e.target.value.split('|'); toTab({ type: 'vat:ytTrack', languageCode, kind }); };
  $('openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
  $('ttsOn').onchange = (e) => save({ tts: { enabled: e.target.checked } });
  $('expSrt').onclick = () => exportSubs('srt');
  $('expVtt').onclick = () => exportSubs('vtt');

  $('prepBuiltin').onclick = async () => {
    const b = $('prepBuiltin');
    try {
      if (!('Translator' in self)) throw new Error('هذا المتصفح لا يدعم Translator API (يتطلب Chrome 138+)');
      const src = settings.sourceLang && settings.sourceLang !== 'auto' ? settings.sourceLang : 'en';
      b.textContent = '…جارٍ التنزيل';
      await self.Translator.create({ sourceLanguage: src, targetLanguage: 'ar',
        monitor(m) { m.addEventListener('downloadprogress', (e) => { b.textContent = `…${Math.round(e.loaded * 100)}%`; }); } });
      b.textContent = '✅ النموذج جاهز (' + src + ' ← ar)';
    } catch (e) { b.textContent = '⚠️ ' + e.message; }
  };

  $('liveBtn').onclick = async () => {
    const b = $('liveBtn');
    if (b.dataset.on) { await send({ type: 'stt:stop' }); return refreshLive(); }
    try {
      const streamId = await new Promise((res, rej) => chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id },
        (id) => (chrome.runtime.lastError ? rej(new Error(chrome.runtime.lastError.message)) : res(id))));
      const r = await send({ type: 'stt:start', tabId: tab.id, streamId });
      if (!r || !r.ok) throw new Error((r && r.error) || 'تعذر البدء');
    } catch (e) { $('status').textContent = '⚠️ ' + e.message; $('status').classList.add('err'); }
    refreshLive();
  };

  refreshStatus(); refreshLive();
  setInterval(refreshStatus, 1500);
}
main();
