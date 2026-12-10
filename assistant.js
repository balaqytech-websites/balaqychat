'use strict';
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  let doc, editing = null, busy = false;
  const ui=window.BalaqyUI, pager=ui.page('ai',drawRows);
  const say = line => { for(const id of ['ai-status','ai-editor-status','ai-settings-status']) $(id).textContent=line||''; };
  const fieldNames = ['title','url','keywords','text'];
  const messages = {
    invalid:'أدخل عنوانًا ونصًا ورابط HTTPS عامًا من موقع وثيق، بدون رابط تسجيل دخول أو معاملات خاصة.',
    duplicate:'هذا الرابط محفوظ. عدّل المصدر الموجود.',
    conflict:'تغيّرت المصادر من نافذة أخرى. حدّث الصفحة قبل الحفظ.',
    not_configured:'مفتاح OpenAI غير مضبوط على الخادم.',
    missing_sources:'اعتمد مصدرًا واحدًا على الأقل قبل التشغيل.',
    storage:'تعذّر حفظ الإعدادات.',
    too_large:'حجم المصادر أكبر من الحد المتاح.',
    limit:'بلغت الحد اليومي لطلبات OpenAI.',
    busy:'المساعد مشغول حاليًا.',
  };
  function button(label, fn) {
    const el = document.createElement('button'); el.type='button'; el.className='secondary';
    el.textContent=label; el.addEventListener('click',fn); return el;
  }
  function clear() { editing=null; $('ai-form').reset(); $('ai-editor-dialog-title').textContent='إضافة مصدر'; }
  function controls() {
    for (const id of ['ai-save','ai-limit-save','ai-new']) $(id).disabled=!doc || busy;
    $('ai-toggle').disabled=!doc || busy || (!doc.enabled && (!doc.ready || !doc.sources.some(s=>s.approved)));
    $('ai-preview-button').disabled=!doc || busy || !doc.ready || !doc.sources.some(s=>s.approved);
  }
  function render() {
    $('ai-empty').hidden=Boolean(doc.sources.length);
    $('ai-connection').textContent=(!doc.ready ? 'مفتاح OpenAI غير مضبوط.' : doc.enabled ? 'خيار مساعد OpenAI على واتساب مفعّل.' : 'خيار مساعد OpenAI على واتساب متوقف.')+
      ' استخدام اليوم: '+doc.usedToday+' / '+doc.dailyLimit+'.';
    $('ai-limit').value=doc.dailyLimit;
    $('ai-toggle').textContent=doc.enabled?'إيقاف مساعد OpenAI':'تفعيل المساعد على واتساب';
    drawRows(); controls();
  }
  function drawRows() {
    if(!doc) return;
    const list=$('ai-sources'); list.replaceChildren();
    for(const {item,i} of pager.rows(doc.sources.map((item,i)=>({item,i})),({item:r})=>[r.title,r.keywords,r.url].join(' '))) {
      const row=ui.member('catalog-row source-columns','','li'), head=ui.member('row-main','','div');
      const link=ui.member('','المصدر ↗','a');link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';
      head.append(ui.member('',item.title,'strong'),link);
      const state=ui.member('row-meta','','span');
      state.append(ui.member('pill '+(item.approved?'':'neutral'),item.approved?'معتمد':'مسودة'));
      const edit=button('تعديل',()=>{
        if (busy) return; editing=i; fieldNames.forEach(name=>{ $('ai-'+name).value=item[name]; });
        $('ai-approved').checked=item.approved; $('ai-editor-dialog-title').textContent='تعديل مصدر';
        say('');ui.open('ai-editor-dialog');$('ai-title').focus();
      });
      const remove=button('حذف',async()=>{
        if (busy || !window.confirm('حذف هذا المصدر من مساعد وثيق؟')) return;
        const sources=doc.sources.filter((_,n)=>n!==i);
        if (await save({sources,enabled:doc.enabled && sources.some(s=>s.approved)})) clear();
      });
      row.append(head,state,ui.actions(item.title,[edit,remove]));list.append(row);
    }
  }
  async function save(change) {
    if (!doc || busy) return false;
    busy=true; controls(); say('');
    try {
      const r=await fetch('api/wathik-assistant',{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision:doc.revision,sources:doc.sources,dailyLimit:doc.dailyLimit,enabled:doc.enabled,...change})});
      const out=await r.json();
      if (!r.ok) { say(messages[out.error] || 'تعذّر الحفظ.'); return false; }
      doc=out; render(); say('تم الحفظ.'); return true;
    } catch { say('تعذّر الاتصال بالخادم.'); return false; }
    finally { busy=false; controls(); }
  }
  $('ai-cancel').addEventListener('click',()=>{clear();ui.close('ai-editor-dialog');});
  $('ai-new').addEventListener('click',()=>{clear();say('');ui.open('ai-editor-dialog');});
  $('ai-form').addEventListener('submit',async e=>{
    e.preventDefault(); if (!doc || busy) return;
    const source=Object.fromEntries(fieldNames.map(name=>[name,$('ai-'+name).value]));
    source.approved=$('ai-approved').checked;
    const sources=[...doc.sources]; sources[editing ?? sources.length]=source;
    if (await save({sources,enabled:doc.enabled && sources.some(s=>s.approved)})) {clear();ui.close('ai-editor-dialog');}
  });
  $('ai-limit-save').addEventListener('click',()=>{
    if ($('ai-limit').reportValidity()) save({dailyLimit:Number($('ai-limit').value)});
  });
  $('ai-toggle').addEventListener('click',()=>{
    if (!doc.enabled && !window.confirm('تفعيل الرد على الأسئلة المفتوحة من مقالات وثيق المعتمدة باستخدام OpenAI؟')) return;
    save({enabled:!doc.enabled});
  });
  async function load() {
    const r=await fetch('api/wathik-assistant',{cache:'no-store'});
    if (!r.ok) throw Error();
    doc=await r.json(); render();
  }
  $('ai-preview').addEventListener('submit',async e=>{
    e.preventDefault(); if (busy) return;
    busy=true; controls();
    const el=$('ai-preview-result'); el.textContent='جارٍ إعداد الإجابة…';
    try {
      const r=await fetch('api/wathik-assistant/preview',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({question:$('ai-question').value})});
      const out=await r.json();
      el.textContent=out.text || messages[out.error || out.state] || 'لم يُعثر على جواب مؤكد.';
      await load();
    } catch { el.textContent='تعذّرت المعاينة.'; }
    finally { busy=false; controls(); }
  });
  load().catch(()=>say('تعذّر تحميل إعدادات المساعد.'));
});
