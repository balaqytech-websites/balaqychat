'use strict';
// Localhost-only bridge to the Mnaseb WhatsApp platform (https://whatsapp.mnaseb.com).
// Only documented endpoints are used (GET/POST /api/v1/sessions/, GET .../status, GET .../qr).
// The API key comes from the environment, is sent only upstream, and is never returned, stored or logged.
// QR payloads are relayed to the open page only; they are never stored or logged.
// Deliberately absent: sending messages, auto-replies, chat history, and deleting/re-linking sessions.

const { readBody } = require('./receive.cjs');
const { createSessionControl } = require('./whatsapp-session.cjs');
const STATUSES = new Set(['pending', 'connecting', 'connected', 'disconnected', 'banned']);
const KEY_PREFIX = 'balaqychat-test';
const DEFAULT_BASE = 'https://whatsapp.mnaseb.com';
const QR_MAX_MS = 5 * 60 * 1000;

function loadConfig(env = process.env) {
  const apiKey = String(env.MNASEB_API_KEY || '').trim();
  const sessionKey = String(env.BALAQY_WA_SESSION_KEY || KEY_PREFIX).trim();
  let base = String(env.MNASEB_BASE_URL || DEFAULT_BASE).trim().replace(/\/+$/, '');
  let problem = null;
  let url;
  try { url = new URL(base); } catch { problem = 'MNASEB_BASE_URL غير صالح.'; }
  if (url && url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    problem = 'MNASEB_BASE_URL يجب أن يكون https.';
  }
  // Guard rail: this tool may only touch its own test session, never a customer session.
  if (!/^[a-zA-Z0-9_-]+$/.test(sessionKey) || !sessionKey.startsWith(KEY_PREFIX)) {
    problem = `BALAQY_WA_SESSION_KEY يجب أن يبدأ بـ ${KEY_PREFIX}.`;
  }
  return { apiKey, sessionKey, base, problem, configured: Boolean(apiKey) && !problem };
}

class UpstreamError extends Error {
  constructor(kind, httpStatus) { super(kind); this.kind = kind; this.httpStatus = httpStatus; }
}

function classify(status) {
  if (status === 401) return 'auth';
  if (status === 403) return 'scope';
  if (status === 404) return 'not_found';
  if (status === 400) return 'rejected';
  return 'upstream';
}

async function call(cfg, method, path, body, signal) {
  let res;
  try {
    res = await fetch(cfg.base + '/api/v1' + path, {
      method, signal: signal || AbortSignal.timeout(15000), redirect: 'error',
      headers: { 'x-api-key': cfg.apiKey, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new UpstreamError('network'); }
  if (!res.ok) { await res.arrayBuffer().catch(() => {}); throw new UpstreamError(classify(res.status), res.status); }
  try { return await res.json(); } catch { throw new UpstreamError('upstream'); }
}

const clean = (status) => (STATUSES.has(status) ? status : null);

async function readStatus(cfg) {
  try {
    const data = await call(cfg, 'GET', `/sessions/${encodeURIComponent(cfg.sessionKey)}/status`);
    const status = clean(data && data.status);
    return status ? { state: status } : { state: 'error', reason: 'upstream' };
  } catch (e) {
    if (e.kind === 'not_found') return { state: 'no_session' };
    return { state: 'error', reason: e.kind };
  }
}

// Creates the dedicated test session if (and only if) it does not exist yet; otherwise resumes it.
async function ensureSession(cfg) {
  try {
    const list = await call(cfg, 'GET', '/sessions/');
    const found = Array.isArray(list && list.sessions) && list.sessions.some((s) => s && s.session_key === cfg.sessionKey);
    if (!found) await call(cfg, 'POST', '/sessions/', { session_key: cfg.sessionKey, display_name: 'BalaqyChat' });
    return await readStatus(cfg);
  } catch (e) { return { state: 'error', reason: e.kind }; }
}

function sse(res, event, data) { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }

async function relayQr(cfg, req, res, isCurrent = async () => true) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  res.on('close', stop);
  const timer = setTimeout(stop, QR_MAX_MS);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive',
    'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no',
  });
  let settled = false;
  try {
    const up = await fetch(`${cfg.base}/api/v1/sessions/${encodeURIComponent(cfg.sessionKey)}/qr`, {
      signal: ctl.signal, redirect: 'error', headers: { 'x-api-key': cfg.apiKey, Accept: 'text/event-stream' },
    });
    if (!up.ok || !up.body) { await up.arrayBuffer().catch(() => {}); sse(res, 'fail', { reason: classify(up.status) }); return; }
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of up.body) {
      buf += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
      let at;
      while ((at = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, at); buf = buf.slice(at + 2);
        let event = 'message'; let data = '';
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        let json; try { json = JSON.parse(data); } catch { continue; }
        if (!(await isCurrent())) {sse(res,'fail',{reason:'session_changed'});return;}
        if (event === 'qr' && json && typeof json.qr === 'string' && json.qr.length > 0 && json.qr.length <= 2000) {
          sse(res, 'qr', { qr: json.qr });
        } else if (event === 'status' && clean(json && json.status)) {
          const status = json.status;
          if (status === 'connected') {
            // Never claim "connected" on the stream's word alone; confirm with the status endpoint.
            const check = await readStatus(cfg);
            if (!(await isCurrent())) {sse(res,'fail',{reason:'session_changed'});return;}
            sse(res, 'status', { status: check.state === 'connected' ? 'connected' : 'unconfirmed' });
            settled = true;
          } else {
            sse(res, 'status', { status });
            if (status === 'disconnected' || status === 'banned') settled = true;
          }
        }
      }
      if (settled) break;
    }
    if (!settled) sse(res, 'fail', { reason: 'stream_ended' });
  } catch {
    if (!res.writableEnded && !res.destroyed) sse(res, 'fail', { reason: ctl.signal.aborted ? 'timeout' : 'network' });
  } finally {
    clearTimeout(timer); res.off('close', stop); ctl.abort();
    if (!res.writableEnded) res.end();
  }
}

function json(res, code, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

const PUBLIC_CONFIG = (cfg) => ({ configured: cfg.configured, problem: cfg.problem ? 'config' : null });

// Returns true when the request belonged to /api/whatsapp/*.
function handle(req, res, cfg, control) {
  const path = String(req.url || '').split('?')[0];
  if (!path.startsWith('/api/whatsapp/')) return false;
  const origin = req.headers.origin;
  if (!req.balaqyOrigin || (origin && origin !== req.balaqyOrigin)) {
    json(res, 403, { error: 'forbidden' }); return true;
  }
  const route = `${req.method} ${path}`;
  const known = ['GET /api/whatsapp/status', 'POST /api/whatsapp/connect', 'GET /api/whatsapp/qr', ...(control?['POST /api/whatsapp/disconnect']:[])];
  if (!known.includes(route)) { json(res, known.some((k) => k.endsWith(path)) ? 405 : 404, { error: 'not_found' }); return true; }
  if (route.startsWith('POST') && !origin) { json(res, 403, { error: 'forbidden' }); return true; }
  if(control && cfg.configured) {
    const fail=e=>json(res,e?.status||503,{state:'error',reason:e?.reason||'upstream'});
    if (route==='POST /api/whatsapp/disconnect') {
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')){
        json(res,415,{state:'error',reason:'invalid_request'});return true;
      }
      readBody(req,res,1024,async raw=>{
        let payload;
        try{payload=JSON.parse(raw);}catch{/* invalid */}
        if(payload?.confirm!=='disconnect-current'||!Number.isSafeInteger(payload.revision)||
          Object.keys(payload).some(k=>!['confirm','revision'].includes(k))){
          json(res,400,{state:'error',reason:'invalid_request'});return;
        }
        try{json(res,200,await control.unlink(payload.revision));}catch(e){fail(e);}
      });
      return true;
    }
    const blocked=(state)=>{
      if(route==='GET /api/whatsapp/qr'){
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
        sse(res,'fail',{reason:'unlink_pending'});res.end();
      }else json(res,200,{state:'unlink_pending',...control.info(state)});
    };
    (async()=>{
      if(route==='POST /api/whatsapp/connect') {
        return control.exclusive(async()=>{
          const s=await control.get();
          if(s.next)return blocked(s);
          const withSession=control.workingConfig(s);
          let out=await readStatus(withSession);
          if(out.state==='no_session') {
            try{
              await call(withSession,'POST','/sessions/',{session_key:s.key,display_name:'BalaqyChat'});
              out=await readStatus(withSession);
            }catch(e){out={state:'error',reason:e.kind||'upstream'};}
          }
          return json(res,200,{...out,...control.info(s)});
        });
      }
      const s=await control.get();
      if(s.next)return blocked(s);
      const withSession=control.workingConfig(s);
      if(route==='GET /api/whatsapp/qr') {
        return relayQr(withSession,req,res,async()=>await control.current()===s.key);
      }
      const out=await readStatus(withSession);
      const last=await control.get();
      if(last.version!==s.version || last.next){
        if(last.next)return blocked(last);
        return json(res,409,{state:'error',reason:'session_changed'});
      }
      return json(res,200,{...out,...control.info(s)});
    })().catch(fail);
    return true;
  }
  if (!cfg.configured) {
    if (route === 'GET /api/whatsapp/qr') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); sse(res, 'fail', { reason: 'not_configured' }); res.end(); return true; }
    json(res, 200, { state: 'not_configured', ...PUBLIC_CONFIG(cfg) }); return true;
  }
  if (route === 'GET /api/whatsapp/qr') { relayQr(cfg, req, res); return true; }
  const run = route === 'POST /api/whatsapp/connect' ? ensureSession : readStatus;
  run(cfg).then((out) => json(res, 200, out), () => json(res, 200, { state: 'error', reason: 'upstream' }));
  return true;
}

function sessionControl(cfg,env) {
  return createSessionControl(cfg,{env,inspect:readStatus,remove:async c=>{
    const data=await call(c,'DELETE','/sessions/'+encodeURIComponent(c.sessionKey));
    if(data?.success!==true)throw new UpstreamError('upstream');
  }});
}
module.exports = { handle, loadConfig, KEY_PREFIX, sessionControl };
