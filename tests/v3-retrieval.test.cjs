'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createRetriever,buildIndex}=require('../agent-v3/retrieval.cjs');
const rules=[
 {keyword:'أسعار وثيق',question:'كم سعر الاشتراك؟',answer:'الباقة الأساسية 700 ريال سنويا، بلس 1000 ريال سنويا، برو 1500 ريال سنويا.',aliases:['بكم النظام','كم الاشتراك','ايش الباقات']},
 {keyword:'تكلفة المورد',question:'كيف أسجل تكلفة المورد؟',answer:'افتح المشتريات واختر المورد وسجل تكلفة الخدمة.'},
 {keyword:'تواصل مع الدعم',question:'كيف اتواصل مع موظف؟',answer:'تواصل مع فريق الدعم عبر واتساب https://wathik.com/contact.'},
 {keyword:'ما هو وثيق',question:'عرفني عن وثيق',answer:'وثيق نظام لإدارة مكاتب السفريات والسياحة.'},
 {keyword:'إضافة موظف',question:'كيف أضيف مستخدم؟',answer:'من إدارة الوصول اختر المستخدمين.'},
];
const sources=[{approved:true,url:'https://wathik.com/help/cost',title:'تكلفة المورد',text:'من المشتريات سجل تكلفة الخدمة والفاتورة للمورد.'}];
function mockVector(i=0){const v=Array(128).fill(0);v[i%128]=1;return v;}
const response=value=>new Response(JSON.stringify(value));
test('exact subscription intent rejects accounting cost, contact and introduction rank correctly; unrelated empty',async()=>{
 const calls=[];const retriever=createRetriever({env:{},doFetch:async(...x)=>{calls.push(x);throw Error();}});
 const pricing=await retriever.retrieve({text:'كم سعر الاشتراك؟',rules,sources});
 assert.equal(pricing[0].title,'أسعار وثيق');assert.ok(pricing.every(x=>!x.title.includes('المورد')));
 const supplier=await retriever.retrieve({text:'كيف أسجل تكلفة المورد؟',rules,sources});
 assert.equal(supplier[0].title,'تكلفة المورد');assert.ok(supplier.every(x=>x.title!=='أسعار وثيق'));
 assert.equal((await retriever.retrieve({text:'كيف اتواصل مع موظف؟',rules,sources}))[0].title,'تواصل مع الدعم');
 assert.equal((await retriever.retrieve({text:'ما هو وثيق',rules,sources}))[0].title,'ما هو وثيق');
 assert.deepEqual(await retriever.retrieve({text:'ما عاصمة اليابان؟',rules,sources}),[]);
 assert.equal(calls.length,0);assert.equal(retriever.status().embeddingEnabled,false);
});
test('panel override same URL wins and unapproved docs excluded',async()=>{
 const retriever=createRetriever({env:{}});
 const out=await retriever.retrieve({text:'تكلفة المورد',rules:[],sources:[...sources,{...sources[0],text:'المحتوى المعتمد الجديد لتكلفة المورد.'},{...sources[0],url:'https://wathik.com/help/private',approved:false,text:'Private data'}]});
 assert.ok(out.some(x=>x.text.includes('المحتوى المعتمد الجديد')));
 assert.ok(out.every(x=>!x.text.includes('من المشتريات')&&!x.text.includes('Private data')));
});
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wathik-v3-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const env={STATE_DIRECTORY:dir,BALAQY_GEMINI_API_KEY:'not-real-key-for-tests',BALAQY_WATHIK_AGENT_V3_BUILD_EMBEDDINGS_ENABLED:'true',BALAQY_WATHIK_AGENT_V3_QUERY_EMBEDDINGS_ENABLED:'true',BALAQY_WATHIK_AGENT_V3_EMBEDDING_DIMENSIONS:'128',BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_LIMIT:'1'};
 const calls=[];
 const doFetch=async(url,opts)=>{
   const p=JSON.parse(opts.body);calls.push({url,p,headers:opts.headers});
   if(url.endsWith('batchEmbedContents'))return response({embeddings:p.requests.map((_,i)=>({values:mockVector(i)}))});
   return response({embedding:{values:mockVector()}});
 };
 return {dir,env,calls,doFetch};
}
test('dry run never calls; optional batch index validated and unchanged vectors reused; query attempts persisted',async t=>{
 const {env,calls,doFetch}=await fixture(t);
 const args={env,doFetch,rules,sources};
 const dry=await buildIndex(args);assert.equal(dry.generated,false);assert.equal(calls.length,0);
 const built=await buildIndex({...args,build:true});assert.ok(built.generated);assert.equal(calls.length,1);
 assert.match(calls[0].url,/:batchEmbedContents$/);assert.equal(calls[0].p.requests[0].taskType,'RETRIEVAL_DOCUMENT');
 const again=await buildIndex({...args,build:true});assert.equal(again.needsEmbedding,0);assert.equal(calls.length,1);
 const retriever=createRetriever({env,doFetch});
 const out=await retriever.retrieve({text:'كم سعر الاشتراك؟',rules,sources});
 assert.equal(out[0].title,'أسعار وثيق');assert.equal(calls.length,2);assert.equal(calls[1].p.taskType,'RETRIEVAL_QUERY');
 assert.equal(retriever.status().usedToday,1);
 const restarted=createRetriever({env,doFetch});
 await restarted.retrieve({text:'كيف أسجل تكلفة المورد؟',rules,sources});
 assert.equal(calls.length,2);
 const raw=await fs.readFile(path.join(env.STATE_DIRECTORY,'wathik-v3-embedding-index.json'),'utf8');
 assert.doesNotMatch(raw,/not-real-key|تكلفة المورد|أسعار وثيق/);
});
test('PII query stays lexical; stale/corrupt index never reaches provider; opt-in build enforced',async t=>{
 const {env,calls,doFetch}=await fixture(t);const args={env,doFetch,rules,sources};
 await assert.rejects(buildIndex({...args,env:{...env,BALAQY_WATHIK_AGENT_V3_BUILD_EMBEDDINGS_ENABLED:'false'},build:true}),/build_disabled/);
 await buildIndex({...args,build:true});assert.equal(calls.length,1);
 const retriever=createRetriever({env,doFetch});
 await retriever.retrieve({text:'كم سعر الاشتراك 967770123456',rules,sources});
 assert.equal(calls.length,1);
 const file=path.join(env.STATE_DIRECTORY,'wathik-v3-embedding-index.json');
 await fs.writeFile(file,'{}');
 const broken=createRetriever({env,doFetch});
 assert.equal((await broken.retrieve({text:'كم سعر الاشتراك؟',rules,sources}))[0].title,'أسعار وثيق');
 assert.equal(calls.length,1);
});
test('explicit unapprove suppresses bundled source and rule overrides keep current approved copy',async()=>{
 const r=createRetriever({env:{}});
 const latest={...rules[0],answer:'الاشتراك السنوي حسب الباقات المعتمدة الجديدة.'};
 const out=await r.retrieve({text:'كم سعر الاشتراك؟',rules:[rules[0],latest],sources:[]});
 assert.equal(out[0].text,latest.answer);assert.equal(out.length,1);
 const removed=await r.retrieve({text:'تكلفة المورد',rules:[],sources:[sources[0],{...sources[0],approved:false}]});
 assert.deepEqual(removed,[]);
});
