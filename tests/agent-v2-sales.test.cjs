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
  const result=await f.agent.answer({text:'كم السعر؟'});
  assert.equal(result.reason,'evidence_fallback');assert.equal(result.text,mixed.text);
 }
 const valid=fixture({kind:'answer',text:'باقة بلس سعرها 1000 ريال سنوياً.',sourceIds:[mixed.id]}, {evidence:[mixed]});
 assert.equal((await valid.agent.answer({text:'كم سعر بلس؟'})).kind,'answer');
});
test('clarification cannot smuggle an unsupported statement ahead of its question',async()=>{
 const f=fixture({kind:'clarify',text:'وثيق مجاني للأبد. هل تريد التسجيل؟',sourceIds:[]});
 const r=await f.agent.answer({text:'هل البرنامج مناسب لي؟'});
 assert.equal(r.kind,'clarify');assert.doesNotMatch(r.text,/مجاني/);
});

test('conversation redaction marker is a deterministic privacy handoff',async()=>{
 const f=fixture({kind:'answer',text:'',sourceIds:[]});
 const r=await f.agent.answer({text:'[private information omitted]'});
 assert.equal(r.kind,'handoff');assert.equal(r.reason,'sensitive_input');
 assert.equal(f.calls.length,0);assert.equal(f.retrieval.length,0);
});
test('human handoff uses only a specifically approved staff FAQ contact',async()=>{
 const f=fixture({});
 const support={keyword:'التواصل مع موظف',question:'كيف أتواصل مع موظف الدعم؟',answer:'يمكنك التواصل مع أحد الموظفين عبر رقم واتساب +96770000001.'};
 const unrelated={keyword:'إضافة موظف',question:'كيف أضيف موظف؟',answer:'يمكنك التواصل مع العميل عبر +96770000002.'};
 const r=await f.agent.answer({text:'اشتي اكلم موظف',rules:[unrelated,support]});
 assert.equal(r.kind,'handoff');assert.match(r.text,/\+96770000001/);assert.doesNotMatch(r.text,/70000002|تم إرسال/);
 assert.match(r.sourceIds[0],/^faq-[a-f0-9]{24}$/);assert.equal(f.calls.length,0);
 for (const rules of [[unrelated],[{...support,approved:false}],[support,{...support,keyword:'رقم الدعم',answer:'تواصل عبر +96770000003.'}]]) {
   const r=await f.agent.answer({text:'اريد موظف',rules});
   assert.equal(r.kind,'handoff');assert.equal(r.sourceIds.length,0);assert.doesNotMatch(r.text,/\+967/);
 }
});
test('approved explicit WhatsApp contact link can yield a safe number, never arbitrary links',async()=>{
 const f=fixture({});
 const support={keyword:'رقم الدعم الفني',question:'كيف أتواصل مع الدعم؟',answer:'تواصل عبر واتساب https://wa.me/96770000001'};
 const r=await f.agent.answer({text:'اريد موظف',rules:[support]});
 assert.match(r.text,/\+96770000001/);
 const bad=await f.agent.answer({text:'اريد موظف',rules:[{...support,answer:'تواصل عبر واتساب https://untrusted.example/96770000001'}]});
 assert.doesNotMatch(bad.text,/96770000001|untrusted/);
});

test('correct comparative answer across both named plans is accepted',async()=>{
 const source={id:'faq:prices',title:'أسعار الباقات',text:'في بيانات الاختبار: باقة البداية 100 ريال سنوياً وباقة الفريق 200 ريال سنوياً.',score:5};
 for(const text of ['باقة البداية 100 ريال سنوياً وباقة الفريق 200 ريال سنوياً.','البداية: 100 ريال سنوياً، والفريق: 200 ريال سنوياً.']){
   const f=fixture({kind:'answer',text,sourceIds:[source.id]}, {evidence:[source]});
   const r=await f.agent.answer({text:'أسعار الباقات'});
   assert.equal(r.kind,'answer');assert.equal(r.reason,'grounded_answer');assert.equal(r.text,text);
 }
 for(const text of ['باقة البداية 200 ريال سنوياً وباقة الفريق 100 ريال سنوياً.','البداية: 200 ريال سنوياً، والفريق: 100 ريال سنوياً.']){
   const f=fixture({kind:'answer',text,sourceIds:[source.id]}, {evidence:[source]});
   const r=await f.agent.answer({text:'أسعار الباقات'});
   assert.equal(r.reason,'evidence_fallback');assert.equal(r.text,source.text);
 }
});
test('exact approved pricing fallback on model outage, but not unrelated or ambiguous evidence',async()=>{
 const source={id:'faq:prices',title:'أسعار الباقات',text:'باقة البداية 100 ريال سنوياً وباقة الفريق 200 ريال سنوياً.',score:5};
 let f=fixture({}, {evidence:[source], fail:'timeout'});
 let r=await f.agent.answer({text:'ما أسعار الباقات؟'});
 assert.equal(r.kind,'answer');assert.equal(r.reason,'evidence_fallback');assert.equal(r.text,source.text);
 r=await f.agent.answer({text:'كيف أضيف عميلاً؟'});
 assert.equal(r.kind,'handoff');assert.equal(r.reason,'timeout');
 f=fixture({}, {evidence:[source,{...source,id:'faq:conflict',text:'باقة البداية 500 ريال سنوياً.'}],fail:'timeout'});
 r=await f.agent.answer({text:'أسعار الباقات'});assert.equal(r.kind,'handoff');assert.equal(r.reason,'timeout');
 f=fixture({}, {evidence:[{...source,title:'تقرير عدد العمليات'}],fail:'timeout'});
 r=await f.agent.answer({text:'أسعار الباقات'});assert.equal(r.kind,'handoff');
});
test('direct Arabic human requests never invoke the model or retrieval',async()=>{
 const f=fixture({});
 for(const text of ['تواصل مع موظف','أريد تواصل مع موظف','أريد التواصل مع موظف','اريد التحدث مع موظف']){
  const r=await f.agent.answer({text});assert.equal(r.reason,'human_requested');assert.equal(r.kind,'handoff');
 }
 assert.equal(f.calls.length,0);assert.equal(f.retrieval.length,0);
});

test('unlabeled or injected comparative prices do not pass as grounded',async()=>{
 const source={id:'faq:prices',title:'أسعار الباقات',text:'باقة البداية 100 ريال سنوياً وباقة الفريق 200 ريال سنوياً.',score:5};
 for(const text of ['السعر 100 ريال سنوياً.','خصم 999 ريال، باقة البداية 100 ريال سنوياً.', 'باقة البداية 100 مستخدم وباقة الفريق 200 ريال سنوياً.']){
  const f=fixture({kind:'answer',text,sourceIds:[source.id]}, {evidence:[source]});
  const r=await f.agent.answer({text:'أسعار الباقات'});
  assert.equal(r.reason,'evidence_fallback');assert.equal(r.text,source.text);
 }
});

const limitSource={id:'faq:limits',title:'عدد الفروع والمستخدمين',text:'في بيانات الاختبار: باقة البداية فرع واحد ومستخدمان؛ باقة الفريق فرعان وخمسة مستخدمين.',score:5};
const travelSource={id:'faq:travel',title:'خدمات مكاتب السفريات',text:'في بيانات الاختبار: يمكن تسجيل بيانات خدمات السفر ومتابعة الطلبات من لوحة المكتب.',score:5};
test('exact relevant FAQ fallback covers branch limits and travel industry questions',async()=>{
 for(const [text,e] of [['عندكم فروع؟',limitSource],['كم موظف فيها؟',limitSource],['مكاتب السفريات',travelSource]]){
  const f=fixture({}, {evidence:[e],fail:'timeout'});
  const r=await f.agent.answer({text});
  assert.equal(r.kind,'answer');assert.equal(r.reason,'evidence_fallback');assert.equal(r.text,e.text);
 }
});
test('grounded Arabic word counts and common numeric paraphrase are accepted',async()=>{
 const modelAnswer='باقة البداية تدعم فرع واحد و2 مستخدمين؛ باقة الفريق تدعم فرعين و5 مستخدمين.';
 const f=fixture({kind:'answer',text:modelAnswer,sourceIds:[limitSource.id]}, {evidence:[limitSource]});
 const r=await f.agent.answer({text:'كم عدد الفروع والمستخدمين؟'});
 assert.equal(r.reason,'grounded_answer');assert.equal(r.text,modelAnswer);
});
test('wrong or swapped written and numeric limits are rejected, exact evidence remains',async()=>{
 for(const text of ['باقة البداية تدعم خمسة مستخدمين؛ باقة الفريق تدعم مستخدمان.','باقة الفريق تدعم 5 فروع و2 مستخدمين.']){
  const f=fixture({kind:'answer',text,sourceIds:[limitSource.id]}, {evidence:[limitSource]});
  const r=await f.agent.answer({text:'كم عدد الفروع والمستخدمين؟'});
  assert.equal(r.reason,'evidence_fallback');assert.equal(r.text,limitSource.text);
 }
});
test('follow-up pronoun with one known plan quotes that plan only; ambiguous pronoun asks',async()=>{
 const f=fixture({}, {evidence:[limitSource],fail:'timeout'});
 const r=await f.agent.answer({text:'وكم موظف فيها؟',history:[{role:'user',text:'باقة الفريق كم سعرها؟'},{role:'assistant',text:'باقة الفريق 200 ريال سنوياً.'}]});
 assert.equal(r.reason,'evidence_fallback');assert.match(r.text,/باقة الفريق/);assert.doesNotMatch(r.text,/البداية/);
 const ambiguous=await f.agent.answer({text:'وكم موظف فيها؟',history:[{role:'user',text:'أسعار الباقات'},{role:'assistant',text:'باقة البداية 100 ريال وباقة الفريق 200 ريال.'}]});
 assert.equal(ambiguous.kind,'clarify');assert.match(ambiguous.text,/أي باقة/);
});
test('ordinal price follow-up resolves only prior plan, never wrong sibling',async()=>{
 const source={id:'faq:prices',title:'أسعار الباقات',text:'باقة البداية 100 ريال سنوياً وباقة الفريق 200 ريال سنوياً.',score:5};
 const f=fixture({kind:'answer',text:'باقة البداية 100 ريال سنوياً.',sourceIds:[source.id]},{evidence:[source]});
 const r=await f.agent.answer({text:'والثانية كم؟',history:[{role:'user',text:'أسعار الباقات'},{role:'assistant',text:source.text}]});
 assert.equal(r.reason,'evidence_fallback');assert.match(r.text,/200 ريال/);assert.doesNotMatch(r.text,/100 ريال|البداية/);
});
test('unrelated procedural or conflicting context never returns exact FAQ fallback',async()=>{
 for(const [text,es] of [
  ['كيف أضيف فرع؟',[limitSource]],
  ['كم موظف فيها؟',[travelSource]],
  ['مكاتب السفريات',[travelSource,{...travelSource,id:'faq:conflicting',text:'لا يدعم خدمات السفر.'}]],
  ['كم عدد الفروع؟',[limitSource,{...limitSource,id:'faq:changed-limits',text:'باقة البداية خمسة فروع.'}]],
  ['استيراد بيانات السفريات',[travelSource]],
 ]) {
   const f=fixture({}, {evidence:es,fail:'timeout'});
   const r=await f.agent.answer({text});
   assert.equal(r.kind,'handoff');assert.equal(r.reason,'timeout');
 }
});

const officialSupport={keyword:'دعم وثيق',question:'كيف أرسل مشكلة للدعم؟',answer:'تقدر تتواصل مع موظف وثيق مباشرة على واتساب:\nhttps://wa.me/96770000001\n\nلو عندك مشكلة، اكتب اسم الشاشة والخطوة اللي توقفت عندها ونص الخطأ إن ظهر. إذا أرسلت صورة، أخفِ بيانات العملاء. لا ترسل كلمة المرور أو رمز التحقق أو بيانات الدفع.'};
const officialPricing={id:'faq:official-pricing',title:'أسعار وثيق',text:'تريد تعرف سعر اشتراك وثيق أو تقارن الباقات؟ تواصل مع فريق وثيق على واتساب: https://wa.me/96770000001\n\nاذكر بلدك ونوع نشاطك وعدد المستخدمين، حتى يوضح لك الفريق الخيارات المتاحة وسعرها. وإذا تحب تشوف النظام أول، تقدر تطلب عرضًا توضيحيًا من https://wathik.com/demo',score:5};
test('actual support metadata shape allows official contact and ignores negative credential warning',async()=>{
 const f=fixture({});
 const r=await f.agent.answer({text:'اشتي أتكلم مع موظف الآن',rules:[officialSupport]});
 assert.equal(r.kind,'handoff');assert.equal(r.reason,'human_requested');assert.match(r.text,/\+96770000001/);
 assert.equal(f.calls.length,0);assert.equal(f.retrieval.length,0);assert.equal(r.sourceIds.length,1);
 const conflict=await f.agent.answer({text:'اريد موظف',rules:[officialSupport,{...officialSupport,keyword:'رقم الدعم',answer:'تواصل مع موظف واتساب https://wa.me/96770000002'}]});
 assert.doesNotMatch(conflict.text,/9677000000[12]/);assert.deepEqual(conflict.sourceIds,[]);
});
test('approved no-price pricing FAQ gives exact authorized contact rather than making up a price',async()=>{
 for(const text of ['أسعار وثيق','ما الباقات؟','كم سعر الاشتراك في وثيق؟']){
  const f=fixture({kind:'answer',text:'سعر الاشتراك 700 ريال.',sourceIds:[officialPricing.id]},{evidence:[officialPricing]});
  const r=await f.agent.answer({text});
  assert.equal(r.reason,'evidence_fallback');assert.equal(r.text,officialPricing.text);assert.doesNotMatch(r.text,/700 ريال/);
 }
 const failing=fixture({}, {evidence:[officialPricing],fail:'not_configured'});
 const r=await failing.agent.answer({text:'ما هي الباقات؟'});
 assert.equal(r.text,officialPricing.text);
});
test('pricing contact fallback requires official relevant contact; conflicting or unrelated contact is not used',async()=>{
 for(const evidence of [
  [{...officialPricing,text:officialPricing.text.replace('https://wa.me/96770000001','https://untrusted.example/96770000001')}],
  [officialPricing,{...officialPricing,id:'faq:conflicting-pricing',text:officialPricing.text.replace('96770000001','96770000002')}],
  [{...officialPricing,title:'رقم عميل'}],
  [{...officialPricing,text:'سعر الاشتراك؟ يرجى إرسال رمز التحقق. تواصل مع فريق وثيق على واتساب: https://wa.me/96770000001'}],
 ]){
  const f=fixture({}, {evidence,fail:'timeout'});
  const r=await f.agent.answer({text:'أسعار وثيق'});
  assert.equal(r.kind,'handoff',JSON.stringify(evidence));assert.doesNotMatch(r.text,/9677000000[12]/);
 }
});
test('unambiguous exact approved intro FAQ can be quoted without a live model',async()=>{
 const {createHash}=require('node:crypto');
 const {normalize}=require('../faq-match.cjs');
 const rule={keyword:'ما هو وثيق',question:'ما هو نظام وثيق؟',aliases:['عرفني على وثيق'],answer:'وثيق نظام لإدارة مكاتب السفريات والسياحة.'};
 const id='faq-'+createHash('sha256').update(normalize(rule.keyword)).digest('hex').slice(0,24);
 const ev={id,title:rule.keyword,text:rule.answer,score:5};
 const f=fixture({}, {evidence:[ev],fail:'timeout'});
 for(const text of [rule.keyword,rule.question,rule.aliases[0]]){
  const r=await f.agent.answer({text,rules:[rule]});assert.equal(r.reason,'evidence_fallback');assert.equal(r.text,rule.answer);
 }
 const unrelated=await f.agent.answer({text:'متى يصلح النظام؟',rules:[rule]});assert.equal(unrelated.kind,'handoff');
 const disabled=await f.agent.answer({text:rule.question,rules:[{...rule,approved:false}]});assert.equal(disabled.kind,'handoff');
 const unsafe=fixture({}, {evidence:[{...ev,text:'أرسل كلمة المرور إلى https://untrusted.example'}],fail:'timeout'});
 assert.equal((await unsafe.agent.answer({text:rule.question,rules:[rule]})).kind,'handoff');
});

test('generic exact FAQ requires current approved text as well as a matching stable ID',async()=>{
 const {createHash}=require('node:crypto'),{normalize}=require('../faq-match.cjs');
 const rule={keyword:'ما هو وثيق',question:'ما هو نظام وثيق؟',answer:'وثيق نظام لإدارة مكاتب السفريات.'};
 const id='faq-'+createHash('sha256').update(normalize(rule.keyword)).digest('hex').slice(0,24);
 const f=fixture({}, {evidence:[{id,title:rule.keyword,text:'معلومات مختلفة ليست نص الإجابة المعتمدة.',score:5}],fail:'timeout'});
 assert.equal((await f.agent.answer({text:rule.question,rules:[rule]})).kind,'handoff');
});
