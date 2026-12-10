const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dir = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const code = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');

function start(saved = new Map(), failWrite = false) {
  function element() {
    return {value:'', hidden:false, textContent:'', handlers:{}, children:[],
      addEventListener(event, fn) { this.handlers[event] = fn; },
      fire(event) { this.handlers[event]({preventDefault() {}}); },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren() { this.children = []; },
      setAttribute(k,v) { this[k] = v; }, removeAttribute(k) { delete this[k]; }, focus() {},
      reset() { for (const id of ['title','body','source']) nodes[id].value = ''; nodes.kind.value = 'faq'; },
    };
  }
  const nodes = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => [m[1],element()]));
  const store = {getItem: (key) => saved.get(key), setItem(key, value) { if (failWrite) throw Error(); saved.set(key,value); }};
  const listeners = {};
  const location = {hash:'#lab'};
  nodes.kind.value = 'faq';
  const window = {BalaqyKnowledge: require('../knowledge.js'), addEventListener: (e, f) => listeners[e] = f};
  const document = {getElementById: (id) => nodes[id], querySelectorAll: () => [], querySelector: element, createElement: element};
  vm.runInNewContext(code,{document,window,location,localStorage:store,confirm:()=>true});
  return {nodes, change(hash) { location.hash = hash; listeners.hashchange(); }};
}

test('library and preview flow save, survive reload, update and remove real source data', () => {
  const local = new Map();
  const first = start(local);
  first.change('#library');
  const {nodes:n} = first;
  assert.equal(n.library.hidden,false);
  n.title.value = 'كيف أجرّب وثيق؟'; n.body.value = 'نص اختبار فقط.'; n.source.value = 'https://wathik.com/faq';
  n.entry.fire('submit');
  assert.match(n['form-status'].textContent,/حُفظ/);
  const x = start(local).nodes;
  x.question.value = 'كيف أجرّب وثيق؟'; x.preview.fire('submit');
  assert.equal(x['answer-text'].textContent,'نص اختبار فقط.');
  assert.equal(x['answer-link'].href,'https://wathik.com/faq');
  x.entries.children[0].children[1].children[0].fire('click');
  x.body.value = 'الجواب المحدّث.';
  x.entry.fire('submit'); x.preview.fire('submit');
  assert.equal(x['answer-text'].textContent,'الجواب المحدّث.');
  x.entries.children[0].children[1].children[1].fire('click');
  x.preview.fire('submit');
  assert.equal(x['answer-link'].hidden,true);
  assert.match(x['answer-state'].textContent,/متابعة الفريق/);
});

test('failed saves are not shown as successful, and channel starts disconnected', () => {
  const ui = start(new Map(),true);
  const n = ui.nodes;
  n.title.value = 'كيف أجرّب وثيق؟'; n.body.value = 'نص اختبار فقط.'; n.source.value = 'https://wathik.com/faq';
  n.entry.fire('submit');
  assert.match(n['form-status'].textContent,/لم يتم الحفظ/);
  assert.equal(n.entries.children.length,0);
  ui.change('#channel');
  assert.equal(n.channel.hidden,false);
  assert.equal(n.lab.hidden,true);
  assert.match(html,/اربط رقم واتساب عبر رمز QR/);
});
