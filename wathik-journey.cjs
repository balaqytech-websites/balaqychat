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

const definition = /^(?:(?:لو سمحت|ممكن|حاب اعرف) )?(?:(?:ايش|وش|شو|ما|ماذا) (?:هو |يعني |يسوي )?(?:برنامج |نظام |تطبيق )?وثيق|(?:عرفني|كلمني|نبذه) (?:عن|علي) وثيق|وثيق ايش هو)$/u;
const definitionText = 'وثيق نظام لمكاتب السفر والسياحة والعمرة. يساعدك ترتّب الفواتير والتحصيل والمصروفات وتتابع ربح الخدمات. إذا حاب تشوفه عمليًا قل لي «أبغى ديمو».';
const priceShort = /^(?:(?:لو سمحت|ممكن|حاب اعرف) )?(?:كم (?:السعر|سعره|يكلف)(?: الان| الحين)?|بكم(?: هو)?|(?:كم|بكم|ما|ايش) (?:سعر |تكلفه |رسوم )?(?:الاشتراك|اشتراك|اشتراككم|الاشتراك عندكم|الباقه|الباقات|التجديد)(?: (?:في|حق|ل))?(?: وثيق| نظام وثيق| البرنامج| وكالات السفر(?: والسياحه)?| مكاتب السفر(?: والسياحه)?| مكتب سفر| المكتب| السحابي| المحلي| السنوي| سنويا| بالسنه)?(?: الان| الحين)?|كم سعر (?:السحابي|المحلي|النسخه السحابيه|النسخه المحليه))$/u;
const siteLead = /^(?:(?:ارغب في|ابغي|اريد|اشتي|ممكن|حاب) )?(?:طلب )?عرض توضيحي (?:لنظام |لبرنامج |لتطبيق |ل)?وثيق و(?: ?عرض) سعر(?: مناسب)?(?: |$)/u;
const bothLead = /^(?:(?:ابغي|اريد|اشتي|حاب|ممكن) )?(?:(?:ديمو|عرض توضيحي) و(?: ?(?:عرض سعر|سعر الاشتراك|السعر))|(?:عرض سعر|سعر الاشتراك|السعر) و(?: ?(?:ديمو|عرض توضيحي)))(?: ل?وثيق)?$/u;
const numeric = /^[0-9]{1,4}$/u;
const values = new Map([['واحد',1],['واحده',1],['اثنين',2],['اثنان',2],['ثلاثه',3],['اربعه',4],['خمسه',5],['سته',6],['سبعه',7],['ثمانيه',8],['تسعه',9],['عشره',10]]);
const labels = new Map([
  ['فرع','branches'],['فروع','branches'],['الفرع','branches'],['الفروع','branches'],
  ['مستخدم','users'],['مستخدمين','users'],['مستخدمون','users'],['المستخدمين','users'],['المستخدمون','users'],['المستخدم','users'],
  ['موظف','users'],['موظفين','users'],['الموظفين','users'],['شخص','users'],['اشخاص','users'],
]);
const single = new Set(['فرع','الفرع','مستخدم','المستخدم','موظف','شخص']);
const dual = new Map([['فرعين','branches'],['فرعان','branches'],['مستخدمان','users'],['موظفان','users'],['شخصين','users'],['شخصان','users']]);
const numberOf = x => numeric.test(x??'') ? (+x || null) : values.get(x)??null;
function countsOnly(text, pending) {
  const digits=text.replace(/[٠-٩۰-۹]/gu,c=>String(c.charCodeAt(0)-(c>='۰'?1776:1632)));
  const one=numberOf(digits);
  if(one && Boolean(pending.branches)!==Boolean(pending.users)) return {[pending.branches?'users':'branches']:one};
  const parts=digits.replace(/(?:^| )(?:عندنا|عندي|لدينا|فقط|بس|عدد)(?= |$)/gu,' ').trim().split(/\s+/u);
  const out={}; let i=0;
  while(i<parts.length) {
    let item=parts[i++];
    if(item==='و')item=parts[i++];
    else if (item?.startsWith('و')&&!values.has(item))item=item.slice(1);
    if(dual.has(item)){
      const label=dual.get(item);
      if(out[label])return null;
      out[label]=2;continue;
    }
    let count=numberOf(item), label;
    if(count){label=labels.get(parts[i++]);}
    else {
      label=labels.get(item);
      if(!label)return null;
      count=numberOf(parts[i]);
      if(count)i++;
      else if(single.has(item))count=1;
    }
    if(!label||!count||out[label])return null;
    out[label]=count;
  }
  return Object.keys(out).length ? out : null;
}
const demoTime = /(?:^| )(?:(?:بكره|بكرا|غدا|اليوم|يوم (?:السبت|الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|الجمعه)) (?:الساعه |ساعه )?(?:[\p{Nd}]{1,2}(?: [\p{Nd}]{2})?|الصباح|العصر|المساء)|(?:الساعه|ساعه) [\p{Nd}]{1,2}(?: [\p{Nd}]{2})?)(?: (?:عصرا|مساء|صباحا|العصر|المساء|الصباح|اليوم|بكره|بكرا|غدا))?$/u;
function salesReply(state) {
  let text;
  if (!state.branches && !state.users) text=state.demo
    ? 'أكيد، بخصوص العرض التوضيحي وعرض السعر: كم فرع عندكم وكم شخص بيستخدم وثيق؟ وإذا عندك وقت مناسب للعرض، اذكره هنا.'
    : quote;
  else if (!state.branches) text='تمام، باقي أعرف كم فرع عندكم عشان يجهّز الفريق عرض السعر.';
  else if (!state.users) text='تمام، باقي أعرف كم شخص بيستخدم وثيق عشان يجهّز الفريق عرض السعر.';
  else text=state.demo
    ? (state.timeGiven ? 'شكرًا، وصلتني أعداد الفروع والمستخدمين والوقت المقترح. الفريق يقدر يتابع معك هنا لتأكيد الموعد وعرض السعر.' : 'شكرًا، وصلتني أعداد الفروع والمستخدمين. إيش الوقت المناسب لك للعرض؟ الموعد يتأكد مع الفريق هنا.')
    : 'شكرًا، وصلتني أعداد الفروع والمستخدمين. الفريق يقدر يراجع تفاصيل طلبك ويتابع معك هنا بعرض السعر.';
  return {kind:'sales',text,salesState:state.branches&&state.users&&(!state.demo||state.timeGiven)?null:state};
}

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

function journeySelect(raw, match, pending = null) {
  const full=normalize(raw);
  const prefix=salutation.exec(full);
  const afterHello=prefix ? full.slice(prefix[0].length).trim() : full;
  if(prefix&&!afterHello) return {kind:'greeting',text:/سلام/u.test(prefix[1]) ? welcome : hello};
  const input=afterHello;
  if(definition.test(input)) return {kind:'sales',text:definitionText};
  if(siteLead.test(input)||bothLead.test(input)) return salesReply({...pending,demo:true});
  if(priceTerms.test(input)||priceShort.test(input)) return salesReply(pending||{demo:false});
  if(pending){
    const slot=pending.demo ? demoTime.exec(input) : null;
    const quantity = slot ? input.slice(0,slot.index).trim() : input;
    const details=quantity ? countsOnly(quantity,pending) : null;
    if(details || (slot&&!quantity)) return salesReply({...pending,...details,...(slot?{timeGiven:true}:{})});
  }
  if(demoTerms.test(input)) return {kind:'sales',text:demo};
  if(staffTerms.test(input)) return {kind:'handoff',text:handoff};
  const stripped=input.replace(supportContext,'').replace(/^و(?=كيف|وين|ليش|ايش)/u,'').trim();
  const intent=stripped && stripped!==input ? stripped : input;
  const result=match(raw);
  if(result.text===quote) return salesReply(pending||{demo:false});
  if(result.kind==='saved') return result;
  const alternative=intent!==full ? match(intent) : result;
  const selected=alternative.kind==='saved' || alternative.candidates?.length || alternative.kind==='fallback' ? alternative : result;
  if(selected.kind==='fallback' && selected.text?.startsWith('ما لقيت ردًا محفوظًا')) return {...selected,text:noAnswer};
  return selected;
}

module.exports={journeyRules,journeySelect};
