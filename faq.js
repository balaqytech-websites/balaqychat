'use strict';
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  const status = $('faq-status');
  let doc = null, editing = null, busy = false;
  const say = text => { status.textContent = text; };
  const fields = ['key','question','answer'];
  const errors = {
    duplicate: 'هذه العبارة موجودة. عدّل الرد المحفوظ بدل إضافته مرة ثانية.',
    conflict: 'تغيّرت الردود من نافذة أخرى. حدّث الصفحة وأعد التعديل.',
    empty: 'أضف ردًا واحدًا على الأقل قبل التفعيل.',
    not_ready: 'إعداد واتساب والاستقبال غير مكتمل.',
    invalid: 'تأكد من العبارة ونص الرد ومن عدد الردود (١٠٠ كحد أقصى).',
    storage: 'تعذّر حفظ الردود. لم يغيّر النظام إعدادك.',
  };
  function clear() {
    $('faq-form').reset();
    editing = null;
    $('faq-cancel').hidden = true;
  }
  function button(label, handler) {
    const node = document.createElement('button');
    node.textContent = label; node.type = 'button'; node.className = 'secondary';
    node.addEventListener('click', handler);
    return node;
  }
  function controls() {
    $('faq-save').disabled = !doc || busy;
    $('faq-toggle').disabled = !doc || busy || (!doc.enabled && (!doc.ready || !doc.rules.length));
  }
  function render() {
    const list = $('faq-list'); list.replaceChildren();
    $('faq-live').textContent = doc.enabled ? 'الردود مفعّلة' : 'الردود متوقفة';
    $('faq-toggle').textContent = doc.enabled ? 'إيقاف الردود التلقائية' : 'تفعيل الردود التلقائية';
    $('faq-empty').textContent = !doc.ready ? 'إعداد واتساب والاستقبال غير مكتمل. يمكنك حفظ الردود الآن.' : 'لا توجد ردود محفوظة.';
    $('faq-empty').hidden = doc.ready && doc.rules.length > 0;
    doc.rules.forEach((rule, i) => {
      const li = document.createElement('li');
      const key = document.createElement('strong'); key.textContent = rule.keyword;
      const p = document.createElement('p'); p.textContent = [rule.question, rule.answer].filter(Boolean).join('\n');
      p.className = 'faq-copy';
      const actions = document.createElement('div'); actions.className = 'actions';
      actions.append(button('تعديل', () => {
        if (busy) return;
        editing = i; [rule.keyword, rule.question, rule.answer].forEach((v, n) => { $('faq-' + fields[n]).value = v; });
        $('faq-cancel').hidden = false; $('faq-key').focus(); say('');
      }), button('حذف', async () => {
        if (busy || !window.confirm('حذف الرد المرتبط بعبارة «' + rule.keyword + '»؟')) return;
        const rules = doc.rules.filter((_, n) => n !== i);
        if (await save(rules, doc.enabled && !!rules.length)) { clear(); say('حُذف الرد.'); }
      }));
      li.append(key, p, actions); list.append(li);
    });
    controls();
  }
  async function save(rules, enabled) {
    if (busy || !doc) return false;
    busy = true; controls(); say('');
    try {
      const res = await fetch('api/faq', { method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ revision: doc.revision, rules, enabled }) });
      const out = await res.json();
      if (!res.ok) { say(errors[out.error] || 'تعذّر الحفظ.'); return false; }
      doc = out; render(); return true;
    } catch { say('تعذّر الاتصال بالخادم. حدّث الصفحة للتأكد من حالة الحفظ.'); return false; }
    finally { busy = false; controls(); }
  }
  $('faq-form').addEventListener('submit', async e => {
    e.preventDefault(); if (busy || !doc) return;
    const [keyword, question, answer] = fields.map(id => $('faq-' + id).value);
    const rules = [...doc.rules];
    rules[editing ?? rules.length] = { keyword, question, answer };
    if (await save(rules, doc.enabled)) { clear(); say('تم حفظ الرد.'); }
  });
  $('faq-cancel').addEventListener('click', clear);
  $('faq-toggle').addEventListener('click', async () => {
    const enabled = !doc.enabled;
    if (enabled && !window.confirm('تفعيل الردود لأي شخص يرسل إحدى العبارات إلى رقم واتساب المرتبط؟')) return;
    if (await save(doc.rules, enabled)) say(enabled ? 'فُعّلت الردود التلقائية.' : 'توقفت الردود التلقائية.');
  });
  (async () => {
    try {
      const r = await fetch('api/faq', {cache: 'no-store'});
      if (!r.ok) throw Error();
      doc = await r.json(); render();
    } catch { say('تعذّر تحميل الردود. حدّث الصفحة.'); }
  })();
});
