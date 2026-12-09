/* Offscreen document (phase 4): records the tab's audio in short self-contained
 * WebM/Opus chunks, skips silent chunks (simple RMS VAD) and sends them to the
 * service worker for speech-to-text. The audio keeps playing to the user. */
let stream = null, ctx = null, analyser = null, rec = null, timer = 0, meter = 0;
let rmsSamples = [], chunkMs = 6000, vad = 0.004;

chrome.runtime.onMessage.addListener((m, _s, sendResponse) => {
  if (!m || m.target !== 'offscreen') return false;
  if (m.type === 'start') start(m).then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: String(e.message || e) }));
  else if (m.type === 'stop') { stop(); sendResponse({ ok: true }); }
  else if (m.type === 'ping') sendResponse({ ok: true });
  return true;
});

async function start(m) {
  stop();
  chunkMs = Math.max(3, Math.min(20, +m.chunkSeconds || 6)) * 1000;
  vad = +m.vad >= 0 ? +m.vad : 0.004;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: m.streamId } }, video: false,
  });
  ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  src.connect(ctx.destination); // keep the tab audible
  analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
  src.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  meter = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    rmsSamples.push(Math.sqrt(s / buf.length));
  }, 100);
  stream.getAudioTracks()[0].addEventListener('ended', () => {
    stop(); chrome.runtime.sendMessage({ type: 'stt:ended' });
  });
  record();
}

function record() {
  if (!stream) return;
  const parts = [];
  const startedAt = Date.now();
  rmsSamples = [];
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
  const r = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 48000 });
  rec = r;
  r.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
  r.onstop = async () => {
    const samples = rmsSamples; const endedAt = Date.now();
    if (stream) record(); // start the next chunk immediately
    const rms = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
    const peak = samples.length ? Math.max(...samples) : 0;
    const blob = new Blob(parts, { type: 'audio/webm' });
    if (peak < vad || blob.size < 1500) return; // silence
    const audio = await blobToBase64(blob);
    chrome.runtime.sendMessage({ type: 'stt:chunk', audio, mime: 'audio/webm', startedAt, endedAt, rms });
  };
  r.start();
  timer = setTimeout(() => { if (r.state !== 'inactive') r.stop(); }, chunkMs);
}

function stop() {
  clearTimeout(timer); clearInterval(meter);
  const s = stream; stream = null;
  try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) {}
  if (s) s.getTracks().forEach((t) => t.stop());
  if (ctx) { ctx.close().catch(() => {}); ctx = null; }
}

function blobToBase64(blob) {
  return new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.readAsDataURL(blob);
  });
}
