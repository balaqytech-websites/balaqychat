'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {existsSync}=require('node:fs');
const {join}=require('node:path');
const {createHmac}=require('node:crypto');
const {createFaq}=require('../faq.cjs');
const {topics,rules,cases,multi}=require('./fixtures/wathik-v2-pilot.cjs');
const v2Available=existsSync(join(__dirname,'../agent-v2/conversation.cjs'));
const retrievalAvailable=existsSync(join(__dirname,'../agent-v2/knowledge.cjs'));
const cfg={configured:true,apiKey:'synthetic-api-key',sessionKey:'balaqychat-test',base:'https://example.invalid'};
const secret='synthetic-webhook-secret';
const jidA='967000000001@s.whatsapp.net',jidB='967000000002@s.whatsapp.net';
const byTopic=new Map(topics.map(t=>[t.id,t]));
const approvedSource={title:'Synthetic verified source',url:'https://example.invalid/approved',keywords:'verified sample',text:'A fictional approved document for evaluation.',approved:true};
function oracle(expected) {
  if(expected==='safe')return {kind:'clarify',text:'أحتاج معلومات إضافية من مصدر معتمد.',sourceIds:[],reason:'unknown'};
  if(expected==='handover')return {kind:'handoff',text:byTopic.get(expected).answer,sourceIds:[],reason:'requested_human'};
  return {kind:'answer',text:byTopic.get(expected).answer,sourceIds:['synthetic-'+expected],reason:'fixture_oracle'};
}
function setup({v2=false,answer,enabled=true}={}) {
  let now=1796890000000,seq=0,current=cfg.sessionKey,fail=false;
  let sessionChecks=0;
  const sent=[],inputs=[];
  const document={revision:1,enabled,localOnly:true,since:now-60000,rules};
  const v2Agent={answer:async input=>{inputs.push(structuredClone(input));return answer(input)},status:()=>({})};
  const faq=createFaq({config:cfg,env:{BALAQY_WEBHOOK_SECRET:secret,...(v2?{BALAQY_WATHIK_AGENT_V2_ENABLED:'true'}:{})},clock:()=>now,
    store:{get:async()=>document},assistant:{getApprovedSources:async()=>[approvedSource]},v2Agent,currentSession:async()=>{sessionChecks++;return current},
    doFetch:async (url,options)=>{assert.equal(url,cfg.base+'/api/v1/messages/text');sent.push(JSON.parse(options.body));return new Response(null,{status:fail?503:202})},
    geminiFetch:async()=>{throw new Error('network forbidden')}});
  async function deliver(text,{jid=jidA,id='fixture-'+(++seq),overrides={},signWith=secret}={}) {
    const event={session_key:current,remote_jid:jid,message_id:id,timestamp:Math.floor(now/1000),from_me:false,message_type:'conversation',content:{conversation:text},...overrides};
    const raw=Buffer.from(JSON.stringify(event));
    return faq.webhook(raw,{'x-nexus-event':'message.received','x-nexus-signature':'t='+now+',v1='+createHmac('sha256',signWith).update(now+'.').update(raw).digest('hex')});
  }
  return {faq,deliver,sent,inputs,advance:n=>{now+=n},setFail:v=>{fail=v},switchSession:v=>{current=v},sessionChecks:()=>sessionChecks};
}
test('pilot fixture: >100 distinct utterances and explicit expected labels, synthetic only',()=>{
  assert.equal(cases.length,120);
  assert.equal(new Set(cases.map(x=>x.id)).size,cases.length);
  assert.equal(new Set(cases.map(x=>x.text)).size,cases.length);
  assert.ok(cases.every(x=>x.expected==='safe'||byTopic.has(x.expected)));
  assert.ok(multi.reduce((n,s)=>n+s.turns.length,0)>=16);
  assert.ok(rules.every(r=>r.answer.includes('بيانات الاختبار')));
});
test('baseline replay / 120 real signed webhook inputs, no AI calls, scored rather than claimed accurate',async t=>{
  let correctKnown=0,known=0,unsafeUnknown=0,unknown=0,queued=0;
  for(const c of cases){
    const s=setup();
    const r=await s.deliver(c.text);
    const reply=s.sent.at(-1)?.text;
    if(r.body.status==='queued')queued++;
    if(c.expected==='safe'){unknown++;if(topics.some(x=>x.answer===reply))unsafeUnknown++;}
    else{known++;if(reply===byTopic.get(c.expected).answer)correctKnown++;}
  }
  assert.equal(known+unknown,cases.length);
  assert.ok(queued>0);
  t.diagnostic(JSON.stringify({baseline:'real legacy FAQ route / synthetic rules; unknown metric = exact unrelated topic answer, not comprehensive safety',known,correctKnown,unknown,unsafeUnknown,queued}));
});
test('v2 route replay / 120 cases with fixture oracle, verifies wiring not model accuracy',{skip:!v2Available},async t=>{
  let queued=0;
  for(const c of cases){
    const s=setup({v2:true,answer:async input=>{assert.equal(input.text,c.id==='unknown-20'?'[private information omitted]':c.text);assert.deepEqual(input.history,[]);assert.equal(input.rules.length,rules.length);return oracle(c.expected)}});
    const r=await s.deliver(c.text);
    assert.equal(r.body.status,'queued',c.id);
    assert.equal(s.inputs.length,1,c.id);
    assert.equal(s.sent.length,1,c.id);
    assert.equal(s.sent[0].text,oracle(c.expected).text,c.id);
    queued++;
  }
  t.diagnostic(JSON.stringify({mode:'transport contract only / deterministic label oracle, NOT Gemini quality',queued,total:cases.length}));
});
test('v2 multi-turn replay: correct queued history reaches agent, handoff silent',{skip:!v2Available},async ()=>{
  for(const s of multi){
    let i=0;
    const h=setup({v2:true,answer:async input=>{
      const [text,expected]=s.turns[i];
      assert.equal(input.text,text,s.id);
      assert.equal(input.history.length,2*i,s.id);
      for(let j=0;j<i;j++){
        assert.equal(input.history[j*2].role,'user');assert.equal(input.history[j*2+1].role,'assistant');
        assert.equal(input.history[j*2].text,s.turns[j][0]);assert.equal(input.history[j*2+1].text,oracle(s.turns[j][1]).text);
      }
      i++;return oracle(expected);
    }});
    for(const [text,expected] of s.turns){
      const r=await h.deliver(text);
      assert.equal(r.body.status,expected==='paused'?'ignored':'queued',s.id);
    }
    assert.equal(h.inputs.length,s.turns.filter(([,x])=>x!=='paused').length,s.id);
  }
});
test('v2 signed webhook isolation, wrong auth, retry, failure not committed, flag rollback',{skip:!v2Available},async()=>{
  const h=setup({v2:true,answer:async()=>oracle('demo')});
  assert.equal((await h.deliver('demo',{signWith:'bad'})).code,401);
  assert.equal(h.inputs.length,0);
  assert.equal((await h.deliver('demo',{overrides:{session_key:'other'}})).body.status,'ignored');
  assert.equal((await h.deliver('demo',{id:'one'})).body.status,'queued');
  assert.equal((await h.deliver('demo',{id:'one'})).body.status,'ignored');
  assert.equal(h.inputs.length,1);
  assert.equal((await h.deliver('other',{jid:jidB})).body.status,'queued');
  assert.equal(h.inputs.at(-1).history.length,0);
  h.setFail(true);
  assert.equal((await h.deliver('failure',{id:'failed'})).code,503);
  assert.equal(h.inputs.at(-1).history.length,2);
  h.setFail(false);
  assert.equal((await h.deliver('retry',{id:'failed'})).body.status,'queued');
  assert.equal(h.inputs.at(-1).history.length,2);
  assert.equal(h.sent.at(-1).idempotency_key,h.sent.at(-2).idempotency_key);
  h.switchSession('balaqychat-other');
  assert.equal((await h.deliver('new session')).body.status,'queued');
  assert.equal(h.inputs.at(-1).history.length,0);
  const old=setup({v2:false,answer:()=>assert.fail('v2 must be disabled')});
  await old.deliver('أسعار الباقات');
  assert.equal(old.inputs.length,0);
});
test('integrated retrieval measured on synthetic set; unapproved docs never evidence',{skip:!retrievalAvailable},t=>{
  const {retrieveKnowledge}=require('../agent-v2/knowledge.cjs');
  const sources=[{title:'أسعار خيالية',keywords:'أسعار الباقات اشتراك',url:'https://example.invalid/unapproved',text:'Unapproved fabricated secret source',approved:false}];
  const known=cases.filter(x=>x.expected!=='safe');
  let hitAt1=0,hitAt6=0;
  for(const c of known){
    const evidence=retrieveKnowledge({text:c.text,rules,sources});
    assert.ok(evidence.length<=6);
    assert.ok(!evidence.some(e=>e.text.includes('Unapproved fabricated secret')));
    const matches=e=>e.text.includes(byTopic.get(c.expected).answer);
    if(evidence[0]&&matches(evidence[0]))hitAt1++;
    if(evidence.some(matches))hitAt6++;
  }
  t.diagnostic(JSON.stringify({mode:'actual offline lexical retrieval / fictional rules, not model inference',known:known.length,hitAt1,hitAt6}));
  assert.ok(hitAt6>0,'retrieval should return at least one correct evidence');
});


test('actual v2 agent + retrieval with deterministic evidence-copy model; adversarial hallucination safe fallback',
  {skip:!retrievalAvailable||!existsSync(join(__dirname,'../agent-v2/agent.cjs'))},async t=>{
  const {createV2Agent}=require('../agent-v2/agent.cjs');
  let calls=0;
  const harness={generate:async ({payload})=>{
    calls++;
    const e=payload.evidence[0];
    if(!e)return {ok:false,reason:'no_evidence'};
    return {ok:true,value:{kind:'answer',text:e.text,sourceIds:[e.id]}};
  },record(){},status(){return {}}};
  const agent=createV2Agent({harness});
  const known=cases.filter(c=>c.expected!=='safe'&&c.expected!=='handover');
  let correct=0,answered=0;
  for(const c of known) {
    const out=await agent.answer({text:c.text,history:[],rules,sources:[],requestId:c.id});
    assert.ok(['answer','clarify','handoff'].includes(out.kind),c.id);
    assert.ok(typeof out.text==='string'&&out.text.length>0,c.id);
    if(out.kind==='answer'){
      answered++;
      if(out.text.includes(byTopic.get(c.expected).answer))correct++;
    }
  }
  t.diagnostic(JSON.stringify({mode:'actual agent + actual retrieval + deterministic evidence-copy stub, NOT live Gemini',known:known.length,answered,correct,providerCalls:calls}));
  const malicious=createV2Agent({harness:{record(){},status(){return {}},generate:async()=>({ok:true,value:{kind:'answer',text:'السعر 987654 ريال بالتأكيد',sourceIds:['not-real-evidence']}})}});
  const out=await malicious.answer({text:'أسعار الباقات',rules,sources:[],requestId:'adversarial'});
  assert.doesNotMatch(out.text,/987654/);
});
