// Local test server: static files from test/ + mock OpenAI-compatible endpoints.
// Usage: node test/mock-server.mjs [port]
import http from 'node:http';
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

http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let body = [];
  req.on('data', (c) => body.push(c));
  req.on('end', () => {
    body = Buffer.concat(body);
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/v1/chat/completions') {
      const j = JSON.parse(body.toString());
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
}).listen(port, () => console.log('test server on http://localhost:' + port));
