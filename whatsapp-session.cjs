'use strict';
const fs=require('node:fs/promises');
const {join,dirname}=require('node:path');
const {randomUUID}=require('node:crypto');

const strictKey = k => typeof k==='string' && k.length<=64 && /^balaqychat-test(?:[-_][a-zA-Z0-9_-]+)?$/.test(k);
const error = (reason,status=409) => Object.assign(new Error(reason),{reason,status});
function createSessionControl(cfg,{env=process.env,inspect,remove}={}) {
  const file=env.STATE_DIRECTORY ? join(env.STATE_DIRECTORY,'whatsapp-session-v1.json') : null;
  let cache, loading, working=false;
  async function get() {
    if(cache) return cache;
    if(!loading) loading=(async()=>{
      const initial={version:0,key:cfg.sessionKey};
      if(!file || !strictKey(cfg.sessionKey))return initial;
      let s;
      try{s=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return initial;throw error('session_storage',503);}
      if(s.root!==cfg.sessionKey || !strictKey(s.key) || !Number.isSafeInteger(s.version) || s.version<1 ||
        (s.next!==undefined && (!strictKey(s.next)||s.key===s.next)))throw error('session_storage',503);
      return s;
    })().then(s=>(cache=s)).finally(()=>{loading=null;});
    return loading;
  }
  async function save(s) {
    if(!file)throw error('relink_unavailable');
    const tmp=file+'.'+randomUUID();
    try {
      await fs.mkdir(dirname(file),{recursive:true,mode:0o700});
      await fs.writeFile(tmp,JSON.stringify({...s,root:cfg.sessionKey}),{flag:'wx',mode:0o600,flush:true});
      await fs.rename(tmp,file);
    } catch {throw error('session_storage',503);}
    finally {await fs.rm(tmp,{force:true}).catch(()=>{});}
    cache=s;
    return s;
  }
  const enabled=()=>!!file && cfg.configured && strictKey(cfg.sessionKey);
  function workingConfig(s) {return {...cfg,sessionKey:s.key};}
  function info(s) {return {sessionRevision:s.version,canDisconnect:enabled()};}
  async function current() {
    const s=await get();
    return s.next?null:s.key;
  }
  async function exclusive(fn) {
    if(working)throw error('session_busy');
    working=true;
    try{return await fn();}finally{working=false;}
  }
  async function unlink(expected) {
    return exclusive(async()=>{
      if(!enabled())throw error('relink_unavailable');
      let s=await get();
      if(expected!==s.version)throw error('session_changed');
      const first=!s.next;
      if(first) {
        const before=await inspect(workingConfig(s));
        if(before.state==='no_session') {
          // A key known to be absent needs no provider DELETE; use a fresh key for pairing.
          const out=await save({version:s.version+1,key:'balaqychat-test-swap-'+randomUUID().replace(/-/g,'')});
          return {state:'unlinked',...info(out)};
        }
        if(!['connected','connecting','pending','disconnected','banned'].includes(before.state))
          throw error(before.reason||'upstream',502);
        s=await save({version:s.version+1,key:s.key,next:'balaqychat-test-swap-'+randomUUID().replace(/-/g,'')});
      }
      try {
        await remove(workingConfig(s));
      } catch(e) {
        // A 404 is acceptable after a persisted, previously verified deletion intent.
        if(e.kind==='not_found' && !first) {
          const check=await inspect(workingConfig(s));
          if(check.state!=='no_session')return {state:'unlink_pending',reason:check.reason||'upstream',...info(s)};
        } else if (['auth','scope','rejected'].includes(e.kind) && first) {
          const old=await save({version:s.version+1,key:s.key});
          return {state:'error',reason:e.kind,...info(old)};
        } else return {state:'unlink_pending',reason:e.kind||'upstream',...info(s)};
      }
      const updated=await save({version:s.version+1,key:s.next});
      return {state:'unlinked',...info(updated)};
    });
  }
  return {get,current,workingConfig,info,exclusive,unlink,enabled};
}
module.exports={createSessionControl};
