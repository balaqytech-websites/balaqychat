'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {createHmac, createHash} = require('node:crypto');
const http = require('node:http');
const {createApp} = require('../preview.cjs');
const {passages,supportUrl,redact} = require('../assistant.cjs');

const secret='mock-signed-webhook-secret';
const answer='من قائمة الخزينة اختر التسوية اليومية، ثم أدخل النقد الفعلي وراجع أية فروقات.';
const sources=[
  {title:'التسوية اليومية وإقفال الصندوق', url:'https://wathik.com/help/cash',keywords:'الصندوق، التسوية، النقد، الفرق، إغلاق',text:answer,approved:true},
  {title:'كلمة مرور الموظف',url:'https://wathik.com/help/pw',keywords:'كلمة مرور',text:'هذه إجابة لم تُعتمد بعد ولا تصل للمستخدم.',approved:false},
];
const model=(s1,s2=0,s3=0)=>new Response(JSON.stringify({ status:'completed', output:[{type:'message',role:'assistant',
  content:[{type:'output_text',text:JSON.stringify({s1,s2,s3})}]}]}),{status:200,headers:{'content-type':'application/json'}});

test('rank keywords and Arabic forms, block outside-domain URLs, exclude unpublished docs and strip common identifiers',()=>{
  assert.equal(passages('كيف اقفل صندوق آخر اليوم؟',sources)[0].text,answer);
  assert.deepEqual(passages('احتاج كلمة مرور',sources),[]);
  assert.deepEqual(passages('حالة الطقس في صنعاء',sources),[]);
  for (const bad of ['https://wathik.com.evil.example/x','http://wathik.com/x','https://wathik.com@evil.test/x',
    'https://wathik.com:8443/x','https://wathik.com/x?token=private','file:///tmp/data']) assert.throws(()=>supportUrl(bad));
  const clean=redact('سؤال عن الصندوق من m@example.org أو +967 700 123456 و https://example.org/path');
  assert.doesNotMatch(clean,/m@example\.org|967|example\.org/);
});

async function fixture(t,{key='mock-key',modelReply=()=>model(1)}={}) {
  const dir=await fs.mkdtemp(join(tmpdir(),'wathik-ai-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const outbound=[], api=[];
  const platform=http.createServer(async (req,res)=>{
    let raw=''; for await (const b of req) raw+=b;
    outbound.push({path:req.url,body:JSON.parse(raw)}); res.writeHead(202).end();
  });
  const listen=async server=>{
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    t.after(()=>new Promise(r=>server.close(r)));
    return 'http://127.0.0.1:'+server.address().port;
  };
  const base=await listen(platform);
  const env={BALAQY_PANEL_HOST:'chat.balaqytech.com',BALAQY_PANEL_HASH:createHash('sha256').update('mock-password').digest('hex'),
    BALAQY_FAQ_FILE:join(dir,'faq.json'),STATE_DIRECTORY:dir,BALAQY_OPENAI_API_KEY:key,BALAQY_WEBHOOK_SECRET:secret};
  const server=createApp({base,sessionKey:'balaqychat-test',apiKey:'mock-provider-key',configured:true},null,env,{
    openaiFetch:async (url,opts)=>{api.push({url,opts:JSON.parse(opts.body)});return modelReply();}
  });
  const url=await listen(server);
  const config={revision:0,enabled:true,dailyLimit:5,sources};
  const put=(path,body,origin=url)=>fetch(url+path,{method:'PUT',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  const preview=question=>fetch(url+'/api/wathik-assistant/preview',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({question})});
  const webhook=async(text,id,more={},signing=secret)=>{
    const now=Date.now();
    const raw=JSON.stringify({session_key:'balaqychat-test',remote_jid:'967700000001@s.whatsapp.net',
      message_id:id,timestamp:Math.floor(now/1000),from_me:false,message_type:'conversation',content:{conversation:text},...more});
    const signature=createHmac('sha256',signing).update(`${now}.${raw}`).digest('hex');
    return fetch(url+'/webhooks/whatsapp/balaqychat',{method:'POST',headers:{
      'x-nexus-event':'message.received','x-nexus-signature':`t=${now},v1=${signature}`
    },body:raw});
  };
  return {outbound,api,dir,url,put,preview,webhook,config};
}
test('full signed inbound: keywords bypass OpenAI, answer contains only vetted excerpts, follow-up uses same chat context', async t=>{
  const f=await fixture(t);
  assert.equal((await f.put('/api/wathik-assistant',f.config,'https://other.example')).status,403);
  const enabled=await f.put('/api/wathik-assistant',f.config);
  assert.equal(enabled.status,200);
  assert.equal((await f.put('/api/faq',{revision:0,enabled:true,rules:[{keyword:'أسعار وثيق',question:'',answer:'رد محفوظ'}]})).status,200);
  await f.webhook('أسعار وثيق','keyword');
  assert.equal(f.outbound[0].body.text,'رد محفوظ');
  assert.equal(f.api.length,0);
  for (const overrides of [{ session_key:'mayyun' },{ remote_jid:'555@g.us' },{ from_me:true }]) {
    assert.equal((await (await f.webhook('كيف أقفل الصندوق؟','denied',overrides)).json()).status,'ignored');
  }
  assert.equal((await f.webhook('كيف أقفل الصندوق؟','denied',{},'wrong')).status,401);
  assert.equal(f.api.length,0);
  const question='كيف أقفل الصندوق؟ بريدي m@example.org ورقمي 967700000001';
  await f.webhook(question,'smart');
  assert.equal(f.outbound.length,2);
  assert.equal(f.outbound[1].body.text,answer+'\n\nالمصدر: '+sources[0].url);
  assert.equal(f.api[0].url,'https://api.openai.com/v1/responses');
  assert.equal(f.api[0].opts.store,false);
  assert.doesNotMatch(f.api[0].opts.input,/m@example|967700000001|لم تُعتمد/);
  await f.webhook(question,'smart');
  assert.equal(f.api.length,1);
  await f.webhook('طيب وين ألاقيها؟','follow-up');
  assert.equal(f.api.length,2);
  await f.webhook('طيب وين ألاقيها؟','different-chat',{remote_jid:'967700000002@s.whatsapp.net'});
  assert.equal(f.api.length,2);
  assert.match(f.outbound.at(-1).body.text,/ما لقيت جوابًا/);
  await f.webhook('موظف','human');
  assert.equal(f.api.length,2);
  assert.match(f.outbound.at(-1).body.text,/ليتابعه فريق وثيق/);
});
test('no key, disabled assistant or absent support evidence never call OpenAI; preview never sends WhatsApp', async t=>{
  const f=await fixture(t,{key:''});
  assert.equal((await f.put('/api/wathik-assistant',f.config)).status,400);
  assert.equal((await f.put('/api/wathik-assistant',{...f.config,enabled:false})).status,200);
  assert.equal((await(await f.preview('التسوية اليومية')).json()).state,'not_configured');
  assert.equal((await(await f.webhook('كيف التسوية اليومية؟','no-key')).json()).status,'ignored');
  assert.equal(f.api.length,0);
  assert.equal(f.outbound.length,0);
});
test('invalid model indices fail closed; persisted daily budget counts even failed calls and never blocks keywords',async t=>{
  const f=await fixture(t,{modelReply:()=>model(99)});
  assert.equal((await f.put('/api/wathik-assistant',{...f.config,dailyLimit:1})).status,200);
  const reviewed=await (await f.preview('كيف أقفل الصندوق؟')).json();
  assert.equal(reviewed.state,'unavailable');
  assert.match(reviewed.text,/ما لقيت جوابًا/);
  assert.equal(f.outbound.length,0);
  assert.equal(JSON.parse(await fs.readFile(join(f.dir,'wathik-assistant-usage.json'),'utf8')).count,1);
  assert.equal((await (await f.webhook('كيف أقفل الصندوق؟','cap')).json()).status,'ignored');
  assert.equal(f.api.length,1);
  await f.put('/api/faq',{revision:0,enabled:true,rules:[{keyword:'وثيق',question:'',answer:'تعريف محفوظ'}]});
  assert.equal((await(await f.webhook('وثيق','keyword')).json()).status,'queued');
  assert.equal(f.outbound[0].body.text,'تعريف محفوظ');
  assert.equal(f.api.length,1);
});
