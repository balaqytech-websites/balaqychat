'use strict';
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { readBody, sendJson } = require('./receive.cjs');

const COOKIE = '__Host-balaqy_admin';
const AGE = 12 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest();
const flags = 'Path=/; Secure; HttpOnly; SameSite=Strict';
function redirect(res, to, cookies) {
  res.writeHead(303, {'Location':to,'Cache-Control':'private, no-store',...(cookies && {'Set-Cookie':cookies})}).end();
}

function createPanelAuth(env = process.env, clock = Date.now) {
  const panelHost = env.BALAQY_PANEL_HOST || '';
  const hash = env.BALAQY_PANEL_HASH || '';
  const configured = /^[a-f0-9]{64}$/.test(hash) && /^[a-z0-9.-]+$/.test(panelHost);
  const sessions = new Map(), actors = new Map();
  let global = {at:0, attempts:0};
  const getCookie = req => {
    const matches = String(req.headers.cookie || '').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(COOKIE.length+1);
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? digest(token).toString('hex') : null;
  };
  function limit(req) {
    const now = clock();
    // CF-Connecting-IP is present behind the configured Cloudflare proxy. Keep a global cap too.
    const raw = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
    const ip = /^[a-f0-9:.]{1,48}$/i.test(raw) ? raw : 'unknown';
    for (const [k,v] of actors) if (v.at + 60000 <= now) actors.delete(k);
    if (global.at + 60000 <= now) global = {at:now, attempts:0};
    const window = actors.get(ip) || {at:now,attempts:0};
    if (window.attempts >= 10 || global.attempts >= 100) return false;
    window.attempts++; global.attempts++; actors.set(ip,window);
    return true;
  }
  async function render(res, error, head) {
    try {
      const file = await readFile(join(__dirname,'login.html'),'utf8');
      const body = Buffer.from(file.replace('<!--LOGIN_ERROR-->',error ?
        '<p class="login-error" role="alert">اسم المستخدم أو كلمة المرور غير صحيحة.</p>' : ''));
      res.writeHead(200,{
        'Content-Type':'text/html; charset=utf-8','Content-Length':body.length,'Cache-Control':'private, no-store',
        'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'sha256-wyE5fA9el2huh/WN+WpYzvZuWQgDDWZM86lVu9iSsq8='; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        // A native form POST can send Origin: null under no-referrer.
        // Keep the origin for the same-origin form, but not for external destinations.
        'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin',
      }).end(head ? undefined : body);
    } catch { res.writeHead(500).end(); }
  }
  function guard(req,res) {
    const host = String(req.headers.host || '');
    const port = req.socket.localPort;
    if (['127.0.0.1:'+port,'localhost:'+port].includes(host)) {
      req.balaqyOrigin='http://'+host;
      return true;
    }
    const [path,query] = String(req.url || '').split('?',2);
    if (!configured || host !== panelHost || !path.startsWith('/panel/')) {
      res.writeHead(404,{'Cache-Control':'no-store'}).end(); return false;
    }
    req.balaqyOrigin='https://'+host;
    const token = getCookie(req), now = clock();
    for (const [id,expires] of sessions) if (expires <= now) sessions.delete(id);
    const authenticated = token && sessions.has(token);
    if (path === '/panel/login') {
      if (['GET','HEAD'].includes(req.method)) {
        if (authenticated) redirect(res,'/panel/');
        else render(res,new URLSearchParams(query).get('error')==='1',req.method==='HEAD');
      } else if (req.method === 'POST') {
        if (req.headers.origin !== req.balaqyOrigin ||
            !/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
          sendJson(res,403,{error:'forbidden'}); return false;
        }
        if (!limit(req)) {
          res.writeHead(429,{'Content-Type':'text/plain; charset=utf-8','Retry-After':'60','Cache-Control':'no-store'})
            .end('محاولات كثيرة. انتظر دقيقة ثم حاول مجددًا.'); return false;
        }
        readBody(req,res,4096,raw=>{
          const form = new URLSearchParams(raw.toString('utf8'));
          const password = form.get('password') || '';
          const same = timingSafeEqual(digest(password),Buffer.from(hash,'hex'));
          if (form.get('username') !== 'admin' || !same) { redirect(res,'/panel/login?error=1'); return; }
          if (authenticated) sessions.delete(token);
          if (sessions.size >= 24) sessions.delete(sessions.keys().next().value);
          const fresh = randomBytes(32).toString('base64url');
          sessions.set(digest(fresh).toString('hex'),clock()+AGE);
          redirect(res,'/panel/',COOKIE+'='+fresh+'; Max-Age='+ AGE/1000 +'; '+flags);
        });
      } else sendJson(res,405,{error:'method_not_allowed'});
      return false;
    }
    if (path === '/panel/logout') {
      if (req.method !== 'POST' || req.headers.origin !== req.balaqyOrigin) { sendJson(res,403,{error:'forbidden'}); return false; }
      if (token) sessions.delete(token);
      redirect(res,'/panel/login',COOKIE+'=; Max-Age=0; '+flags);
      return false;
    }
    if (!authenticated && !(path === '/panel/style.css' && ['GET','HEAD'].includes(req.method))) {
      if (['/panel/','/panel/index.html'].includes(path) && ['GET','HEAD'].includes(req.method)) redirect(res,'/panel/login');
      else sendJson(res,401,{error:'login_required'});
      return false;
    }
    req.url = req.url.slice('/panel'.length);
    return true;
  }
  return guard;
}
module.exports = { createPanelAuth };
