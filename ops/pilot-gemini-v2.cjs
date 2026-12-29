'use strict';
// Manual, explicitly authorized local-only pilot; never run from node --test or deployment.
// Uses synthetic FAQ fixture; real Gemini only; WhatsApp transport is always mocked.
const {mkdtemp}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createHmac}=require('node:crypto');
const {createFaq}=require('../faq.cjs');
const {topics,rules,cases,multi}=require('../tests/fixtures/wathik-v2-pilot.cjs');
async function main(){
 if(!process.argv.includes('--live')||!process.env.BALAQY_GEMINI_API_KEY?.trim())throw Error('Explicit --live and local Gemini key required');
 const dir=await mkdtemp(join(tmpdir(),'wathik-v2-real-pilot-'));
 const model='gemini-3.5-flash-lite';
 const limitArg=process.argv.find(x=>x.startsWith('--max-calls='));
 const limit=limitArg?Number(limitArg.split('=')[1]):25;
 if(!Number.isInteger(limit)||limit<1||limit>25)throw Error('Pilot call cap must be 1..25');
 const focused=process.argv.includes('--focus');
 const finalThree=process.argv.includes('--last3');
 if(finalThree&&limit>3)throw Error('Use --max-calls=3 with --last3');
 const env={STATE_DIRECTORY:dir,BALAQY_WATHIK_AGENT_V2_ENABLED:'true',BALAQY_WEBHOOK_SECRET:'synthetic-pilot-webhook-secret',
 BALAQY_GEMINI_API_KEY:process.env.BALAQY_GEMINI_API_KEY,
 BALAQY_WATHIK_AGENT_V2_MODEL:model,BALAQY_WATHIK_AGENT_V2_DAILY_LIMIT:String(limit),BALAQY_WATHIK_AGENT_V2_DAILY_INPUT_BYTES:'150000',
 BALAQY_WATHIK_AGENT_V2_TIMEOUT_MS:'5000'};
 const secret=env.BALAQY_WEBHOOK_SECRET, cfg={configured:true,apiKey:'synthetic-pilot-transport-key',sessionKey:'balaqychat-test',base:'https://example.invalid'};
 const doc={revision:1,enabled:true,localOnly:true,since:Date.now()-60000,rules};
 let sent=[], attempts=0, inputTokens=0, outputTokens=0,totalTokens=0, providerErrors=0, consecutiveErrors=0;
 const provider=[];
 const faq=createFaq({config:cfg,env,store:{get:async()=>doc},assistant:{getApprovedSources:async()=>[]},currentSession:async()=>cfg.sessionKey,
   geminiFetch:async(url,options)=>{
     if(!url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent'))throw Error('Unexpected Gemini URL');
     attempts++;const started=Date.now();
     try{
       const r=await fetch(url,options);
       const m=await r.clone().json().catch(()=>({}));
       const u=m.usageMetadata||{};inputTokens+=u.promptTokenCount||0;outputTokens+=u.candidatesTokenCount||0;totalTokens+=u.totalTokenCount||0;
       provider.push({status:r.status,ms:Date.now()-started,finish:m.candidates?.[0]?.finishReason??null});
       if(!r.ok){providerErrors++;consecutiveErrors++;}else consecutiveErrors=0;
       return r;
     }catch(e){providerErrors++;consecutiveErrors++;provider.push({status:'network_or_timeout',ms:Date.now()-started});throw e;}
   },
   doFetch:async(url,options)=>{
     if(url!==cfg.base+'/api/v1/messages/text')throw Error('Real transport forbidden');
     sent.push(JSON.parse(options.body));return new Response(null,{status:202});
   }});
 const firsts=topics.map(x=>cases.find(c=>c.expected===x.id)).filter(Boolean);
 const unknowns=cases.filter(x=>x.expected==='safe').filter((_,i)=>[0,5,12,19].includes(i));
 const selections=finalThree?firsts.filter(c=>c.expected==='travel'):[...(focused?firsts.filter(c=>['pricing','travel','handover'].includes(c.expected)):firsts),...(focused?unknowns.slice(-1):unknowns)];
 let seq=0,results=[];
 async function deliver(id,text,expected,conversation){
 const now=Date.now(),jid='967000'+String(200000+conversation)+'@s.whatsapp.net';
 const raw=Buffer.from(JSON.stringify({session_key:cfg.sessionKey,remote_jid:jid,message_id:'pilot-'+(++seq),
   timestamp:Math.floor(now/1000),from_me:false,message_type:'conversation',content:{conversation:text}}));
 const headers={'x-nexus-event':'message.received','x-nexus-signature':'t='+now+',v1='+createHmac('sha256',secret).update(now+'.').update(raw).digest('hex')};
 const before=sent.length,beforeCalls=attempts,start=Date.now();const r=await faq.webhook(raw,headers);
 const result={id,expected,question:text,status:r.body.status||r.body.error,answer:sent.length>before?sent.at(-1).text:null,ms:Date.now()-start,modelCalls:attempts-beforeCalls};
 results.push(result);console.log(JSON.stringify(result));
 }
 for(let i=0;i<selections.length;i++){
   if(consecutiveErrors>=3)break;
   const c=selections[i];await deliver(c.id,c.text,c.expected,i);
 }
 for(const s of multi.filter(s=>(finalThree?['m1']:['m1','m2','m6','m8']).includes(s.id))){
   if(consecutiveErrors>=3)break;
   const conversation=100+Number(s.id.slice(1));
   for(let i=0;i<s.turns.length;i++){
     if(consecutiveErrors>=3)break;
     const [text,expected]=s.turns[i];await deliver(s.id+'-'+i,text,expected,conversation);
   }
 }
 console.log(JSON.stringify({summary:{model,results:results.length,attempts,providerErrors,inputTokens,outputTokens,totalTokens,queued:sent.length,provider,callCap:limit,stoppedAfterConsecutiveErrors:consecutiveErrors>=3}}));
}
main().catch(e=>{console.error('Pilot failed:',e.name);process.exitCode=1;});
