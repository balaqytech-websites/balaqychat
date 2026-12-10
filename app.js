window.BalaqyUI = (() => {
  const $ = id => document.getElementById(id);
  const number = new Intl.NumberFormat('ar');
  const searchKey = value => String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/[\u0640\u064B-\u065F\u0670]/gu,'').replace(/[أإآٱ]/gu,'ا').replace(/\s+/gu,' ').trim();
  const open = id => { const d = $(id); if (d && !d.open) d.showModal?.(); };
  const close = id => { const d = $(id); if (d?.open) d.close?.(); };
  const member = (cls, text, tag='span') => {
    const n=document.createElement(tag); n.className=cls; n.textContent=text; return n;
  };
  const actions = (label, buttons) => {
    const d=document.createElement('details'); d.className='row-menu';
    const h=member('','⋯','summary'), a=member('actions','','div');
    h.setAttribute('aria-label','خيارات '+label);
    for(const button of buttons){
      button.addEventListener('click',()=>{d.open=false;});
      a.append(button);
    }
    d.append(h,a); return d;
  };
  function page(prefix, rerender) {
    let n=0;
    const search=$(prefix+'-search'),prev=$(prefix+'-prev'),next=$(prefix+'-next'),caption=$(prefix+'-page-status');
    const changed = () => {n=0; rerender();};
    search.addEventListener('input',changed);
    prev.addEventListener('click',()=>{if(n){n--;rerender();}});
    next.addEventListener('click',()=>{if(!next.disabled){n++;rerender();}});
    return {
      changed,
      rows(input, field) {
        const q=searchKey(search.value), matches=q?input.filter(r=>searchKey(field(r)).includes(q)):input;
        const size=8,last=Math.max(0,Math.ceil(matches.length/size)-1);
        n=Math.min(n,last);
        prev.disabled=n===0;next.disabled=n===last;
        caption.textContent=matches.length ? (q?'نتائج البحث: ':'')+number.format(matches.length)+' · صفحة '+number.format(n+1)+' من '+number.format(last+1) : (q?'لا توجد نتائج مطابقة.':'لا توجد عناصر لعرضها.');
        return matches.slice(n*size,(n+1)*size);
      }
    };
  }
  for(const node of document.querySelectorAll('[data-open-dialog]'))node.addEventListener('click',()=>open(node.getAttribute('data-open-dialog')));
  for(const node of document.querySelectorAll('[data-close-dialog]'))node.addEventListener('click',()=>close(node.getAttribute('data-close-dialog')));
  return {open,close,member,actions,page,number};
})();
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const api = window.BalaqyKnowledge, ui=window.BalaqyUI;
  const store = 'balaqychat.knowledge.v1';
  const max = 80;
  let editing = null;
  let initial = [];
  let readFailed = false;
  try {
    const saved = JSON.parse(localStorage.getItem(store) || '[]');
    if (!Array.isArray(saved)) throw new Error();
    initial = saved.map(api.clean).filter(Boolean).slice(0, max);
  } catch { readFailed = true; }
  let entries = initial;
  const paged=ui.page('entry',paint);
  $('entry-filter').addEventListener('change',paged.changed);

  function commit(value) {
    try { localStorage.setItem(store, JSON.stringify(value)); }
    catch {
      $('form-status').textContent = 'لم يتم الحفظ. قد يكون تخزين المتصفح مقفلاً أو ممتلئًا.';
      return false;
    }
    entries = value;
    $('answer-region').hidden = true;
    $('lab-message').hidden=true; $('lab-empty').hidden=false;
    paint();
    return true;
  }
  function screen() {
    const choices = { assistant: 'مساعد وثيق', faq: 'الردود التلقائية', lab: 'تجربة الرد', library: 'مصادر المعرفة', channel: 'قناة واتساب' };
    const selected = location.hash.slice(1);
    const current = Object.hasOwn(choices, selected) ? selected : 'faq';
    for (const id of Object.keys(choices)) $(id).hidden = current !== id;
    document.querySelectorAll('nav a').forEach((a) => {
      if (a.hash === '#' + current) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    $('page-title').textContent = choices[current];
    $('breadcrumbs').textContent = 'إدارة الردود / '+choices[current];
    $('live-badge').hidden = current !== 'faq';
    for (const id of ['faq-editor-dialog','faq-settings-dialog','ai-editor-dialog','ai-settings-dialog','entry-editor-dialog']) ui.close(id);
  }
  function formLabels() {
    const faq = $('kind').value === 'faq';
    $('title-label').textContent = faq ? 'السؤال كما يظهر في الموقع' : 'عنوان المقال';
    $('body-label').textContent = faq ? 'نص الجواب المنشور' : 'نص المقال المنشور؛ افصل الفقرات بأسطر';
  }
  function reset() {
    $('entry').reset();
    editing = null;
    $('save').textContent = 'احفظ المصدر';
    $('cancel-edit').hidden = false;
    $('entry-editor-dialog-title').textContent='إضافة مصدر';
    formLabels();
  }
  function paint() {
    $('total').textContent = new Intl.NumberFormat('ar').format(entries.length);
    $('empty').hidden = entries.length > 0;
    $('entries').replaceChildren();
    const type=$('entry-filter').value;
    for (const entry of paged.rows(type?entries.filter(e=>e.kind===type):entries,e=>e.title+' '+e.url)) {
      const row = ui.member('catalog-row source-columns','','li');
      const detail = ui.member('row-main','','div');
      const title = document.createElement('strong');
      title.textContent = entry.title;
      const link = document.createElement('a');
      link.textContent = entry.kind === 'faq' ? 'السؤال الشائع ↗' : 'المقال ↗';
      link.href = entry.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      detail.append(title, document.createElement('br'), link);
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'secondary'; edit.textContent = 'تعديل';
      edit.setAttribute('aria-label', 'تعديل ' + entry.title);
      edit.addEventListener('click', () => {
        editing = entry.id;
        $('kind').value = entry.kind;
        $('title').value = entry.title;
        $('body').value = entry.body;
        $('source').value = entry.url;
        $('save').textContent = 'احفظ التعديل';
        $('entry-editor-dialog-title').textContent='تعديل مصدر';
        $('cancel-edit').hidden = false;
        $('form-status').textContent = '';
        formLabels();
        ui.open('entry-editor-dialog'); $('title').focus();
      });
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'secondary'; remove.textContent = 'احذف';
      remove.setAttribute('aria-label', 'حذف ' + entry.title);
      remove.addEventListener('click', () => {
        if (!confirm('حذف هذا المصدر من المعاينة؟')) return;
        if (!commit(entries.filter((row) => row.id !== entry.id))) return;
        if (editing === entry.id) reset();
        $('entry-status').textContent = 'حُذف المصدر.';
      });
      const meta=ui.member('row-meta',entry.kind==='faq'?'سؤال وجواب':'مقال');
      row.append(detail, meta, ui.actions(entry.title,[edit,remove]));
      $('entries').append(row);
    }
  }

  $('kind').addEventListener('change', formLabels);
  $('entry-new').addEventListener('click',()=>{reset(); $('form-status').textContent=''; ui.open('entry-editor-dialog');});
  $('cancel-edit').addEventListener('click', () => { reset(); $('form-status').textContent = ''; ui.close('entry-editor-dialog'); });
  $('entry').addEventListener('submit', (e) => {
    e.preventDefault();
    if (readFailed) {
      $('form-status').textContent = 'لم أتمكن من قراءة التخزين المحلي؛ لم تُستبدل بياناتك.';
      return;
    }
    if (!editing && entries.length >= max) {
      $('form-status').textContent = 'وصلت إلى حد المعاينة (٨٠ مصدرًا).';
      return;
    }
    const candidate = api.clean({
      id: editing || (globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2)),
      kind: $('kind').value, title: $('title').value, body: $('body').value, url: $('source').value,
    });
    if (!candidate) {
      $('form-status').textContent = 'اكتب السؤال أو العنوان والنص، وأضف رابطًا يبدأ بـ https://wathik.com.';
      return;
    }
    const next = editing ? entries.map((row) => row.id === editing ? candidate : row) : [candidate, ...entries];
    if (!commit(next)) return;
    reset();
    $('form-status').textContent = 'حُفظ المصدر على هذا المتصفح.';
    $('entry-status').textContent = 'حُفظ المصدر على هذا المتصفح.';
    ui.close('entry-editor-dialog');
  });
  $('preview').addEventListener('submit', (e) => {
    e.preventDefault();
    $('lab-message').textContent = $('question').value;
    $('lab-message').hidden = false; $('lab-empty').hidden = true;
    const result = api.answer($('question').value, entries);
    $('answer-state').textContent = result.status === 'answer' ? 'جواب موثّق من مصدرك' : 'يحتاج متابعة الفريق';
    $('answer-text').textContent = result.text;
    $('answer-source').textContent = result.title ?? 'معاينة فقط: لم يُرسل الرد ولم تُنشأ إحالة.';
    if (result.url) $('answer-link').href = result.url;
    else $('answer-link').removeAttribute('href');
    $('answer-link').hidden = !result.url;
    $('answer-region').hidden = false;
  });
  window.addEventListener('hashchange', screen);
  paint(); screen(); formLabels();
  if (readFailed) $('form-status').textContent = 'تعذّر تحميل تخزين المتصفح. لا تعتمد على الحفظ في هذه الجلسة.';
})();

if (window.location?.pathname?.startsWith('/panel/')) {
  const logouts=['panel-logout','mobile-logout'].map(id=>document.getElementById(id));
  for(const logout of logouts){logout.hidden = false; logout.addEventListener('click',async () => {
    for(const el of logouts)el.disabled = true;
    try {
      const r = await fetch('/panel/logout',{method:'POST'});
      if (!r.ok) throw Error();
      window.location.replace('/panel/login');
    } catch { for(const el of logouts)el.disabled = false; logout.textContent = 'تعذّر الخروج، حاول مرة أخرى'; }
  });}
}
