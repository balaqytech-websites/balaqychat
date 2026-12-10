// Localhost-only server: static preview + a small WhatsApp-linking bridge (see whatsapp.cjs).
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const whatsapp = require('./whatsapp.cjs');
const receive = require('./receive.cjs');
const js = 'text/javascript; charset=utf-8';
const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/knowledge.js', ['knowledge.js', js]],
  ['/qr.js', ['qr.js', js]],
  ['/channel.js', ['channel.js', js]],
  ['/app.js', ['app.js', js]],
]);

function createApp(config = whatsapp.loadConfig(), receiver = receive.createReceiver(receive.loadReceiveConfig(process.env, config.sessionKey))) {
  return createServer(async (req, res) => {
    // The webhook is the ONLY route meant for the internet (a reverse proxy must allow-list exactly this path).
    if (receive.handleWebhook(req, res, receiver)) return;
    // Everything else (dashboard, QR, storage UI) answers only to a loopback Host, so a proxy cannot expose it by accident.
    const port = req.socket.localPort;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host))) { res.writeHead(404).end(); return; }
    if (receive.handleLocal(req, res, receiver)) return;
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
    else console.log('ربط واتساب مفعّل لجلسة الاختبار: ' + config.sessionKey);
    console.log(receive.loadReceiveConfig(process.env, config.sessionKey).configured
      ? 'اختبار الاستقبال مفعّل (Webhook: ' + receive.WEBHOOK_PATH + ')' : 'اختبار الاستقبال معطّل: اضبط BALAQY_WEBHOOK_SECRET وBALAQY_WA_TEST_SENDER.');
  });
}
