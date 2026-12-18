'use strict';

const { normalize } = require('./faq-match.cjs');
const tripHelp = require('./wathik-trip-help.json');

const welcome = 'وعليكم السلام، حيّاك الله في وثيق من بلاقي تك 👋 وثيق يساعد مكاتب السفر والعمرة على ترتيب الفواتير والتحصيل ومعرفة ربح الخدمات. حاب تعرف كيف يشتغل أو تشوف عرضًا توضيحيًا؟';
const hello = welcome.replace('وعليكم السلام، ', '');
const quote = 'أكيد. كم فرع عندكم وكم شخص بيستخدم وثيق؟ هذي التفاصيل تساعد الفريق يجهّز لكم عرضًا خاصًا يناسب مكتبكم.';
const demo = 'أبشر. إيش أكثر شي حاب تشوفه في عرض وثيق: الفواتير والتحصيل، ربح خدمات العمرة، أو إدارة الرحلات؟ وإذا يناسبك وقت معيّن للعرض، اذكره هنا.';
const handoff = 'اكتب باختصار إيش تحتاج أو في أي خطوة وقفت، عشان يقدر الفريق يتابع معك هنا. لا ترسل كلمة مرور أو رمز تحقق أو بيانات دفع.';
const noAnswer = 'ما لقيت شرحًا مطابقًا لسؤالك. قل لي اسم الشاشة أو الخطوة اللي وقفت عندها، أو اكتب «أبغى أكلم موظف». مركز المساعدة: https://wathik.com/help';

const salutation = /^(سلام(?: عليكم)?|السلام عليكم(?: ورحمه الله(?: وبركاته)?)?|وعليكم السلام|مرحبا|اهلا(?: وسهلا)?|هلا|صباح الخير|مساء الخير)(?: يا جماعه)?(?: |$)/u;
const priceTerms = /^(?:(?:لو سمحت|من فضلك|ممكن|حاب اعرف|ابغي اعرف|اشتي اعرف) )?(?:(?:بكم|كم|ايش|ما) (?:هو |هي )?(?:(?:سعر|اسعار|تكلفه|قيمه|رسوم) )?(?:الاشتراك|اشتراك|الباقه|الباقات|باقه|التجديد(?: السنوي)?|تجديد(?: الاشتراك)?|الترخيص|ترخيص|(?:برنامج |نظام |تطبيق )?وثيق|النظام|البرنامج)(?: (?:وثيق|السنوي|سنويا|بالسنه|للشركه|للمكتب))?|(?:اسعار|سعر|تكلفه|رسوم) (?:وثيق|الباقات|الاشتراك|التجديد|تجديد الاشتراك)|عرض سعر(?: ل(?:وثيق|لنظام|للمكتب))?)$/u;
const demoTerms = /^(?:(?:ممكن|ابغي|اريد|اشتي|حاب|ابي|بدي|طلب|احجز|ممكن احجز|كيف احجز|ابغي احجز|اشتي احجز|حاب احجز) )?(?:عرض توضيحي|عرض ل(?:وثيق|لنظام)|ديمو|نسخه تجريبيه|تجربه(?: وثيق)?|اجرب(?: وثيق| النظام)?|اشوف(?: وثيق| النظام)?|اشاهد العرض)(?: (?:لوثيق|وثيق|للنظام))?$/u;
const staffTerms = /^(?:(?:(?:ممكن|ابغي|اريد|اشتي|حاب|ابي|بدي) )?(?:اكلم|اتواصل مع|تواصل مع) (?:(?:احد من )?الفريق|الدعم(?: الفني)?|موظف)|موظف|دعم وثيق)$/u;
const supportContext = /^(?:(?:انا )?(?:داخل|دخلت|اجرب|بجرب|قاعد اجرب) (?:علي |في )?(?:الديمو|ديمو|النسخه التجريبيه|وثيق)(?: و)? )/u;
const expense = Object.freeze({
  keyword:'تسجيل مصروف', question:'كيف أسجل مصروف أو سند صرف؟',
  aliases:['كيف أسجل مصروف','كيف اسوي سند صرف','سند صرف','إنشاء سند صرف','كيف أضيف مصروف','كيف أسجل سند صرف'],
  answer:'من «المصروفات والنثريات» افتح «المصروفات» واضغط «إنشاء سند صرف». اختر فئة المصروف و«من حساب»، ثم أدخل المبلغ والعملة والتاريخ والبيان واضغط «إضافة». إذا ما ظهر الزر، تأكد من صلاحية إنشاء مصروف.\n\nالشرح: https://wathik.com/help/purchases-costs/record-expense',
});

function journeyRules(rules) {
  const keys = new Set(rules.map(r=>normalize(r.keyword)));
  const safe = rules.map(r=>{
    if(normalize(r.keyword)===normalize('أسعار وثيق')) return {...r,answer:quote};
    if(normalize(r.keyword)===normalize('نسخة تجريبية')) return {...r,answer:demo};
    return r;
  });
  if(!keys.has(normalize(expense.keyword)) && !keys.has(normalize('سند صرف'))) safe.push(expense);
  // Keep panel text authoritative, even when a bundled guide adds new wording.
  const phrases = new Set(safe.flatMap(r=>[r.keyword,r.question,...(r.aliases||[])].map(normalize)));
  for (const rule of tripHelp) {
    const key = normalize(rule.keyword), question = normalize(rule.question);
    const existing = safe.findIndex(r=>normalize(r.keyword)===key || normalize(r.question)===question);
    if (existing<0 && (phrases.has(key) || phrases.has(question))) continue;
    const extra = (existing<0 ? rule.aliases : [rule.keyword,rule.question,...rule.aliases])
      .filter(alias=>!phrases.has(normalize(alias)));
    if (existing<0) safe.push({...rule,aliases:extra});
    else safe[existing] = {...safe[existing],aliases:[...(safe[existing].aliases||[]),...extra]};
    for (const phrase of [rule.keyword,rule.question,...extra]) phrases.add(normalize(phrase));
  }
  return safe;
}

function journeySelect(raw, match) {
  const full=normalize(raw);
  const prefix=salutation.exec(full);
  const afterHello=prefix ? full.slice(prefix[0].length).trim() : full;
  if(prefix&&!afterHello) return {kind:'greeting',text:/سلام/u.test(prefix[1]) ? welcome : hello};
  const input=afterHello;
  if(priceTerms.test(input)) return {kind:'sales',text:quote};
  if(demoTerms.test(input)) return {kind:'sales',text:demo};
  if(staffTerms.test(input)) return {kind:'handoff',text:handoff};
  const stripped=input.replace(supportContext,'').replace(/^و(?=كيف|وين|ليش|ايش)/u,'').trim();
  const intent=stripped && stripped!==input ? stripped : input;
  const result=match(raw);
  if(result.kind==='saved') return result;
  const alternative=intent!==full ? match(intent) : result;
  const selected=alternative.kind==='saved' || alternative.candidates?.length || alternative.kind==='fallback' ? alternative : result;
  if(selected.kind==='fallback' && selected.text?.startsWith('ما لقيت ردًا محفوظًا')) return {...selected,text:noAnswer};
  return selected;
}

module.exports={journeyRules,journeySelect};
