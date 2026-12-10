'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {join}=require('node:path');
const os=require('node:os');
const {createServer}=require('node:http');
const {createHmac}=require('node:crypto');
const {createApp}=require('../preview.cjs');
const {createSessionControl}=require('../whatsapp-session.cjs');

const old='balaqychat-test-official-current';
const secret='fake-switch-secret-1234';

async function dir(t){
  const home=await fs.mkdtemp(join(os.tmpdir(),'balaqy-switch-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  return home;
}
async function listen(t,server){
  const addr=await new Promise(r=>server.listen(0,'127.0.0.1',()=>r('http://127.0.0.1:'+server.address().port)));
  t.after(()=>new Promise(r=>server.close(r)));
  return addr;
}

test('disabling and switching scopes the request to this app, preserves replies, and routes only the new QR and messages',async t=>{
  const active=new Map([[old,'connected'],['mayyun','connected']]);
  const gone=new Set(), calls=[], sent=[];
  const provider=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const raw=Buffer.concat(chunks).toString();const input=raw?JSON.parse(raw):null;
    const path=req.url; calls.push([req.method,path]);
    const send=(n,b)=>{res.writeHead(n,{'Content-Type':'application/json'});res.end(JSON.stringify(b));};
    const m=path.match(/^\/api\/v1\/sessions\/([a-zA-Z0-9_-]+)(\/(?:status|qr))?$/);
    if(req.method==='GET'&&m?.[2]==='/status')return active.has(m[1])?send(200,{status:active.get(m[1])}):send(404,{});
    if(req.method==='GET'&&m?.[2]==='/qr'&&active.has(m[1])){
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.end('event: qr\ndata: {"qr":"test-fixture"}\n\n');
      return;
    }
    if(req.method==='DELETE'&&m&&!m[2]){
      assert.equal(m[1],old);active.delete(old);gone.add(old);return send(200,{success:true});
    }
    if(req.method==='POST'&&path==='/api/v1/sessions/'){
      assert.ok(input.session_key.startsWith('balaqychat-test-swap-'));
      assert.ok(!gone.has(input.session_key)&&!active.has(input.session_key));
      active.set(input.session_key,'pending');return send(201,{status:'pending'});
    }
    if(req.method==='POST'&&path==='/api/v1/messages/text'){
      sent.push(input);return send(202,{});
    }
    return send(404,{});
  });
  const base=await listen(t,provider);
  const home=await dir(t), config={configured:true,base,apiKey:'fake-provider-key',sessionKey:old};
  const env={STATE_DIRECTORY:home,BALAQY_WEBHOOK_SECRET:secret};
  const app=await listen(t,createApp(config,null,env));
  const get=path=>fetch(app+path).then(async r=>({code:r.status,body:await r.json()}));
  const callApi=(path,body,origin=app)=>fetch(app+path,{
    method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)
  }).then(async r=>({code:r.status,body:await r.json()}));
  const faq=await fetch(app+'/api/faq',{method:'PUT',headers:{Origin:app,'Content-Type':'application/json'},
    body:JSON.stringify({revision:0,enabled:true,localOnly:true,rules:[{keyword:'وثيق',question:'',answer:'الرد الموجود'}]})});
  assert.equal(faq.status,200);const orig=await faq.json();
  const status=(await get('/api/whatsapp/status')).body;
  assert.equal(status.state,'connected');assert.equal(status.canDisconnect,true);
  const confirm={revision:status.sessionRevision,confirm:'disconnect-current'};
  assert.equal((await callApi('/api/whatsapp/disconnect',confirm,'https://other.invalid')).code,403);
  assert.equal((await callApi('/api/whatsapp/disconnect',{...confirm,session_key:'mayyun'})).code,400);
  assert.equal((await callApi('/api/whatsapp/disconnect',{...confirm,revision:33})).code,409);
  assert.equal(calls.filter(([m])=>m==='DELETE').length,0);
  assert.equal((await callApi('/api/whatsapp/disconnect',confirm)).body.state,'unlinked');
  assert.equal((await callApi('/api/whatsapp/disconnect',confirm)).code,409);
  assert.equal((await get('/api/whatsapp/status')).body.state,'no_session');
  assert.deepEqual((await get('/api/faq')).body,orig);
  assert.equal(active.get('mayyun'),'connected');
  assert.equal(calls.filter(([m])=>m==='DELETE').length,1);
  assert.equal((await callApi('/api/whatsapp/connect',{})).body.state,'pending');
  const current=[...active.keys()].find(k=>k!=='mayyun');
  assert.match(current,/^balaqychat-test-swap-/);
  const qr=await fetch(app+'/api/whatsapp/qr');assert.match(await qr.text(),/test-fixture/);
  assert.ok(calls.some(([m,p])=>m==='GET'&&p==='/api/v1/sessions/'+current+'/qr'));
  active.set(current,'connected');
  const restarted=await listen(t,createApp(config,null,env));
  assert.equal((await (await fetch(restarted+'/api/whatsapp/status')).json()).state,'connected');
  const webhook=async (key,id)=>{
    const t=Date.now(),data=JSON.stringify({session_key:key,from_me:false,remote_jid:'967700000001@s.whatsapp.net',
      message_id:id,timestamp:Math.floor(t/1000),message_type:'conversation',content:{conversation:'وثيق'}});
    return (await fetch(restarted+'/webhooks/whatsapp/balaqychat',{method:'POST',
      headers:{'X-Nexus-Event':'message.received','X-Nexus-Signature':'t='+t+',v1='+createHmac('sha256',secret).update(t+'.'+data).digest('hex')},
      body:data})).json();
  };
  assert.equal((await webhook(old,'old')).status,'ignored');
  assert.equal((await webhook('mayyun','unrelated')).status,'ignored');
  assert.equal((await webhook(current,'new')).status,'queued');
  assert.equal(sent.length,1);assert.equal(sent[0].session_key,current);
  assert.equal(sent[0].text,'الرد الموجود');
});

test('restart resumes only the persisted pending intent and denied scope leaves the old route intact',async t=>{
  const home=await dir(t), cfg={configured:true,sessionKey:old};
  let work='scope', removals=0, exists=true;
  const make=()=>createSessionControl(cfg,{env:{STATE_DIRECTORY:home},inspect:async()=>({state:exists?'connected':'no_session'}),remove:async c=>{
    assert.equal(c.sessionKey,old);removals++;
    if(work==='scope') throw Object.assign(Error(),{kind:'scope'});
    if(work==='network'){exists=false;throw Object.assign(Error(),{kind:'network'});}
    throw Object.assign(Error(),{kind:'not_found'});
  }});
  let state=make();
  let first=await state.unlink(0);
  assert.equal(first.reason,'scope');assert.equal(await state.current(),old);
  work='network';
  const pending=await state.unlink(first.sessionRevision);
  assert.equal(pending.state,'unlink_pending');
  assert.equal(await state.current(),null);
  state=make();assert.equal(await state.current(),null);
  await assert.rejects(state.unlink(first.sessionRevision),/session_changed/);
  work='missing';
  const out=await state.unlink(pending.sessionRevision);
  assert.equal(out.state,'unlinked');
  assert.match(await state.current(),/^balaqychat-test-swap-/);assert.equal(removals,3);
  const blocked=createSessionControl({...cfg,sessionKey:'mayyun'},{env:{STATE_DIRECTORY:home}});
  await assert.rejects(blocked.unlink(0),/relink_unavailable/);
});
