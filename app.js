(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const api = window.BalaqyKnowledge;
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

  function commit(value) {
    try { localStorage.setItem(store, JSON.stringify(value)); }
    catch {
      $('form-status').textContent = 'لم يتم الحفظ. قد يكون تخزين المتصفح مقفلاً أو ممتلئًا.';
      return false;
    }
    entries = value;
    $('answer-region').hidden = true;
    paint();
    return true;
  }
  function screen() {
    const choices = { assistant: 'مساعد وثيق', faq: 'لوحة بلاقي شات', lab: 'مختبر الردود', library: 'مصادر المعرفة', channel: 'قناة واتساب' };
    const selected = location.hash.slice(1);
    const current = Object.hasOwn(choices, selected) ? selected : 'faq';
    for (const id of Object.keys(choices)) $(id).hidden = current !== id;
    document.querySelectorAll('nav a').forEach((a) => {
      if (a.hash === '#' + current) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    document.querySelector('h1').textContent = choices[current];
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
    $('cancel-edit').hidden = true;
    formLabels();
  }
  function paint() {
    $('total').textContent = new Intl.NumberFormat('ar').format(entries.length);
    $('empty').hidden = entries.length > 0;
    $('entries').replaceChildren();
    for (const entry of entries) {
      const row = document.createElement('li');
      const detail = document.createElement('div');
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
        $('cancel-edit').hidden = false;
        $('form-status').textContent = '';
        formLabels();
        $('title').focus();
      });
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'secondary'; remove.textContent = 'احذف';
      remove.setAttribute('aria-label', 'حذف ' + entry.title);
      remove.addEventListener('click', () => {
        if (!confirm('حذف هذا المصدر من المعاينة؟')) return;
        if (!commit(entries.filter((row) => row.id !== entry.id))) return;
        if (editing === entry.id) reset();
        $('form-status').textContent = 'حُذف المصدر.';
      });
      const actions = document.createElement('div');
      actions.className = 'actions'; actions.append(edit, remove);
      row.append(detail, actions);
      $('entries').append(row);
    }
  }

  $('kind').addEventListener('change', formLabels);
  $('cancel-edit').addEventListener('click', () => { reset(); $('form-status').textContent = ''; });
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
  });
  $('preview').addEventListener('submit', (e) => {
    e.preventDefault();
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
  const logout = document.getElementById('panel-logout');
  logout.hidden = false;
  logout.addEventListener('click',async () => {
    logout.disabled = true;
    try {
      const r = await fetch('/panel/logout',{method:'POST'});
      if (!r.ok) throw Error();
      window.location.replace('/panel/login');
    } catch { logout.disabled = false; logout.textContent = 'تعذّر الخروج، حاول مرة أخرى'; }
  });
}
