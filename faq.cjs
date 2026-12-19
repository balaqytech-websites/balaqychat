'use strict';
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { dirname, join } = require('node:path');
const { verifySignature, sendJson, readBody } = require('./receive.cjs');
const { compile, normalize } = require('./faq-match.cjs');
const { createGeminiFaq } = require('./gemini-faq.cjs');
const { journeyRules, journeySelect } = require('./wathik-journey.cjs');
const DB_LIMIT = 1024 * 1024;
const FRESH_MS = 5 * 60 * 1000;
const SALES_TTL_MS = 30 * 60 * 1000;
const SALES_MAX = 1000;
const clean = value => value.normalize('NFKC').replace(/[\u0640\u064B-\u065F\u0670]/gu, '')
  .replace(/[أإآٱ]/gu, 'ا').trim().replace(/\s+/gu, ' ').toLowerCase();
const digest = value => createHash('sha256').update(value).digest('hex');
const blank = () => ({ revision: 0, enabled: false, since: null, rules: [] });

function validate(doc) {
  if (!doc || typeof doc.enabled !== 'boolean' || !Array.isArray(doc.rules) || doc.rules.length > 150) throw new Error('invalid');
  if (doc.localOnly !== undefined && typeof doc.localOnly !== 'boolean') throw new Error('invalid');
  const keys = new Set();
  const rules = doc.rules.map(r => {
    if (!r || typeof r.keyword !== 'string' || typeof r.answer !== 'string' || typeof r.question !== 'string'
       || r.keyword.length > 120 || r.answer.length > 1800 || r.question.length > 180 || !r.answer.trim()
       || /[\u0000-\u001f\u007f]/u.test(r.keyword) || !clean(r.keyword)) throw new Error('invalid');
    const key = clean(r.keyword);
    if (keys.has(key)) throw new Error('duplicate');
    keys.add(key);
    const aliases = r.aliases ?? [];
    if (!Array.isArray(aliases) || aliases.length > 12 || aliases.some(a =>
      typeof a !== 'string' || a.length > 120 || /[\u0000-\u001f\u007f]/u.test(a) || !normalize(a))) throw new Error('invalid');
    const seen = new Set();
    const unique = aliases.map(a => a.trim()).filter(a => {
      const n = normalize(a);
      if (seen.has(n)) return false;
      seen.add(n); return true;
    });
    return { keyword: r.keyword.trim(), question: r.question.trim(), answer: r.answer.trim(), ...(unique.length ? {aliases:unique} : {}) };
  });
  if (doc.enabled && !rules.length) throw new Error('empty');
  return { enabled: doc.enabled, ...(doc.localOnly !== undefined ? {localOnly:doc.localOnly} : {}), rules };
}

function createStore(file, clock = Date.now) {
  let queue = Promise.resolve();
  async function get() {
    let raw;
    try { raw = await fs.readFile(file); } catch (e) { if (e.code === 'ENOENT') return blank(); throw e; }
    if (raw.length > DB_LIMIT) throw new Error('corrupt');
    const doc = JSON.parse(raw);
    if (!Number.isSafeInteger(doc.revision) || doc.revision < 1 ||
      (doc.enabled && (!Number.isSafeInteger(doc.since) || doc.since <= 0))) throw new Error('corrupt');
    return { ...validate(doc), revision: doc.revision, since: doc.enabled ? doc.since : null };
  }
  function set(input) {
    const run = queue.then(async () => {
      const prev = await get();
      if (!input || input.revision !== prev.revision) throw new Error('conflict');
      const doc = { ...validate({ ...input, localOnly: input.localOnly === undefined ? prev.localOnly : input.localOnly }), revision: prev.revision + 1, since: input.enabled ? clock() : null };
      await fs.mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const temp = file + '.' + randomUUID();
      try {
        await fs.writeFile(temp, JSON.stringify(doc), { flag: 'wx', mode: 0o600, flush: true });
        await fs.rename(temp, file);
      } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
      return doc;
    });
    queue = run.catch(() => {});
    return run;
  }
  return { get, set };
}

function createFaq({ config, env = process.env, clock = Date.now, doFetch = fetch, store, assistant, geminiFetch, currentSession = async () => config.sessionKey } = {}) {
  const file = env.BALAQY_FAQ_FILE || join(env.STATE_DIRECTORY || join(__dirname, 'data'), 'faq.json');
  store ||= createStore(file, clock);
  const secret = String(env.BALAQY_WEBHOOK_SECRET || '').trim();
  const ready = config.configured && secret.length >= 16 && secret !== config.apiKey;
  const ignore = { code: 200, body: { status: 'ignored' } };
  const gemini = createGeminiFaq({env,clock,doFetch:geminiFetch});
  const recent = new Map();
  const quietUntil = new Map();
  // Only counts and a time-supplied flag; no inbound message or contact details.
  const sales = new Map();
  let compiled, revision, journeyActive, inflight = 0;
  async function webhook(raw, headers) {
    const now = clock();
    if (secret.length < 16 || secret === config.apiKey) return { code: 404, body: { error: 'not_found' } };
    if (verifySignature(raw, headers['x-nexus-signature'], secret, now) === null) return { code: 401, body: { error: 'invalid_signature' } };
    if (!ready || headers['x-nexus-event'] !== 'message.received') return ignore;
    let p;
    try { p = JSON.parse(raw); } catch { return { code: 400, body: { error: 'invalid_body' } }; }
    if (!p || typeof p.session_key !== 'string' || p.from_me !== false ||
        typeof p.remote_jid !== 'string' || !/^\d{6,20}@(s\.whatsapp\.net|lid)$/.test(p.remote_jid) ||
        typeof p.message_id !== 'string' || !p.message_id.trim() || p.message_id.length > 256) return ignore;
    const text = p.message_type === 'conversation' ? p.content?.conversation :
      p.message_type === 'extendedTextMessage' ? p.content?.extendedTextMessage?.text : null;
    if (typeof text !== 'string' || text.length > 600 || !text.trim()) return ignore;
    if (!/^[0-9]{10,13}$/.test(String(p.timestamp))) return ignore;
    const t = Number(p.timestamp);
    const ms = t < 1e12 ? t * 1000 : t;
    if (ms < now - FRESH_MS || ms > now + 30000) return ignore;
    let sessionKey;
    try{sessionKey=await currentSession();}catch{return {code:503,body:{error:'session_unavailable'}};}
    if(!sessionKey||p.session_key!==sessionKey)return ignore;
    const doc = await store.get();

    const useJourney = env.BALAQY_WATHIK_JOURNEY === 'true' && doc.localOnly === true;
    if (!compiled || doc.revision !== revision || journeyActive !== useJourney) {
      compiled = compile(useJourney ? journeyRules(doc.rules) : doc.rules, clean);
      revision = doc.revision;
      journeyActive = useJourney;
    }
    const salesKey = useJourney ? digest(JSON.stringify([sessionKey,p.remote_jid])) : null;
    const previousSale = salesKey ? sales.get(salesKey) : undefined;
    const state = previousSale?.expires > now ? previousSale.state : null;
    const selected = useJourney ? journeySelect(text, value=>compiled(value,true), state) : compiled(text, doc.localOnly === true);
    if ((doc.localOnly === true || selected.text) && (!doc.enabled || ms < Math.floor(doc.since / 1000) * 1000)) return ignore;
    if (!selected.text && (doc.localOnly === true || !assistant)) return ignore;
    const chat = ['fallback','greeting','handoff'].includes(selected.kind) ? digest(selected.kind+':'+p.remote_jid) : null;
    if (chat) {
      for (const [k, until] of quietUntil) if (until <= now) quietUntil.delete(k);
      if (quietUntil.has(chat) || quietUntil.size >= 3000) return ignore;
    }
    const id = 'balaqyfaq-' + digest(JSON.stringify([sessionKey, p.remote_jid, p.message_id]));
    for (const [k, until] of recent) if (until <= now) recent.delete(k);
    if (recent.has(id)) return ignore;
    if (inflight >= 12 || recent.size >= 5000) return { code: 503, body: { error: 'busy' } };
    recent.set(id, now + FRESH_MS + 30000);
    inflight++;
    try {
      if (chat) quietUntil.set(chat, now + 45000);
      const picked = doc.localOnly === true && selected.candidates?.length
        ? await gemini.choose(text,selected.candidates,p.remote_jid,doc.revision) : null;
      const reply = picked ?? selected.text ?? (await assistant.respond(text, {chat:p.remote_jid,id,sent:ms})).text;
      if (!reply) { recent.delete(id); return ignore; }
      // Reuse a stable receipt key even when the webhook is retried or this process restarts.
      if(await currentSession()!==sessionKey) { recent.delete(id); if(chat)quietUntil.delete(chat); return ignore; }
      const result = await doFetch(config.base + '/api/v1/messages/text', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
        headers: { 'x-api-key': config.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_key: sessionKey, recipient_jid: p.remote_jid,
          idempotency_key: id, text: reply }),
      });
      await result.body?.cancel().catch(() => {});
      if (result.status === 202) {
        if(salesKey && Object.hasOwn(selected,'salesState') && previousSale === sales.get(salesKey)) {
          sales.delete(salesKey);
          if(selected.salesState){
            if(sales.size>=SALES_MAX) sales.delete(sales.keys().next().value);
            sales.set(salesKey,{state:selected.salesState,expires:now+SALES_TTL_MS});
          }
        }
        return { code: 200, body: { status: 'queued' } };
      }
      recent.delete(id);
      if (chat) quietUntil.delete(chat);
      return { code: 503, body: { error: 'reply_unavailable' } };
    } catch {
      recent.delete(id);
      if (chat) quietUntil.delete(chat);
      return { code: 503, body: { error: 'reply_unavailable' } };
    } finally { inflight--; }
  }

  function handle(req, res) {
    if (req.url !== '/api/faq') return false;
    if (req.method === 'GET') {
      store.get().then(doc => sendJson(res, 200, { ...doc, ready, ...(gemini.ready && doc.enabled && doc.localOnly === true ? {geminiReady:true} : {}) }), () => sendJson(res, 500, { error: 'storage' }));
    } else if (req.method === 'PUT') {
      if (req.headers.origin !== req.balaqyOrigin || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
        sendJson(res, 403, { error: 'forbidden' }); return true;
      }
      readBody(req, res, DB_LIMIT, async raw => {
        let input;
        try { input = JSON.parse(raw); } catch { sendJson(res, 400, { error: 'invalid' }); return; }
        if (input?.enabled && !ready) { sendJson(res, 409, { error: 'not_ready' }); return; }
        try { sendJson(res, 200, { ...(await store.set(input)), ready }); }
        catch (e) {
          const known = ['conflict','invalid','duplicate','empty'];
          sendJson(res, e.message === 'conflict' ? 409 : known.includes(e.message) ? 400 : 500,
            { error: known.includes(e.message) ? e.message : 'storage' });
        }
      });
    } else sendJson(res, 405, { error: 'method_not_allowed' });
    return true;
  }
  return { webhook, handle };
}
module.exports = { clean, createStore, createFaq };
