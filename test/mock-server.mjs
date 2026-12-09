// Local test server: static files from test/ + mock OpenAI-compatible endpoints.
// Usage: node test/mock-server.mjs [port]
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const port = +process.argv[2] || 8787;
const AR = {
  'Welcome back to the channel.': 'أهلًا بعودتكم إلى القناة.',
  'Today we are going to talk about': 'سنتحدث اليوم عن',
  'how seismic waves travel through the Earth.': 'كيف تنتقل الموجات الزلزالية عبر الأرض.',
  'Today we are going to talk about how seismic waves travel through the Earth.': 'سنتحدث اليوم عن كيفية انتقال الموجات الزلزالية عبر الأرض.',
  "First, let's look at P-waves and S-waves.": 'أولًا، لننظر إلى الموجات الأولية والثانوية.',
  'P-waves are faster than S-waves.': 'الموجات الأولية أسرع من الموجات الثانوية.',
  'They can travel through solids and liquids,': 'يمكنها الانتقال عبر المواد الصلبة والسوائل،',
  'while S-waves only travel through solids.': 'بينما لا تنتقل الموجات الثانوية إلا عبر المواد الصلبة.',
  'They can travel through solids and liquids, while S-waves only travel through solids.': 'يمكنها الانتقال عبر المواد الصلبة والسوائل، بينما لا تنتقل الموجات الثانوية إلا عبر المواد الصلبة.',
  'Thanks for watching, and see you next time!': 'شكرًا للمشاهدة، ونراكم في المرة القادمة!',
  'This is a live transcription test.': 'هذا اختبار للتفريغ الصوتي المباشر.',
};
const tr = (t) => AR[t] || 'ترجمة: ' + t;
export const log = [];
const types = { '.html': 'text/html; charset=utf-8', '.vtt': 'text/vtt', '.srt': 'application/x-subrip', '.mp4': 'video/mp4', '.js': 'text/javascript', '.xml': 'application/ttml+xml' };

const handler = (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let body = [];
  req.on('data', (c) => body.push(c));
  req.on('end', () => {
    body = Buffer.concat(body);
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/v1/chat/completions') {
      const j = JSON.parse(body.toString());
      if (j.model === 'bad-model') { res.writeHead(404, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'The model `bad-model` does not exist or you do not have access to it.' } })); }
      const user = j.messages.find((m) => m.role === 'user').content;
      const sys = j.messages.find((m) => m.role === 'system').content;
      const arr = JSON.parse(user.slice(user.lastIndexOf('\n[') + 1));
      log.push({ model: j.model, n: arr.length, items: arr, glossary: /glossary/i.test(sys), context: /Previous lines/.test(user) });
      console.log('[mock-llm]', j.model, arr.length, 'items', /Previous lines/.test(user) ? '(with context)' : '');
      res.writeHead(200, { ...cors, 'content-type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify({ t: arr.map(tr) }) + '\n```' } }] }));
    }
    if (url.pathname === '/v1/audio/transcriptions') {
      console.log('[mock-stt] audio bytes', body.length);
      res.writeHead(200, { ...cors, 'content-type': 'application/json' });
      return res.end(JSON.stringify({ text: 'This is a live transcription test.' }));
    }
    if (url.pathname === '/watch') { req.url = '/yt-mock.html'; url.pathname = '/yt-mock.html'; }
    if (url.pathname === '/api/timedtext') {
      const v = url.searchParams.get('v'), lang = url.searchParams.get('lang');
      console.log('[mock-yt] timedtext', v, lang, url.searchParams.get('pot') ? 'pot' : 'NO-POT');
      res.writeHead(200, { ...cors, 'content-type': 'application/json; charset=UTF-8' });
      if (!url.searchParams.get('pot')) return res.end(''); // like real YouTube: empty without PO token
      const lines = v === 'ADVIDEO123' ? [[0, 6000, 'people perceive you. Once']] : [
        [500, 2500, 'Welcome back to the channel.'], [3000, 2500, 'Today we are going to talk about'],
        [5500, 2500, 'how seismic waves travel through the Earth.'], [8000, 3000, "First, let's look at P-waves and S-waves."],
        [11000, 3000, 'P-waves are faster than S-waves.'], [14000, 3000, 'They can travel through solids and liquids,'],
        [17000, 3000, 'while S-waves only travel through solids.'], [20000, 4000, 'Thanks for watching, and see you next time!']];
      return res.end(JSON.stringify({ wireMagic: 'pb3', events: lines.map(([t, d, x]) => ({ tStartMs: t, dDurationMs: d, segs: [{ utf8: x }] })) }));
    }
    if (url.pathname === '/__log') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify(log)); }
    const f = path.join(dir, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '') || 'index.html');
    fs.stat(f, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, cors); return res.end('not found'); }
      const range = req.headers.range;
      const type = types[path.extname(f)] || 'application/octet-stream';
      if (range) {
        const [a, b] = range.replace('bytes=', '').split('-');
        const start = +a, end = b ? +b : st.size - 1;
        res.writeHead(206, { ...cors, 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
        return fs.createReadStream(f, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...cors, 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes' });
      fs.createReadStream(f).pipe(res);
    });
  });
};
http.createServer(handler).listen(port, () => console.log('test server on http://localhost:' + port));
// optional HTTPS (used to impersonate www.youtube.com via --host-resolver-rules)
if (process.env.TLS_KEY && process.env.TLS_CERT) {
  https.createServer({ key: fs.readFileSync(process.env.TLS_KEY), cert: fs.readFileSync(process.env.TLS_CERT) }, handler)
    .listen(port + 1, () => console.log('https on ' + (port + 1)));
}
