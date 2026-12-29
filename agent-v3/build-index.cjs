'use strict';
const fs=require('node:fs/promises');
const {resolve}=require('node:path');
const {buildIndex}=require('./retrieval.cjs');
async function read(path){
 if(!path)return {rules:[],sources:[]};
 const absolute=resolve(path),stat=await fs.stat(absolute);
 if(!stat.isFile()||stat.size>3*1024*1024)throw Error('invalid_input_file');
 const value=JSON.parse(await fs.readFile(absolute,'utf8'));
 if(Array.isArray(value)){
   if(value.some(x=>x?.keyword!==undefined))return {rules:value,sources:[]};
   return {rules:[],sources:value};
 }
 if(value&&typeof value==='object')return {rules:Array.isArray(value.rules)?value.rules:[],sources:Array.isArray(value.sources)?value.sources:Array.isArray(value.documents)?value.documents:[]};
 throw Error('invalid_input_file');
}
async function main(args){
 const opts={};let build=false;
 for(let i=0;i<args.length;i++){
  if(args[i]==='--build'){build=true;continue;}
  if(!['--corpus','--approved','--output'].includes(args[i])||!args[i+1]||args[i+1].startsWith('--'))throw Error('invalid_arguments');
  opts[args[i]]=args[++i];
 }
 if(!opts['--corpus'])throw Error('missing_corpus');
 const corpus=await read(opts['--corpus']),approved=await read(opts['--approved']);
 const summaries=await buildIndex({rules:[...corpus.rules,...approved.rules],sources:[...corpus.sources,...approved.sources],...(opts['--output']?{output:resolve(opts['--output'])}:{}),build});
 process.stdout.write(JSON.stringify(summaries)+'\n');
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{process.stderr.write('Embedding index not generated. Check input, configuration, quotas, and provider availability.\n');process.exitCode=1;});
