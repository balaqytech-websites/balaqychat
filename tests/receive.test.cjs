const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { createApp } = require('../preview.cjs');
const { loadConfig } = require('../whatsapp.cjs');
const { createReceiver, loadReceiveConfig, WEBHOOK_PATH } = require('../receive.cjs');
const Channel = require('../channel.js');

const SECRET = 'whsec_test_0123456789abcdef';
const ENV = { BALAQY_WEBHOOK_SECRET: SECRET, BALAQY_WA_TEST_SENDER: '967700000001', MNASEB_API_KEY: 'nx_api_key_distinct' };
const sign = (raw, t, secret = SECRET) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
let seq = 0;
const event = (now, over = {}) => ({ session_key: 'balaqychat-test', message_id: 'MSG' + (++seq), timestamp: Math.floor(now / 1000), remote_jid: '967700000001@s.whatsapp.net', from_me: false, push_name: 'x', message_type: 'conversation', content: { conversation: 'اختبار وثيق 01' }, ...over });

async function server(clock) {
  const cfg = loadConfig(ENV); const receiver = createReceiver(loadReceiveConfig(ENV, cfg.sessionKey), clock);
  const s = createApp(cfg, receiver); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const port = s.address().port; const origin = 'http://127.0.0.1:' + port;
  const post = async (body, o = {}) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body); const t = o.t ?? clock();
    const headers = { 'Content-Type': 'application/json', 'X-Nexus-Event': o.event ?? 'message.received' };
    if (o.sig !== null) headers['X-Nexus-Signature'] = o.sig ?? sign(raw, t, o.secret);
    const r = await fetch(origin + WEBHOOK_PATH, { method: 'POST', headers, body: raw });
    return { status: r.status, body: await r.json() };
  };
  const state = async () => (await fetch(origin + '/api/whatsapp/receive-test/state')).json();
  const start = async () => (await fetch(origin + '/api/whatsapp/receive-test/start', { method: 'POST', headers: { Origin: origin } })).json();
  return { s, port, origin, post, state, start, close: () => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }) };
}

test('config: needs its own secret, never the API key, and a test sender', () => {
  assert.equal(loadReceiveConfig(ENV).configured, true);
  assert.equal(loadReceiveConfig({ ...ENV, BALAQY_WEBHOOK_SECRET: ENV.MNASEB_API_KEY + 'xxxxxxxxxxxxxxxx' }).configured, true);
  assert.equal(loadReceiveConfig({ ...ENV, BALAQY_WEBHOOK_SECRET: 'short' }).configured, false);
  assert.equal(loadReceiveConfig({ ...ENV, BALAQY_WEBHOOK_SECRET: 'same_secret_value_123', MNASEB_API_KEY: 'same_secret_value_123' }).configured, false);
  assert.equal(loadReceiveConfig({ ...ENV, BALAQY_WA_TEST_SENDER: '' }).configured, false);
});

test('valid signed event inside the window is accepted once and shown once, sender masked', async () => {
  let now = 1_800_000_000_000; const a = await server(() => now);
  assert.equal((await a.state()).state, 'idle');
  now += 1000; await a.start(); now += 5000;
  const r = await a.post(event(now));
  assert.deepEqual(r, { status: 200, body: { status: 'accepted' } });
  const dup = await a.post(event(now));
  assert.deepEqual(dup.body, { status: 'ignored' }, 'duplicate delivery is ignored');
  const first = await a.state();
  assert.equal(first.state, 'received'); assert.equal(first.text, 'اختبار وثيق 01'); assert.equal(first.from, '••••001');
  assert.ok(!JSON.stringify(first).includes('967700000001'));
  assert.equal((await a.state()).state, 'done');
  assert.equal(JSON.stringify(await a.state()).includes('اختبار'), false, 'text not retained after the single read');
  await a.close();
});

test('rejections: missing/invalid signature, wrong secret, tampered body, stale timestamp, bad JSON', async () => {
  let now = 1_800_000_000_000; const a = await server(() => now); await a.start();
  const raw = JSON.stringify(event(now));
  assert.equal((await a.post(raw, { sig: null })).status, 401);
  assert.equal((await a.post(raw, { sig: 'garbage' })).status, 401);
  assert.equal((await a.post(raw, { secret: 'another_secret_value_1234' })).status, 401);
  assert.equal((await a.post(raw, { sig: sign(raw.replace('01', '02'), now) })).status, 401);
  assert.equal((await a.post(raw, { sig: sign(raw, now).replace(/v1=./, 'v1=0') })).status, 401);
  assert.equal((await a.post(raw, { t: now - 10 * 60 * 1000 })).status, 401, 'stale/replayed');
  const bad = '{not json'; assert.equal((await a.post(bad)).status, 400);
  assert.equal((await a.state()).state, 'listening', 'nothing leaked through');
  await a.close();
});

test('ignored after verification: other session, missing session, other number, group, from_me, wrong text, wrong event, media, old message', async () => {
  let now = 1_800_000_000_000; const a = await server(() => now); now += 1000; await a.start(); now += 2000;
  const cases = [
    event(now, { session_key: 'flixses_suites' }), event(now, { session_key: 'maytest' }), (() => { const e = event(now); delete e.session_key; return e; })(),
    event(now, { remote_jid: '967711111111@s.whatsapp.net' }), event(now, { remote_jid: '120363000000@g.us' }),
    event(now, { from_me: true }), event(now, { content: { conversation: 'اختبار وثيق 02' } }), event(now, { message_type: 'imageMessage' }),
    (() => { const e = event(now); delete e.message_id; return e; })(), event(now, { message_id: '' }), event(now, { message_id: 7 }),
    (() => { const e = event(now); delete e.timestamp; return e; })(), event(now, { timestamp: 'soon' }), event(now, { timestamp: null }), event(now, { timestamp: now + 3_600_000 }),
    event(now, { timestamp: Math.floor((now - 60_000) / 1000) }),
  ];
  for (const c of cases) assert.deepEqual((await a.post(c)).body, { status: 'ignored' });
  assert.deepEqual((await a.post(event(now), { event: 'message.sent' })).body, { status: 'ignored' });
  assert.equal((await a.state()).state, 'listening');
  const ok = await a.post(event(now)); assert.equal(ok.body.status, 'accepted');
  await a.close();
});

test('no window, expired window: valid signed message is ignored', async () => {
  let now = 1_800_000_000_000; const a = await server(() => now);
  assert.deepEqual((await a.post(event(now))).body, { status: 'ignored' }, 'before start');
  await a.start(); now += 121_000;
  assert.deepEqual((await a.post(event(now))).body, { status: 'ignored' }, 'after 2 minutes');
  assert.equal((await a.state()).state, 'expired');
  await a.close();
});

test('only the webhook is reachable with a foreign Host; dashboard, QR and API stay loopback-only', async () => {
  const a = await server(() => Date.now());
  const get = (path, host, method = 'GET') => new Promise((ok) => http.request({ host: '127.0.0.1', port: a.port, path, method, headers: { Host: host } }, (r) => { r.resume(); ok(r.statusCode); }).end());
  for (const p of ['/', '/app.js', '/api/whatsapp/status', '/api/whatsapp/qr', '/api/whatsapp/receive-test/state']) assert.equal(await get(p, 'bot.example.com'), 404, p);
  assert.equal(await get(WEBHOOK_PATH, 'bot.example.com'), 405, 'webhook route is reachable (POST only)');
  assert.equal(await get('/', `127.0.0.1:${a.port}`), 200);
  const big = await new Promise((ok) => { const r = http.request({ host: '127.0.0.1', port: a.port, path: WEBHOOK_PATH, method: 'POST', headers: { Host: 'bot.example.com' } }, (x) => { x.resume(); ok(x.statusCode); }); r.on('error', () => ok('closed')); r.end(Buffer.alloc(70 * 1024, 65)); });
  assert.ok([413, 'closed'].includes(big));
  assert.equal((await fetch(a.origin + '/api/whatsapp/receive-test/start', { method: 'POST' })).status, 403, 'start needs same-origin');
  await a.close();
});

test('webhook is inert without configuration', async () => {
  const s = createApp(loadConfig({}), createReceiver(loadReceiveConfig({}))); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const r = await fetch(`http://127.0.0.1:${s.address().port}${WEBHOOK_PATH}`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 404); s.closeAllConnections(); s.close();
});

test('page: shows the message once, expiry and unconfigured states', async () => {
  const mk = (seq) => {
    const el = () => ({ textContent: '', hidden: true, disabled: false, handlers: {}, addEventListener(e, f) { this.handlers[e] = f; } });
    const n = { 'rx-status': el(), 'rx-result': el(), 'rx-start': el() }; let tick = null; const calls = [];
    const fetch = async (u, o = {}) => { calls.push((o.method || 'GET') + ' ' + u); return { json: async () => (u.endsWith('/start') ? { state: 'listening' } : seq.shift()) }; };
    const ch = Channel.initReceive({ $: (i) => n[i], fetch, setInterval: (f) => { tick = f; return 1; }, clearInterval: () => { tick = null; } });
    return { n, ch, calls, isPolling: () => tick !== null };
  };
  const a = mk([{ state: 'listening' }, { state: 'received', text: 'اختبار وثيق 01', from: '••••001' }]);
  await a.ch.start(); await a.ch.check(); assert.equal(a.n['rx-result'].hidden, true);
  await a.ch.check(); assert.equal(a.n['rx-result'].textContent, 'اختبار وثيق 01'); assert.equal(a.n['rx-result'].hidden, false); assert.equal(a.isPolling(), false);
  const b = mk([{ state: 'expired' }]); await b.ch.start(); await b.ch.check();
  assert.match(b.n['rx-status'].textContent, /انتهت النافذة/); assert.equal(b.n['rx-result'].hidden, true);
  assert.ok(a.calls.every((c) => !c.includes('qr')));
});

test('old message with a fresh signature is not shown (delivery time is never the message time)', async () => {
  let now = 1_800_000_000_000; const a = await server(() => now); now += 1000; await a.start(); now += 3000;
  const oldSec = event(now, { timestamp: Math.floor((now - 3_600_000) / 1000) });
  const oldMs = event(now, { timestamp: now - 3_600_000 });
  const noStamp = event(now); delete noStamp.timestamp;
  for (const e of [oldSec, oldMs, noStamp]) assert.deepEqual(await a.post(e, { t: now }), { status: 200, body: { status: 'ignored' } }, 'signature t is fresh, message is not');
  assert.equal((await a.state()).state, 'listening');
  // seconds and milliseconds are both understood for a message inside the window
  assert.equal((await a.post(event(now, { timestamp: now }))).body.status, 'accepted');
  await a.close();
});

test('redelivery of the same message_id after it was shown is not shown again, until a new window', async () => {
  let now = 1_800_000_000_000; const a = await server(() => now); now += 1000; await a.start(); now += 3000;
  const msg = event(now, { message_id: 'SAME-ID' });
  assert.equal((await a.post(msg)).body.status, 'accepted');
  assert.equal((await a.state()).state, 'received', 'shown once');
  now += 10_000; // Mnaseb retry: same message, re-signed with a new t
  assert.deepEqual((await a.post(msg, { t: now })).body, { status: 'ignored' });
  assert.equal((await a.state()).state, 'done', 'not shown a second time');
  // a new window starts clean: the same id is a fresh test (ids live in memory for one window only)
  await a.start(); now += 1000;
  assert.equal((await a.post(event(now, { message_id: 'SAME-ID' }))).body.status, 'accepted');
  await a.close();
});
