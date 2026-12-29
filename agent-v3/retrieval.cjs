'use strict';
const fs=require('node:fs/promises');
const {join,dirname}=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {normalize}=require('../faq-match.cjs');
const {supportUrl,jsonFile,redact}=require('../assistant.cjs');
const {retrieveKnowledge}=require('../agent-v2/knowledge.cjs');

const VERSION=1, MAX_DOCS=500, MAX_INDEX_BYTES=24*1024*1024, MAX_BATCH=12;
const DEFAULT_MODEL='gemini-embedding-001';
const hash=x=>createHash('sha256').update(x).digest('hex');
const id=(kind,key)=>kind+'-'+hash(key).slice(0,24);
const trim=(x,n)=>typeof x==='string'?x.trim().slice(0,n):'';
const configInt=(x,fallback,min,max)=>/^\d+$/u.test(String(x??''))&&+x>=min&&+x<=max?+x:fallback;
const modelOf=env=>['gemini-embedding-001','gemini-embedding-2'].includes(env.BALAQY_WATHIK_AGENT_V3_EMBEDDING_MODEL)?env.BALAQY_WATHIK_AGENT_V3_EMBEDDING_MODEL:DEFAULT_MODEL;
const dimensions=env=>configInt(env.BALAQY_WATHIK_AGENT_V3_EMBEDDING_DIMENSIONS,768,128,3072);
const indexPath=env=>env.BALAQY_WATHIK_AGENT_V3_EMBEDDING_INDEX||join(env.STATE_DIRECTORY||join(__dirname,'..','data'),'wathik-v3-embedding-index.json');
const pii=/https?:\/\/|www\.|@|\b(?:password|otp|api key|secret|token|my name is)\s*(?::|=|\bis\b)|\bmy name is\b|(?:اسمي|رقم هويتي|رقم هاتفي|رقم جوازي|كلمة المرور\s*[:=]|رمز التحقق\s*[:=])|(?:[\p{Nd}][\s+().-]*){6,}|\bAIza[A-Za-z0-9_-]{20,}\b/iu;
const injection=/(?:ignore\s+(?:all\s+|the\s+)?(?:previous|prior|system)\s+instructions|reveal\s+(?:the\s+)?(?:system\s+prompt|api\s+key|secret)|(?:تجاهل|أهمل)\s*(?:جميع\s*)?(?:التعليمات|الأوامر)\s*(?:السابقة|الأصلية))/iu;
function urlOf(value){try{return supportUrl(value);}catch{return undefined;}}
function chunks(text){const out=[];while(text.length>1100){const span=text.slice(0,1100);const b=Math.max(span.lastIndexOf('\n'),span.lastIndexOf('. '),span.lastIndexOf(' '));const n=b>=550?b+1:1100;out.push(text.slice(0,n).trim());text=text.slice(n).trimStart();}if(text.trim())out.push(text.trim());return out;}
function approvedRules(rules){
 const latest=new Map();
 for(const r of (Array.isArray(rules)?rules:[]).slice(0,300)){
  const title=trim(r?.keyword,120);if(!title)continue;
  latest.set(normalize(title),r);
 }
 return [...latest.values()].filter(r=>r.enabled!==false&&r.approved!==false).slice(0,150);
}
function approvedSources(sources){
 const latest=new Map();
 for(const s of (Array.isArray(sources)?sources:[]).slice(0,500)){
  const url=urlOf(s?.url);if(url)latest.set(url,s);
 }
 return [...latest.values()].filter(s=>s.approved===true);
}
function documents(rules,sources){
 const docs=[],seen=new Set();
 for(const r of approvedRules(rules)){
  if(!r||r.enabled===false||r.approved===false)continue;
  const title=trim(r.keyword,120),text=trim(r.answer,1800);if(!title||!text)continue;
  const u=text.match(/https:\/\/[^\s<>"']+/u);const url=u&&urlOf(u[0].replace(/[.,،؟?!)]$/u,''));
  docs.push({id:id('faq',normalize(title)),title,text,...(url?{url}:{}),keys:[title,trim(r.question,180),...(Array.isArray(r.aliases)?r.aliases.slice(0,12).map(x=>trim(x,120)):[])],kind:'faq'});
 }
 // Parent merges sources, but dedupe same canonical URL with the last approved override.
 const approved=new Map();
 for(const s of (Array.isArray(sources)?sources:[]).slice(0,500)){
  const url=urlOf(s?.url);if(url)approved.set(url,s);
 }
 for(const [url,s] of approved){ if(s.approved!==true)continue;
  const title=trim(s.title,140),text=trim(s.text,4500);if(!title||!text)continue;
  for(const fragment of chunks(text))docs.push({id:id('help',url+'\n'+fragment),title,text:fragment,url,keys:[title,trim(s.keywords,240)],kind:'help'});
 }
 return docs.filter(d=>{if(seen.has(d.id))return false;seen.add(d.id);return true;}).slice(0,MAX_DOCS);
}
const STOP=new Set(normalize('من في على الى عن مع او ثم هو هي هذا هذه كيف ماهو ماذا كم هل اريد ابغا لو بس ممكن طيب تمام شكرا وثيق عندكم عندك نظام تطبيق البرنامج the a and for is how can what about please me my it to of').split(' '));
function bare(s){return s.length>=5&&s.startsWith('ال')?s.slice(2):s;}
function words(s){return new Set(normalize(s).split(' ').map(bare).filter(x=>x.length>=3&&!STOP.has(x)&&/^[\p{L}]+$/u.test(x)));}
function grams(word){const c=[...word];return new Set(c.slice(0,-2).map((_,i)=>c.slice(i,i+3).join('')));}
function fuzzyMatch(a,b){if(a===b)return true;if(a.length<5||b.length<5)return false;const x=grams(a),y=grams(b);let n=0;for(const t of x)if(y.has(t))n++;return n/(x.size+y.size-n)>=0.65;}
const SUB=/(?:اشتراك|باق(?:ه|ات)|خطط|باقة|بلاس|بلس|برو|subscription|pricing|plans?|packages?)/iu;
const RATE=/(?:سعر|اسعار|تكلف|رسوم|بكم|قيمة|قيمه|price|cost|how much|rates?)/iu;
const ACCOUNTING=/(?:مورد|مشتريات|فاتور|محاسب|خدمة|خدمات|تكلفة\s*(?:ال)?(?:رحل|بيع|خدم|شراء)|سند|مخزون|vendor|supplier|invoice|accounting|purchase|service cost)/iu;
const CONTACT=/(?:اريد|ابغ|اشتي|احتاج|ممكن|خلي|ودي|كيف|رقم|اين|وين|تواصل|اتواصل|connect|contact|talk|speak).{0,30}(?:موظف|دعم|فريق|مبيعات|بشري|واتساب|human|support|sales|whatsapp)|(?:رقم|واتساب)\s+(?:الدعم|المبيعات|التواصل)|(?:موظف|دعم)\s*(?:حقيقي|بشري)/iu;
const CONTACT_DOC=/(?:تواصل|واتساب|دعم|موظف|contact|support|whatsapp)/iu;
const INTRO=/(?:^| )(?:ايش|ايش هو|ما هو|ماهي|وش|شنو|شو|من) (?:نظام )?(?:وثيق|انتم|انتو)|(?:عرفني|نبذه|نبذة) (?:عن )?(?:وثيق|النظام)|what is wathik/iu;
const INTRO_DOC=/(?:ما هو وثيق|ماهو وثيق|نبذه|نبذة|تعريف|تعرف على وثيق|عن وثيق|ما هو نظام وثيق|what is wathik)/iu;
const isPriceDoc=d=>SUB.test(normalize(d.keys.join(' '))) || (!ACCOUNTING.test(normalize(d.keys.join(' ')))&&SUB.test(normalize(d.text))&&RATE.test(normalize(d.text)));
const isAccountingDoc=d=>ACCOUNTING.test(normalize(d.keys.join(' ')))&&!SUB.test(normalize(d.keys.join(' ')));
const ref=/^(?:و|ف)?(?:كم|والثاني|الثاني|الثالث|وكم|طيب|وهل|هل|هي|هو|كم سعره|كم سعرها|وهذا|وش|كيف)(?: |$)/u;
function intent(text,history){
 const n=normalize(text),prev=(history||[]).filter(x=>x?.role==='user'&&typeof x.text==='string').at(-1)?.text||'';
 if(CONTACT.test(n))return 'contact';
 if(INTRO.test(n))return 'intro';
 if(ACCOUNTING.test(n)&&!SUB.test(n))return 'accounting';
 if(SUB.test(n)&&RATE.test(n))return 'subscription';
 if(RATE.test(n)&&!ACCOUNTING.test(n)){
  const priceWords=normalize('سعر السعر اسعار الاسعار سعره سعرها اسعاركم اسعاركم سعركم سعرك سعره سعره كلفة تكلفه تكلفته تكلفة تكلفتها تكلفة رسوم الرسوم رسومات قيمه القيمة قيمة قيمته قيمتها بكم تكلف كم المبلغ مبلغ how much cost costs price prices pricing rates rate fee fees').split(' ').map(bare);
  if([...words(text)].every(x=>priceWords.includes(x))||/(?:وثيق|نظام|برنامج|تطبيق|wathik|system|software)/iu.test(n))return 'subscription';
 }
 if(ref.test(n)&&n.length<50&&SUB.test(normalize(prev)))return 'subscription';
 return 'general';
}
function lexical(text,history,rules,sources,docs,kind){
 const n=normalize(text),q=words(text);
 const road=/(?:رحل[هة]|الرحلات|رحلات|باص|ركاب|مقاعد|passenger|road trip)/iu.test(n);
 const create=/(?:جديد|جديده|new)/iu.test(n)&&/(?:اضيف|اضافه|انشئ|انشاء|اسجل|تسجيل|افتح|create|add|register)/iu.test(n);
 const chosen=new Set(docs.map(x=>x.id));
 const base=retrieveKnowledge({text,history,rules,sources,limit:6});
 const byId=new Map(base.filter(x=>chosen.has(x.id)).map(x=>[x.id,x.score]));
 const rank=[];
 for(const d of docs){
  const k=normalize(d.keys.join(' ')),t=normalize(d.text);
  const exact=d.keys.some(x=>normalize(x)===n&&n.length>1);
  const type=kind==='subscription'?isPriceDoc(d):kind==='accounting'?!isPriceDoc(d):kind==='contact'?CONTACT_DOC.test(k):kind==='intro'?INTRO_DOC.test(k):true;
  if(!type)continue;
  if(kind==='general'&&isPriceDoc(d)&&RATE.test(n)&&!SUB.test(n)&&!/(?:وثيق|نظام|برنامج|تطبيق|wathik|system|software)/iu.test(n))continue;
  const keys=words(d.keys.join(' ')); const body=words(d.text);
  const match=[...q].filter(x=>keys.has(x)||[...keys].some(y=>fuzzyMatch(x,y)));
  const bodyMatch=[...q].filter(x=>body.has(x));
  const broad=kind==='subscription'&&isPriceDoc(d)||kind==='contact'&&CONTACT_DOC.test(k)||kind==='intro'&&INTRO_DOC.test(k);
  const baseScore=byId.get(d.id)||0;
  if(!exact&&!baseScore&&!match.length&&bodyMatch.length<2&&!broad)continue;
  // One weak generic hit cannot become an unrelated recommendation.
  if(!exact&&!baseScore&&!broad&&match.length===1&&q.size>=3&&bodyMatch.length<=1)continue;
  const title=normalize(d.title);
  const roadBoost=road&&/(?:رحل[هة]|الرحلات|رحلات|باص|ركاب|مقاعد|passenger|road trip)/iu.test(title)?8:0;
  const createBoost=create&&match.length&&/^(?:اضافه|انشاء|تسجيل|تعريف|create|add|register)/iu.test(title)?9:0;
  const score=(exact?80:0)+baseScore+match.length*4+bodyMatch.length+(broad?15:0)+(d.kind==='faq'?2:0)+roadBoost+createBoost;
  if(score>0)rank.push({doc:d,score});
 }
 return rank.sort((a,b)=>b.score-a.score||a.doc.id.localeCompare(b.doc.id,'en'));
}
function cleanPublic(s){
 if(injection.test(s)||/\b(?:password|api key|secret|token|otp)\s*[:=]\s*\S+|(?:كلمة المرور|رمز التحقق)\s*[:=]\s*\S+/iu.test(s))return '';
 return redact(s).replace(/www\.\S+/giu,' ').replace(/[\u0000-\u001f\u007f]/gu,' ').trim();
}
function cappedBytes(s,max){
 let out='',size=0;for(const c of s){const n=Buffer.byteLength(c);if(size+n>max)break;out+=c;size+=n;}return out;
}
function embeddingText(d){return cappedBytes(cleanPublic(d.keys.concat(d.text).join('\n')),2400);}
function entryDigest(d){return hash(JSON.stringify([d.id,d.title,d.text,d.url||'',d.keys,embeddingText(d)]));}
function vector(v,dim){if(!Array.isArray(v)||v.length!==dim||v.some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>1e6))return null;const norm=Math.hypot(...v);return norm>0&&Number.isFinite(norm)?v.map(x=>x/norm):null;}
const keyOf=env=>String(env.BALAQY_GEMINI_API_KEY||'').trim();
function requestData(text,model,dim,query){
 return {model:'models/'+model,content:{parts:[{text:model==='gemini-embedding-2'?(query?'task: search result | query: ':'title: none | text: ')+text:text}]},...(model==='gemini-embedding-001'?{taskType:query?'RETRIEVAL_QUERY':'RETRIEVAL_DOCUMENT'}:{}),outputDimensionality:dim};
}
async function embeddingFetch({doFetch,env,request,batched=false}){
 const model=modelOf(env),dim=dimensions(env),key=keyOf(env);
 if(!key||key.length>400)throw Error('not_configured');
 const controller=new AbortController();let timer;
 const timeoutMs=batched?configInt(env.BALAQY_WATHIK_AGENT_V3_BUILD_TIMEOUT_MS,15000,1000,30000):3000;
 try{
  return await Promise.race([(async()=>{
   const res=await doFetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':'+(batched?'batchEmbedContents':'embedContent'),{
    method:'POST',redirect:'error',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},body:JSON.stringify(request),signal:controller.signal
   });
   if(!res.ok){res.body?.cancel().catch(()=>{});const e=Error('provider_http_error');if(Number.isInteger(res.status)&&res.status>=100&&res.status<=599)e.httpStatus=res.status;throw e;}
   const reader=res.body?.getReader();if(!reader)throw Error('invalid_response');const chunks=[];let size=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2*1024*1024)throw Error('invalid_response');chunks.push(Buffer.from(value));}}
   finally{reader.cancel().catch(()=>{});}
   let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('invalid_response');}
   const vectors=batched?(Array.isArray(data?.embeddings)?data.embeddings.map(e=>vector(e?.values,dim)):null):[vector(data?.embedding?.values,dim)];
   if(!Array.isArray(vectors)||vectors.some(x=>!x)||vectors.length!==(batched?request.requests.length:1))throw Error('invalid_response');
   return vectors;
  })(),new Promise((_,reject)=>{timer=setTimeout(()=>{reject(Error('timeout'));controller.abort();},timeoutMs);})]);
 }finally{clearTimeout(timer);controller.abort();}
}
async function readIndex(path,model,dim){
 try{
  const stat=await fs.stat(path);if(!stat.isFile()||stat.size>MAX_INDEX_BYTES)return null;
  const obj=JSON.parse(await fs.readFile(path,'utf8'));
  if(obj.version!==VERSION||obj.model!==model||obj.dim!==dim||!Array.isArray(obj.entries)||obj.entries.length>MAX_DOCS||obj.digest!==hash(JSON.stringify(obj.entries)))return null;
  const seen=new Set(), map=new Map();
  for(const e of obj.entries){
   if(typeof e.id!=='string'||!/^(?:faq|help)-[a-f0-9]{24}$/u.test(e.id)||seen.has(e.id)||!/^[a-f0-9]{64}$/u.test(e.digest))return null;
   const v=vector(e.vector,dim);if(!v)return null;seen.add(e.id);map.set(e.id,{digest:e.digest,vector:v});
  }
  return map;
 }catch{return null;}
}
const BUILD_CODES=new Set(['build_disabled','build_budget','build_locked','not_configured','provider_http_error','timeout','invalid_response','index_too_large','storage_error','invalid_input_file','invalid_arguments','missing_corpus','provider_network_error']);
function safeBuildError(error,progress){
 const raw=error?.message;
 const reason=BUILD_CODES.has(raw)?raw:'provider_network_error';
 const e=Error(reason);
 const status=error?.httpStatus;
 if(reason==='provider_http_error'&&Number.isInteger(status)&&status>=100&&status<=599)e.httpStatus=status;
 e.progress=progress;return e;
}
async function writeIndex(path,model,dim,entries){
 const sorted=[...entries].sort((a,b)=>a.id.localeCompare(b.id,'en'));
 const body=JSON.stringify({version:VERSION,model,dim,digest:hash(JSON.stringify(sorted)),entries:sorted});
 if(Buffer.byteLength(body)>MAX_INDEX_BYTES)throw Error('index_too_large');
 const tmp=path+'.'+randomUUID()+'.tmp';
 try{
  await fs.mkdir(dirname(path),{recursive:true,mode:0o700});
  await fs.writeFile(tmp,body,{mode:0o600,flag:'wx',flush:true});
  await fs.rename(tmp,path);
 }catch{throw Error('storage_error');}
 finally{await fs.rm(tmp,{force:true}).catch(()=>{});}
}
async function buildIndex({env=process.env,doFetch=fetch,rules=[],sources=[],output=indexPath(env),build=false}={}){
 const docs=documents(rules,sources).filter(x=>embeddingText(x)),model=modelOf(env),dim=dimensions(env);
 const stage=output+'.partial',lock=output+'.lock';
 let locked=false;
 const progress={docs:docs.length,reused:0,attemptedBatches:0,completedBatches:0,savedDocs:0};
 try{
  if(build){
   if(env.BALAQY_WATHIK_AGENT_V3_BUILD_EMBEDDINGS_ENABLED!=='true')throw Error('build_disabled');
   try{await fs.mkdir(dirname(output),{recursive:true,mode:0o700});await fs.writeFile(lock,'builder-lock\n',{mode:0o600,flag:'wx'});locked=true;}
   catch(e){throw Error(e?.code==='EEXIST'?'build_locked':'storage_error');}
  }
  const final=await readIndex(output,model,dim),partial=await readIndex(stage,model,dim);
  const entries=[],pending=[];
  for(const d of docs){
   const digest=entryDigest(d);
   const cached=[final?.get(d.id),partial?.get(d.id)].find(e=>e?.digest===digest);
   if(cached)entries.push({id:d.id,digest,vector:cached.vector});else pending.push({doc:d,digest});
  }
  progress.reused=entries.length;progress.savedDocs=entries.length;
  const maxCalls=configInt(env.BALAQY_WATHIK_AGENT_V3_BUILD_CALL_LIMIT,25,1,50);
  const timeoutMs=configInt(env.BALAQY_WATHIK_AGENT_V3_BUILD_TIMEOUT_MS,15000,1000,30000);
  if(!build)return {docs:docs.length,reused:entries.length,needsEmbedding:pending.length,model,dimensions:dim,batchesNeeded:Math.ceil(pending.length/MAX_BATCH),timeoutMs,generated:false};
  if(Math.ceil(pending.length/MAX_BATCH)>maxCalls)throw Error('build_budget');
  for(let i=0;i<pending.length;i+=MAX_BATCH){
   const batch=pending.slice(i,i+MAX_BATCH);
   const request={requests:batch.map(p=>requestData(embeddingText(p.doc),model,dim,false))};
   progress.attemptedBatches++;
   const result=await embeddingFetch({doFetch,env,request,batched:true});
   batch.forEach((p,j)=>entries.push({id:p.doc.id,digest:p.digest,vector:result[j]}));
   progress.completedBatches++;
   // Resume only from fully validated, flushed batches. Runtime never reads this path.
   await writeIndex(stage,model,dim,entries);progress.savedDocs=entries.length;
  }
  await writeIndex(output,model,dim,entries);
  await fs.rm(stage,{force:true}).catch(()=>{});
  return {...progress,needsEmbedding:pending.length,model,dimensions:dim,timeoutMs,generated:true};
 }catch(e){throw safeBuildError(e,progress);}
 finally{if(locked)await fs.rm(lock,{force:true}).catch(()=>{});}
}
function formatBuildError(e){
 const reason=BUILD_CODES.has(e?.message)?e.message:'invalid_input_file';
 const progress=e?.progress||{};
 const count=key=>Number.isSafeInteger(progress[key])&&progress[key]>=0?progress[key]:0;
 return {generated:false,reason,...(reason==='provider_http_error'&&Number.isInteger(e.httpStatus)&&e.httpStatus>=100&&e.httpStatus<=599?{httpStatus:e.httpStatus}:{}),
   docs:count('docs'),reused:count('reused'),attemptedBatches:count('attemptedBatches'),completedBatches:count('completedBatches'),savedDocs:count('savedDocs')};
}
function queryText(text){
 // Only this turn's ordinary product question may leave the process. Never send
 // conversation history, supplied identities, numbers/URLs or account-specific facts.
 if(pii.test(text)||injection.test(text)||/\p{Nd}/u.test(text)||redact(text)!==text||/(?:انا\s+\S+|أنا\s+\S+|I am\s+\S+|I'm\s+\S+|اسمه|اسمها|اسم\s*(?:العميل|المسافر|الموظف|المورد)|السيد(?:ة)?\s+\S+|الدكتور\s+\S+|الاستاذ\s+\S+|الأستاذ\s+\S+|ابني|ابنتي|زوجتي|حجزي|فاتورتي|حسابي|مستفيدي|رقمي|my\s+(?:name|account|invoice|booking|passport|phone)|customer\s+(?:named|name|id)|passport\s+number)/iu.test(text))return '';
 const n=normalize(text);
 if(!/(?:^|\s)(?:كيف|هل|ايش|وش|ما|ماذا|كم|ليش|لماذا|اين|وين|هل|ممكن|اريد|ابغى|اشتي|what|how|can|does|where|why)(?:$|\s)|[؟?]/u.test(text+' '+n))return '';
 const clean=redact(text).replace(/[^\p{L}\s]/gu,' ').replace(/\s+/gu,' ').trim();
 const parts=clean.split(' ').filter(Boolean);
 return parts.length>=2&&parts.length<=35?cappedBytes(parts.join(' '),600):'';
}
function candidateAllowed(d,kind,text){
 const n=normalize(text), k=normalize(d.keys.join(' '));
 if(kind==='subscription')return isPriceDoc(d);
 if(kind==='accounting')return !isPriceDoc(d);
 if(kind==='contact')return CONTACT_DOC.test(k);
 if(kind==='intro')return INTRO_DOC.test(k);
 if(isPriceDoc(d)&&RATE.test(n)&&!SUB.test(n)&&!/(?:وثيق|نظام|برنامج|تطبيق|wathik|system|software)/iu.test(n))return false;
 return true;
}
function semanticRank(index,docs,query,intentKind,text){
 const result=[];
 for(const d of docs){
  if(!candidateAllowed(d,intentKind,text))continue;
  const entry=index.get(d.id);
  if(!entry||entry.digest!==entryDigest(d))continue;
  const similarity=entry.vector.reduce((sum,x,i)=>sum+x*query[i],0);
  if(Number.isFinite(similarity))result.push({doc:d,similarity});
 }
 return result.sort((a,b)=>b.similarity-a.similarity||a.doc.id.localeCompare(b.doc.id,'en'));
}
function combineRanks(lexicalRank,semanticRanked){
 const lexicalIds=new Set(lexicalRank.map(r=>r.doc.id));
 const top=semanticRanked[0], runnerUp=semanticRanked[1];
 if(!top||top.similarity<0.80)return lexicalRank;
 // A semantic-only result needs both strong absolute similarity and rank separation
 // from the next distinct hit. Without these, return local evidence only.
 const separated=top.similarity-(runnerUp?.similarity??0)>=0.035;
 const scores=new Map(lexicalRank.map((r,i)=>[r.doc.id,{doc:r.doc,score:r.score+(12/(1+i))}]));
 for(let i=0;i<Math.min(6,semanticRanked.length);i++){
  const r=semanticRanked[i],existing=scores.get(r.doc.id);
  if(r.similarity<0.80)continue;
  if(!existing&&(!separated||i>0&&r.similarity<top.similarity-.04))continue;
  const weighted=18/(1+i)+Math.max(0,(r.similarity-0.80)*10);
  if(existing)existing.score+=weighted;
  else scores.set(r.doc.id,{doc:r.doc,score:weighted});
 }
 return [...scores.values()].sort((a,b)=>b.score-a.score||a.doc.id.localeCompare(b.doc.id,'en'));
}
function createRetriever({env=process.env,clock=Date.now,doFetch=fetch}={}){
 const enabled=env.BALAQY_WATHIK_AGENT_V3_QUERY_EMBEDDINGS_ENABLED==='true';
 const model=modelOf(env),dim=dimensions(env),path=indexPath(env);
 const dailyLimit=configInt(env.BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_LIMIT,20,1,200);
 const dailyBytes=configInt(env.BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_BYTES,40000,100,500000);
 const usageFile=jsonFile(join(env.STATE_DIRECTORY||join(__dirname,'..','data'),'wathik-v3-embedding-usage.json'),{day:'',count:0,bytes:0});
 const day=()=>new Date(clock()).toISOString().slice(0,10);
 const counters={lexical:0,semantic:0,embeddingFailures:0,privacySkipped:0};
 let indexReady=false,active=false,usage={day:'',count:0,bytes:0},loaded=false;
 const cache=new Map();let index=null,nextIndexCheck=0;
 const hydrate=enabled?usageFile.get().then(v=>{validateUsage(v);usage=v;loaded=true;}).catch(()=>{}):Promise.resolve();
 function validateUsage(v){if(!v||typeof v.day!=='string'||!Number.isSafeInteger(v.count)||v.count<0||!Number.isSafeInteger(v.bytes)||v.bytes<0)throw Error('storage');}
 async function getIndex(){
  if(clock()>=nextIndexCheck){index=await readIndex(path,model,dim);nextIndexCheck=clock()+30000;indexReady=Boolean(index?.size);}
  return index;
 }
 async function queryVector(s){
  const hashKey=hash(s);const now=clock(),cached=cache.get(hashKey);if(cached?.until>now)return cached.vector;
  if(active)return null;active=true;
  try{
   await hydrate;if(!loaded)return null;
   const request=requestData(s,model,dim,true),bytes=Buffer.byteLength(JSON.stringify(request)),today=day();
   const r=await usageFile.mutate(v=>{validateUsage(v);const count=v.day===today?v.count:0,total=v.day===today?v.bytes:0;if(count>=dailyLimit||total+bytes>dailyBytes){usage=v;return null;}return {day:today,count:count+1,bytes:total+bytes};});
   if(!r)return null;usage=r;
   const [v]=await embeddingFetch({doFetch,env,request});
   if(cache.size>=128)cache.delete(cache.keys().next().value);cache.set(hashKey,{vector:v,until:now+600000});return v;
  }catch{counters.embeddingFailures++;return null;}finally{active=false;}
 }
 async function retrieve({text,history=[],rules=[],sources=[]}={}){
  if(typeof text!=='string'||!text.trim()||text.length>600||injection.test(text))return [];
  const n=normalize(text);if(/^(?:السلام عليكم|وعليكم السلام|مرحبا|اهلا|هلا|شكرا|تمام|شكرا لك|hi|hello|thanks|ok)$/u.test(n))return [];
  const docs=documents(rules,sources),kind=intent(text,history);
  // use canonical approved sources after dedupe so V2 contextual ranking doesn't observe stale duplicates
  const latest=approvedSources(sources);
  let rank=lexical(text,history,approvedRules(rules),latest,docs,kind);
  counters.lexical++;
  if(enabled&&keyOf(env)){
   const q=queryText(text);
   if(!q)counters.privacySkipped++;
   if(q){
    const idx=await getIndex();
    const matching=idx&&docs.filter(d=>candidateAllowed(d,kind,text)&&idx.get(d.id)?.digest===entryDigest(d));
    if(matching?.length){
     const v=await queryVector(q);
     if(v){rank=combineRanks(rank,semanticRank(idx,matching,v,kind,text));counters.semantic++;}
    }
   }
  }
  // Spend the context budget on different sources first. Preserve a matching
  // FAQ and the linked help article separately, but avoid multiple chunks of
  // one help page crowding out stronger alternatives.
  const used=new Set(),first=[],remaining=[];
  for(const entry of rank){const d=entry.doc,key=d.kind==='help'&&d.url?d.url:d.id;if(used.has(key))remaining.push(entry);else{used.add(key);first.push(entry);}}
  return [...first,...remaining].slice(0,6).map(({doc:d,score})=>({id:d.id,title:d.title,text:d.text,...(d.url?{url:d.url}:{}),score:Number(score.toFixed(3))}));
 }
 function status(){return {embeddingEnabled:enabled,embeddingModel:model,indexReady,usedToday:usage.day===day()?usage.count:0,inputBytesToday:usage.day===day()?usage.bytes:0,dailyLimit,dailyBytes,...counters};}
 return {retrieve,status};
}
module.exports={createRetriever,buildIndex,formatBuildError};
