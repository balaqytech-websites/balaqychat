'use strict';
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  const ui=window.BalaqyUI;
  const pager=ui.page('faq',drawRows);
  let doc = null, editing = null, busy = false;
  const say = text => {
    $('faq-status').textContent=text;
    $('faq-editor-status').textContent=text;
    $('faq-settings-status').textContent=text;
  };
  const fields = ['key','question','answer','aliases'];
  const errors = {
    duplicate: 'هذه العبارة موجودة. عدّل الرد المحفوظ بدل إضافته مرة ثانية.',
    conflict: 'تغيّرت الردود من نافذة أخرى. حدّث الصفحة وأعد التعديل.',
    empty: 'أضف ردًا واحدًا على الأقل قبل التفعيل.',
    not_ready: 'إعداد واتساب والاستقبال غير مكتمل.',
    invalid: 'تأكد من العبارة ونص الرد ومن عدد الردود (١٥٠ كحد أقصى).',
    storage: 'تعذّر حفظ الردود. لم يغيّر النظام إعدادك.',
  };
  function clear() {
    $('faq-form').reset();
    editing = null;
    $('faq-editor-dialog-title').textContent='رد جديد';
    const details=$('faq-form').querySelector('.form-details');
    if(details) details.open=false;
  }
  function button(label, handler) {
    const node = document.createElement('button');
    node.textContent = label; node.type = 'button'; node.className = 'secondary';
    node.addEventListener('click', handler);
    return node;
  }
  function controls() {
    $('faq-new').disabled = !doc || busy;
    $('faq-save').disabled = !doc || busy;
    $('faq-local-toggle').disabled = !doc || busy;
    $('faq-import').disabled = !doc || busy;
    $('faq-toggle').disabled = !doc || busy || (!doc.enabled && (!doc.ready || !doc.rules.length));
  }
  function renderAgentStatus() {
    const box=$('faq-agent-v2'), v=doc?.agentV3??doc?.agentV2;
    if (!box) return;
    box.hidden=v?.enabled!==true && !v?.configurationError;
    if(box.hidden) return;
    const n=x=>Number.isFinite(x)&&x>=0?ui.number.format(x):'—';
    $('faq-agent-version').textContent=doc.agentV3?'محرك المساعد الذكي (V3)':'محرك المساعد الذكي (V2)';
    $('faq-agent-v2-control').hidden=v.enabled!==true;
    $('faq-agent-v2-pilot').textContent=v.configurationError==='conflicting_switches'?'تعذر التفعيل: أوقف أحد المحركين أولًا.':v.configurationError==='invalid_test_jid'?'تعذر تفعيل المساعد: إعداد رقم الاختبار غير صحيح.':v.pilotRestricted?'التجربة مقيدة برقم اختبار واحد.':'الوضع العام (غير مقيد برقم اختبار).';
    $('faq-agent-v2-summary').textContent=!v.configured?'لم تتم تهيئة Gemini':v.circuitOpen?'الإرسال متوقف مؤقتاً بعد أخطاء متكررة':'المحرك مهيأ';
    $('faq-agent-v2-usage').textContent=v.usageError?'تعذّر التحقق من ميزانية الاستدعاءات؛ المحرك يتوقف احتياطياً':
      'الطلبات المستخدمة اليوم: '+n(v.usedToday)+' / '+n(v.dailyLimit)+' · الطلبات الجارية: '+n(v.active);
    const cost=$('faq-agent-cost');
    if(cost){cost.hidden=!doc.agentV3;cost.textContent=doc.agentV3?'Tokens مُبلّغ عنها اليوم: '+n(v.inputTokensToday)+' إدخال / '+n(v.outputTokensToday)+' إخراج · تقدير الجزء المقاس: '+(Number.isFinite(v.estimatedGenerationUsd)?'$'+v.estimatedGenerationUsd.toFixed(4):'غير متاح')+(v.unmeasuredAttemptsToday?' · طلبات غير مقاسة: '+n(v.unmeasuredAttemptsToday):''):'';}
    const retrieval=$('faq-agent-retrieval'), r=v.retrieval;
    if(retrieval){retrieval.hidden=!doc.agentV3||!r;retrieval.textContent=!r?'':r.embeddingEnabled?('البحث الدلالي: '+(r.indexReady?'الفهرس جاهز':'بانتظار الفهرس')+' · طلبات اليوم: '+n(r.usedToday)+' / '+n(r.dailyLimit)+' · أخطاء: '+n(r.embeddingFailures)):'البحث الدلالي متوقف؛ البحث النصي متاح.';}
    $('faq-agent-v2-outcomes').textContent='إجابات: '+n(v.counters?.answer||0)+' · استيضاحات: '+n(v.counters?.clarify||0)+' · إحالات: '+n(v.counters?.handoff||0)+' · محادثات متوقفة: '+n(v.conversation?.pausedChats);
    const labels={grounded_answer:'إجابة مبنية على مصدر معتمد',grounded:'إجابة من مصدر معتمد',greeting:'تحية',sales_needs:'استيضاح الاحتياج',no_evidence:'لا يوجد مصدر كافٍ',budget_exhausted:'انتهت ميزانية اليوم',model_unavailable:'المزود غير متاح',invalid_output:'مخرجات غير صالحة',sensitive_input:'محتوى حساس',circuit_open:'المزود متوقف احتياطياً',human_requested:'طلب موظف',model_handoff:'إحالة لموظف',unsupported_answer:'رفض إجابة غير موثقة',model_clarification:'طلب توضيح',timeout:'انتهت مهلة الاتصال'};
    const latest=Array.isArray(v.recentReasons)?v.recentReasons.at(-1):null;
    $('faq-agent-v2-reason').textContent=latest?'آخر قرار: '+(labels[latest.reason]||'قرار آمن آخر')+' · عدد المصادر: '+n(latest.sourceCount):'لا توجد قرارات حديثة.';
  }
  let controlBusy=false;
  async function agentControl(action) {
    if(controlBusy||busy||(doc?.agentV3??doc?.agentV2)?.enabled!==true)return;
    const version=doc?.agentV3?'v3':'v2';
    const field=$('faq-agent-v2-jid'), note=$('faq-agent-v2-control-status');
    let remoteJid=String(field.value||'').trim();
    if(/^\+[\d\s()-]{6,24}$/u.test(remoteJid))remoteJid=remoteJid.replace(/[^\d]/gu,'')+'@s.whatsapp.net';
    if(!/^\d{6,20}@(s\.whatsapp\.net|lid)$/u.test(remoteJid)){
      note.textContent='أدخل رقمًا دوليًا يبدأ بـ + أو JID كاملًا.';return;
    }
    const pause=action==='pause';
    if(!window.confirm(pause?'إيقاف رد المساعد لهذه المحادثة لمدة 30 دقيقة؟':'استئناف المساعد ومسح سياق المحادثة المؤقت؟'))return;
    controlBusy=true;
    field.value='';
    $('faq-agent-v2-pause').disabled=$('faq-agent-v2-reset').disabled=true;
    try{
      const r=await fetch('api/faq/agent-'+version+'/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({remoteJid})});
      const out=await r.json();
      if(!r.ok){
        note.textContent=out.error==='pilot_restricted'?'هذا الرقم ليس رقم الاختبار المخصص.':'تعذر تعديل حالة المحادثة.';return;
      }
      if(out.status!==(pause?'paused':'reset'))throw Error();
      note.textContent=pause?'أوقف الرد الآلي لمدة 30 دقيقة.':'استؤنف الرد الآلي.';
      try{const status=await fetch('api/faq',{cache:'no-store'});if(status.ok){doc=await status.json();render();}}catch{}
    }catch{note.textContent='تعذر تعديل حالة المحادثة.';}
    finally{
      controlBusy=false;
      $('faq-agent-v2-pause').disabled=$('faq-agent-v2-reset').disabled=false;
    }
  }
  $('faq-agent-v2-control')?.addEventListener('submit',e=>e.preventDefault());
  $('faq-agent-v2-pause')?.addEventListener('click',()=>agentControl('pause'));
  $('faq-agent-v2-reset')?.addEventListener('click',()=>agentControl('reset'));
  $('faq-agent-v2-refresh')?.addEventListener('click',async()=>{
    if(busy)return;
    try{const r=await fetch('api/faq',{cache:'no-store'});if(!r.ok)throw Error();doc=await r.json();render();}
    catch{say('تعذر تحديث مؤشرات المساعد.');}
  });
  function render() {
    $('faq-local-state').textContent = doc.localOnly ? 'المطابقة المرنة مفعّلة، ولا تُرسل أسئلة واتساب إلى OpenAI.' : 'المطابقة المرنة غير مفعّلة.';
    $('faq-local-toggle').textContent = doc.localOnly ? 'إيقاف المطابقة المرنة' : 'تفعيل المطابقة المرنة بدون OpenAI';
    $('faq-local-brief').textContent=doc.localOnly?'تعمل بدون OpenAI':'غير مفعّلة';
    $('faq-count').textContent=ui.number.format(doc.rules.length)+' رد';
    $('faq-live').textContent = doc.enabled ? 'الردود مفعّلة' : 'الردود متوقفة';
    $('live-badge').dataset.enabled=String(doc.enabled);
    $('channel-faq-live').textContent=doc.enabled?'مفعّلة':'متوقفة';
    $('channel-local').textContent=doc.localOnly?'مفعّلة':'غير مفعّلة';
    $('ai-faq-mode').textContent=doc.localOnly?'واتساب يستخدم المطابقة المحلية. المعاينة منفصلة.':'';
    $('faq-toggle').textContent = doc.enabled ? 'إيقاف الردود التلقائية' : 'تفعيل الردود التلقائية';
    $('faq-empty').textContent = !doc.ready ? 'إعداد واتساب والاستقبال غير مكتمل. يمكنك حفظ الردود الآن.' : 'لا توجد ردود محفوظة.';
    $('faq-empty').hidden = doc.ready && doc.rules.length > 0;
    renderAgentStatus();drawRows();controls();
  }
  function drawRows() {
    if(!doc) return;
    const list=$('faq-list');list.replaceChildren();
    const indexed=doc.rules.map((rule,i)=>({rule,i}));
    for (const {rule,i} of pager.rows(indexed,({rule:r})=>[r.keyword,r.question,r.answer,...(r.aliases||[])].join(' '))) {
      const row=ui.member('catalog-row faq-columns','','li');
      const key=ui.member('row-main','','div');key.append(ui.member('',rule.keyword,'strong'));
      const snippet=ui.member('row-answer',rule.question||rule.answer);
      const count=ui.member('row-meta',rule.aliases?.length?ui.number.format(rule.aliases.length)+' صيغة':'—');
      const edit=button('تعديل',()=>{
        if (busy) return;
        editing=i;
        [rule.keyword,rule.question,rule.answer,(rule.aliases||[]).join('\n')].forEach((v,n)=>{ $('faq-'+fields[n]).value=v; });
        $('faq-editor-dialog-title').textContent='تعديل رد';
        const d=$('faq-form').querySelector('.form-details');
        if(d) d.open=Boolean(rule.question||rule.aliases?.length);
        say('');ui.open('faq-editor-dialog');$('faq-key').focus();
      });
      const remove=button('حذف',async()=>{
        if (busy || !window.confirm('حذف الرد المرتبط بعبارة «'+rule.keyword+'»؟')) return;
        const rules=doc.rules.filter((_,n)=>n!==i);
        if(await save(rules,doc.enabled&&!!rules.length)){clear();say('حُذف الرد.');}
      });
      row.append(key,snippet,count,ui.actions(rule.keyword,[edit,remove]));list.append(row);
    }
  }
  async function save(rules, enabled, localOnly = doc?.localOnly === true) {
    if (busy || !doc) return false;
    busy = true; controls(); say('');
    try {
      const res = await fetch('api/faq', { method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ revision: doc.revision, rules, enabled, localOnly }) });
      const out = await res.json();
      if (!res.ok) { say(errors[out.error] || 'تعذّر الحفظ.'); return false; }
      doc = {...out,agentV2:out.localOnly===true?(out.agentV2??doc.agentV2):undefined,agentV3:out.localOnly===true?(out.agentV3??doc.agentV3):undefined}; render(); return true;
    } catch { say('تعذّر الاتصال بالخادم. حدّث الصفحة للتأكد من حالة الحفظ.'); return false; }
    finally { busy = false; controls(); }
  }
  $('faq-form').addEventListener('submit', async e => {
    e.preventDefault(); if (busy || !doc) return;
    const [keyword, question, answer, variants] = fields.map(id => $('faq-' + id).value);
    const rules = [...doc.rules];
    rules[editing ?? rules.length] = { keyword, question, answer, aliases:variants.split(/[\n،]+/u).map(v=>v.trim()).filter(Boolean) };
    if (await save(rules, doc.enabled)) { clear(); ui.close('faq-editor-dialog'); say('تم حفظ الرد.'); }
  });
  $('faq-cancel').addEventListener('click',()=>{clear();ui.close('faq-editor-dialog');});
  $('faq-new').addEventListener('click',()=>{clear();say('');ui.open('faq-editor-dialog');});
  $('faq-toggle').addEventListener('click', async () => {
    const enabled = !doc.enabled;
    if (enabled && !window.confirm('تفعيل الردود لأي شخص يرسل إحدى العبارات إلى رقم واتساب المرتبط؟')) return;
    if (await save(doc.rules, enabled)) say(enabled ? 'فُعّلت الردود التلقائية.' : 'توقفت الردود التلقائية.');
  });
  $('faq-local-toggle').addEventListener('click', async () => {
    if (!doc || busy) return;
    const localOnly = !doc.localOnly;
    const notice = localOnly
      ? 'تفعيل المطابقة المرنة وإيقاف طلبات OpenAI لرسائل واتساب؟'
      : 'إيقاف المطابقة المرنة يعيد الوضع السابق، وقد يستخدم مساعد وثيق OpenAI إذا كان مفعّلًا. متابعة؟';
    if (window.confirm(notice) && await save(doc.rules, doc.enabled, localOnly)) say('حُفظ وضع المطابقة.');
  });
  const clean = s => s.normalize('NFKC').replace(/[\u0640\u064B-\u065F\u0670]/gu,'')
    .replace(/[أإآٱ]/gu,'ا').trim().replace(/\s+/gu,' ').toLowerCase();
  $('faq-import').addEventListener('click', async () => {
    if (!doc || busy) return;
    busy=true; controls();
    let pack;
    try {
      const r=await fetch('faq-wathik.json',{cache:'no-store'});
      if (!r.ok) throw Error();
      pack=await r.json();
      if(!Array.isArray(pack)) throw Error();
    } catch { say('تعذّر تحميل حزمة ردود وثيق.'); return; }
    finally { busy=false; controls(); }
    const keys=new Set(doc.rules.map(r=>clean(r.keyword)));
    const proposed=pack.filter(r=>!keys.has(clean(r.keyword)));
    if (!proposed.length) { say('حزمة ردود وثيق مضافة مسبقًا.'); return; }
    if (doc.rules.length+proposed.length>150) { say('لا يمكن إضافة الحزمة كاملة: الحد ١٥٠ رد. لم يتغير شيء.'); return; }
    const text='إضافة '+proposed.length+' ردًا دون استبدال الردود الموجودة؟'+(doc.enabled?' الردود الجديدة تبدأ فور الحفظ.':'')+'\n\n'+proposed.map(r=>'• '+r.keyword).join('\n');
    if (window.confirm(text) && await save([...doc.rules, ...proposed], doc.enabled)) say('أُضيفت '+proposed.length+' ردود جديدة.');
  });
  (async () => {
    try {
      const r = await fetch('api/faq', {cache: 'no-store'});
      if (!r.ok) throw Error();
      doc = await r.json(); render();
    } catch { say('تعذّر تحميل الردود. حدّث الصفحة.'); }
  })();
});
