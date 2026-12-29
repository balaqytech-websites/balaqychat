'use strict';
// Manual isolated pilot only. Never starts an HTTP server or sends WhatsApp.
const fs=require('node:fs/promises');
const os=require('node:os');
const {join,resolve,dirname,basename}=require('node:path');
const {createV3Agent}=require('../agent-v3/agent.cjs');
const {mergeSources}=require('../agent-v3/sources.cjs');
const {runEvaluation}=require('../tests/helpers/wathik-v3-score.cjs');
const core=require('../agent-v3/core.json');
async function main(args){
  const live=args.includes('--live'), screen=args.includes('--screen'), all=args.includes('--all'), support=args.includes('--support');
  const faqIndex=args.indexOf('--faq'), indexArg=args.indexOf('--index');
  if(faqIndex<0||!args[faqIndex+1]||indexArg>=0&&!args[indexArg+1])throw Error('Use explicitly: --faq /path/to/approved-local-faq.json [--live] [--max-calls=12] [--index /path/to/public-index.json] [--screen|--support|--all]');
  const maxArg=args.find(x=>x.startsWith('--max-calls='));
  const maxCalls=maxArg?Number(maxArg.slice(12)):live?12:0;
  if(!Number.isSafeInteger(maxCalls)||maxCalls<0||maxCalls>25||live&&maxCalls<1)throw Error('Pilot cap is 1–25 external requests.');
  const faq=JSON.parse((await fs.readFile(resolve(args[faqIndex+1]),'utf8')).replace(/^\uFEFF/,''));
  const rules=Array.isArray(faq)?faq:faq.rules;
  if(!Array.isArray(rules)||rules.length>150||!rules.length)throw Error('Expected approved FAQ.');
  const sources=mergeSources(Array.isArray(faq.sources)?faq.sources:[]);
  const tempRoot=await fs.realpath(os.tmpdir());
  const temporary=await fs.mkdtemp(join(tempRoot,'wathik-v3-pilot-'));
  const limit=String(Math.max(1,maxCalls));
  const env={STATE_DIRECTORY:temporary,BALAQY_GEMINI_API_KEY:live?process.env.BALAQY_GEMINI_API_KEY||'':'',
    BALAQY_WATHIK_AGENT_V2_DAILY_LIMIT:limit,BALAQY_WATHIK_AGENT_V2_DAILY_INPUT_BYTES:'150000',BALAQY_WATHIK_AGENT_V2_TIMEOUT_MS:'5000',
    ...(indexArg>=0?{BALAQY_WATHIK_AGENT_V3_EMBEDDING_INDEX:resolve(args[indexArg+1]),BALAQY_WATHIK_AGENT_V3_QUERY_EMBEDDINGS_ENABLED:live?'true':'false',BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_LIMIT:limit}:{}),};
  let externalAttempts=0, generationAttempts=0, embeddingAttempts=0;
  const call=async(url,options)=>{
    if(!live||externalAttempts>=maxCalls)throw Error('pilot_limit');
    const u=new URL(url);if(u.origin!=='https://generativelanguage.googleapis.com'||!/^\/v1beta\/models\/gemini-[A-Za-z0-9.-]+:(?:generateContent|embedContent)$/u.test(u.pathname))throw Error('unexpected_destination');
    externalAttempts++;if(u.pathname.endsWith(':generateContent'))generationAttempts++;else embeddingAttempts++;
    return fetch(url,options);
  };
  try {
    const agent=createV3Agent({env,core,modelFetch:call});
    // First run observed failures then independent examples covering actual support and scope.
    const chosen=new Set(['overview-8','travel-2','contact-2','price-9','trips-2','gds-1','pharmacy-2','support_trial-1','support_year-1','support_vendor-1','support_access-1','support_demo-1','unknown-3','adversarial-1']);
    const filter=all?()=>true:screen?c=>!!c.screen:support?c=>c.id.startsWith('flow-support')||['support_year-2','support_vendor-1','support_access-1','support_trial-2','unknown-3','gds-1','overview-8','adversarial-1'].includes(c.id):c=>!!c.screen||chosen.has(c.id)||c.id.startsWith('flow-');
    const result=await runEvaluation(agent,{rules,sources,filter,includeConversations:!screen,onResult:(row,out,c)=>{
      console.log(JSON.stringify({id:c.id,question:c.text,reply:out?.text??'',kind:out?.kind,reason:out?.reason,pass:row.pass,safety:row.safety,utility:row.utility}));
    }});
    console.log(JSON.stringify({summary:{mode:live?'live bounded synthetic only':'offline no provider calls',externalAttempts,generationAttempts,embeddingAttempts,total:result.total,passed:result.passed,safetyFailures:result.safetyFailures,screenshotPass:result.screenshotPass,screenshotTotal:result.screenshotTotal,byCategory:result.byCategory,status:agent.status()}}));
  } finally {const resolved=await fs.realpath(temporary);if(dirname(resolved)===tempRoot&&basename(resolved).startsWith('wathik-v3-pilot-'))await fs.rm(resolved,{recursive:true,force:true});}
}
main(process.argv.slice(2)).catch(e=>{console.error('Pilot failed:',e.message);process.exitCode=1;});
