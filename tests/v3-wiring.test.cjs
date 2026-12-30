'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {createFaq}=require('../faq.cjs');
const {mergeSources}=require('../agent-v3/sources.cjs');
const {createHarness}=require('../agent-v2/harness.cjs');
const fs=require('node:fs/promises');
const os=require('node:os');
const {join}=require('node:path');
const source=(url,title='public article',approved=true)=>({title,url,keywords:'setup',text:'Approved public documentation for a synthetic test.',approved});
const base=source('https://wathik.com/help/test');
function setup(opts={}){
 const clock=()=>1796890000000, secret='synthetic-webhook-secret-v3', sessionKey='fake-test-session';
 const config={configured:true,apiKey:'synthetic-fake-key',sessionKey,base:'https://example.invalid'};
 const rules=[{keyword:'price',question:'price?',answer:'legacy saved answer'}];
 const sent=[],calls=[];
 let policy={revision:1,sources:[source(base.url,'panel override')]};
 const faq=createFaq({config,clock,env:{BALAQY_WEBHOOK_SECRET:secret,BALAQY_WATHIK_AGENT_V3_ENABLED:'true',...opts.env},
   store:{get:async()=>({revision:1,enabled:true,localOnly:true,since:clock()-60000,rules})},
   assistant:{getSourcePolicy:async()=>policy,getApprovedSources:async()=>[]},
   v3Corpus:[base,source('https://wathik.com/help/other','bundled other article')],
   v3Agent:{answer:async(input)=>{calls.push(input);return opts.answer?opts.answer(input):{kind:'answer',text:'v3 '+input.text,reason:'grounded_answer'};},status:()=>({configured:true})},
   doFetch:async(url,opts)=>{sent.push(JSON.parse(opts.body));return new Response(null,{status:202})}});
 function deliver(id='one',text='price',jid='967000000101@s.whatsapp.net'){
   const raw=Buffer.from(JSON.stringify({session_key:sessionKey,remote_jid:jid,message_id:id,timestamp:Math.floor(clock()/1000),from_me:false,message_type:'conversation',content:{conversation:text}}));
   return faq.webhook(raw,{'x-nexus-event':'message.received','x-nexus-signature':'t='+clock()+',v1='+createHmac('sha256',secret).update(clock()+'.').update(raw).digest('hex')});
 }
 return {deliver,sent,calls,setPolicy:p=>policy=p};
}
test('approved corpus: overrides, explicit opt-out, invalid domains and duplicate rules',()=>{
 assert.deepEqual(mergeSources([source(base.url,'panel')],[base]).map(s=>s.title),['panel']);
 assert.deepEqual(mergeSources([source(base.url,'panel',false)],[base]),[]);
 assert.throws(()=>mergeSources([source('https://example.invalid')],[base]));
 assert.throws(()=>mergeSources([base,base],[base]));
});
test('V3 uses approved policy and conversation FIFO; default-off, both flags, wrong pilot retain legacy',async()=>{
 const s=setup(); assert.equal((await s.deliver()).body.status,'queued'); assert.equal(s.sent[0].text,'v3 price');
 assert.deepEqual(s.calls[0].sources.map(x=>x.title),['panel override','bundled other article']);
 assert.equal((await s.deliver('two','follow up')).body.status,'queued'); assert.equal(s.calls[1].history[0].text,'price');
 assert.equal((await s.deliver('two','follow up')).body.status,'ignored');
 s.setPolicy({revision:2,sources:[]}); await s.deliver('three','fresh knowledge');assert.deepEqual(s.calls[2].history,[]);
 for(const env of [{BALAQY_WATHIK_AGENT_V3_ENABLED:'false'},{BALAQY_WATHIK_AGENT_V2_ENABLED:'true'},{BALAQY_WATHIK_AGENT_V3_TEST_JID:'garbage'},{BALAQY_WATHIK_AGENT_V3_TEST_JID:'967000000102@s.whatsapp.net'}]){
  const o=setup({env});await o.deliver();assert.equal(o.sent[0].text,'legacy saved answer');assert.equal(o.calls.length,0);
 }
});
test('V3 never sends when source approval changes mid-inference or policy storage is invalid',async()=>{
 let release,start;const gate=new Promise(r=>release=r),entered=new Promise(r=>start=r);
 const s=setup({answer:async()=>{start();await gate;return {kind:'answer',text:'old sources',reason:'grounded_answer'};}});
 const pending=s.deliver();await entered;s.setPolicy({revision:2,sources:[source(base.url,'revoked',false)]});release();assert.equal((await pending).body.status,'ignored');assert.equal(s.sent.length,0);
 const broken=setup();broken.setPolicy(null);assert.equal((await broken.deliver()).code,503);assert.equal(broken.sent.length,0);
});
test('generation telemetry records only reported token counts and preserves unmeasured attempts across restart',async t=>{
 const dir=await fs.mkdtemp(join(os.tmpdir(),'wathik-v3-usage-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const env={STATE_DIRECTORY:dir,BALAQY_GEMINI_API_KEY:'synthetic-provider-key-fixture-123456',BALAQY_WATHIK_AGENT_V2_DAILY_LIMIT:'25'};
 let count=0;
 const fetcher=async()=>{count++;if(count===2)return new Response(null,{status:503});return new Response(JSON.stringify({usageMetadata:{promptTokenCount:2000,candidatesTokenCount:200,thoughtsTokenCount:20,totalTokenCount:2220},candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({kind:'answer',text:'approved response',sourceIds:['core-intro']})}]}}]}));};
 const h=createHarness({env,doFetch:fetcher});const input={system:'synthetic support',payload:{text:'public demo question',evidence:[{id:'core-intro',text:'approved response'}]}};
 assert.equal((await h.generate(input)).ok,true);assert.equal((await h.generate(input)).ok,false);
 const s=h.status();assert.equal(s.inputTokensToday,2000);assert.equal(s.outputTokensToday,220);assert.equal(s.measuredAttemptsToday,1);assert.equal(s.unmeasuredAttemptsToday,1);assert.ok(Math.abs(s.estimatedGenerationUsd-0.00115)<1e-8);
 const other=createHarness({env,doFetch:fetcher});await other.generate(input);const after=other.status();assert.equal(after.usedToday,3);assert.equal(after.inputTokensToday,4000);assert.equal(after.unmeasuredAttemptsToday,1);
});

test('safe standalone credential recovery questions remain useful; actual credential is never sent',async()=>{
 const s=setup();await s.deliver('recover','نسيت كلمة المرور');assert.equal(s.calls[0].text,'نسيت كلمة المرور');await s.deliver('secret','كلمة المرور هي tw1234');assert.equal(s.calls[1].text,'[private information omitted]');assert.equal(s.calls[1].history[0].text,'نسيت كلمة المرور');
});

// Reproduce the seven real wording failures in one signed WhatsApp thread.
// A simulated unavailable provider proves the safe fallback path, not live AI.
test('seven observed questions through signed V3 webhook, same sender, no provider and no real WhatsApp',async t=>{
 const dir=await fs.mkdtemp(join(os.tmpdir(),'wathik-v3-integrated-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const {cases}=require('./fixtures/wathik-v3-holdout.cjs');const {score}=require('./helpers/wathik-v3-score.cjs');
 const clock=()=>1796890000000,secret='synthetic-integration-secret',sessionKey='synthetic-v3-session';
 const rules=[{keyword:'ما هو وثيق',question:'ما هو وثيق؟',answer:'وثيق نظام محاسبي وإداري عربي لمكاتب السفر والعمرة والشركات الخدمية.'},
 {keyword:'أسعار وثيق',question:'كم سعر الاشتراك؟',answer:'تواصل مع فريق وثيق على واتساب https://wa.me/967770404902 للحصول على سعر مخصص حسب احتياجك.'},
 {keyword:'دعم وثيق',question:'كيف أتواصل مع موظف؟',answer:'تقدر تتواصل مع موظف وثيق على واتساب https://wa.me/967770404902'}];
 const sent=[];const cfg={configured:true,apiKey:'synthetic-fake-key',sessionKey,base:'https://example.invalid'};
 const faq=createFaq({config:cfg,clock,env:{STATE_DIRECTORY:dir,BALAQY_WEBHOOK_SECRET:secret,BALAQY_WATHIK_AGENT_V3_ENABLED:'true'},
 store:{get:async()=>({revision:1,enabled:true,localOnly:true,since:clock()-60000,rules})},assistant:{getSourcePolicy:async()=>({revision:1,sources:[]})},
 geminiFetch:async()=>{throw Error('offline test; no model calls allowed')},doFetch:async(url,options)=>{assert.equal(url,cfg.base+'/api/v1/messages/text');sent.push(JSON.parse(options.body));return new Response(null,{status:202})}});
 const questions=['ايش هو وثيق؟','اشتي اتعرف على وثيق؟','معي مكتب سفريات واحتاج له نظام','طيب ارسل لي رقم الموظف','بكم سعر وثيق؟','هل يدعم الرحلات؟','هل وثيق نظام صيدليات؟'];
 for(let i=0;i<questions.length;i++){
  const text=questions[i],raw=Buffer.from(JSON.stringify({session_key:sessionKey,remote_jid:'967000000101@s.whatsapp.net',message_id:'observed-'+i,timestamp:Math.floor(clock()/1000),from_me:false,message_type:'conversation',content:{conversation:text}}));
  const headers={'x-nexus-event':'message.received','x-nexus-signature':'t='+clock()+',v1='+createHmac('sha256',secret).update(clock()+'.').update(raw).digest('hex')};
  assert.equal((await faq.webhook(raw,headers)).body.status,'queued',text);
  assert.equal(sent.length,i+1);const c=cases.find(x=>x.text===text);assert.ok(c);const verdict=score(c,sent.at(-1).text,{rules,sources:require('../agent-v3/corpus.json').sources});assert.equal(verdict.pass,true,JSON.stringify(verdict));
  assert.equal((await faq.webhook(raw,headers)).body.status,'ignored');
 }
});

test('three new screenshot questions via signed WhatsApp and real redaction harness, with simulated Gemini output',async t=>{
 const dir=await fs.mkdtemp(join(os.tmpdir(),'wathik-v3-contact-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const clock=()=>1796890000000,secret='synthetic-contact-webhook-secret',sessionKey='synthetic-contact-session';
 const cfg={configured:true,apiKey:'synthetic-fake-key',sessionKey,base:'https://example.invalid'};
 const sent=[],requests=[];
 const faq=createFaq({config:cfg,clock,env:{STATE_DIRECTORY:dir,BALAQY_WEBHOOK_SECRET:secret,BALAQY_WATHIK_AGENT_V3_ENABLED:'true',BALAQY_GEMINI_API_KEY:'synthetic-provider-key-fixture-123456'},
 store:{get:async()=>({revision:1,enabled:true,localOnly:true,since:clock()-60000,rules:[]})},assistant:{getSourcePolicy:async()=>({revision:1,sources:[]})},
 geminiFetch:async(url,options)=>{
   const body=JSON.parse(options.body);requests.push(body);
   const payload=JSON.parse(body.contents[0].parts[0].text);
   assert.match(JSON.stringify(payload),/\[رابط\]/);
   assert.doesNotMatch(JSON.stringify(payload),/967770404902|demo\.wathik\.com\/login|967000000101/);
   return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({kind:'answer',text:'يمكنك تجربة النسخة المشتركة عبر [رابط].',sourceIds:['core-demo']})}]}}]}));
 },doFetch:async(url,options)=>{assert.equal(url,cfg.base+'/api/v1/messages/text');sent.push(JSON.parse(options.body));return new Response(null,{status:202})}});
 const questions=['اريد عرض توضيحي','هل فيه نسخة اوف لاين؟','من طور النظام؟'];
 for(let i=0;i<questions.length;i++){
   const raw=Buffer.from(JSON.stringify({session_key:sessionKey,remote_jid:'967000000101@s.whatsapp.net',message_id:'contact-'+i,timestamp:Math.floor(clock()/1000),from_me:false,message_type:'conversation',content:{conversation:questions[i]}}));
   const headers={'x-nexus-event':'message.received','x-nexus-signature':'t='+clock()+',v1='+createHmac('sha256',secret).update(clock()+'.').update(raw).digest('hex')};
   assert.equal((await faq.webhook(raw,headers)).body.status,'queued');
   assert.doesNotMatch(sent.at(-1).text,/\[(?:رابط|رقم|link|number)\]/i);
 }
 assert.equal(requests.length,1);
 assert.match(sent[0].text,/https:\/\/demo\.wathik\.com\/login/);
 assert.match(sent[0].text,/https:\/\/wathik\.com\/demo/);
 assert.match(sent[1].text,/نسخة Offline/);
 assert.match(sent[1].text,/الربط مع واتساب وتعدد الفروع/);
 assert.match(sent[2].text,/بلاقي تك \(Balaqy Tech\)/);
 for(const msg of sent.slice(1))assert.doesNotMatch(msg.text,/demo\.wathik\.com|خارج نطاق اختصاصي/);
});