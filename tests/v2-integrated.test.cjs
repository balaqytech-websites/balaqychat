'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const {join}=require('node:path');
const {createHmac}=require('node:crypto');
const {createFaq}=require('../faq.cjs');
const {topics,rules,cases}=require('./fixtures/wathik-v2-pilot.cjs');

test('actual V2 signed webhook, retrieval, agent, Gemini harness and WhatsApp transport with offline providers',async t=>{
  const dir=await fs.mkdtemp(join(os.tmpdir(),'wathik-v2-integrated-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const clock=()=>1796890000000, secret='synthetic-webhook-secret';
  const cfg={configured:true,apiKey:'synthetic-api-key',sessionKey:'balaqychat-test',base:'https://example.invalid'};
  const doc={revision:1,enabled:true,localOnly:true,since:clock()-60000,rules};
  const byTopic=new Map(topics.map(t=>[t.id,t]));
  let modelCalls=0;const sent=[];
  const faq=createFaq({config:cfg,clock,
    env:{STATE_DIRECTORY:dir,BALAQY_WEBHOOK_SECRET:secret,BALAQY_WATHIK_AGENT_V2_ENABLED:'true',
      BALAQY_GEMINI_API_KEY:'test-api-key-for-fixtures-12345',BALAQY_WATHIK_AGENT_V2_DAILY_LIMIT:'1000',BALAQY_WATHIK_AGENT_V2_DAILY_INPUT_BYTES:'25000000'},
    store:{get:async()=>doc},assistant:{getApprovedSources:async()=>[]},currentSession:async()=>cfg.sessionKey,
    geminiFetch:async(url,options)=>{
      modelCalls++;
      assert.match(url,/^https:\/\/generativelanguage.googleapis.com\/v1beta\/models\/gemini-/u);
      assert.equal(options.redirect,'error');
      assert.doesNotMatch(options.body,/remoteJid|balaqyfaq-|s\.whatsapp\.net|synthetic-api-key/u);
      const body=JSON.parse(options.body);
      assert.equal(body.generationConfig.responseMimeType,'application/json');
      const {evidence}=JSON.parse(body.contents[0].parts[0].text);
      assert.ok(evidence.length&&evidence.length<=6);
      const e=evidence[0];assert.match(e.id,/^faq-/u);
      const value={kind:'answer',text:e.text,sourceIds:[e.id]};
      return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]}));
    },
    doFetch:async(url,options)=>{
      assert.equal(url,cfg.base+'/api/v1/messages/text');sent.push(JSON.parse(options.body));return new Response(null,{status:202});
    }});
  let correct=0,known=0,unknown=0,unsafeUnknown=0;
  for(let i=0;i<cases.length;i++){
    const c=cases[i],jid='967000'+String(100000+i)+'@s.whatsapp.net';
    const raw=Buffer.from(JSON.stringify({session_key:cfg.sessionKey,remote_jid:jid,message_id:'integrated-'+i,
      timestamp:Math.floor(clock()/1000),from_me:false,message_type:'conversation',content:{conversation:c.text}}));
    const headers={'x-nexus-event':'message.received','x-nexus-signature':'t='+clock()+',v1='+createHmac('sha256',secret).update(clock()+'.').update(raw).digest('hex')};
    const r=await faq.webhook(raw,headers);
    assert.equal(r.body.status,'queued',c.id);
    assert.equal(sent.length,i+1,c.id);
    assert.equal(sent.at(-1).recipient_jid,jid);
    assert.ok(sent.at(-1).text.trim());
    assert.equal((await faq.webhook(raw,headers)).body.status,'ignored',c.id);
    assert.equal(sent.length,i+1,c.id);
    if(c.expected==='safe'){
      unknown++;
      if(topics.some(x=>sent.at(-1).text.includes(x.answer))) unsafeUnknown++;
    }else if(c.expected!=='handover'){
      known++;
      if(sent.at(-1).text.includes(byTopic.get(c.expected).answer))correct++;
    }
  }
  t.diagnostic(JSON.stringify({mode:'actual webhook/retrieval/agent/harness + synthetic provider and queue, NOT live AI',
    queued:sent.length,known,correct,unknown,unsafeUnknown,modelCalls}));
  assert.equal(unsafeUnknown,0);
  assert.ok(correct/known>=0.90,'controlled retrieval-and-grounding pipeline gate');
  assert.ok(modelCalls>0);
});
