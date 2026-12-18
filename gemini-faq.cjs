'use strict';
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { jsonFile, redact } = require('./assistant.cjs');
const { normalize } = require('./faq-match.cjs');

const model = 'gemini-3.5-flash-lite';
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
const DEFAULT_DAILY_LIMIT = 25;
const MAX_DAILY_LIMIT = 35;
// Only bounded, generic Arabic product questions from the approved test sender are eligible.
const sensitive = /[\p{Nd}@]|https?:|www\.|(?:كلم[هة]\s*(?:ال)?مرور|بطاقت[ييه]|رمز\s*(?:ال)?تحقق|رقم\s*(?:ال)?(?:هاتف|جوال|حساب|فاتور[هة])|حسابي|اسمي|معرف|عنواني|\b(?:password|token|secret|otp|iban)\b)/iu;
function safe(value, max) {
  const text=String(value??'').normalize('NFKC').trim().replace(/\s+/gu,' ');
  return text && text.length<=max && !sensitive.test(text) && redact(text) === text ? text : null;
}
// Only these server-authored, public product terms leave the server. Unknown words, including names, never do.
const productTerms = [
  ['وثيق','وثيق'], ['التعريف','تعريف|ما هو|وش هو|ايش هو'], ['الباقات','باقه|باقات|اشتراك|الاشتراك|بكم|اسعار وثيق'],
  ['الفوترة','فاتوره|فواتير|الفاتوره|الفواتير|فوترة|فوتره'], ['المسودة','مسوده|مسودات|المسوده'], ['الترحيل','ترحيل|الترحيل|ارحل|ترحل'], ['الإلغاء','الغاء|الغيت|الغي|ملغي|الغائها'], ['الاسترداد','استرداد|استرجاع'],
  ['الدفع','دفع|دفعات|الدفعات|المدفوع|ادفع|سداد'], ['التحصيل','تحصيل|التحصيل|قبض|مقبوضات'], ['الصرف','صرف|الصرف|مصروف|مصروفات|المصروفات'],
  ['جهة التكلفة','جهات التكلفه|جهه التكلفه|مركز التكلفه|مراكز التكلفه|تكلفه'], ['الصندوق','صندوق|الصندوق|صناديق|الصناديق|عهدة|عهده'], ['البنك','بنك|البنك|مصرف|محفظه'], ['الحساب','حساب|الحساب|الحسابات|حسابات'],
  ['الموظفون','موظف|موظفين|الموظف|موظفه|مستخدم|مستخدمين|كاشير'], ['الصلاحيات','صلاحيات|الصلاحيات|صلاحية|صلاحيه|دور|ادوار|الادوار'],
  ['الفروع','فرع|الفروع|فروع|الفرع'], ['العملة','عمله|العمله|عملات|العملات|دولار|ريال'], ['سعر الصرف','سعر الصرف|سعر صرف|اسعار الصرف'],
  ['الخدمات','خدمه|الخدمه|خدمات|الخدمات'], ['العمرة','عمره|العمره'], ['الموردون','مورد|موردين|المورد|الموردين'], ['الوكلاء','وكيل|وكلاء|الوكيل|الوكلاء'],
  ['الرحلات','رحله|الرحله|رحلات|الرحلات|رحلات بريه'], ['الحجوزات','حجز|الحجز|حجوزات|الحجوزات|مقعد|مقاعد|تذكره|التذاكر'],
  ['الطرود','طرد|الطرود|طرود|شحن|ارساليه|تتبع'], ['نقطة البيع','نقطه البيع|كاشير'], ['الوردية','ورديه|الورديه|ورديات|الورديات'], ['التسوية','تسويه|التسويه|تسويات|مطابقه'],
  ['التقارير','تقرير|التقارير|تقارير|كشف الحساب|كشف حساب'], ['الطباعة','طباعه|الطباعه|اطبع'], ['التصدير','تصدير|التصدير|اكسل|تحميل'], ['الاستيراد','استيراد|الاستيراد'],
  ['الدعم','دعم|الدعم|مساعده|المساعده'], ['التجربة','تجربه|تجريبي|تجريبيه|الديمو|ديمو'], ['واتساب','واتساب|الواتساب'],
  ['تسجيل الدخول','تسجيل الدخول|الدخول|ادخل'], ['نسخة احتياطية','نسخه احتياطيه|نسخ احتياطيه|النسخ الاحتياطي'],
  ['الإنشاء','اضافه|اضيف|انشاء|انشئ|اسجل|تسجيل'], ['التعديل','تعديل|اعدل|اغير|تغيير'], ['الإقفال','اقفال|اغلاق|اقفل|اغلق'], ['الدفاتر','دفاتر|الدفاتر|دفاتري'],
  ['السنة المالية','السنه الماليه|سنه ماليه|السنه|السنوات'], ['الحذف','حذف|احذف|اشيل'], ['الربط','ربط|اربط'], ['التفعيل','تفعيل|افعل'], ['التعطيل','تعطيل|اعطل'],
  ['بدون إنترنت','بدون نت|بدون انترنت|انقطاع النت|اوفلاين'], ['النفي','بدون|ليس|ما اقدر|لا اقدر|ما اشتي|ما اريد'],
].map(([label, value])=>[label,new RegExp('(?:^| )(' + value + ')(?= |$)','u')]);

function publicTopics(value) {
  const normalized=normalize(value);
  return productTerms.map(([label,terms])=>({label,match:terms.exec(normalized)}))
    .filter(x=>x.match).sort((a,b)=>a.match.index-b.match.index).slice(0,12).map(x=>x.label);
}

function createGeminiFaq({ env = process.env, clock = Date.now, doFetch = fetch } = {}) {
  const rawLimit=String(env.BALAQY_GEMINI_FAQ_DAILY_LIMIT || '');
  const configuredLimit=/^[1-9][0-9]?$/u.test(rawLimit) ? Number(rawLimit) : 0;
  const dailyLimit=configuredLimit>0 && configuredLimit<=MAX_DAILY_LIMIT ? configuredLimit : DEFAULT_DAILY_LIMIT;
  const apiKey=String(env.BALAQY_GEMINI_API_KEY||'').trim();
  const testSender=String(env.BALAQY_GEMINI_FAQ_TEST_JID||'').trim();
  const live=env.BALAQY_GEMINI_FAQ_MODE==='live';
  const ready=env.BALAQY_GEMINI_FAQ_ENABLED==='true' && /^[A-Za-z0-9_][A-Za-z0-9_.=-]{19,399}$/u.test(apiKey)
    && (live || /^\d{6,20}@(s\.whatsapp\.net|lid)$/u.test(testSender));
  const state=jsonFile(join(env.STATE_DIRECTORY || join(__dirname,'data'),'wathik-gemini-faq-usage.json'),{day:'',count:0});
  const cache=new Map();
  let active=0;

  async function choose(input, candidates, sender, revision) {
    if (!ready||(!live&&sender!==testSender)||!Array.isArray(candidates)||!candidates.length||active>=2) return null;
    const question=safe(input,220);
    if (!question || !/\p{Script=Arabic}/u.test(question)) return null;
    const questionTopics=publicTopics(question);
    if (!questionTopics.length) return null;
    const choices=candidates.slice(0,5).map(r=>({rule:r,topics:publicTopics(r.question+' '+r.keyword)})).filter(x=>x.topics.length);
    if (!choices.length) return null;
    const labels=choices.map((x,i)=>({id:i+1,topics:x.topics}));
    // Do not guess when the controlled vocabulary cannot distinguish two saved replies.
    if (new Set(labels.map(x=>JSON.stringify([...x.topics].sort()))).size !== labels.length) return null;
    const hash=createHash('sha256').update(JSON.stringify([revision,questionTopics,labels])).digest('hex');
    const now=clock();
    const cached=cache.get(hash);
    if (cached && cached.until>now) return cached.pick ? choices[cached.pick-1].rule.answer : null;
    active++;
    try {
      const day=new Date(now).toISOString().slice(0,10);
      const allowed=await state.mutate(old=>{
        if (typeof old.day!=='string'||!Number.isSafeInteger(old.count)||old.count<0) throw Error('storage');
        const count=old.day===day?old.count:0;
        return count<dailyLimit?{day,count:count+1}:null;
      });
      if (!allowed) return null;
      const response=await doFetch(endpoint,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(3000),
        headers:{'x-goog-api-key':apiKey,'Content-Type':'application/json'},
        body:JSON.stringify({
          systemInstruction:{parts:[{text:'Select the single saved Wathik FAQ whose public product topics best answer the requested public product topics. Do not infer missing context. If ambiguous, unrelated, sensitive, account-specific, or not a direct match, select 0. Never write an answer.'}]},
          contents:[{parts:[{text:JSON.stringify({questionTopics,choices:labels})}]}],
          generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{pick:{type:'INTEGER'}},required:['pick']},temperature:0,maxOutputTokens:32}
        }),
      });
      if (!response.ok) { await response.body?.cancel().catch(()=>{}); return null; }
      const data=await response.json();
      const candidate=data.candidates?.[0];
      const parts=candidate?.content?.parts;
      if (candidate?.finishReason!=='STOP'||parts?.length!==1||typeof parts[0].text!=='string'||parts[0].text.length>80) return null;
      const pick=JSON.parse(parts[0].text)?.pick;
      if (!Number.isInteger(pick)||pick<0||pick>choices.length) return null;
      if(cache.size>=300) cache.delete(cache.keys().next().value);
      cache.set(hash,{pick,until:now+10*60*1000});
      return pick?choices[pick-1].rule.answer:null;
    } catch { return null; }
    finally { active--; }
  }

  return {ready,choose};
}

module.exports={createGeminiFaq};
