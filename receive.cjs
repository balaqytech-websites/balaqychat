'use strict';
// One-shot inbound test via a signed Mnaseb webhook. Nothing here sends, stores, logs or forwards.
// The accepted message lives only in memory until the page reads it once.
//
// Signature (confirmed against real deliveries in the Mayyun reference, not only the docs):
//   X-Nexus-Signature: "t=<unix_ms>,v1=<hex>", HMAC-SHA256 over "<t>.<raw body>" with the endpoint's signing secret.
//   Event type arrives in X-Nexus-Event.
// Payload shape (flat; top level confirmed from Mnaseb's runtime.events.js): session_key, message_id, timestamp,
// plus remote_jid, from_me, message_type, content.conversation. Missing/invalid session_key, message_id or
// timestamp => ignored. The webhook's delivery time (signature t) is NEVER used as the message time:
// Mnaseb re-signs retries, so an old message would look fresh.
const { createHash, createHmac, timingSafeEqual } = require('node:crypto');

const MAX_BODY = 64 * 1024;
const SKEW_MS = 5 * 60 * 1000;
const DM_JID = /^(\d{6,20})@s\.whatsapp\.net$/;

function loadReceiveConfig(env = process.env, sessionKey = 'balaqychat-test') {
  const secret = String(env.BALAQY_WEBHOOK_SECRET || '').trim();
  const sender = String(env.BALAQY_WA_TEST_SENDER || '').replace(/[^\d]/g, '');
  const expected = String(env.BALAQY_WA_TEST_TEXT || 'اختبار وثيق 01').trim();
  const windowMs = Number(env.BALAQY_WA_TEST_WINDOW_MS) || 120000;
  const apiKey = String(env.MNASEB_API_KEY || '').trim();
  const configured = secret.length >= 16 && secret !== apiKey && sender.length >= 6 && expected.length > 0;
  return { secret, sender, expected, windowMs, sessionKey, configured };
}

function verifySignature(raw, header, secret, now) {
  const m = /^\s*t=(\d{10,16})\s*,\s*v1=([0-9a-fA-F]{64})\s*$/.exec(String(header || ''));
  if (!m || !secret) return null;
  const expected = createHmac('sha256', secret).update(`${m[1]}.`).update(raw).digest();
  const given = Buffer.from(m[2], 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const t = Number(m[1]);
  if (Math.abs(now - t) > SKEW_MS) return null; // replay / stale delivery
  return t;
}

function toMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v.trim()) {
    if (/^\d+$/.test(v.trim())) return toMs(Number(v.trim()));
    const d = Date.parse(v); return Number.isNaN(d) ? null : d;
  }
  return null;
}

const mask = (digits) => '••••' + digits.slice(-3);

function createReceiver(cfg, clock = Date.now) {
  let win = null; // { startedAt, endsAt, result, seen:Set<sha256(message_id)> } - memory only, dropped with the window

  const open = () => win && !win.result && clock() <= win.endsAt;

  function start() {
    if (!cfg.configured) return { state: 'not_configured' };
    win = { startedAt: clock(), endsAt: clock() + cfg.windowMs, result: null, consumed: false, seen: new Set() };
    return state();
  }
  function state() {
    if (!cfg.configured) return { state: 'not_configured' };
    if (!win) return { state: 'idle', windowMs: cfg.windowMs };
    if (win.result) {
      if (win.consumed) return { state: 'done' };
      win.consumed = true; const r = win.result; win.result = { ...r, text: undefined }; // shown exactly once, then dropped
      return { state: 'received', text: r.text, from: r.from };
    }
    if (clock() > win.endsAt) return { state: 'expired' };
    return { state: 'listening', remainingMs: win.endsAt - clock() };
  }

  // Returns { code, body }. Ignored events always look identical to the sender (no oracle).
  function webhook(raw, headers) {
    if (!cfg.configured) return { code: 404, body: { error: 'not_found' } };
    const now = clock();
    const t = verifySignature(raw, headers['x-nexus-signature'], cfg.secret, now);
    if (t === null) return { code: 401, body: { error: 'invalid_signature' } };
    let p;
    try { p = JSON.parse(raw.toString('utf8')); } catch { return { code: 400, body: { error: 'invalid_body' } }; }
    const ignored = { code: 200, body: { status: 'ignored' } };
    if (!p || typeof p !== 'object' || Array.isArray(p)) return { code: 400, body: { error: 'invalid_body' } };
    if (headers['x-nexus-event'] !== 'message.received') return ignored;
    if (!open()) return ignored;
    if (typeof p.session_key !== 'string' || p.session_key !== cfg.sessionKey) return ignored; // missing or other session
    if (p.from_me !== false && p.from_me !== undefined) return ignored;
    const id = p.message_id;
    if (typeof id !== 'string' || id.length === 0 || id.length > 256) return ignored;
    const sent = toMs(p.timestamp); // seconds or milliseconds; no fallback to delivery time
    if (sent === null || sent < win.startedAt || sent > win.endsAt || sent > now + 60000) return ignored;
    const idKey = createHash('sha256').update(id).digest('hex');
    if (win.seen.has(idKey)) return ignored; // redelivery of a message already handled in this window
    const jid = DM_JID.exec(typeof p.remote_jid === 'string' ? p.remote_jid : '');
    if (!jid || jid[1] !== cfg.sender) return ignored; // groups, other numbers, Mayyun, our own number
    if (p.message_type !== 'conversation' || !p.content || typeof p.content.conversation !== 'string') return ignored;
    const text = p.content.conversation.trim();
    if (text !== cfg.expected) return ignored;
    win.seen.add(idKey);
    win.result = { text, from: mask(jid[1]) };
    return { code: 200, body: { status: 'accepted' } };
  }

  return { start, state, webhook };
}

const WEBHOOK_PATH = '/webhooks/whatsapp/balaqychat';

function sendJson(res, code, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

// The only route meant to be reachable from the internet (via a reverse proxy allow-listing this exact path).
function handleWebhook(req, res, receiver) {
  if (String(req.url || '').split('?')[0] !== WEBHOOK_PATH) return false;
  if (req.method !== 'POST') { sendJson(res, 405, { error: 'method_not_allowed' }); return true; }
  readBody(req, res, MAX_BODY, async raw => {
    try {
      const out = await receiver.webhook(raw, {
        'x-nexus-signature': req.headers['x-nexus-signature'], 'x-nexus-event': req.headers['x-nexus-event'],
      });
      sendJson(res, out.code, out.body);
    } catch { sendJson(res, 503, { error: 'temporarily_unavailable' }); }
  });
  return true;
}

function readBody(req, res, limit, consume) {
  const chunks = []; let size = 0; let dead = false;
  req.on('data', c => {
    if (dead) return;
    size += c.length;
    if (size > limit) { dead = true; chunks.length = 0; sendJson(res, 413, { error: 'too_large' }); return; }
    chunks.push(c);
  });
  req.on('end', () => { if (!dead) consume(Buffer.concat(chunks)); });
  req.on('error', () => {});
}

// Page-facing routes (loopback only; Host/Origin checked by the caller's gate).
function handleLocal(req, res, receiver) {
  const path = String(req.url || '').split('?')[0];
  if (path === '/api/whatsapp/receive-test/start' && req.method === 'POST') {
    const origin = req.headers.origin; const host = req.headers.host;
    if (!origin || origin !== 'http://' + host) { sendJson(res, 403, { error: 'forbidden' }); return true; }
    sendJson(res, 200, receiver.start()); return true;
  }
  if (path === '/api/whatsapp/receive-test/state' && req.method === 'GET') { sendJson(res, 200, receiver.state()); return true; }
  return false;
}

module.exports = { createReceiver, loadReceiveConfig, handleWebhook, handleLocal, verifySignature, WEBHOOK_PATH, sendJson, readBody };
