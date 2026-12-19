'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const { join } = require('node:path');
const { createHash, createHmac } = require('node:crypto');
const { createStore, createFaq } = require('../faq.cjs');
const { createApp } = require('../preview.cjs');

const secret = 'fake-webhook-test-secret';
const cfg = { configured: true, apiKey: 'fake-test-key', sessionKey: 'balaqychat-test', base: 'https://example.invalid' };
const rules = [
  { keyword: 'وثيق', question: '', answer: 'تعريف وثيق' },
  { keyword: 'أسعار وثيق', question: 'ما الأسعار؟', answer: 'نص الأسعار المحفوظ' },
];
const makeEvent = (now, more = {}) => ({session_key: cfg.sessionKey, remote_jid: '967700000001@s.whatsapp.net',
  message_id:'message-1', timestamp:Math.floor(now/1000), from_me:false, message_type:'conversation', content:{ conversation:'وثيق' }, ...more});
function sign(body, now, key = secret) {
  return {'x-nexus-event':'message.received','x-nexus-signature':`t=${now},v1=${createHmac('sha256', key).update(`${now}.`).update(body).digest('hex')}`};
}
async function dir(t) {
  const tmp = await fs.mkdtemp(join(os.tmpdir(),'balaqy-faq-test-'));
  t.after(() => fs.rm(tmp,{recursive:true,force:true}));
  return tmp;
}
test('rules persist; insert/edit/delete and stale edit checks; normalized duplicates are rejected', async t => {
  const file = join(await dir(t),'faq.json');
  const store = createStore(file);
  assert.deepEqual(await store.get(),{revision:0,enabled:false,since:null,rules:[]});
  const saved = await store.set({ revision:0, enabled:true, rules });
  assert.deepEqual(await createStore(file).get(), saved);
  await assert.rejects(store.set({ revision:0, enabled:false, rules }), /conflict/);
  await assert.rejects(store.set({ revision:1, enabled:true, rules:[...rules,{keyword:'اَسعار   وثيق',question:'',answer:'bad'}] }), /duplicate/);
  const revised = await store.set({ revision:1, enabled:false, rules:[{...rules[0], answer:'تعريف جديد'}] });
  assert.equal(revised.rules[0].answer,'تعريف جديد');
  assert.equal(revised.rules.length,1);
  assert.equal(revised.enabled,false);
});
test('signed DM from any sender selects exactly one saved reply; retry key stays stable across restart', async t => {
  const file = join(await dir(t), 'faq.json');
  let now = 1796890000000;
  const env = { BALAQY_WEBHOOK_SECRET:secret, BALAQY_FAQ_FILE:file };
  const store = createStore(file, () => now);
  const sent = [];
  const doFetch = async (url, opts) => {
    assert.equal(url,'https://example.invalid/api/v1/messages/text');
    assert.equal(opts.headers['x-api-key'],cfg.apiKey);
    sent.push(JSON.parse(opts.body)); return new Response(null,{status:202});
  };
  const build = () => createFaq({ config:cfg, env, clock:() => now, doFetch });
  let faq = build();
  const deliver = (overrides = {}, key = secret) => {
    const raw = Buffer.from(JSON.stringify(makeEvent(now, overrides)));
    return faq.webhook(raw, sign(raw,now,key));
  };
  await store.set({ revision:0, enabled:false, rules });
  assert.equal((await deliver()).body.status,'ignored');
  await store.set({ revision:1, enabled:true, rules });
  now += 1500;
  assert.equal((await deliver({},'bad')).code,401);
  for (const changes of [
    {session_key:'mayyun'}, {remote_jid:'999999@g.us'}, {from_me:true}, {from_me:undefined},
    {content:{conversation:'هذا وثيق'}}, {content:{conversation:'أسعار'}}, {timestamp:undefined},
    {timestamp:Math.floor(now/1000)-60}, {message_id:undefined}, {message_type:'videoMessage'},
  ]) assert.equal((await deliver(changes)).body.status,'ignored');
  assert.equal(sent.length,0);
  assert.equal((await deliver()).body.status,'queued');
  assert.equal((await deliver()).body.status,'ignored');
  assert.equal((await deliver({message_id:'message-2',remote_jid:'9711234567@lid',message_type:'extendedTextMessage',
    content:{extendedTextMessage:{text:'  اَسعار   وثيق  '}}})).body.status,'queued');
  assert.equal(sent[0].text,'تعريف وثيق');
  assert.equal(sent[1].text,'نص الأسعار المحفوظ');
  assert.equal(sent[1].recipient_jid,'9711234567@lid');
  faq = build();
  await deliver();
  assert.equal(sent[2].idempotency_key,sent[0].idempotency_key);
});
test('public entry point requires admin for page, questions and QR; mutations require the exact HTTPS origin', async t => {
  const file = join(await dir(t), 'faq.json');
  const host = 'chat.balaqytech.com';
  const panelPassword = 'fake-password';
  let clock = Date.now();
  const server = createApp({ ...cfg, configured:false }, null, {
    BALAQY_PANEL_HOST:host, BALAQY_PANEL_HASH:createHash('sha256').update(panelPassword).digest('hex'),
    BALAQY_FAQ_FILE:file, BALAQY_WEBHOOK_SECRET:secret,
  }, {clock:()=>clock});
  const port = await new Promise(r => server.listen(0,'127.0.0.1',() => r(server.address().port)));
  t.after(() => new Promise(r => server.close(r)));
  const get = (path, opts = {}) => new Promise((resolve, reject) => {
    const req = require('node:http').request({host:'127.0.0.1',port,path,method:opts.method,
      headers:{host,...opts.headers}}, res => {
      const chunks = [];
      res.on('data', b => chunks.push(b)); res.on('error', reject);
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString();
        resolve({status:res.statusCode, headers:res.headers, text:async () => body,json:async () => JSON.parse(body)});
      });
    }); req.on('error', reject); req.end(opts.body);
  });
  const enter = await get('/panel/');
  assert.equal(enter.status,303);
  assert.equal(enter.headers.location,'/panel/login');
  assert.equal(enter.headers['www-authenticate'],undefined);
  const loginPage = await get('/panel/login');
  assert.match(await loginPage.text(),/كلمة المرور/);
  assert.equal(loginPage.headers['referrer-policy'],'same-origin');
  const loginBody=await loginPage.text();
  const inline=loginBody.match(/<script>([^]*?)<\/script>/)?.[1];
  assert.ok(inline);
  const inlineHash=createHash('sha256').update(inline).digest('base64');
  assert.ok(loginPage.headers['content-security-policy'].includes("script-src 'sha256-"+inlineHash+"'"));
  assert.match(loginBody,/id="show-password"/);
  assert.equal((await get('/panel/style.css')).status,200);
  for (const path of ['/panel/api/faq','/panel/api/whatsapp/qr','/panel/api/wathik-assistant']) assert.equal((await get(path)).status,401);
  assert.equal((await get('/api/faq')).status,404);
  const post = (path, origin, password, cookie) => get('/panel/'+path,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded',...(cookie && {cookie})},body:new URLSearchParams({username:'admin',password}).toString()});
  assert.equal((await post('login','https://outside.example',panelPassword)).status,403);
  assert.equal((await post('login','null',panelPassword)).status,403);
  const denied = await post('login','https://'+host,'wrong');
  assert.equal(denied.headers.location,'/panel/login?error=1');
  assert.equal(denied.headers['set-cookie'],undefined);
  const grant = await post('login','https://'+host,panelPassword);
  assert.equal(grant.status,303);
  assert.equal(grant.headers.location,'/panel/');
  const [expires] = grant.headers['set-cookie'];
  assert.match(expires,/^__Host-balaqy_admin=[A-Za-z0-9_-]+; Max-Age=43200; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
  const cookie = expires.split(';')[0];
  assert.equal((await get('/panel/faq-wathik.json')).status,401);
  assert.equal((await get('/panel/api/whatsapp/disconnect',{method:'POST',headers:{origin:'https://'+host,'content-type':'application/json'},body:'{}'})).status,401);
  assert.equal((await (await get('/panel/faq-wathik.json',{headers:{cookie}})).json()).length,44);
  const html = await (await get('/panel/',{headers:{cookie}})).text();
  assert.match(html,/الردود التلقائية/);
  assert.match(html,/تفعيل المطابقة المرنة بدون OpenAI/);
  assert.match(html,/إضافة حزمة ردود من مركز مساعدة وثيق/);
  assert.doesNotMatch(html,/بدء اختبار الاستقبال/);
  assert.equal((await get('/panel/faq.js',{headers:{cookie}})).status,200);
  const put = (origin, enabled) => get('/panel/api/faq',{method:'PUT',headers:{cookie,origin,'content-type':'application/json'},body:JSON.stringify({revision:0,enabled,rules})});
  assert.equal((await put('https://wrong.example',false)).status,403);
  assert.equal((await put('https://'+host,true)).status,409);
  assert.equal((await put('https://'+host,false)).status,200);
  assert.equal((await (await get('/panel/api/faq',{headers:{cookie}})).json()).rules.length,2);
  assert.equal((await post('logout','https://outside.example','',cookie)).status,403);
  assert.equal((await post('logout','https://'+host,'',cookie)).status,303);
  assert.equal((await get('/panel/api/faq',{headers:{cookie}})).status,401);
  const renewed = (await post('login','https://'+host,panelPassword)).headers['set-cookie'][0].split(';')[0];
  clock += 43200001;
  assert.equal((await get('/panel/api/faq',{headers:{cookie:renewed}})).status,401);
  for(let i=0;i<10;i++) assert.equal((await post('login','https://'+host,'bad')).status,303);
  assert.equal((await post('login','https://'+host,'bad')).status,429);
  const rej=await get('/webhooks/whatsapp/balaqychat',{method:'POST',body:'{}'});
  assert.equal(rej.status,401);
});

test('HTTP round trip: save live rules, receive signed inbound and enqueue one reply at mocked WhatsApp provider', async t => {
  const http = require('node:http');
  const file = join(await dir(t),'faq.json');
  const requests = [];
  const provider = http.createServer(async (req,res) => {
    let body = '';
    for await (const part of req) body += part;
    requests.push({ path:req.url, key:req.headers['x-api-key'], data:JSON.parse(body) });
    res.writeHead(202,{'content-type':'application/json'}).end('{}');
  });
  const listen = srv => new Promise(r => srv.listen(0,'127.0.0.1',() => r('http://127.0.0.1:'+srv.address().port)));
  const base = await listen(provider);
  t.after(() => new Promise(r => provider.close(r)));
  const app = createApp({ ...cfg,base },null,{BALAQY_FAQ_FILE:file,BALAQY_WEBHOOK_SECRET:secret});
  const url = await listen(app);
  t.after(() => new Promise(r => app.close(r)));
  const put = await fetch(url+'/api/faq',{ method:'PUT', headers:{origin:url,'content-type':'application/json'},
    body:JSON.stringify({revision:0,enabled:true,rules}) });
  assert.equal(put.status,200);
  const now = Date.now();
  const raw = Buffer.from(JSON.stringify(makeEvent(now,{remote_jid:'935001122334@s.whatsapp.net',
    content:{conversation:'أسعار وثيق'}})));
  const send = () => fetch(url+'/webhooks/whatsapp/balaqychat',{ method:'POST',headers:sign(raw,now),body:raw });
  assert.equal((await (await send()).json()).status,'queued');
  assert.equal((await (await send()).json()).status,'ignored');
  assert.equal(requests.length,1);
  assert.equal(requests[0].path,'/api/v1/messages/text');
  assert.equal(requests[0].key,cfg.apiKey);
  assert.equal(requests[0].data.recipient_jid,'935001122334@s.whatsapp.net');
  assert.equal(requests[0].data.text,'نص الأسعار المحفوظ');
});


test('local mode answers rephrased signed requests without calling OpenAI, preserves exact priority, and throttles fallback', async t => {
  const file=join(await dir(t),'faq.json');
  let now=1796890000000;
  const store=createStore(file,()=>now), sent=[];
  const assistant={respond:async()=>{throw Error('OpenAI forbidden in local mode');}};
  const faq=createFaq({config:cfg,env:{BALAQY_WEBHOOK_SECRET:secret},store,assistant,clock:()=>now,
    doFetch:async (_url,opts)=>{sent.push(JSON.parse(opts.body)); return new Response(null,{status:202});}});
  const fixture=[...rules,
    {keyword:'ما هو وثيق',question:'ما هو وثيق؟',answer:'هذا رد التعريف الجديد'},
    {keyword:'إضافة صندوق',question:'كيف أضيف حساب بنك أو صندوق؟',answer:'رد الصندوق'},
    {keyword:'إضافة موظف',question:'كيف أضيف موظفًا وأحدد صلاحياته؟',answer:'رد الموظف'},
    {keyword:'إضافة عملة',question:'كيف أضيف عملة وسعر صرفها؟',answer:'رد العملة',aliases:['ضبط سعر صرف']},
  ];
  await store.set({revision:0,enabled:true,localOnly:true,rules:fixture});
  now+=2000;
  let i=0;
  const deliver=async (conversation, more={})=>{
    const raw=Buffer.from(JSON.stringify(makeEvent(now,{message_id:'local-'+(++i),content:{conversation},...more})));
    return faq.webhook(raw,sign(raw,now));
  };
  for (const [q,answer] of [
    ['وثيق','تعريف وثيق'], ['إيش وثيق؟','هذا رد التعريف الجديد'], ['من وثيق','هذا رد التعريف الجديد'],
    ['بكم الاشتراك؟','نص الأسعار المحفوظ'], ['كيف أغير سعر الصرف؟','رد العملة'], ['كم سعر الصرف؟','رد العملة'],
    ['ضبط سعر صرف','رد العملة'], ['كيف أضيف محفظة؟','رد الصندوق'], ['ابغى اعرف كيف أضيف محفظة لو سمحت؟','رد الصندوق'],
  ]) {
    assert.equal((await deliver(q)).body.status,'queued');
    assert.equal(sent.at(-1).text,answer);
  }
  assert.equal((await deliver('كيف أضيف حساب؟')).body.status,'queued');
  assert.match(sent.at(-1).text,/إضافة صندوق.*إضافة موظف/);
  assert.equal((await deliver('ما هي عاصمة بلجيكا؟')).body.status,'ignored');
  assert.equal((await deliver('إضافة موظف')).body.status,'queued');
  assert.equal(sent.at(-1).text,'رد الموظف');
  assert.equal((await deliver('بكم الاشتراك؟',{session_key:'another-session'})).body.status,'ignored');
  assert.equal((await deliver('السلام عليكم')).body.status,'queued');
  assert.match(sent.at(-1).text,/أهلًا/);
  assert.equal((await deliver('سلام')).body.status,'ignored');
  now+=46000;
  assert.equal((await deliver('ما هي عاصمة بلجيكا؟')).body.status,'queued');
  assert.match(sent.at(-1).text,/https:\/\/wathik.com\/help/);
  const updated=await store.set({revision:1,enabled:false,rules:fixture});
  assert.equal(updated.localOnly,true); // old clients omit the new preference
  assert.deepEqual(updated.rules.at(-1).aliases,['ضبط سعر صرف']);
  assert.equal((await deliver('بكم الاشتراك؟')).body.status,'ignored');
  assert.equal((await deliver('موضوع خارج وثيق')).body.status,'ignored');
});

test('official Wathik pack uses allowlisted links, unique short replies and can be saved with existing rules', async t => {
  const pack = require('../faq-wathik.json');
  const store=createStore(join(await dir(t),'faq.json'));
  assert.equal(pack.length,44);
  for (const entry of pack) {
    const link=entry.answer.match(/https:\/\/\S+$/)?.[0];
    assert.ok(link);
    const url=new URL(link);
    assert.equal(url.origin,'https://wathik.com');
    assert.match(url.pathname,/^\/(?:help\/|blog\/|faq$)/);
    assert.ok(entry.answer.length <= 280);
  }
  const before = [...rules, ...Array.from({length:56},(_,i)=>({keyword:'رد محفوظ '+i, question:'', answer:'نص موجود'}))];
  const doc=await store.set({revision:0,enabled:true,localOnly:true,rules:[...before,...pack]});
  assert.equal(doc.rules.length,102);
  assert.deepEqual(doc.rules.slice(0,58),before);
  await assert.rejects(store.set({revision:1,enabled:true,localOnly:true,
    rules:[...doc.rules,...Array.from({length:49},(_,i)=>({keyword:'رد إضافي '+i, question:'', answer:'نص جديد'}))]}), /invalid/);
  assert.equal((await store.get()).rules.length,102);
});

test('local ambiguity uses Gemini only for the test sender and sends the stored answer verbatim', async t=>{
  const home=await dir(t);
  let now=1796890000000, i=0;
  const gemini=[],sent=[];
  const store=createStore(join(home,'faq.json'),()=>now);
  const env={STATE_DIRECTORY:home,BALAQY_WEBHOOK_SECRET:secret,BALAQY_GEMINI_FAQ_ENABLED:'true',
    BALAQY_GEMINI_API_KEY:'fake-gemini-key-only-for-test',BALAQY_GEMINI_FAQ_TEST_JID:'967700000001@s.whatsapp.net'};
  const faq=createFaq({config:cfg,env,store,clock:()=>now,
    assistant:{respond:async()=>{throw Error('OpenAI not used');}},
    doFetch:async(_url,opts)=>{sent.push(JSON.parse(opts.body));return new Response(null,{status:202});},
    geminiFetch:async(url,opts)=>{
      gemini.push({url,body:JSON.parse(opts.body)});
      return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"pick":1}'}]}}]});
    }});
  await store.set({revision:0,enabled:true,localOnly:true,rules:[
    {keyword:'ما هو وثيق',question:'ما هو وثيق؟',answer:'تعريف وثيق المعتمد'},
    {keyword:'إقفال السنة',question:'كيف أقفل السنة المالية؟',answer:'الرد المعتمد للإقفال https://wathik.com/help/accounting'},
    {keyword:'أسعار وثيق',question:'كم سعر الاشتراك؟',answer:'رد الأسعار المعتمد'},
    {keyword:'إضافة عملة',question:'كيف أضيف عملة وسعر صرفها؟',answer:'رد العملة المعتمد'},
  ]});
  const deliver=async (text, remote_jid='967700000001@s.whatsapp.net')=>{
    now+=46000;
    const raw=Buffer.from(JSON.stringify(makeEvent(now,{remote_jid,message_id:'gemini-'+(++i),content:{conversation:text}})));
    return faq.webhook(raw,sign(raw,now));
  };
  await deliver('وش هو وثيق؟');
  assert.equal(sent.at(-1).text,'تعريف وثيق المعتمد');
  await deliver('كم سعر الصرف؟');
  assert.equal(sent.at(-1).text,'رد العملة المعتمد');
  await deliver('احتاج اقفال الدفاتر المتراكمة','967700000002@s.whatsapp.net');
  await deliver('احتاج اقفال الدفاتر المتراكمة 123456');
  assert.equal(gemini.length,0);
  await deliver('احتاج اقفال الدفاتر المتراكمة');
  assert.equal(sent.at(-1).text,'الرد المعتمد للإقفال https://wathik.com/help/accounting');
  assert.equal(gemini.length,1);
  const payload=JSON.stringify(gemini[0].body);
  assert.equal(gemini[0].url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.ok(payload.includes('الإقفال'));
  assert.ok(payload.includes('الدفاتر'));
  assert.doesNotMatch(payload,/المتراكمة|احتاج/);
  assert.doesNotMatch(payload,/967700000001|الرد المعتمد|wathik\.com\/help|123456/);
  await deliver('احتاج اقفال الدفاتر المتراكمة');
  assert.equal(gemini.length,1);
  assert.equal(JSON.parse(await fs.readFile(join(home,'wathik-gemini-faq-usage.json'),'utf8')).count,1);
});

test('Gemini fails closed on invalid IDs, response error, and persisted quota exhaustion', async t=>{
  const {createGeminiFaq}=require('../gemini-faq.cjs');
  const home=await dir(t), sender='967700000001@s.whatsapp.net', now=1796890000000;
  let called=0;
  const options={env:{STATE_DIRECTORY:home,BALAQY_GEMINI_FAQ_ENABLED:'true',
    BALAQY_GEMINI_API_KEY:'fake-gemini-key-only-for-test',BALAQY_GEMINI_FAQ_TEST_JID:sender},clock:()=>now,
    doFetch:async()=>{
      if(++called===1) return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"pick":9}'}]}}]});
      return new Response(null,{status:429});
    }};
  const choices=[{keyword:'إقفال السنة',answer:'نص ثابت'}], question='احتاج اقفال الدفاتر المتراكمة';
  assert.equal(await createGeminiFaq(options).choose(question,choices,sender,1),null);
  assert.equal(await createGeminiFaq(options).choose(question,choices,sender,1),null);
  const day=new Date(now).toISOString().slice(0,10);
  await fs.writeFile(join(home,'wathik-gemini-faq-usage.json'),JSON.stringify({day,count:25}));
  assert.equal(await createGeminiFaq(options).choose(question,choices,sender,1),null);
  assert.equal(called,2);
});

test('live Gemini receives only fixed public vocabulary, without the customer text or literal FAQ strings', async t=>{
  const {createGeminiFaq}=require('../gemini-faq.cjs');
  const home=await dir(t);
  const sent=[];
  const handler=createGeminiFaq({
    env:{STATE_DIRECTORY:home,BALAQY_GEMINI_FAQ_ENABLED:'true',BALAQY_GEMINI_FAQ_MODE:'live',
      BALAQY_GEMINI_API_KEY:'AQ.fake-auth-key.for-live-suite-test'},
    doFetch:async (url,opts)=>{
      sent.push(opts.body);return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"pick":1}'}]}}]});
    }
  });
  const candidates=[{keyword:'إقفال السنة',question:'إقفال السنة السرية',answer:'رد محفوظ'}];
  assert.equal(await handler.choose('أحمد الدوسري يسأل عن اقفال الدفاتر',candidates,'967700000002@s.whatsapp.net',1),'رد محفوظ');
  assert.equal(sent.length,1);
  const input=JSON.parse(JSON.parse(sent[0]).contents[0].parts[0].text);
  assert.ok(input.questionTopics.includes('الإقفال'));
  assert.doesNotMatch(sent[0],/الدوسري|أحمد|السرية|967700000002|رد محفوظ|يسأل/);
  assert.equal(await handler.choose('اقفال فاتورة 12439',candidates,'967700000002@s.whatsapp.net',1),null);
  assert.equal(sent.length,1);
});

test('opt-in customer journey handles greeting, private quotes and documented demo support without Gemini', async t=>{
  const file = join(await dir(t),'faq.json');
  const now=1796890000000;
  const env={BALAQY_WEBHOOK_SECRET:secret,BALAQY_FAQ_FILE:file,BALAQY_WATHIK_JOURNEY:'true'};
  const store=createStore(file,()=>now);
  await store.set({revision:0,enabled:true,localOnly:true,rules:[
    {...rules[0]},
    {...rules[1],answer:'OLD PRICE 700',aliases:['الباقة السنوية القديمة']},
    {keyword:'إضافة عملة',question:'كيف أغيّر سعر الصرف؟',answer:'رد سعر الصرف'},
  ]});
  const sent=[];
  const faq=createFaq({config:cfg,env,clock:()=>now,store,geminiFetch:()=>assert.fail('No Gemini for direct matches'),
    doFetch:async (_url,opts)=>{sent.push(JSON.parse(opts.body).text);return new Response(null,{status:202});}});
  const deliver=(question,index,changes={})=>{
    const raw=Buffer.from(JSON.stringify(makeEvent(now,{message_id:'journey-'+index,content:{conversation:question},...changes})));
    return faq.webhook(raw,sign(raw,now));
  };
  const cases=[
    ['السلام عليكم ورحمة الله وبركاته',/وثيق من بلاقي تك/],
    ['السلام عليكم كم اشتراك وثيق؟',/كم فرع عندكم/],
    ['أسعار وثيق',/عرضًا خاصًا/],
    ['الباقة السنوية القديمة',/عرضًا خاصًا/],
    ['كم سعر التجديد السنوي؟',/عرضًا خاصًا/],
    ['أبغى ديمو',/وقت معيّن/],
    ['أنا أجرب الديمو وكيف أسجل مصروف؟',/purchases-costs\/record-expense/],
    ['كيف أغيّر سعر الصرف؟',/^رد سعر الصرف$/],
    ['أبغى أكلم موظف',/يتابع معك هنا/],
    ['بلاغ غامض غير موجود',/ما لقيت شرحًا مطابقًا/],
  ];
  for(const [i,[question,expected]] of cases.entries()){
    assert.equal((await deliver(question,i)).body.status,'queued',question);
    assert.match(sent.at(-1),expected,question);
    assert.doesNotMatch(sent.at(-1),/OLD PRICE|700/);
    assert.equal((await deliver(question,i)).body.status,'ignored',question);
  }
  assert.equal((await deliver('كم اشتراك وثيق؟',99,{session_key:'other'})).body.status,'ignored');
  assert.equal((await store.get()).rules[1].answer,'OLD PRICE 700');
});

test('bounded Gemini request budget can be raised without resetting the usage counter',async t=>{
  const {createGeminiFaq}=require('../gemini-faq.cjs');
  const home=await dir(t), now=1796890000000, day=new Date(now).toISOString().slice(0,10);
  const counter=join(home,'wathik-gemini-faq-usage.json');
  const env={STATE_DIRECTORY:home,BALAQY_GEMINI_FAQ_ENABLED:'true',BALAQY_GEMINI_FAQ_MODE:'live',
    BALAQY_GEMINI_API_KEY:'AQ.fake-auth-key.for-budget-suite'};
  let requests=0;
  const choose=async (limit)=>createGeminiFaq({env:{...env,BALAQY_GEMINI_FAQ_DAILY_LIMIT:limit},clock:()=>now,
    doFetch:async ()=>{requests++;return new Response(null,{status:429});}
  }).choose('احتاج اقفال الدفاتر',[{keyword:'إقفال السنة',question:'كيف أقفل السنة المالية؟',answer:'رد محفوظ'}],'967700000002@s.whatsapp.net',1);
  await fs.writeFile(counter,JSON.stringify({day,count:34}));
  await choose('36'); assert.equal(requests,0);
  await choose('35'); assert.equal(requests,1);
  assert.deepEqual(JSON.parse(await fs.readFile(counter,'utf8')),{day,count:35});
  await choose('35'); assert.equal(requests,1);
});


test('sales follow-ups keep each chat context separate and consume a website demo plus quote only once', async t=>{
  const file=join(await dir(t),'faq.json');
  let now=1796890000000, sequence=0, status=202;
  const store=createStore(file,()=>now);
  await store.set({revision:0,enabled:true,localOnly:true,rules:[...rules,
    {keyword:'إضافة عملة',question:'كيف أغير سعر الصرف؟',answer:'رد الصرف'}]});
  const outbound=[];
  const faq=createFaq({config:cfg,store,clock:()=>now,env:{BALAQY_WEBHOOK_SECRET:secret,BALAQY_WATHIK_JOURNEY:'true'},
    doFetch:async (_url,opts)=>{outbound.push(JSON.parse(opts.body).text);return new Response(null,{status});}});
  const send=async (question,jid='967700000001@s.whatsapp.net')=>{
    const raw=Buffer.from(JSON.stringify(makeEvent(now,{remote_jid:jid,message_id:'sales-'+(++sequence),content:{conversation:question}})));
    return faq.webhook(raw,sign(raw,now));
  };
  const expect=async (q,p,jid)=>{
    assert.equal((await send(q,jid)).body.status,'queued',q);
    assert.match(outbound.at(-1),p,q);
  };
  await expect('ايش هو وثيق؟',/نظام لمكاتب/);
  await expect('كم سعر الاشتراك حق وكالات السفر',/كم فرع/);
  await expect('فرع ومستخدم واحد',/وصلتني أعداد الفروع والمستخدمين/);
  await expect('بكم الاشتراك في وثيق',/كم فرع/);
  await expect('فرعين',/كم شخص/);
  const another='967700000002@s.whatsapp.net';
  await expect('فرع ومستخدم واحد',/ما لقيت شرحًا مطابقًا/,another);
  await expect('كيف أتتبع الطرد؟',/manage-trip-parcels/);
  await expect('كيف أغير سعر الصرف؟',/^رد الصرف$/);
  await expect('٣',/وصلتني أعداد الفروع والمستخدمين/);
  const form='السلام عليكم، أرغب في طلب عرض توضيحي لنظام وثيق وعرض سعر مناسب.\nاسم المكتب: مثال خاص\nنشاط المكتب: سفر وسياحة\nالاسم: اسم تجريبي';
  await expect(form,/بخصوص العرض التوضيحي وعرض السعر/);
  assert.doesNotMatch(outbound.at(-1),/مثال خاص|اسم تجريبي/);
  await expect('فرع ومستخدم واحد',/الوقت المناسب/);
  await expect('بكرة الساعة ٤ العصر',/الوقت المقترح/);
  status=503;
  assert.equal((await send('كم سعره')).code,503);
  status=202;
  await expect('فرع ومستخدم واحد',/ما لقيت شرحًا مطابقًا/);
  await expect('كم السعر الآن',/كم فرع/);
  now+=31*60*1000;
  await expect('فرع ومستخدم واحد',/ما لقيت شرحًا مطابقًا/);
  assert.equal((await store.get()).revision,1);
});
