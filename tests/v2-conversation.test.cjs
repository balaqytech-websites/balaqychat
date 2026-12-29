'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {createFaq}=require('../faq.cjs');
const {createConversation,conversationKey,safeText}=require('../agent-v2/conversation.cjs');
const secret='fake-test-signing-secret';
function setup(opts={}){
 let now=1796890000000, session='balaqychat-test';
 let doc={revision:1,enabled:true,localOnly:true,since:now-5000,rules:[{keyword:'price',question:'price?',answer:'saved legacy'}]};
 const calls=[],sent=[];
 const faq=createFaq({config:{configured:true,apiKey:'fake-key',base:'https://example.invalid',sessionKey:session},clock:()=>now,currentSession:async()=>session,
 env:{BALAQY_WEBHOOK_SECRET:secret,BALAQY_WATHIK_AGENT_V2_ENABLED:'true',...opts.env},
 store:{get:async()=>doc},assistant:{getApprovedSources:async()=>[{approved:true,title:'test'}]},
 v2Agent:{answer:async x=>{calls.push(x);return opts.answer?opts.answer(x):{kind:'answer',text:'reply '+x.text,sourceIds:['test'],reason:'test'};},status:()=>({ready:true})},
 doFetch:async(url,o)=>{sent.push(JSON.parse(o.body));return new Response(null,{status:opts.status?.()??202});}});
 function deliver(id='m1',text='price',overrides={},key=secret){
 const raw=Buffer.from(JSON.stringify({session_key:session,remote_jid:'967700000001@s.whatsapp.net',message_id:id,timestamp:Math.floor(now/1000),from_me:false,message_type:'conversation',content:{conversation:text},...overrides}));
 return faq.webhook(raw,{'x-nexus-event':'message.received','x-nexus-signature':'t='+now+',v1='+createHmac('sha256',key).update(now+'.').update(raw).digest('hex')});}
 return {faq,calls,sent,deliver,advance:ms=>{now+=ms;},changeSession:s=>{session=s;},replaceDoc:x=>{doc={...doc,...x};}};
}
test('v2 opt-in precedes matching; disabled flag retains legacy',async()=>{
 const v2=setup(); assert.equal((await v2.deliver()).body.status,'queued'); assert.equal(v2.sent[0].text,'reply price');
 const legacy=setup({env:{BALAQY_WATHIK_AGENT_V2_ENABLED:'false'}});assert.equal((await legacy.deliver()).body.status,'queued');assert.equal(legacy.sent[0].text,'saved legacy');assert.equal(legacy.calls.length,0);
});
test('scoped context, duplicate suppression, signatures and revision',async()=>{
 const x=setup();assert.equal((await x.deliver()).body.status,'queued');assert.equal((await x.deliver()).body.status,'ignored');
 assert.equal((await x.deliver('bad','price',{},'bad')).code,401);
 assert.equal((await x.deliver('bad','price',{from_me:true})).body.status,'ignored');
 assert.equal((await x.deliver('bad','price',{session_key:'other'})).body.status,'ignored');
 await x.deliver('m2','which plan?');assert.deepEqual(x.calls[1].history,[{role:'user',text:'price'},{role:'assistant',text:'reply price'}]);
 assert.equal(x.calls[1].sources[0].title,'test');await x.deliver('m3','unrelated',{remote_jid:'967700000002@s.whatsapp.net'});assert.deepEqual(x.calls[2].history,[]);
 x.changeSession('balaqychat-other');await x.deliver('m4','different session');assert.deepEqual(x.calls[3].history,[]);
 x.replaceDoc({revision:2});await x.deliver('m5','new revision');assert.deepEqual(x.calls[4].history,[]);
});
test('same sender FIFO, failed send not remembered, stable retry key',async()=>{
 let release,started;const gate=new Promise(r=>release=r),begin=new Promise(r=>started=r);let status=202;
 const x=setup({answer:async y=>{if(y.text==='first'){started();await gate;}return {kind:'answer',text:'reply '+y.text};},status:()=>status});
 const first=x.deliver('m1','first');await begin;const second=x.deliver('m2','second');await new Promise(r=>setImmediate(r));assert.equal(x.calls.length,1);
 release();await Promise.all([first,second]);assert.equal(x.calls[1].history[0].text,'first');
 status=500;assert.equal((await x.deliver('m3','failed')).code,503);status=202;await x.deliver('m3','failed');
 assert.ok(!x.calls.at(-1).history.some(x=>x.text==='failed'));assert.equal(x.sent.at(-1).idempotency_key,x.sent.at(-2).idempotency_key);
});
test('handoff commits only if accepted; subsequent messages pause then expire',async()=>{
 let status=500;const x=setup({answer:async()=>({kind:'handoff',reason:'human_requested',text:'contact staff'}),status:()=>status});
 assert.equal((await x.deliver('m1')).code,503);status=202;assert.equal((await x.deliver('m2')).body.status,'queued');assert.equal((await x.deliver('m3')).body.status,'ignored');assert.equal(x.calls.length,2);
 x.advance(30*60*1000+1);await x.deliver('m4');assert.deepEqual(x.calls.at(-1).history,[]);
});
test('no send after FAQ changes mid inference',async()=>{
 let release,started;const gate=new Promise(r=>release=r),begin=new Promise(r=>started=r);
 const x=setup({answer:async()=>{started();await gate;return {kind:'answer',text:'reply'};}});
 const pending=x.deliver();await begin;x.replaceDoc({enabled:false,revision:2});release();assert.equal((await pending).body.status,'ignored');assert.equal(x.sent.length,0);
});
test('bounded state and redacted memory, pause survives saturated cache, explicit reset',()=>{
 const c=createConversation({maxChats:1});const a=conversationKey('s','123456@s.whatsapp.net'),b=conversationKey('s','234567@s.whatsapp.net');
 assert.equal(a.length,64);assert.ok(!a.includes('@'));assert.equal(c.reserve(a,1),true);c.committed(a,1,'call 967770404902','contact staff','handoff');
 assert.ok(!JSON.stringify(c.snapshot(a,1)).includes('967770404902'));assert.equal(c.reserve(b,1),false);assert.equal(c.status().pausedChats,1);c.reset(a);assert.equal(c.reserve(b,1),true);assert.equal(safeText('my password is example'),'[private information omitted]');
});

test('reset endpoint is protected by existing admin session and exact Origin',async t=>{
 const {createApp}=require('../preview.cjs');
 const {createHash}=require('node:crypto');
 const host='chat.example.invalid',password='fake-password';
 const server=createApp({configured:true,apiKey:'fake-key',base:'https://example.invalid',sessionKey:'balaqychat-test'},null,{
  BALAQY_PANEL_HOST:host,BALAQY_PANEL_HASH:createHash('sha256').update(password).digest('hex'),
  BALAQY_WATHIK_AGENT_V2_ENABLED:'true',BALAQY_WEBHOOK_SECRET:secret
 });
 const port=await new Promise(r=>server.listen(0,'127.0.0.1',()=>r(server.address().port)));
 t.after(()=>new Promise(r=>server.close(r)));
 const request=(path,headers,body)=>new Promise((resolve,reject)=>{
  const req=require('node:http').request({host:'127.0.0.1',port,path,method:'POST',headers:{host,...headers}},res=>{
   res.resume();res.on('end',()=>resolve({status:res.statusCode,headers:res.headers}));
  });req.on('error',reject);req.end(body);
 });
 const path='/panel/api/faq/agent-v2/reset', origin='https://'+host, body=JSON.stringify({remoteJid:'967700000001@s.whatsapp.net'});
 assert.equal((await request(path,{origin,'content-type':'application/json'},body)).status,401);
 const login=await request('/panel/login',{origin,'content-type':'application/x-www-form-urlencoded'},'username=admin&password='+password);
 const cookie=login.headers['set-cookie'][0].split(';')[0];
 assert.equal((await request(path,{origin:'https://invalid.example','content-type':'application/json',cookie},body)).status,403);
 assert.equal((await request(path,{origin,'content-type':'application/json',cookie},'{}')).status,400);
 assert.equal((await request(path,{origin,'content-type':'application/json',cookie},body)).status,200);
});


test('single pilot JID restricts v2, invalid configured value fails to legacy',async()=>{
 const x=setup({env:{BALAQY_WATHIK_AGENT_V2_TEST_JID:'967700000001@s.whatsapp.net'}});
 await x.deliver('m1');await x.deliver('m2','price',{remote_jid:'967700000002@s.whatsapp.net'});
 assert.deepEqual(x.sent.map(s=>s.text),['reply price','saved legacy']);assert.equal(x.calls.length,1);
 for(const value of ['bad','967700000001@g.us',' ']){
  const y=setup({env:{BALAQY_WATHIK_AGENT_V2_TEST_JID:value}});await y.deliver();
  assert.equal(y.calls.length,0);assert.equal(y.sent[0].text,'saved legacy');
 }
});
test('pause/reset during inference invalidates pending generations, pause expires and manual reset resumes',async t=>{
 let release,started;const gate=new Promise(r=>release=r),begin=new Promise(r=>started=r);
 const x=setup({answer:async q=>{if(q.text==='first'){started();await gate;}return {kind:'answer',text:'reply '+q.text};}});
 const server=require('node:http').createServer((req,res)=>{req.balaqyOrigin='https://chat.example.invalid';if(!x.faq.handle(req,res))res.writeHead(404).end();});
 const port=await new Promise(r=>server.listen(0,'127.0.0.1',()=>r(server.address().port)));
 t.after(()=>new Promise(r=>server.close(r)));
 const post=async op=>fetch('http://127.0.0.1:'+port+'/api/faq/agent-v2/'+op,{method:'POST',headers:{origin:'https://chat.example.invalid','content-type':'application/json'},body:JSON.stringify({remoteJid:'967700000001@s.whatsapp.net'})});
 const first=x.deliver('m1','first');await begin;const second=x.deliver('m2','second');await new Promise(r=>setImmediate(r));
 assert.equal((await post('pause')).status,200);
 assert.equal((await x.deliver('m3','third')).body.status,'ignored');
 assert.equal((await post('reset')).status,200);release();
 assert.equal((await first).body.status,'ignored');assert.equal((await second).body.status,'ignored');assert.equal(x.sent.length,0);
 assert.equal((await x.deliver('m4','fourth')).body.status,'queued');
 assert.equal((await post('pause')).status,200);assert.equal((await x.deliver('m5')).body.status,'ignored');
 x.advance(30*60*1000+1);assert.equal((await x.deliver('m6')).body.status,'queued');
});

test('temporary handoff fallback does not pause or contaminate earlier context',async()=>{
 const x=setup({answer:async q=>q.text==='unavailable'
   ? {kind:'handoff',reason:'model_unavailable',text:'temporary fallback'}
   : {kind:'answer',reason:'grounded',text:'reply '+q.text}});
 assert.equal((await x.deliver('m1','known')).body.status,'queued');
 assert.equal((await x.deliver('m2','unavailable')).body.status,'queued');
 assert.equal((await x.deliver('m3','follow up')).body.status,'queued');
 assert.equal(x.calls.length,3);
 assert.deepEqual(x.calls[2].history,[{role:'user',text:'known'},{role:'assistant',text:'reply known'}]);
 assert.equal(x.sent[2].text,'reply follow up');
});
test('unsupported, model-selected, and sensitive handoff referrals do not silence follow-up',async()=>{
 for(const reason of ['unsupported_answer','model_handoff','sensitive_input','budget_exhausted','invalid_output']){
  const x=setup({answer:async q=>q.text==='initial'
   ? {kind:'handoff',reason,text:'contact support'}:{kind:'clarify',reason:'clarification',text:'which product?'}});
  assert.equal((await x.deliver('m1','initial')).body.status,'queued');
  assert.equal((await x.deliver('m2','follow up')).body.status,'queued');
  assert.deepEqual(x.calls[1].history,[]);
 }
});
