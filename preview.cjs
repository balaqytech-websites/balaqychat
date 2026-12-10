// Localhost-only server: static preview + a small WhatsApp-linking bridge (see whatsapp.cjs).
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const whatsapp = require('./whatsapp.cjs');
const receive = require('./receive.cjs');
const { createFaq } = require('./faq.cjs');
const { createAssistant } = require('./assistant.cjs');
const { createHash, timingSafeEqual } = require('node:crypto');
function admin(req,res,env) {
  const host = String(req.headers.host || '');
  const port = req.socket.localPort;
  if (['127.0.0.1:' + port, 'localhost:' + port].includes(host)) {
    req.balaqyOrigin = 'http://' + host; return true;
  }
  if (!env.BALAQY_PANEL_HOST || env.BALAQY_PANEL_HOST !== host || !/^\/panel\//.test(req.url)) {
    res.writeHead(404).end(); return false;
  }
  const hash = env.BALAQY_PANEL_HASH || '';
  if (!/^[a-f0-9]{64}$/.test(hash)) { res.writeHead(404).end(); return false; }
  const token = /^Basic ([A-Za-z0-9+/=]{1,512})$/.exec(req.headers.authorization || '');
  const input = token && Buffer.from(token[1], 'base64').toString('utf8');
  if (!input || !input.startsWith('admin:') || !timingSafeEqual(
    createHash('sha256').update(input.slice(6)).digest(), Buffer.from(hash,'hex'))) {
    res.writeHead(401, {'WWW-Authenticate':'Basic realm="BalaqyChat", charset="UTF-8"', 'Cache-Control':'no-store'}).end();
    return false;
  }
  req.balaqyOrigin = 'https://' + host;
  req.url = req.url.slice('/panel'.length);
  return true;
}
const js = 'text/javascript; charset=utf-8';
const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/knowledge.js', ['knowledge.js', js]],
  ['/qr.js', ['qr.js', js]],
  ['/channel.js', ['channel.js', js]],
  ['/app.js', ['app.js', js]],
  ['/faq.js', ['faq.js', js]],
  ['/assistant.js', ['assistant.js', js]],
]);

function createApp(config = whatsapp.loadConfig(), receiver = null, env = process.env, options = {}) {
  const assistant = createAssistant({env,doFetch:options.openaiFetch});
  const faq = createFaq({config,env,assistant});
  return createServer(async (req, res) => {
    if (receive.handleWebhook(req, res, receiver || faq)) return;
    if (!admin(req, res, env)) return;
    if (receiver && receive.handleLocal(req, res, receiver)) return;
    if (faq.handle(req,res) || assistant.handle(req,res)) return;
    if (whatsapp.handle(req, res, config)) return;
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
}

module.exports = { createApp };

if (require.main === module) {
  const config = whatsapp.loadConfig();
  const server = createApp(config);
  const port = Number(process.env.BALAQY_PORT) || 8080;
  server.on('error', () => { console.error(`تعذّر فتح المنفذ ${port}؛ تأكد أنه غير مستخدم (قد تكون نسخة قديمة تعمل).`); process.exitCode = 1; });
  server.listen(port,'127.0.0.1',() => {
    console.log(`افتح http://127.0.0.1:${port}`);
    if (!config.configured) console.log(config.problem || 'MNASEB_API_KEY غير مضبوط: ربط واتساب معطّل.');
    else console.log('ربط واتساب مضبوط للجلسة: ' + config.sessionKey);

  });
}
