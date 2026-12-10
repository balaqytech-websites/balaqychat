const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../preview.cjs');
const { loadConfig } = require('../whatsapp.cjs');
const QR = require('../qr.js');
const Channel = require('../channel.js');

const SECRET = 'nx_TEST_SECRET_DO_NOT_LEAK';

// ---- fake platform ---------------------------------------------------------
function platform(script) {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push({ method: req.method, url: req.url, key: req.headers['x-api-key'] });
    script(req, res, calls);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, calls, base: 'http://127.0.0.1:' + server.address().port })));
}
const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
async function app(env) {
  const server = createApp(loadConfig(env));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port; const origin = 'http://127.0.0.1:' + port;
  return { server, port, origin, get: (p, h = {}) => fetch(origin + p, { headers: h }), post: (p, h = {}) => fetch(origin + p, { method: 'POST', headers: { Origin: origin, ...h } }) };
}
const close = (...s) => Promise.all(s.map((x) => new Promise((ok) => { x.closeAllConnections?.(); x.close(ok); })));

test('without a key the bridge reports not_configured and calls nothing', async () => {
  const a = await app({});
  assert.equal((await (await a.get('/api/whatsapp/status')).json()).state, 'not_configured');
  assert.equal((await (await a.post('/api/whatsapp/connect')).json()).state, 'not_configured');
  await close(a.server);
});

test('session key must stay inside the dedicated test namespace', () => {
  assert.equal(loadConfig({ MNASEB_API_KEY: 'k', BALAQY_WA_SESSION_KEY: 'flixses_suites' }).configured, false);
  assert.equal(loadConfig({ MNASEB_API_KEY: 'k', BALAQY_WA_SESSION_KEY: 'maytest' }).configured, false);
  assert.equal(loadConfig({ MNASEB_API_KEY: 'k', MNASEB_BASE_URL: 'http://evil.example' }).configured, false);
  assert.equal(loadConfig({ MNASEB_API_KEY: 'k' }).configured, true);
});

test('connect creates the test session only when missing, never deletes, never leaks the key', async () => {
  const p = await platform((req, res) => {
    if (req.method === 'GET' && req.url === '/api/v1/sessions/') return send(res, 200, { sessions: [{ session_key: 'flixses_suites' }] });
    if (req.method === 'POST' && req.url === '/api/v1/sessions/') return send(res, 201, { session_key: 'balaqychat-test', status: 'pending' });
    if (req.url === '/api/v1/sessions/balaqychat-test/status') return send(res, 200, { session_key: 'balaqychat-test', status: 'pending' });
    send(res, 500, {});
  });
  const a = await app({ MNASEB_API_KEY: SECRET, MNASEB_BASE_URL: p.base });
  const r = await a.post('/api/whatsapp/connect'); const text = await r.text();
  assert.equal(JSON.parse(text).state, 'pending');
  assert.ok(!text.includes(SECRET) && !JSON.stringify([...r.headers]).includes(SECRET));
  assert.ok(p.calls.every((c) => c.key === SECRET && c.method !== 'DELETE'));
  assert.equal(p.calls.filter((c) => c.method === 'POST').length, 1);
  p.calls.length = 0;
  p.server.removeAllListeners('request');
  p.server.on('request', (req, res) => {
    p.calls.push({ method: req.method, url: req.url });
    if (req.method === 'GET' && req.url === '/api/v1/sessions/') return send(res, 200, { sessions: [{ session_key: 'balaqychat-test' }] });
    send(res, 200, { status: 'connecting' });
  });
  assert.equal((await (await a.post('/api/whatsapp/connect')).json()).state, 'connecting');
  assert.equal(p.calls.filter((c) => c.method === 'POST').length, 0, 'existing session is resumed, not recreated');
  await close(a.server, p.server);
});

test('upstream errors map to safe reasons', async () => {
  for (const [code, reason] of [[401, 'auth'], [403, 'scope'], [400, 'rejected']]) {
    const p = await platform((req, res) => send(res, code, { error: 'x', secret: SECRET }));
    const a = await app({ MNASEB_API_KEY: SECRET, MNASEB_BASE_URL: p.base });
    const t = await (await a.post('/api/whatsapp/connect')).text();
    assert.deepEqual(JSON.parse(t), { state: 'error', reason });
    await close(a.server, p.server);
  }
});

test('requests with a foreign Host or Origin are refused', async () => {
  const a = await app({});
  const bad = await new Promise((ok) => http.get({ host: '127.0.0.1', port: a.port, path: '/api/whatsapp/status', headers: { Host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(bad, 404, 'foreign Host is not served at all');
  assert.equal((await fetch(a.origin + '/api/whatsapp/connect', { method: 'POST', headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.equal((await fetch(a.origin + '/api/whatsapp/connect', { method: 'POST' })).status, 403);
  await close(a.server);
});

function sseScript(frames, statusAfter = 'connected') {
  return (req, res) => {
    if (req.url === '/api/v1/sessions/balaqychat-test/qr') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const [e, d] of frames) res.write(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`);
      return res.end();
    }
    if (req.url === '/api/v1/sessions/balaqychat-test/status') return send(res, 200, { status: statusAfter });
    send(res, 404, {});
  };
}
async function readStream(a) {
  const text = await (await a.get('/api/whatsapp/qr')).text();
  return [...text.matchAll(/event: (\w+)\ndata: (.*)\n/g)].map((m) => [m[1], JSON.parse(m[2])]);
}

test('QR stream: waiting, then "connected" only after the platform confirms via status', async () => {
  const logs = []; const orig = console.log; console.log = (...x) => logs.push(x.join(' '));
  const p = await platform(sseScript([['status', { status: 'connecting' }], ['qr', { qr: '2@SECRETQRPAYLOAD' }], ['status', { status: 'connected' }]]));
  const a = await app({ MNASEB_API_KEY: SECRET, MNASEB_BASE_URL: p.base });
  const frames = await readStream(a);
  console.log = orig;
  assert.deepEqual(frames, [['status', { status: 'connecting' }], ['qr', { qr: '2@SECRETQRPAYLOAD' }], ['status', { status: 'connected' }]]);
  assert.equal(logs.length, 0, 'nothing is logged');
  await close(a.server, p.server);
  const p2 = await platform(sseScript([['qr', { qr: '2@X' }], ['status', { status: 'connected' }]], 'connecting'));
  const b = await app({ MNASEB_API_KEY: SECRET, MNASEB_BASE_URL: p2.base });
  const f2 = await readStream(b);
  assert.deepEqual(f2.at(-1), ['status', { status: 'unconfirmed' }], 'stream says connected but platform does not -> not connected');
  await close(b.server, p2.server);
});

test('QR stream: disconnected / banned settle, silent end is a failure, bad frames are dropped', async () => {
  const cases = [
    [[['qr', { qr: '2@A' }], ['status', { status: 'disconnected' }]], ['status', { status: 'disconnected' }]],
    [[['status', { status: 'banned' }]], ['status', { status: 'banned' }]],
    [[['qr', { qr: '2@A' }]], ['fail', { reason: 'stream_ended' }]],
    [[['qr', { qr: 5 }], ['status', { status: 'hacked' }]], ['fail', { reason: 'stream_ended' }]],
  ];
  for (const [frames, last] of cases) {
    const p = await platform(sseScript(frames)); const a = await app({ MNASEB_API_KEY: SECRET, MNASEB_BASE_URL: p.base });
    assert.deepEqual((await readStream(a)).at(-1), last);
    await close(a.server, p.server);
  }
});

// ---- QR encoder: decode our own matrix back to bytes ------------------------
function decode(qr) {
  const { layout, remainder, SPEC, MASKS } = QR._internals; const L = layout(qr.version); const n = qr.size; const g = qr.modules.map((r) => r.map(Number));
  const readFmt = (cells) => cells.reduce((v, [x, y], i) => v | (g[y][x] << i), 0);
  const c1 = []; for (let i = 0; i <= 5; i++) c1.push([8, i]); c1.push([8, 7], [8, 8], [7, 8]); for (let i = 9; i < 15; i++) c1.push([14 - i, 8]);
  const c2 = []; for (let i = 0; i < 8; i++) c2.push([n - 1 - i, 8]); for (let i = 8; i < 15; i++) c2.push([8, n - 15 + i]);
  const f1 = readFmt(c1); assert.equal(f1, readFmt(c2), 'both format copies agree');
  const raw = f1 ^ 0x5412; let rem = raw; for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  assert.equal(rem, 0, 'format BCH valid'); assert.equal(raw >> 13, 1, 'level L'); const mask = (raw >> 10) & 7; assert.equal(mask, qr.mask);
  const bits = [];
  for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5;
    for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) { const x = right - j; const y = ((right + 1) & 2) === 0 ? n - 1 - v : v;
      if (!L.fn[y][x]) bits.push(g[y][x] ^ (MASKS[mask](x, y) ? 1 : 0)); } }
  const words = []; for (let i = 0; i + 8 <= bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const [ec, groups] = SPEC[qr.version]; const sizes = groups.flatMap(([c, d]) => Array(c).fill(d)); const blocks = sizes.map(() => []);
  let at = 0; for (let i = 0; i < Math.max(...sizes); i++) sizes.forEach((s, b) => { if (i < s) blocks[b].push(words[at++]); });
  const eccs = sizes.map(() => []); for (let i = 0; i < ec; i++) sizes.forEach((s, b) => eccs[b].push(words[at++]));
  blocks.forEach((b, i) => assert.deepEqual(remainder(b, ec), eccs[i], 'Reed-Solomon check'));
  const data = blocks.flat(); const bs = data.flatMap((w) => [...w.toString(2).padStart(8, '0')].map(Number));
  const take = (k, len) => parseInt(bs.slice(k, k + len).join(''), 2);
  assert.equal(take(0, 4), 4); const cc = qr.version < 10 ? 8 : 16; const len = take(4, cc);
  return Buffer.from(Array.from({ length: len }, (_, i) => take(4 + cc + i * 8, 8))).toString('utf8');
}
test('QR encoder round-trips WhatsApp-sized payloads across versions', () => {
  const sample = (k) => '2@' + Buffer.from(Array.from({ length: k }, (_, i) => (i * 37 + 11) & 255)).toString('base64') + ',x1y2z3,abc';
  for (const text of ['A', 'hello', sample(30), sample(100), sample(160), sample(300), 'مرحبا']) {
    const qr = QR.encode(text); assert.equal(decode(qr), text, 'version ' + qr.version);
  }
  assert.ok(QR.encode(sample(300)).version >= 7, 'covers version-info path');
  assert.throws(() => QR.encode('x'.repeat(2000)), RangeError);
});

// ---- channel panel logic ----------------------------------------------------
function panel(responses,confirm = () => true) {
  const el = (id) => ({ id, hidden: false, textContent: '', dataset: {}, disabled: false, handlers: {}, addEventListener(e, f) { this.handlers[e] = f; } });
  const ids = ['wa-pill', 'wa-pill-text', 'wa-detail', 'wa-qr', 'wa-qr-box', 'wa-start', 'wa-disconnect']; const nodes = Object.fromEntries(ids.map((i) => [i, el(i)]));
  const drawn = []; const qr = { draw: (c, t) => drawn.push(t), clear: () => drawn.push('cleared') };
  const sources = [];
  class ES { constructor(u) { this.url = u; this.l = {}; this.closed = false; sources.push(this); } addEventListener(e, f) { this.l[e] = f; } close() { this.closed = true; } emit(e, d) { this.l[e]({ data: JSON.stringify(d) }); } }
  const timers = []; const calls = [];
  const fetch = async (u, o = {}) => { calls.push((o.method || 'GET') + ' ' + u); const r = responses[(o.method || 'GET') + ' ' + u]; return { json: async () => (typeof r === 'function' ? r() : r) }; };
  const ch = Channel.init({ $: (i) => nodes[i], fetch, EventSource: ES, qr, confirm, setTimeout: (f) => timers.push(f) - 1, clearTimeout: (i) => { timers[i] = null; } });
  return { nodes, drawn, sources, timers, calls, ch, text: () => nodes['wa-pill-text'].textContent };
}
const tick = () => new Promise((ok) => setImmediate(ok));

test('panel: waiting -> QR shown -> connected only on confirmed status', async () => {
  const p = panel({ 'GET /api/whatsapp/status': { state: 'no_session' }, 'POST /api/whatsapp/connect': { state: 'pending' } });
  await tick(); assert.equal(p.text(), 'غير متصلة');
  await p.ch.start(); const s = p.sources[0];
  assert.equal(p.text(), 'بانتظار المسح');
  s.emit('qr', { qr: '2@abc' }); assert.deepEqual(p.drawn.at(-1), '2@abc'); assert.equal(p.nodes['wa-qr-box'].hidden, false);
  assert.notEqual(p.text(), 'متصل', 'scanning not yet confirmed -> never claim linked');
  s.emit('status', { status: 'unconfirmed' }); assert.equal(p.text(), 'فشل الربط'); assert.equal(p.nodes['wa-qr-box'].hidden, true);
  await p.ch.start(); const s2 = p.sources[1]; s2.emit('qr', { qr: '2@def' }); s2.emit('status', { status: 'connected' });
  assert.equal(p.text(), 'متصل'); assert.equal(s2.closed, true); assert.equal(p.drawn.at(-1), 'cleared'); assert.equal(p.nodes['wa-start'].hidden, true);
});

test('panel: expiry timer, disconnected, banned and transport errors', async () => {
  const p = panel({ 'GET /api/whatsapp/status': { state: 'no_session' }, 'POST /api/whatsapp/connect': { state: 'connecting' } });
  await tick(); await p.ch.start(); p.sources[0].emit('qr', { qr: '2@a' });
  p.timers.filter(Boolean).at(-1)(); assert.equal(p.text(), 'انتهى الرمز'); assert.equal(p.nodes['wa-qr-box'].hidden, true); assert.equal(p.sources[0].closed, true);
  await p.ch.start(); p.sources[1].emit('status', { status: 'disconnected' }); assert.equal(p.text(), 'انتهى الرمز');
  await p.ch.start(); p.sources[2].emit('status', { status: 'banned' }); assert.equal(p.text(), 'فشل الربط');
  await p.ch.start(); p.sources[3].onerror(); assert.equal(p.text(), 'فشل الربط');
  const q = panel({ 'GET /api/whatsapp/status': { state: 'not_configured' }, 'POST /api/whatsapp/connect': { state: 'not_configured' } });
  await tick(); assert.match(q.nodes['wa-detail'].textContent, /MNASEB_API_KEY/);
});

test('panel requires confirmation, then exposes QR for the next phone only after successful unlink', async ()=>{
  let allow=false;
  const p=panel({
    'GET /api/whatsapp/status':{state:'connected',sessionRevision:2,canDisconnect:true},
    'POST /api/whatsapp/disconnect':{state:'unlinked',sessionRevision:4,canDisconnect:true},
    'POST /api/whatsapp/connect':{state:'pending',sessionRevision:4,canDisconnect:true},
  },()=>allow);
  await tick();
  assert.equal(p.nodes['wa-disconnect'].hidden,false);
  await p.nodes['wa-disconnect'].handlers.click();
  assert.equal(p.calls.length,1);
  allow=true;
  await p.nodes['wa-disconnect'].handlers.click();
  assert.equal(p.text(),'تم فصل بلاقي شات');
  assert.equal(p.nodes['wa-disconnect'].hidden,true);
  assert.equal(p.nodes['wa-start'].hidden,false);
  await p.ch.start();
  p.sources[0].emit('qr',{qr:'test-new-session'});
  assert.equal(p.nodes['wa-qr-box'].hidden,false);
});
