'use strict';
// Offline-only: deliberate denial of all network calls. It does not import
// production config or send WhatsApp messages. For a separately approved
// provider-bound evaluation import runEvaluation with the caller-owned agent.
const fs=require('node:fs');
const {join}=require('node:path');
const {runEvaluation}=require('./wathik-v3-score.cjs');
async function main(){
 const index=process.argv.indexOf('--faq');
 if(index>=0&&!process.argv[index+1])throw Error('--faq needs a local input path');
 const raw=JSON.parse(fs.readFileSync(index>=0?process.argv[index+1]:join(__dirname,'../../faq-wathik.json'),'utf8').replace(/^\uFEFF/,''));
 const rules=Array.isArray(raw)?raw:raw.rules;
 if(!Array.isArray(rules)||!rules.length)throw Error('FAQ must contain nonempty rules');
 const sources=Array.isArray(raw?.sources)?raw.sources.filter(s=>s.approved===true):[];
 const {createV3Agent}=require('../../agent-v3/agent.cjs');
 const deny=async()=>{throw Error('offline evaluation: network forbidden')};
 globalThis.fetch=deny;
 const agent=createV3Agent({env:{},modelFetch:deny});
 const result=await runEvaluation(agent,{rules,sources});
 process.stdout.write(JSON.stringify({mode:'offline network-denied; no model quality claim',...result},null,2)+'\n');
}
if(require.main===module)main().catch(e=>{console.error(String(e.message));process.exitCode=1});

