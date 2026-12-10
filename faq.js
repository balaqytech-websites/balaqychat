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
    drawRows();controls();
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
      doc = out; render(); return true;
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
