'use strict';
const normalize = s => String(s ?? '').normalize('NFKC').toLowerCase()
  .replace(/[\u0640\u064B-\u065F\u0670]/gu,'').replace(/[أإآٱ]/gu,'ا')
  .replace(/ى/gu,'ي').replace(/ة/gu,'ه').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const stop = new Set('في من علي الي عند عن مع ولي ما هل كيف ليش وين اين متي هذا هذه عندي اقدر ابغي اريد ابغى اشتي ابي بدي اريدكم وحاب عندكم ممكن لو سمحت ممكنش ايش وش ايه الذي التي انا هو هي اعمل اسوي اضيف اطلع اسجل افتح انشئ ابيكم لي احصل اغير اريد اعرف توضح تشرح بالله وثيق'.split(' ').map(normalize));
const broad = new Set('كيف حساب تسجيل انشاء اضافه تغيير تعديل سعر اسعار عرض فتح سند بيانات فاتوره وثيق استخدام مساعده طريقه جديد اقدر'.split(' ').map(normalize));
const greetingReply = /^(?:سلام|سلام عليكم|السلام عليكم|وعليكم السلام|مرحبا|اهلا|هلا|صباح الخير|مساء الخير)(?: يا جماعه)?$/u;
const greetings = /^(?:(?:السلام عليكم|وعليكم السلام|مرحبا|اهلا|هلا|صباح الخير|مساء الخير)(?: يا جماعه)?|شكرا|تمام|اوكي|نعم|لا|ok|hi|hello)$/u;
const variants = {
  'ما هو وثيق':['من وثيق','ماهو وثيق','إيش وثيق','إيش هو وثيق','ايش هو وثيق','وش هو وثيق','وش وثيق','وش يسوي وثيق','شو هو وثيق','عرّفني على وثيق','عرفني عن وثيق','ما وظيفة وثيق'],
  'أسعار وثيق':['بكم وثيق','كم سعر وثيق','كم الاشتراك','كم تكلفة الاشتراك','بكم الاشتراك','اسعار الباقات','كم سعر الاشتراك','كم اشتراك وثيق','كم سعر الباقة','بكم باقة وثيق','كيف أعرف أسعار وثيق'],
  'إضافة صندوق':['كيف أضيف صندوق','كيف أسوي صندوق','كيف أضيف حساب بنك','كيف أضيف محفظة','حساب بنك','حساب نقدي','كيف أضيف محفظة أستخدمها في سند الصرف'],
  'دليل وثيق':['مركز المساعدة','مركز مساعدة وثيق','وين شرح وثيق','دليل المستخدم'],
  'نسخة تجريبية':['طلب ديمو','أبغى ديمو','عرض توضيحي','أريد عرض للنظام','جرب وثيق'],
  'كشف حساب':['كيف أطلع كشف حساب','تصدير كشف حساب','تحميل كشف الحساب','كشف الحساب'],
  'تسجيل دفعة':['كيف أسجل دفعة','إنشاء سند قبض','سند قبض','تسجيل سند قبض'],
  'تسجيل مصروف':['كيف أسجل مصروف','إنشاء سند صرف','سند صرف','تسجيل سند صرف'],
  'دعم وثيق':['كيف أتواصل مع الدعم','أكلم موظف','موظف','الدعم الفني','أحتاج مساعدة'],
  'إضافة عملة':['سعر الصرف','كم سعر الصرف','كم سعر صرف العملة','كيف أغير سعر الصرف','كيف أعدّل سعر الصرف','تعديل سعر الصرف','إضافة عملة وسعر صرفها'],
  'إضافة موظف':['حساب موظف','كيف أضيف حساب موظف','حساب مستخدم جديد'],
  'إضافة فرع':['فرع جديد','كيف أضيف فرع','كيف أفتح فرع جديد'],
  'مشكلة تسجيل الدخول':['نسيت كلمة المرور','ما يفتح حسابي','ما أقدر أدخل','لا أستطيع تسجيل الدخول'],
};
const genericAccount = /^(?:(?:كيف|وين|من وين) )?(?:(?:اضيف|اضافه|اسوي|انشئ|انشاء|افتح) )?(?:حساب|الحساب)(?: جديد)?$/u;
const accountOptions = ['إضافة صندوق','إضافة موظف'].map(normalize);
const words = s => new Set(normalize(s).split(' ').filter(w=>w.length>1).map(w=>w.startsWith('ال')&&w.length>4?w.slice(2):w).filter(w=>!stop.has(w)));
const help = 'ما لقيت ردًا محفوظًا يطابق سؤالك. اكتب «دعم وثيق» للتواصل، أو تصفّح مركز المساعدة: https://wathik.com/help';
function compile(rules, clean) {
  const canon = new Map(), phrases = new Map(), reduced = new Map(), sigs = [], owners = new Map();
  const addTo = (map,k,r) => {
    if(!map.has(k)) map.set(k,new Set());
    map.get(k).add(r);
  };
  const form = ts => [...ts].sort().join(' ');
  const add = (str,r) => {
    const n=normalize(str);
    if(!n) return;
    addTo(phrases,n,r);
    const ts=words(n);
    if(ts.size && [...ts].some(w=>!broad.has(w)))addTo(reduced,form(ts),r);
    if(ts.size>=2) {
      sigs.push({ts,r});
      for (const w of ts) {
        if(!owners.has(w)) owners.set(w,new Set());
        owners.get(w).add(r);
      }
    }
  };
  for (const r of rules) {
    canon.set(clean(r.keyword),r);
    add(r.keyword,r); add(r.question,r);
    for(const a of r.aliases||[]) add(a,r);
  }
  for(const [key,als] of Object.entries(variants)) {
    const target=canon.get(clean(key)) || (key==='ما هو وثيق' ? canon.get(clean('وثيق')) : null);
    if(target) for(const a of als) add(a,target);
  }
  const clarify = (a,b) => ({text:'تقصد «'+a.keyword+'» أو «'+b.keyword+'»؟ اكتب الخيار الأقرب لسؤالك.'});
  return (input,localOnly) => {
    const exact=canon.get(clean(input));
    if(exact) return {text:exact.answer,kind:'saved'};
    if(!localOnly)return {};
    const n=normalize(input);
    if(greetingReply.test(n)) return {text:'أهلًا! كيف نقدر نساعدك في وثيق؟',kind:'greeting'};
    if(!n||greetings.test(n)||n.length<3||!/\p{L}/u.test(n)) return {};
    if(n===normalize('وثيق')) return {text:'تقصد «ما هو وثيق»، «أسعار وثيق»، أو «دعم وثيق»؟',kind:'fallback'};
    if(/(?:كلمه مروري|رمز التحقق|رمز الدخول|بطاقتي|password|verification code|credit card)\s*(?:هو|هي|is)?\s*[\p{Nd}]/iu.test(n))
      return {text:'لا ترسل كلمة المرور أو رمز التحقق أو بيانات الدفع هنا. اكتب «دعم وثيق» للمساعدة.',kind:'fallback'};
    const pick=phrases.get(n);
    if (pick?.size===1) return {text:[...pick][0].answer,kind:'saved'};
    if (pick?.size===2) return {...clarify(...pick),kind:'fallback'};
    if (pick?.size>2) return {text:help,kind:'fallback'};
    if(genericAccount.test(n)&&accountOptions.every(k=>phrases.get(k)?.size===1))
      return {...clarify(...accountOptions.map(k=>[...phrases.get(k)][0])),kind:'fallback'};
    const query=words(n), ranked=new Map();
    const subscriptionPrice=canon.get(clean('أسعار وثيق'));
    const excludePrice=subscriptionPrice && ['صرف','خدمه','تذكره','فاتوره','رحله','مورد','فندق'].some(w=>query.has(w));
    const eligible = r => !excludePrice || r!==subscriptionPrice;
    const simplified=new Set([...(reduced.get(form(query))||[])].filter(eligible));
    if(simplified?.size===1)return {text:[...simplified][0].answer,kind:'saved'};
    if(simplified?.size===2)return {...clarify(...simplified),kind:'fallback'};
    if(simplified?.size>2)return {text:help,kind:'fallback'};
    if(query.size>=2&&query.size<=18) for(const {ts,r} of sigs) {
      if(!eligible(r))continue;
      const both=[...ts].filter(w=>query.has(w));
      if(both.length<2 || !both.some(w=>!broad.has(w)&&owners.get(w)?.size<=3)) continue;
      const precision=both.length/query.size, recall=both.length/ts.size;
      if(precision<.55 || recall<.6) continue;
      const score=(2*precision*recall)/(precision+recall);
      ranked.set(r,Math.max(score,ranked.get(r)||0));
    }
    const [first,second,third]=[...ranked].sort((a,b)=>b[1]-a[1]);
    if(first&&first[1]>=.7) {
      if(second&&first[1]-second[1]<.14) {
        if(third&&first[1]-third[1]<.14)return {text:help,kind:'fallback'};
        return {...clarify(first[0],second[0]),kind:'fallback'};
      }
      return {text:first[0].answer,kind:'saved'};
    }
    // Weak scores are only a shortlist for a selector, never an automatic answer.
    const shortlist = new Map();
    if (query.size >= 2 && query.size <= 18) for (const {ts,r} of sigs) {
      if (!eligible(r)) continue;
      const overlaps=[...ts].filter(w=>query.has(w));
      if (!overlaps.some(w=>!broad.has(w)&&owners.get(w)?.size<=4)) continue;
      const relevance=overlaps.length * 2 + overlaps.length / ts.size;
      shortlist.set(r,Math.max(relevance,shortlist.get(r)||0));
    }
    return {text:help,kind:'fallback',candidates:[...shortlist].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([r])=>r)};
  };
}
module.exports={compile,normalize};
