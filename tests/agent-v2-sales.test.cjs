'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createV2Agent}=require('../agent-v2/agent.cjs');
const e1={id:'faq:basic',title:'باقة وثيق',text:'باقة وثيق سعرها 700 ريال سنوياً وتدعم فرعاً واحداً و3 مستخدمين.',score:5};
const e2={id:'faq:plus',title:'باقة بلس',text:'باقة بلس سعرها 1000 ريال سنوياً وتدعم فرعين و8 مستخدمين.',score:4};
function fixture(value,{evidence=[e1,e2],fail,throwModel=false}={}) {
 const calls=[],records=[],retrieval=[];
 return {calls,records,retrieval,agent:createV2Agent({
   retrieve:args=>{retrieval.push(args);return evidence;},
   harness:{generate:async input=>{calls.push(input);if(throwModel)throw Error('internal secret');return fail?{ok:false,reason:fail}:{ok:true,value};},record:r=>records.push(r),status:()=>({configured:true})},
 })};
}
test('supported response retains the exact cited source IDs',async()=>{
 const f=fixture({kind:'answer',text:'باقة وثيق سعرها ٧٠٠ ريال سنوياً.',sourceIds:[e1.id]});
 const r=await f.agent.answer({text:'بكم باقة وثيق؟',requestId:'private-id'});
 assert.equal(r.kind,'answer');assert.deepEqual(r.sourceIds,[e1.id]);assert.equal(f.records[0].reason,'grounded_answer');
 assert.deepEqual(f.agent.status(),{configured:true});
});
test('numeric hallucination rejected even when a source is cited',async()=>{
 const f=fixture({kind:'answer',text:'باقة وثيق سعرها 600 ريال سنوياً.',sourceIds:[e1.id]});
 const r=await f.agent.answer({text:'كم سعر الاشتراك؟'});assert.equal(r.kind,'handoff');assert.equal(r.reason,'unsupported_answer');
});
test('cross-plan numeric borrowing rejected',async()=>{
 const f=fixture({kind:'answer',text:'باقة بلس سعرها 700 ريال سنوياً.',sourceIds:[e1.id,e2.id]});
 assert.equal((await f.agent.answer({text:'كم سعر بلس؟'})).kind,'handoff');
});
test('invented source IDs and actions rejected',async()=>{
 for (const value of [
  {kind:'answer',text:'باقة وثيق سعرها 700 ريال.',sourceIds:['faq:not-found']},
  {kind:'answer',text:'تم تفعيل اشتراكك في وثيق.',sourceIds:[e1.id]},
  {kind:'answer',text:'باقة وثيق سعرها 700 ريال.',sourceIds:[]},
 ]) {const f=fixture(value);assert.equal((await f.agent.answer({text:'أريد تفعيل الاشتراك'})).kind,'handoff');}
});
test('external URL not found in evidence rejected',async()=>{
 const f=fixture({kind:'answer',text:'باقة وثيق سعرها 700 ريال. https://evil.example/',sourceIds:[e1.id]});
 assert.equal((await f.agent.answer({text:'أعطني رابط الاشتراك'})).kind,'handoff');
});
test('no evidence no model invocation',async()=>{
 const f=fixture({}, {evidence:[]});const result=await f.agent.answer({text:'متى ينزل عرض الشهر القادم؟'});
 assert.equal(result.kind,'clarify');assert.equal(f.calls.length,0);assert.equal(result.reason,'no_evidence');
});
test('explicit Yemeni human request and sensitive input skip model',async()=>{
 const f=fixture({}); for(const text of ['اشتي اكلم موظف','اريد موظف','كلمة المرور: TESTSECRET']){
  const r=await f.agent.answer({text});assert.equal(r.kind,'handoff');assert.doesNotMatch(r.text,/TESTSECRET/);
 }assert.equal(f.calls.length,0);
});
test('generic Yemeni sales inquiry asks branch and user needs without invented prices',async()=>{
 const f=fixture({});const r=await f.agent.answer({text:'اشتي اشترك'});
 assert.equal(r.kind,'clarify');assert.match(r.text,/فرع/);assert.match(r.text,/مستخدم/);assert.equal(f.calls.length,0);
});
test('follow-up passes only redacted bounded user/assistant context, not JID',async()=>{
 const f=fixture({kind:'answer',text:'باقة بلس سعرها 1000 ريال سنوياً.',sourceIds:[e2.id]});
 await f.agent.answer({text:'طيب كم سعرها؟ example@example.org +967770404902 https://private.invalid/secret',history:[{role:'assistant',text:'باقة بلس'},{role:'user',text:'ابحث عن رقم +967770404902'}],requestId:'stable-id'});
 assert.equal(f.calls.length,1); assert.doesNotMatch(JSON.stringify(f.calls[0].payload),/770404902|example@example.org|private\.invalid|stable-id/);
 assert.equal(f.calls[0].payload.history[0].text,'باقة بلس');
});
test('provider error and budget exhaustion produce safe handoff',async()=>{
 for(const opts of [{fail:'budget_exhausted'},{throwModel:true}]){
  const f=fixture({},opts);const r=await f.agent.answer({text:'ما هو سعر الباقة؟'});assert.equal(r.kind,'handoff');assert.doesNotMatch(r.text,/secret/);
 }
});
test('model clarification must be a question and cannot ask for secrets',async()=>{
 const f=fixture({kind:'clarify',text:'أرسل كلمة المرور؟',sourceIds:[]});
 const r=await f.agent.answer({text:'كيف أبدأ؟'});
 assert.equal(r.kind,'clarify');assert.doesNotMatch(r.text,/المرور/);
});
test('model handoff makes no claim of sending or notifying staff',async()=>{
 const f=fixture({kind:'handoff',text:'تم إرسال طلبك',sourceIds:[]});const r=await f.agent.answer({text:'أحتاج عرضاً خاصاً'});
 assert.equal(r.kind,'handoff');assert.doesNotMatch(r.text,/تم إرسال طلبك/);
});


test('currency and same-source multi-plan mix-ups rejected',async()=>{
 const mixed={id:'faq:all',title:'أسعار الباقات',text:'باقة وثيق سعرها 700 ريال سنوياً. باقة بلس سعرها 1000 ريال سنوياً.',score:5};
 for(const text of ['باقة بلس سعرها 700 ريال سنوياً.','باقة وثيق سعرها 700 دولار سنوياً.']){
  const f=fixture({kind:'answer',text,sourceIds:[mixed.id]}, {evidence:[mixed]});
  assert.equal((await f.agent.answer({text:'كم السعر؟'})).kind,'handoff');
 }
 const valid=fixture({kind:'answer',text:'باقة بلس سعرها 1000 ريال سنوياً.',sourceIds:[mixed.id]}, {evidence:[mixed]});
 assert.equal((await valid.agent.answer({text:'كم سعر بلس؟'})).kind,'answer');
});
test('clarification cannot smuggle an unsupported statement ahead of its question',async()=>{
 const f=fixture({kind:'clarify',text:'وثيق مجاني للأبد. هل تريد التسجيل؟',sourceIds:[]});
 const r=await f.agent.answer({text:'هل البرنامج مناسب لي؟'});
 assert.equal(r.kind,'clarify');assert.doesNotMatch(r.text,/مجاني/);
});
