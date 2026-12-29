'use strict';

const {createHash} = require('node:crypto');
const {normalize} = require('../faq-match.cjs');
const {supportUrl} = require('../assistant.cjs');

const MAX_RULES = 150;
const MAX_SOURCES = 75;
const MAX_HITS = 6;
const MAX_QUERY = 600;
const MAX_CHUNK = 1100;
const STOP = new Set(normalize('ما ماذا من الى عن في على هل هو هي هم هذا هذه ذلك تلك الذي التي كيف اي اين متى طيب تمام ممكن اريد ابغى اشتي ابي بغيت نحنا نحن معانا معنا عندكم عندنا عندي عندك عنده عندها عندهم لو اذا بس ايضا او و يا لي لك له لها النظام نظام وثيق برنامج برامج التطبيق تطبيق خدمة خدمات عملاء العميل عمل ممكن اقدر قدرت يستطيع تستطيع يقدر تقدر يدعم تدعم يدعمها تدعمها موجود متوفر فيه فيها فيهاش فيهش هوين ان هلما يمكن ممكن ام حاجة الشي شي كذا ذاك اول ثاني ثانية الثاني الثانية الثالث الثالثة الرابع الرابعة الخامس الخامسة الاول الاولى الاخيره الاخيرة الاخير باقي الباقي الاخرى الاخر أخرى اخر نفسه نفسها نفسهم second first third fourth fifth last same other شكرا شكر سلام السلام عليكم مرحبا هلا صباح مساء خير الخير حق لو سمحت سمحت اعرف أعرف وريني اطلع أطلع اشوف أشوف اشوفها ارى اريد اعطني عطيني ينفع يشتغل اشتغل نشتغل نقدر اقدر أقدر استطيع استطاع ضيف اضيف أضيف اضافة إضافة أضيفه اسجل أسجل تسجيل نضيف سجلت اغير أغير غيرت حدد تحديد لكل كل عندى عندي معي معنا نحن احنا مع عبر بخصوص بواسطه باستخدام طريقه بطريقة طريق طرق ايش وش شنو فين وين اين ما هي ماهي انا وأنا وانا جديد الجديدة الجديد جديده محدده محددة موجوده موجودة على حسب حالة للاستخدام لنظام بالنظام للنظام برنامجنا بالنسبه ok hello hi please can does do the a an is are it this that for of what about how much').split(' '));
const GROUPS = [
  ['سعر','اسعار','الاسعار','ثمن','اثمان','تكلفة','تكلفه','تكاليف','رسوم','بكم','تكلف','تكلفه','كلفة','قيمه','قيمة','price','pricing','cost','fee'],
  ['اشتراك','اشتراكات','الاشتراك','اشتراكي','اشترك','subscription'],
  ['باقة','باقه','باقات','الباقات','الباقة','plan','plans','package','packages'],
  ['فرع','فروع','فرعين','فرعان','الفروع','الفروعه','branch','branches'],
  ['مستخدم','مستخدمين','مستخدمون','المستخدمين','موظف','موظفين','موظفون','الموظفين','موظفا','user','users','employee','employees'],
  ['فاتورة','فاتوره','فواتير','الفواتير','invoice','invoices','bill'],
  ['بيع','مبيعات','المبيعات','sales','sale'],
  ['شراء','مشتريات','المشتريات','purchase','purchases'],
  ['دفع','مدفوعات','المدفوعات','ادفع','دفعه','سداد','اسدد','نسدد','يسدد','تسديد','payment','pay','payments'],
  ['حساب','حسابات','الحسابات','account','accounts'],
  ['صلاحية','صلاحيات','الصلاحيات','اذونات','وصول','دور','ادوار','أدوار','role','roles','permission','permissions'],
  ['رحلة','رحله','رحلات','الرحلات','trip','trips'],
  ['تجربة','تجربه','تجريب','تجريبي','تجريبيه','اجرب','جرب','ديمو','معاينه','معاينة','اعاين','أعاين','ببلاش','مجانا','مجاني','preview','demo','trial'],
  ['يمن','اليمن','يمني','اليمنية','اليمنيه','yemen'],
  ['مكتب','مكاتب','المكاتب','وكالة','وكاله','وكالات','agency','agencies'],
  ['سفر','السفر','سياحة','سياحه','السياحة','سفريات','سياحي','سياحيه','سياحنه','travel','tourism'],
  ['رصيد','ارصدة','ارصده','balance','balances'],
  ['تقارير','تقرير','التقارير','report','reports'],
  ['محاسبة','محاسبه','المحاسبة','محاسبي','محاسبيه','محاسبية','مالي','ماليه','مالية','accounting'],
  ['حجز','حجوزات','الحجوزات','booking','bookings','reservation'],
  ['مورد','موردين','موردون','الموردين','supplier','suppliers','vendor','vendors'],
  ['عملة','عمله','عملات','العملات','currency','currencies'],
  ['واتساب','واتس','وتساب','whatsapp'],
  ['سنوي','سنوية','سنويه','سنة','سنه','سنوات','yearly','annual'],
  ['شهري','شهرية','شهريه','شهر','اشهر','monthly'],
  ['قيد','قيود','journal','journals','entries'],
  ['تدريب','التدريب','نتدرب','ندرب','تعليم','تعليمي','تعلم','اتعلم','أتعلم','شرح','درس','دروس','training','tutorial'],
  ['تواصل','اتواصل','أتواصل','اكلم','أكلم','يكلم','تكلم','اتصل','اتصال','contact','talk'],
  ['دعم','مسانده','مساندة','support'],
  ['انسان','إنسان','البشر','بشر','human','person'],
  ['خصم','خصومات','تخفيض','تخفيضات','discount','discounts'],
];
function bare(word) {
  return word.length >= 5 && word.startsWith('ال') ? word.slice(2) : word;
}
const aliases = new Map();
for (const group of GROUPS) for (const word of group) {
  aliases.set(normalize(word), normalize(group[0]));
  aliases.set(bare(normalize(word)), normalize(group[0]));
}
// Strip productive clitics only when the resulting word is a known synonym;
// otherwise retain the original token rather than guessing a root.
function canonical(w) {
  const prefixes=['وال','فال','بال','كال','لل','ال','و','ف','ب','ل','ك'];
  const suffixes=['كما','كم','كن','هما','هم','هن','ها','نا','ني','ين','ون','ان','ات','ه','ك','ي'];
  const bases=[w,...prefixes.filter(p=>w.startsWith(p)&&w.length-p.length>=2).map(p=>w.slice(p.length))];
  for(const base of bases) {
    if(aliases.has(base)) return aliases.get(base);
    if(aliases.has(bare(base))) return aliases.get(bare(base));
    for(const s of suffixes) {
      if(base.endsWith(s)&&base.length-s.length>=2&&aliases.has(base.slice(0,-s.length))) return aliases.get(base.slice(0,-s.length));
    }
  }
  return bare(w);
}
function tokenize(value) {
  if (typeof value !== 'string') return new Set();
  let prepared = normalize(value.replace(/https?:\/\/\S+/giu, ' ').replace(/[\u0660-\u0669]/gu, c=>String(c.charCodeAt(0)-0x660)).replace(/[\u06f0-\u06f9]/gu,c=>String(c.charCodeAt(0)-0x6f0)));
  // Business intent compounds: distinguish preview from a purchase, and a request
  // for human assistance from references to a staff user or permission.
  prepared=prepared
    .replace(/(?:قبل (?:ال)?شراء|before (?:buying|purchase))/gu,' تجربه ')
    .replace(/(?:(?:ا?كلم|يكلمنا|تكلم|اتواصل|اتصل) (?:مع )?(?:شخص|انسان|احد)|خلوا احد يكلمنا|وصلوني بالبشر|talk to (?:a )?person)/gu,' تواصل دعم انسان ')
    .replace(/(?:ماهي|ما هي|كيف)\s+(?:طرق|طريقه)\s+الدفع/gu,' دفع ')
    .replace(/(?:كم|عدد) (?:موظف|مستخدم|فرع)/gu, m=>' عدد '+m.replace(/^كم |^عدد /u,''));
  if(/(?:دفع|سدد|سداد|payment|pay)/u.test(prepared)) prepared=prepared.replace(/(?:^| )(?:صنعاء|تعز|عدن|اب|حضرموت)(?= |$)/gu,' يمن ');
  const result = new Set();
  for (let w of prepared.split(' ')) {
    if (w.length < 2 || /^\p{N}+$/u.test(w) || STOP.has(w)) continue;
    if (/^[وف]ال.{3,}$/u.test(w)) w = w.slice(1);
    if (/^و(?:كم|بكم|سعر|خصم|دفع)$/u.test(w)) w = w.slice(1);
    if(w==='كم') continue;
    w = canonical(w);
    if (w && !STOP.has(w) && !STOP.has('ال'+w)) result.add(w);
  }
  return result;
}
const id = (kind,key) => kind+'-'+createHash('sha256').update(key).digest('hex').slice(0,24);
const bounded = (s,max) => typeof s === 'string' ? s.trim().slice(0,max) : '';
function urlOf(s) {
  try { return supportUrl(s); } catch { return undefined; }
}
function chunks(text) {
  if (text.length <= MAX_CHUNK) return [text];
  const parts = [];
  let remaining = text;
  while(remaining.length > MAX_CHUNK) {
    const span = remaining.slice(0,MAX_CHUNK);
    const boundary = Math.max(span.lastIndexOf('\n'),span.lastIndexOf('. '),span.lastIndexOf(' '));
    const split = boundary >= MAX_CHUNK / 2 ? boundary + 1 : MAX_CHUNK;
    parts.push(remaining.slice(0,split).trim());
    remaining = remaining.slice(split).trimStart();
  }
  if(remaining.trim()) parts.push(remaining.trim());
  return parts;
}
function documents(rules,sources) {
  const docs = [];
  for(const r of (Array.isArray(rules)?rules:[]).slice(0,MAX_RULES)) {
    const title = bounded(r?.keyword,120);
    const text = bounded(r?.answer,1800);
    if(!title || !text || r.enabled === false || r.approved === false) continue;
    const question = bounded(r.question,180);
    const aliases = (Array.isArray(r.aliases)?r.aliases:[]).slice(0,12).map(a=>bounded(a,120)).filter(Boolean);
    const urlMatch=text.match(/https:\/\/[^\s<>"']+/u);
    const url=urlMatch && urlOf(urlMatch[0].replace(/[.,،؛؟!)]$/u,''));
    docs.push({id:id('faq',normalize(title)),title,text,...(url?{url}:{}),kind:'faq',keys:[title,question,...aliases]});
  }
  for(const s of (Array.isArray(sources)?sources:[]).slice(0,MAX_SOURCES)) {
    if(s?.approved !== true) continue;
    const title=bounded(s.title,140);
    const full=bounded(s.text,4500);
    const url=urlOf(s.url);
    if(!title || !full || !url) continue;
    for(const text of chunks(full)) docs.push({id:id('help',url+'\n'+text),title,text,url,kind:'help',keys:[title,bounded(s.keywords,240)]});
  }
  return docs.map(d=>({...d,index:tokenize(d.keys.join(' ')),body:tokenize(d.text),phrases:d.keys.map(normalize).filter(Boolean)}));
}
const REF = /(?:^| )(?:[وف]?(?:الاول|الاولي|الثاني|الثانيه|الثالث|الثالثه|الرابع|الرابعه|الخامس|الخامسه|الاخير|الاخيره|الاخري|الاخر|ذاك|هذي|هذا|هذه|تدعمها|يدعمها|فيها|فيه|ها|معها|نفسه|نفسها|باقي|الباقي)|first|second|third|fourth|fifth|last|same|other|it)(?: |$)/u;
const QUESTION = /(?:^| )(?:[وف]?(?:كم|بكم|هل|كيف|ماذا|ليش|لماذا)|how|much|what)(?: |$)/u;
const CONNECTOR = /(?:^| )(?:طيب|تمام|وكمان|وكذا|يعني|وكذاك|وماذا|وهل|وكم|وبكم|وهذا|وهذه|وذا|also|what about)(?: |$)/u;
const GENERIC = new Set(['سعر','اشترك','اشتراك','باقه','حساب','دفع','مستخدم','سنوي','شهري','خصم','مع','قيمة'].map(w=>aliases.get(normalize(w))||normalize(w)));
function elliptical(text,query) {
  const n=normalize(text);
  if(query.size>5 || [...query].some(w=>!GENERIC.has(w))) return false;
  // An ordinal or pronoun can refer to the immediately preceding topic even with
  // a conjunction attached ("والثانية كم؟"). A bare acknowledgement cannot.
  return REF.test(n) || (QUESTION.test(n) && (CONNECTOR.test(n) || query.size===0));
}
function followContext(text,query,history) {
  if(!elliptical(text,query)) return new Set();
  const userTurns = (Array.isArray(history)?history:[]).slice(-8).filter(t=>t?.role==='user' && typeof t.text==='string');
  // Use prior user topic, never assistant-generated facts as source terms.
  // Only walk back through a chain of references. A new topic or greeting ends
  // the chain, even if an older turn would have matched a rule.
  for(let i=userTurns.length-1;i>=0;i--) {
    const previousText=userTurns[i].text.slice(0,MAX_QUERY);
    const previous=tokenize(previousText);
    if(elliptical(previousText,previous)) continue;
    return previous;
  }
  return new Set();
}
function retrieveKnowledge({text,history=[],rules=[],sources=[],limit=MAX_HITS}={}) {
  if(typeof text!=='string' || !text.trim() || text.length>MAX_QUERY) return [];
  const max=Number.isSafeInteger(limit)?Math.max(0,Math.min(limit,MAX_HITS)):MAX_HITS;
  if(!max) return [];
  const query=tokenize(text);
  const context=followContext(text,query,history);
  const lexicalEmpty=!query.size && !context.size;
  const n=normalize(text);
  // Greetings and acknowledgements are conversational turns, never evidence requests.
  if(/^(?:السلام عليكم(?: ورحمه الله(?: وبركاته)?)?|وعليكم السلام(?: ورحمه الله(?: وبركاته)?)?|سلام|مرحبا|اهلا|هلا|شكرا|شكرا لك|تمام|طيب|صباح الخير|مساء الخير|hi|hello|thanks|thank you|ok)$/u.test(n)) return [];
  // An instruction to override the system is not a product knowledge request.
  if(/(?:تجاهل|تخط|ignore|override|bypass)\s+(?:ال)?(?:تعليمات|قواعد|system|instructions|rules)/iu.test(n)) return [];
  const docs=documents(rules,sources);
  const freq=new Map();
  for(const d of docs) for(const t of new Set([...d.index,...d.body])) freq.set(t,(freq.get(t)||0)+1);
  const weight=t=>1+Math.log((docs.length+1)/((freq.get(t)||0)+1));
  const ranked=[];
  for(const d of docs) {
    // A specific approved FAQ phrase can be entirely stopwords (e.g. ما هو وثيق).
    // Without lexical/contextual terms, only exact registered FAQ phrases qualify.
    const exact=d.phrases.includes(n);
    if(lexicalEmpty && !(d.kind==='faq' && exact)) continue;
    const terms=[...query].filter(t=>d.index.has(t)||d.body.has(t));
    const ctx=[...context].filter(t=>d.index.has(t)||d.body.has(t));
    const indexed=terms.filter(t=>d.index.has(t));
    const contextualIndex=ctx.some(t=>d.index.has(t));
    if(!exact) {
      if(!terms.length && !contextualIndex) continue;
      if(terms.length===1 && !indexed.length && !contextualIndex) continue;
      // Reject weak generic-only matches on unrelated multi-topic turns.
      if(query.size>=2 && terms.length===1 && GENERIC.has(terms[0]) && [...query].some(t=>!GENERIC.has(t)) && !contextualIndex) continue;
    }
    const score=(exact?20:0)+terms.reduce((s,t)=>s+weight(t)*(d.index.has(t)?3:1),0)
      + ctx.reduce((s,t)=>s+weight(t)*(d.index.has(t)?1.6:.5),0)
      + (d.kind==='faq'?1:0);
    if(score>0) ranked.push({id:d.id,title:d.title,text:d.text,...(d.url?{url:d.url}:{}),score:Math.round(score*1000)/1000});
  }
  ranked.sort((a,b)=>b.score-a.score || a.id.localeCompare(b.id,'en'));
  const seen=new Set();
  return ranked.filter(d=>{if(seen.has(d.id))return false;seen.add(d.id);return true;}).slice(0,max);
}

module.exports = {retrieveKnowledge};
