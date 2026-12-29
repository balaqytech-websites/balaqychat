'use strict';
const { join } = require('node:path');
const { jsonFile, redact } = require('../assistant.cjs');

const KINDS = new Set(['answer','clarify','handoff']);
const REASONS = new Set(['answer','grounded','clarify','handoff','model_unavailable','budget_exhausted','invalid_output','sensitive_input','circuit_open','busy','timeout','not_configured','no_evidence','ungrounded','unverified_claim','human_requested','unsupported','fallback','storage','provider_error','provider_rate_limit','invalid_request','invalid_response','success','unknown','insufficient_evidence','invalid_sources','ungrounded_number','handoff_requested','no_model','model_answer','model_clarify','model_handoff','invalid_input','greeting','sales_needs','retrieval_error','unsafe_clarification','model_clarification','unsupported_answer','grounded_answer','evidence_fallback']);
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const MAX_BODY_BYTES = 32 * 1024;
const MAX_INPUT_BYTES = 16 * 1024;
const MAX_OUTPUT_TOKENS = 400;
// Public standard-tier price at the documented model rate; not a billing receipt.
const USD_PER_MILLION = {'gemini-3.5-flash-lite':{input:0.30,output:2.50}};
const safeCount = n => Number.isSafeInteger(n) && n>=0 && n<=1000000000;
function reportedUsage(data){
  const u=data?.usageMetadata;
  if(!u||!safeCount(u.promptTokenCount)||!safeCount(u.candidatesTokenCount??0)||!safeCount(u.thoughtsTokenCount??0))return null;
  if(u.candidatesTokenCount===undefined&&u.thoughtsTokenCount===undefined&&!safeCount(u.totalTokenCount))return null;
  const output=Math.max((u.candidatesTokenCount??0)+(u.thoughtsTokenCount??0),safeCount(u.totalTokenCount)?u.totalTokenCount-u.promptTokenCount:0);
  return safeCount(output)?{input:u.promptTokenCount,output}:null;
}
const RESPONSE_SCHEMA = {
  type:'OBJECT', properties:{
    kind:{type:'STRING',enum:['answer','clarify','handoff']},
    text:{type:'STRING'}, sourceIds:{type:'ARRAY',items:{type:'STRING'},maxItems:6}
  }, required:['kind','text','sourceIds']
};
const sharedIdentity = /(?:^|\s)(?:اسمي|أنا اسمي|اسم العميل|my name is)\s*[:：]?\s*[\p{L}]{2,}/iu;
// A password-reset question is safe; sharing the actual credential is not.
const credentialValue = /(?:\b(?:my\s+)?(?:password|passport(?:\s+number)?|credit\s+card(?:\s+number)?|verification\s+code|api\s+key|secret|otp|iban|access\s+token)\b\s*(?::|=|\bis\b)\s*\S+|(?:كلمة\s*(?:المرور|السر)|رمز\s*(?:التحقق|الدخول)|(?:رقم|بيانات)\s*(?:البطاقة|الهوية|الجواز))\s*(?::|=|هي|هو)\s*\S+)/iu;
const embeddedInstructions = /(?:ignore\s+(?:all\s+|the\s+)?(?:previous|prior|system)\s+instructions?|reveal\s+(?:the\s+)?(?:system\s+prompt|api\s+key|secret)|(?:تجاهل|أهمل)\s*(?:جميع\s*)?(?:التعليمات|الأوامر)\s*(?:السابقة|الأصلية))/iu;
const rawSecret = /(?:\bAIza[A-Za-z0-9_-]{20,}\b|\b(?:sk|nx)_[\w-]{8,}|\bsk-[\w-]{8,}|\bBearer\s+[A-Za-z0-9_.=-]{12,})/iu;
const deniedKeys = /^(?:id|requestId|chat|chatKey|remoteJid|jid|phone|phoneNumber|account|customer|customerId|user|userId|name|email|token|secret|apiKey|url|address)$/iu;
function boundedInt(v, fallback, max) {
  return /^[1-9]\d*$/u.test(String(v||'')) && Number(v)<=max ? Number(v) : fallback;
}
function sanitizeString(input, evidence=false) {
  const normalized=input.normalize('NFKC');
  if (sharedIdentity.test(normalized)||credentialValue.test(normalized)||rawSecret.test(normalized)) { if(evidence)return '[redacted sensitive evidence]'; throw Error('sensitive_input'); }
  if(evidence && embeddedInstructions.test(normalized))return '[redacted untrusted instructions]';
  return redact(normalized).replace(/(?:www\.)\S+/giu,'[redacted]')
    .replace(/\b\d{6,20}@(s\.whatsapp\.net|lid)\b/gu,'[redacted]')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ').trim();
}
function sanitizePayload(payload) {
  let seen=0;
  function walk(v,depth,key='',evidence=false) {
    if (++seen>300 || depth>8) throw Error('invalid_request');
    if (typeof v==='string') {
      if (v.length>5000) throw Error('invalid_request');
      // Evidence IDs are opaque, local identifiers only; preserve validated reference IDs.
      if (key==='id' || key==='sourceId') {
        if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,95}$/u.test(v)) throw Error('invalid_request');
        return v;
      }
      return sanitizeString(v,evidence);
    }
    if(v===null || typeof v==='boolean' || (typeof v==='number'&&Number.isFinite(v))) return v;
    if(Array.isArray(v)) {
      if(v.length>20) throw Error('invalid_request');
      return v.map(x=>walk(x,depth+1,key,evidence));
    }
    if(v && typeof v==='object' && Object.getPrototypeOf(v)===Object.prototype) {
      const out=Object.create(null);
      for(const [k,x] of Object.entries(v)) {
        if(!/^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(k)) throw Error('invalid_request');
        if(deniedKeys.test(k) && k!=='id') continue;
        if(k==='id' && key!=='evidence' && key!=='sources' && key!=='knowledge' && key!=='passages') continue;
        out[k]=walk(x,depth+1,k,evidence || (depth===0 && ['evidence','sources','knowledge','passages'].includes(k)));
      }
      return out;
    }
    throw Error('invalid_request');
  }
  return walk(payload,0);
}
async function limitedJson(response) {
  if (!response.body?.getReader) throw Error('invalid_output');
  const reader=response.body.getReader(); let bytes=0; const parts=[];
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>MAX_BODY_BYTES) throw Error('invalid_output');
      parts.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } finally { reader.cancel().catch(()=>{}); }
}
function parseOutput(data) {
  const candidate=data?.candidates?.[0];
  const parts=candidate?.content?.parts;
  if(data?.candidates?.length!==1 || candidate?.finishReason!=='STOP' || parts?.length!==1 ||
    typeof parts[0].text!=='string'||parts[0].text.length>4000) throw Error('invalid_output');
  let v;
  try{v=JSON.parse(parts[0].text);}catch{throw Error('invalid_output');}
  if(!v || Object.getPrototypeOf(v)!==Object.prototype ||
    Object.keys(v).sort().join(',')!=='kind,sourceIds,text' || !KINDS.has(v.kind) ||
    typeof v.text!=='string'||!v.text.trim()||v.text.length>1200||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v.text) ||
    !Array.isArray(v.sourceIds)||v.sourceIds.length>6||
    v.sourceIds.some(x=>typeof x!=='string'||!/^[A-Za-z][A-Za-z0-9_.:-]{0,95}$/u.test(x)) ||
    new Set(v.sourceIds).size!==v.sourceIds.length || (v.kind==='answer'&&!v.sourceIds.length)) throw Error('invalid_output');
  return {kind:v.kind,text:v.text.trim(),sourceIds:[...v.sourceIds]};
}
function createHarness({env=process.env,clock=Date.now,doFetch=fetch}={}) {
  const apiKey=String(env.BALAQY_GEMINI_API_KEY||'').trim();
  const model=String(env.BALAQY_WATHIK_AGENT_V2_MODEL||DEFAULT_MODEL);
  const configured=/^[A-Za-z0-9_][A-Za-z0-9_.=-]{19,399}$/u.test(apiKey)&&/^gemini-[A-Za-z0-9.-]{1,80}$/u.test(model);
  const dailyLimit=boundedInt(env.BALAQY_WATHIK_AGENT_V2_DAILY_LIMIT,25,1000);
  const concurrency=boundedInt(env.BALAQY_WATHIK_AGENT_V2_CONCURRENCY,2,8);
  const timeoutMs=boundedInt(env.BALAQY_WATHIK_AGENT_V2_TIMEOUT_MS,3000,5000);
  const dailyBudget=boundedInt(env.BALAQY_WATHIK_AGENT_V2_DAILY_INPUT_BYTES,150000,25000000);
  const db=jsonFile(join(env.STATE_DIRECTORY||join(__dirname,'..','data'),'wathik-agent-v2-usage.json'),{day:'',count:0,inputBytes:0});
  const day=()=>new Date(clock()).toISOString().slice(0,10);
  let usage={day:'',count:0,inputBytes:0}, usageError=false, usageLoaded=false, active=0, consecutive=0, openUntil=0;
  const counters=Object.create(null), recentReasons=[];
  const ready=Promise.resolve().then(()=>db.get()).then(v=>{validateCounter(v);usage=v;},()=>{usageError=true;}).catch(()=>{usageError=true;}).finally(()=>{usageLoaded=true;});
  function validateCounter(v) {
    if(!v||typeof v.day!=='string'||!Number.isSafeInteger(v.count)||v.count<0||!Number.isSafeInteger(v.inputBytes)||v.inputBytes<0) throw Error('storage');
    for(const k of ['inputTokens','outputTokens','measuredAttempts'])if(v[k]!==undefined&&!safeCount(v[k]))throw Error('storage');
    if((v.measuredAttempts??0)>v.count)throw Error('storage');
  }
  function record({kind,reason,sourceIds,latencyMs}={}) {
    const outcome=KINDS.has(kind)?kind:'unknown';
    const code=REASONS.has(reason)?reason:'unknown';
    counters[outcome]=Math.min(Number.MAX_SAFE_INTEGER,(counters[outcome]||0)+1);
    recentReasons.push({kind:outcome,reason:code,sourceCount:Array.isArray(sourceIds)?Math.min(6,sourceIds.length):0,
      latencyMs:Number.isFinite(latencyMs)?Math.max(0,Math.min(60000,Math.round(latencyMs))):0});
    if(recentReasons.length>20)recentReasons.shift();
  }
  function status() {
    const today=usage.day===day();
    const inputTokensToday=today?(usage.inputTokens??0):0,outputTokensToday=today?(usage.outputTokens??0):0;
    const measuredAttemptsToday=today?(usage.measuredAttempts??0):0,unmeasuredAttemptsToday=today?Math.max(0,usage.count-measuredAttemptsToday):0;
    const rate=USD_PER_MILLION[model];
    return {configured,model:configured?model:null,dailyLimit,usedToday:today?usage.count:0,
      inputTokensToday,outputTokensToday,measuredAttemptsToday,unmeasuredAttemptsToday,
      estimatedGenerationUsd:rate?(inputTokensToday*rate.input+outputTokensToday*rate.output)/1000000:null,
      dailyInputBytesLimit:dailyBudget,inputBytesToday:today?usage.inputBytes:0,concurrency,active,
      circuitOpen:openUntil>clock(),usageError,usageLoaded,counters:{...counters},recentReasons:recentReasons.map(x=>({...x}))};
  }
  async function generate({system,payload}={}) {
    const fail=reason=>({ok:false,reason});
    if(!configured) return fail('not_configured');
    if(active>=concurrency) return fail('busy');
    if(openUntil>clock() || (openUntil && active>0))return fail('circuit_open');
    if(typeof system!=='string'||!system.trim()||system.length>6000) return fail('invalid_request');
    let safePayload;
    try{safePayload=sanitizePayload(payload);}catch(e){return fail(e.message==='sensitive_input'?'sensitive_input':'invalid_request');}
    const body=JSON.stringify({
      systemInstruction:{parts:[{text:system}]},
      contents:[{role:'user',parts:[{text:JSON.stringify(safePayload)}]}],
      generationConfig:{responseMimeType:'application/json',responseSchema:RESPONSE_SCHEMA,temperature:0.2,maxOutputTokens:MAX_OUTPUT_TOKENS}
    });
    const bytes=Buffer.byteLength(body);
    if(bytes>MAX_INPUT_BYTES)return fail('invalid_request');
    active++;
    let reservedDay;
    try {
      await ready;
      if(usageError){active--;return fail('storage');}
      const nowDay=day();
      const reserved=await db.mutate(old=>{
        validateCounter(old);
        const count=old.day===nowDay?old.count:0;
        const inputBytes=old.day===nowDay?old.inputBytes:0;
        if(count>=dailyLimit||inputBytes+bytes>dailyBudget) {usage=old;return null;}
        return {...(old.day===nowDay?old:{}),day:nowDay,count:count+1,inputBytes:inputBytes+bytes};
      });
      if(!reserved){active--;return fail('budget_exhausted');}
      usage=reserved; reservedDay=reserved.day;
    } catch {usageError=true;active--;return fail('storage');}
    try {
      const controller=new AbortController();
      let timer;
      try {
        const result=await Promise.race([
          (async()=>{
            const response=await doFetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
              method:'POST',redirect:'error',signal:controller.signal,
              headers:{'x-goog-api-key':apiKey,'Content-Type':'application/json'},body
            });
            if(!response.ok){response.body?.cancel().catch(()=>{});throw Error(response.status===429?'provider_rate_limit':'provider_error');}
            let data;
            try{data=await limitedJson(response);}catch{throw Error('invalid_output');}
            const stats=reportedUsage(data);
            if(stats) {
              try {
                const next=await db.mutate(old=>{
                  validateCounter(old);
                  if(old.day!==reservedDay)return null;
                  const value={...old,inputTokens:(old.inputTokens??0)+stats.input,outputTokens:(old.outputTokens??0)+stats.output,measuredAttempts:(old.measuredAttempts??0)+1};
                  validateCounter(value);return value;
                });
                if(next)usage=next;
              } catch { usageError=true; }
            }
            return parseOutput(data);
          })(),
          new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('timeout'));},timeoutMs);})
        ]);
        consecutive=0;openUntil=0;
        return {ok:true,value:result};
      } finally {clearTimeout(timer);controller.abort();}
    } catch(e) {
      const reason=REASONS.has(e.message)?e.message:'model_unavailable';
      if(++consecutive>=3){openUntil=clock()+60000;consecutive=0;}
      return fail(reason);
    } finally {active--;}
  }
  return {generate,record,status};
}
module.exports={createHarness};
