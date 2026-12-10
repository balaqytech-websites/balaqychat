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
    return {value:'', hidden:false, open:false, textContent:'', handlers:{}, children:[], dataset:{},
      addEventListener(event, fn) { (this.handlers[event]??=[]).push(fn); },
      fire(event) { for(const fn of this.handlers[event]) fn({preventDefault() {}}); },
      showModal() {this.open=true;}, close(){this.open=false;},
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
  x.entries.children[0].children[2].children[1].children[0].fire('click');
  x.body.value = 'الجواب المحدّث.';
  x.entry.fire('submit'); x.preview.fire('submit');
  assert.equal(x['answer-text'].textContent,'الجواب المحدّث.');
  x.entries.children[0].children[2].children[1].children[1].fire('click');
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

test('mobile and desktop share all five destinations; local source search, filter and pagination do not fetch', () => {
  for(const name of ['faq','assistant','lab','library','channel']) {
    assert.match(html,new RegExp('href="#'+name+'"'));
    assert.equal((html.match(new RegExp('id="'+name+'"','g'))||[]).length,1);
  }
  const fixture=Array.from({length:11},(_,i)=>({id:''+i,kind:i===9?'faq':'article',title:'مصدر رقم '+(i+1), body:'فقرة نصية كافية',url:'https://wathik.com/help/entry-'+i}));
  const {nodes:n,change}=start(new Map([['balaqychat.knowledge.v1', JSON.stringify(fixture)]]));
  change('#library');
  assert.equal(n.entries.children.length,8);
  n['entry-next'].fire('click');
  assert.equal(n.entries.children.length,3);
  n['entry-search'].value='مصدر رقم 10';
  n['entry-search'].fire('input');
  assert.equal(n.entries.children.length,1);
  n['entry-filter'].value='article'; n['entry-filter'].fire('change');
  assert.equal(n.entries.children.length,0);
  n['entry-new'].fire('click');
  assert.equal(n['entry-editor-dialog'].open,true);
  change('#faq');
  assert.equal(n['entry-editor-dialog'].open,false);
  assert.equal(n.faq.hidden,false);
});

test('saved replies open only on demand; filtering and pagination do not call the server or save data', async()=>{
  const faq=fs.readFileSync(path.join(dir,'faq.js'),'utf8');
  function node() {
    return {value:'', hidden:false, open:false, textContent:'', handlers:{}, children:[], dataset:{},
      addEventListener(event,fn){(this.handlers[event]??=[]).push(fn);},
      async fire(event){for(const fn of this.handlers[event]||[]) await fn({preventDefault(){}});},
      append(...args){this.children.push(...args);}, replaceChildren(){this.children=[];},
      setAttribute(){}, focus(){}, querySelector(){return null;},
      showModal(){this.open=true;},close(){this.open=false;},
      reset(){for(const key of ['key','question','answer','aliases']) nodes['faq-'+key].value='';}
    };
  }
  const nodes=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],node()]));
  const doc={enabled:true,localOnly:true,ready:true,revision:7,rules:Array.from({length:12},(_,i)=>({keyword:'رد '+(i+1),question:'',answer:'جواب '+i}))};
  const calls=[];
  const location={hash:'#faq'};
  const window={BalaqyKnowledge:require('../knowledge.js'),addEventListener(){},confirm:()=>true};
  const events={};
  const document={getElementById:id=>nodes[id],querySelectorAll:()=>[],createElement:node,addEventListener:(e,fn)=>events[e]=fn};
  let post;
  const fetch=async (url,opt)=>{
    calls.push([url,opt?.method]);
    if(opt?.method==='PUT'){post=JSON.parse(opt.body);return {ok:true,json:async()=>({...doc,...post,revision:8})};}
    return {ok:true,json:async()=>doc};
  };
  const ctx=vm.createContext({document,window,location,fetch,localStorage:{getItem:()=>null},confirm:()=>true});
  vm.runInContext(code,ctx); vm.runInContext(faq,ctx);events.DOMContentLoaded();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes['faq-list'].children.length,8);
  assert.equal(nodes['faq-editor-dialog'].open,false);
  await nodes['faq-next'].fire('click');
  assert.equal(nodes['faq-list'].children.length,4);
  nodes['faq-search'].value='رد 10';
  await nodes['faq-search'].fire('input');
  assert.equal(nodes['faq-list'].children.length,1);
  assert.equal(calls.length,1);
  await nodes['faq-list'].children[0].children[3].children[1].children[0].fire('click');
  assert.equal(nodes['faq-editor-dialog'].open,true);
  assert.equal(nodes['faq-key'].value,'رد 10');
  nodes['faq-answer'].value='جواب معدل';
  await nodes['faq-form'].fire('submit');
  assert.equal(calls.length,2);
  assert.equal(post.rules[9].answer,'جواب معدل');
  assert.equal(post.rules.length,12);
  assert.equal(post.revision,7);
  assert.equal(post.localOnly,true);
  assert.equal(nodes['faq-editor-dialog'].open,false);
});
