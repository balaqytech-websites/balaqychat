// WhatsApp channel panel. Talks only to this app's own server (/api/whatsapp/*); never to the platform
// directly, and never holds the API key. The QR is drawn on a canvas and cleared as soon as it is
// no longer needed; it is never stored in localStorage, the DOM as text, or logs.
(function (root) {
  'use strict';
  const REASONS = {
    not_configured: 'مفتاح المنصة غير مضبوط على الخادم (MNASEB_API_KEY).',
    auth: 'رفضت المنصة المفتاح (غير صالح أو منتهٍ).',
    scope: 'المفتاح ينقصه صلاحية sessions:read أو sessions:write.',
    rejected: 'رفضت المنصة الطلب (مفتاح الجلسة مستخدم أو تجاوز الحد).',
    not_found: 'لم تجد المنصة جلسة الاختبار.',
    network: 'تعذّر الوصول إلى المنصة.',
    upstream: 'ردّت المنصة بخطأ غير متوقع.',
    stream_ended: 'انقطع بثّ الرمز قبل اكتمال الربط.',
    timeout: 'انتهت مهلة انتظار المسح.',
    config: 'إعداد الخادم غير صالح.',
    banned: 'أبلغت المنصة أن الرقم محظور أو مرفوض.',
  };

  function init(env) {
    const { $, fetch: doFetch, EventSource: ES, qr, expireMs = 60000 } = env;
    const setT = env.setTimeout || setTimeout; const clearT = env.clearTimeout || clearTimeout;
    let source = null; let timer = null; let busy = false;

    function show(state, title, detail, opts = {}) {
      $('wa-pill-text').textContent = title;
      $('wa-pill').dataset.state = state;
      $('wa-detail').textContent = detail || '';
      $('wa-qr-box').hidden = !opts.qr;
      if (!opts.qr) qr.clear($('wa-qr'));
      $('wa-start').hidden = Boolean(opts.hideButton);
      $('wa-start').disabled = Boolean(opts.busy);
      $('wa-start').textContent = opts.button || 'اربط واتساب';
    }
    function stop() {
      if (source) { source.close(); source = null; }
      if (timer) { clearT(timer); timer = null; }
    }
    function armExpiry() {
      if (timer) clearT(timer);
      timer = setT(() => { stop(); busy = false; show('expired', 'انتهى الرمز', 'لم يُمسح الرمز في الوقت المحدد. اطلب رمزًا جديدًا.', { button: 'اطلب رمزًا جديدًا' }); }, expireMs);
    }
    const fail = (reason) => { stop(); busy = false; show('failed', 'فشل الربط', REASONS[reason] || REASONS.upstream, { button: 'حاول مرة أخرى' }); };
    function connected() {
      stop(); busy = false;
      show('connected', 'متصل', 'أكدت منصة مناسب أن واتساب متصل. أضف الكلمات والأجوبة في «الردود التلقائية».', { hideButton: true });
    }

    function openStream() {
      source = new ES('/api/whatsapp/qr');
      armExpiry();
      show('waiting', 'بانتظار المسح', 'جارٍ طلب الرمز من المنصة…', { busy: true });
      const parse = (e) => { try { return JSON.parse(e.data); } catch { return null; } };
      source.addEventListener('qr', (e) => {
        const d = parse(e);
        if (!d || typeof d.qr !== 'string') return;
        try { qr.draw($('wa-qr'), d.qr); } catch { fail('upstream'); return; }
        armExpiry();
        show('waiting', 'بانتظار المسح', 'واتساب ← الإعدادات ← الأجهزة المرتبطة ← ربط جهاز، ثم امسح الرمز. يتجدد الرمز تلقائيًا.', { qr: true, busy: true });
      });
      source.addEventListener('status', (e) => {
        const d = parse(e); const s = d && d.status;
        if (s === 'connected') connected();
        else if (s === 'unconfirmed') fail('upstream');
        else if (s === 'disconnected') { stop(); busy = false; show('expired', 'انتهى الرمز', 'أُغلقت جلسة الربط قبل اكتمال المسح. اطلب رمزًا جديدًا.', { button: 'اطلب رمزًا جديدًا' }); }
        else if (s === 'banned') fail('banned');
      });
      source.addEventListener('fail', (e) => {
        const d = parse(e); const reason = d && d.reason;
        if (reason === 'timeout') { stop(); busy = false; show('expired', 'انتهى الرمز', REASONS.timeout, { button: 'اطلب رمزًا جديدًا' }); } else fail(reason);
      });
      source.onerror = () => { if (source) fail('network'); };
    }

    async function start() {
      if (busy) return;
      busy = true; stop();
      show('waiting', 'جارٍ الاتصال', 'نجهّز جلسة الاختبار على المنصة…', { busy: true });
      let out;
      try {
        const res = await doFetch('/api/whatsapp/connect', { method: 'POST' });
        out = await res.json();
      } catch { fail('network'); return; }
      if (out.state === 'connected') connected();
      else if (out.state === 'not_configured') fail('not_configured');
      else if (out.state === 'error') fail(out.reason);
      else if (out.state === 'banned') fail('banned');
      else openStream();
    }

    async function refresh() {
      try {
        const out = await (await doFetch('/api/whatsapp/status')).json();
        if (out.state === 'connected') connected();
        else if (out.state === 'not_configured') show('idle', 'غير متصلة', REASONS.not_configured, { hideButton: true });
        else if (!busy) show('idle', 'غير متصلة', '', {});
      } catch { show('idle', 'غير متصلة', '', {}); }
    }

    $('wa-start').addEventListener('click', start);
    refresh();
    return { start, refresh, stop };
  }

  // One-shot receive test: starts a 2-minute server-side window, then polls local state. Nothing is stored here.
  function initReceive(env) {
    const { $, fetch: doFetch } = env;
    const setI = env.setInterval || setInterval; const clearI = env.clearInterval || clearInterval;
    let poll = null;
    const say = (t) => { $('rx-status').textContent = t; };
    const done = () => { if (poll) { clearI(poll); poll = null; } $('rx-start').disabled = false; };
    async function check() {
      let out;
      try { out = await (await doFetch('/api/whatsapp/receive-test/state')).json(); } catch { done(); say('تعذّر قراءة حالة الاختبار.'); return; }
      if (out.state === 'listening') say('بانتظار الرسالة… (نافذة دقيقتين)');
      else if (out.state === 'received') {
        done(); say('وصلت الرسالة من ' + out.from + ':');
        $('rx-result').textContent = out.text; $('rx-result').hidden = false;
      } else if (out.state === 'expired') { done(); say('انتهت النافذة دون رسالة مطابقة.'); }
      else if (out.state === 'not_configured') { done(); say('الاستقبال غير مضبوط على الخادم (BALAQY_WEBHOOK_SECRET وBALAQY_WA_TEST_SENDER).'); }
      else done();
    }
    async function start() {
      if (poll) return;
      $('rx-result').hidden = true; $('rx-result').textContent = ''; $('rx-start').disabled = true;
      let out;
      try { out = await (await doFetch('/api/whatsapp/receive-test/start', { method: 'POST' })).json(); } catch { done(); say('تعذّر بدء الاختبار.'); return; }
      if (out.state === 'not_configured') { done(); say('الاستقبال غير مضبوط على الخادم (BALAQY_WEBHOOK_SECRET وBALAQY_WA_TEST_SENDER).'); return; }
      say('بانتظار الرسالة… (نافذة دقيقتين)');
      poll = setI(check, 2000);
    }
    $('rx-start').addEventListener('click', start);
    return { start, check };
  }

  const api = { init, initReceive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BalaqyChannel = api;
  if (typeof document !== 'undefined' && root.EventSource && root.BalaqyQR) {
    document.addEventListener('DOMContentLoaded', () => {
      const $ = (id) => document.getElementById(id);
      init({ $, fetch: (p, options) => root.fetch(p.slice(1), options), EventSource: function (p) { return new root.EventSource(p.slice(1)); }, qr: root.BalaqyQR });
      if ($('rx-start')) initReceive({ $, fetch: root.fetch.bind(root) });
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
