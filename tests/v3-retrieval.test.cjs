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
test('generic unrelated price asks do not return Wathik subscription; terse pricing stays useful',async()=>{
 const r=createRetriever({env:{}});
 assert.deepEqual(await r.retrieve({text:'كم سعر الذهب؟',rules,sources}),[]);
 assert.equal((await r.retrieve({text:'كم السعر؟',rules,sources}))[0].title,'أسعار وثيق');
 assert.equal((await r.retrieve({text:'بكم النظام؟',rules,sources}))[0].title,'أسعار وثيق');
});
test('semantic-only paraphrase retrieves an approved indexed passage, no private history and no stale vector reuse',async t=>{
 const {env,calls,doFetch}=await fixture(t);
 const docs=[{keyword:'الأرشفة الإلكترونية',question:'حفظ المستندات رقميا',answer:'احفظ المستندات ومعاملاتها رقميا.'},
   {keyword:'ضريبة المبيعات',question:'ضبط الضريبة',answer:'راجع حقول الضريبة.'}];
 const q='هل أستطيع جمع الأوراق في مكان واحد؟';
 const absent=await createRetriever({env:{}}).retrieve({text:q,rules:docs});
 assert.deepEqual(absent,[]);
 await buildIndex({env,doFetch,rules:docs,build:true});
 const h=createRetriever({env,doFetch});
 const out=await h.retrieve({text:q,history:[{role:'user',text:'اسمي عبدالله ورقمي 967770123456'}],rules:docs});
 assert.equal(out[0].title,'الأرشفة الإلكترونية');assert.equal(calls.length,2);
 const queryBody=JSON.stringify(calls[1].p);
 assert.match(queryBody,/الأوراق/);assert.doesNotMatch(queryBody,/عبدالله|967770123456/);
 const stale=createRetriever({env:{...env,BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_LIMIT:'5'},doFetch});
 const after=await stale.retrieve({text:q,rules:[{...docs[0],answer:'نص معدل لم تتم فهرسته.'},{...docs[1],approved:false}]});
 assert.deepEqual(after,[]);assert.equal(calls.length,2);
});
test('semantic low-similarity unrelated request and explicit identifiers never produce arbitrary facts',async t=>{
 const {env,calls,doFetch}=await fixture(t);
 const docs=[{keyword:'الأرشفة الإلكترونية',question:'حفظ المستندات رقميا',answer:'احفظ المستندات ومعاملاتها رقميا.'},
   {keyword:'ضريبة المبيعات',question:'ضبط الضريبة',answer:'راجع حقول الضريبة.'}];
 await buildIndex({env,doFetch,rules:docs,build:true});
 const h=createRetriever({env:{...env,BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_LIMIT:'5'},doFetch:async(url,opts)=>{calls.push({url,p:JSON.parse(opts.body)});return response({embedding:{values:mockVector(90)}});}});
 assert.deepEqual(await h.retrieve({text:'كيف يتكون الضباب؟',rules:docs}),[]);assert.equal(calls.length,2);
 for(const text of ['أنا محمد كيف أحفظ المستندات؟','كيف أفتح حسابي؟','ما رمز التحقق 1234؟','اسم العميل أحمد كيف أسجله؟','ماذا عن 967770123456؟']){
   await h.retrieve({text,rules:docs});
 }
 assert.equal(calls.length,2);
});
test('build failure exposes only fixed status/progress, resumes successfully saved batch without charging again',async t=>{
 const {env,dir}=await fixture(t);
 const many=Array.from({length:13},(_,i)=>({keyword:'Public documentation item '+i,question:'Guide item '+i,answer:'Approved public reference '+i}));
 let calls=0;
 const failsSecond=async(url,opts)=>{
   calls++;
   if(calls===2)return new Response('provider body contains private secret NEVER_EXPOSE',{status:429});
   return response({embeddings:JSON.parse(opts.body).requests.map((_,i)=>({values:mockVector(i)}))});
 };
 const {formatBuildError}=require('../agent-v3/retrieval.cjs');
 let diagnostic;
 await assert.rejects(buildIndex({env,doFetch:failsSecond,rules:many,build:true}),e=>{
   diagnostic=formatBuildError(e);return e.message==='provider_http_error';
 });
 assert.deepEqual(diagnostic,{generated:false,reason:'provider_http_error',httpStatus:429,docs:13,reused:0,attemptedBatches:2,completedBatches:1,savedDocs:12});
 assert.doesNotMatch(JSON.stringify(diagnostic),/NEVER_EXPOSE|private secret|not-real-key/);
 const out=path.join(dir,'wathik-v3-embedding-index.json');
 await assert.rejects(fs.access(out));
 await fs.access(out+'.partial');
 await assert.rejects(fs.access(out+'.lock'));
 const dry=await buildIndex({env,doFetch:failsSecond,rules:many});
 assert.equal(dry.reused,12);assert.equal(dry.needsEmbedding,1);assert.equal(dry.batchesNeeded,1);assert.equal(dry.timeoutMs,15000);
 const retry=await buildIndex({env,doFetch:failsSecond,rules:many,build:true});
 assert.equal(retry.reused,12);assert.equal(retry.attemptedBatches,1);assert.equal(retry.savedDocs,13);assert.equal(calls,3);
 await fs.access(out);await assert.rejects(fs.access(out+'.partial'));
});
test('build timeout configured separately and expensive builder lock prevents concurrency',async t=>{
 const {env,dir}=await fixture(t);
 const {formatBuildError}=require('../agent-v3/retrieval.cjs');
 let calls=0;
 const never=()=>{calls++;return new Promise(()=>{});};
 const p=buildIndex({env:{...env,BALAQY_WATHIK_AGENT_V3_BUILD_TIMEOUT_MS:'1000'},doFetch:never,rules:[rules[0]],build:true});
 while(!calls)await new Promise(r=>setTimeout(r,5));
 await assert.rejects(buildIndex({env,doFetch:never,rules:[rules[0]],build:true}),/build_locked/);
 await assert.rejects(p,e=>{assert.equal(formatBuildError(e).reason,'timeout');assert.equal(formatBuildError(e).attemptedBatches,1);return true;});
 assert.equal(calls,1);
 await assert.rejects(fs.access(path.join(dir,'wathik-v3-embedding-index.json.lock')));
});

test('specific creation/trip queries prioritize the appropriate workflow without duplicate help passages crowding results',async()=>{
 const official=[{approved:true,url:'https://wathik.com/help/fictional-vendor-create',title:'إضافة مورد',keywords:'مورد جديد إنشاء مورد',text:'إضافة مورد من المشتريات '+('مورد جديد سجل بيانات المورد من صفحة الموردين. '.repeat(60))},{approved:true,url:'https://wathik.com/help/fictional-vendor-cost',title:'تكلفة مورد',keywords:'مورد تكلفة الخدمة',text:'سجل تكلفة المورد بعد البيع.'}, {approved:true,url:'https://wathik.com/help/fictional-road-report',title:'قراءة ربحية الرحلات',keywords:'ربح أو خسارة رحلة',text:'راجع تقرير ربحية الرحلات بعد تسجيل المصروفات.'}];
 const r=createRetriever({env:{}});const add=await r.retrieve({text:'كيف أسجل مورد جديد؟',rules:[],sources:official});assert.equal(add[0].title,'إضافة مورد');assert.ok(add.slice(0,2).some(x=>x.title==='تكلفة مورد'));
 const trips=await r.retrieve({text:'كيف اعرف ربح أو خسارة كل رحلة؟',rules:[{keyword:'الربح والخسارة',question:'ربح أو خسارة',answer:'قائمة الدخل تعرض ربح أو خسارة الفترة.'}],sources:official});assert.ok(trips.slice(0,2).some(x=>x.title==='قراءة ربحية الرحلات'));
});
