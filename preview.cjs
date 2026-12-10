// Static localhost-only preview. No dependencies or network integrations.
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/knowledge.js', ['knowledge.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
]);

const server = createServer(async (req, res) => {
  if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405, {Allow:'GET, HEAD'}).end(); return; }
  const route = routes.get(String(req.url || '').split('?')[0]);
  if (!route) { res.writeHead(404).end(); return; }
  try {
    const data = await readFile(join(__dirname,route[0]));
    res.writeHead(200, {
      'Content-Type':route[1], 'Content-Length':data.length, 'X-Content-Type-Options':'nosniff',
      'Cache-Control':'no-store', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(500).end(); }
});
server.on('error', () => { console.error('تعذّر فتح المنفذ 8080؛ تأكد أنه غير مستخدم.'); process.exitCode = 1; });
server.listen(8080,'127.0.0.1',() => console.log('افتح http://127.0.0.1:8080'));
