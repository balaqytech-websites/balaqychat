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
    session_changed:'تغيّر الربط من نافذة أخرى. حدّث الصفحة قبل المحاولة.',
    session_busy:'هناك عملية ربط أو فصل جارية. انتظر قليلًا.',
    session_storage:'تعذّر قراءة إعداد جلسة بلاقي شات.',
    unlink_pending:'الفصل لم يتأكد بعد. أعد طلب الفصل من اللوحة.',
    relink_unavailable:'الفصل من اللوحة غير متاح في هذا الإعداد.',
    invalid_request:'تعذّر التحقق من طلب الفصل. حدّث الصفحة.',
  };

  function init(env) {
    const { $, fetch: doFetch, EventSource: ES, qr, expireMs = 60000 } = env;
    const setT = env.setTimeout || setTimeout; const clearT = env.clearTimeout || clearTimeout;
    let source = null; let timer = null; let busy = false; let revision = null; let canUnlink = false; let pending = false; const unlink = $('wa-disconnect');

    function show(state, title, detail, opts = {}) {
      $('wa-pill-text').textContent = title;
      $('wa-pill').dataset.state = state;
      $('wa-detail').textContent = detail || '';
      $('wa-qr-box').hidden = !opts.qr;
      if (!opts.qr) qr.clear($('wa-qr'));
      $('wa-start').hidden = Boolean(opts.hideButton);
      $('wa-start').disabled = Boolean(opts.busy);
      $('wa-start').textContent = opts.button || 'اربط واتساب';
      if(unlink) {
        unlink.hidden = !canUnlink || !(opts.allowUnlink || state==='connected' || state==='unlink-pending');
        unlink.disabled = Boolean(opts.busy);
        unlink.textContent = pending ? 'إعادة محاولة الفصل' : 'فصل الاتصال';
      }
    }
    function take(out) {
      if(Number.isSafeInteger(out?.sessionRevision))revision=out.sessionRevision;
      if(typeof out?.canDisconnect==='boolean')canUnlink=out.canDisconnect;
    }
    function unlinkPending(out) {
      stop();busy=false;pending=true;
      show('unlink-pending','الفصل لم يتأكد',REASONS[out?.reason]||REASONS.unlink_pending,{hideButton:true});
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
      stop(); busy = false; pending=false;
      show('connected', 'متصل', 'أكدت منصة مناسب أن واتساب متصل. يمكنك فصله من هنا عند تغيير الجوال.', { hideButton: true });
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
      take(out);
      if (out.state === 'unlink_pending') unlinkPending(out);
      else if (out.state === 'connected') connected();
      else if (out.state === 'not_configured') fail('not_configured');
      else if (out.state === 'error') fail(out.reason);
      else if (out.state === 'banned') fail('banned');
      else openStream();
    }

    async function refresh() {
      try {
        const out = await (await doFetch('/api/whatsapp/status')).json();
        if (busy) return;
        take(out);
        if(out.state==='unlink_pending') unlinkPending(out);
        else if (out.state === 'connected') connected();
        else if (out.state === 'not_configured') show('idle', 'غير متصلة', REASONS.not_configured, { hideButton: true });
        else if (!busy) show('idle', 'غير متصلة', '', {allowUnlink:['connecting','pending','disconnected','banned'].includes(out.state)});
      } catch { show('idle', 'غير متصلة', '', {}); }
    }

    async function disconnect() {
      if(!unlink || unlink.hidden || busy || !canUnlink || revision===null) return;
      const ask=env.confirm || root.confirm;
      const message = pending ? 'أعيد محاولة فصل جلسة بلاقي شات الحالية؟' :
        'فصل اتصال بلاقي شات بالرقم الحالي؟ ستتوقف الردود على هذا الرقم، وتحتاج إلى مسح QR لربط أي رقم من جديد. تبقى الردود المحفوظة كما هي.';
      if(!ask || !ask(message)) return;
      busy=true;stop();show('waiting','جارٍ فصل الاتصال','ننتظر تأكيد منصة مناسب…',{hideButton:true,busy:true,allowUnlink:true});
      try{
        const r=await doFetch('/api/whatsapp/disconnect',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({confirm:'disconnect-current',revision})});
        const out=await r.json();take(out);
        if(out.state==='unlinked'){
          busy=false;pending=false;
          show('idle','تم فصل بلاقي شات','الردود المحفوظة بقيت كما هي. اربط الجوال الثاني بالرمز. إن بقي الجهاز القديم ظاهرًا في «الأجهزة المرتبطة»، أزله من واتساب على الجوال القديم.',{button:'اربط جوالًا آخر'});
        } else if(out.state==='unlink_pending'||!r.ok&&out.reason==='session_storage')unlinkPending(out);
        else {
          busy=false;
          show('failed','لم يتم الفصل',REASONS[out.reason]||REASONS.upstream,{hideButton:true,allowUnlink:true});
        }
      }catch{unlinkPending({reason:'network'});}
    }
    if(unlink)unlink.addEventListener('click',disconnect);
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
