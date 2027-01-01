import { get } from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dashboardServer, history, publicOffer } from '../src/dashboard.js';

const record={origin:'AJU',destination:'GRU',price:900,departure:'2026-12-01T10:00:00',checkedAt:'2026-11-27T10:00:00Z',carrier:'GOL',stops:0};
test('o painel carrega o cálculo compartilhado sem abrir a pasta de código', async t => {
 const server=dashboardServer({demonstration:true});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const module=await fetch(base+'/src/quota-forecast.js');
 assert.match(module.headers.get('content-type'),/javascript/);
 assert.match(await module.text(),/export function shortfallDay/);
 assert.notEqual((await fetch(base+'/src/cli.js')).status,200);
});
test('filtra campos privados e ignora linhas interrompidas do histórico',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'radar-history-'));
 try{const path=join(dir,'h.jsonl');const validUrl='https://www.google.com/travel/flights?hl=pt-br&gl=br&curr=BRL&tfs=CBwQAhoeEgoyMDI3LTA0LTA5agcIARIDQUpVcgcIARIDR1JVAA';await writeFile(path,JSON.stringify({...record,token:'segredo',searchUrl:'privado'})+'\n'+JSON.stringify({...record,searchUrl:validUrl})+'\n{"incompleto"\n');const h=await history(path);assert.equal(h.records.length,2);assert.equal(h.skipped,1);assert.equal(JSON.stringify(h).includes('segredo'),false);assert.equal(JSON.stringify(h).includes('privado'),false);assert.equal(h.records[0].searchUrl,undefined);assert.equal(h.records[1].searchUrl,validUrl);assert.equal(publicOffer({...record,price:-1}),null);}finally{await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('servidor serve demo, bloqueia arquivos privados e métodos de escrita',async()=>{
 const server=dashboardServer({demonstration:true});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const base=`http://127.0.0.1:${server.address().port}`;const health=await(await fetch(base+'/health')).json();assert.deepEqual(health,{ok:true});const r=await fetch(base+'/api/dashboard');const d=await r.json();assert.equal(d.mode,'demo');assert.equal(d.records.length,21);assert.equal(publicOffer({...record,adults:3}).adults,3);assert.equal(publicOffer(record).adults,1);assert.equal((await fetch(base+'/date-range-picker.js')).status,200);assert.equal((await fetch(base+'/bot-avatar.jpg')).status,200);assert.equal((await fetch(base+'/manifest.json')).status,200);assert.equal((await fetch(base+'/sw.js')).status,200);assert.equal((await fetch(base+'/icon-192.png')).status,200);assert.equal((await fetch(base+'/icon-512.png')).status,200);assert.equal((await fetch(base+'/price-insights.js')).status,200);assert.equal((await fetch(base+'/theme.js')).status,200);assert.equal((await fetch(base+'/.env')).status,404);assert.equal((await fetch(base+'/api/dashboard',{method:'POST'})).status,405);assert.equal(await new Promise((resolve,reject)=>{get(base,{headers:{Host:'example.com'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);}),403);assert.match(await (await fetch(base)).text(),/Radar/);}finally{await new Promise(resolve=>server.close(resolve));}
});

test('acesso LAN exige senha (Basic Auth), bloqueia hosts públicos e libera /health',async()=>{
 const req=(port,path,headers)=>new Promise((resolve,reject)=>{get(`http://127.0.0.1:${port}${path}`,{headers},res=>{res.resume();resolve({status:res.statusCode,wwwAuth:res.headers['www-authenticate']});}).on('error',reject);});
 const noPass=dashboardServer({allowLan:true,password:''});
 await new Promise(resolve=>noPass.listen(0,'127.0.0.1',resolve));
 try{
  const port=noPass.address().port;
  assert.equal((await req(port,'/',{Host:`192.168.0.10:${port}`})).status,403);
 }finally{await new Promise(resolve=>noPass.close(resolve));}

 const lan=dashboardServer({allowLan:true,username:'admin',password:'segredo123'});
 await new Promise(resolve=>lan.listen(0,'127.0.0.1',resolve));
 try{
  const port=lan.address().port;
  assert.equal((await req(port,'/health',{Host:`192.168.0.10:${port}`})).status,200);
  assert.equal((await req(port,'/',{Host:`example.com:${port}`})).status,403);
  const unauth=await req(port,'/',{Host:`192.168.0.10:${port}`});
  assert.equal(unauth.status,401);
  assert.match(unauth.wwwAuth,/Basic realm=/);
  const wrong=await req(port,'/',{Host:`192.168.0.10:${port}`,Authorization:'Basic '+Buffer.from('admin:errada').toString('base64')});
  assert.equal(wrong.status,401);
  const ok=await req(port,'/',{Host:`192.168.0.10:${port}`,Authorization:'Basic '+Buffer.from('admin:segredo123').toString('base64')});
  assert.equal(ok.status,200);
  const ts=await req(port,'/',{Host:`radar.tail1234.ts.net:${port}`,Authorization:'Basic '+Buffer.from('admin:segredo123').toString('base64')});
  assert.equal(ts.status,200);
 }finally{await new Promise(resolve=>lan.close(resolve));}

 const { signTelegramLink } = await import('../src/telegram-links.js');
 const tgServer=dashboardServer({botToken:'123456:segredo-bot'});
 await new Promise(resolve=>tgServer.listen(0,'127.0.0.1',resolve));
 try{
  const base=`http://127.0.0.1:${tgServer.address().port}`;
  const validToken=signTelegramLink('123456:segredo-bot',{chatId:'8936308502',name:'Soanny'});
  const good=await fetch(`${base}/api/telegram/session?tg=${encodeURIComponent(validToken)}`);
  assert.equal(good.status,200);
  assert.deepEqual(await good.json(),{ok:true,chatId:'8936308502',name:'Soanny'});
  const bad=await fetch(`${base}/api/telegram/session?tg=adulterado`);
  assert.equal(bad.status,400);
 }finally{await new Promise(resolve=>tgServer.close(resolve));}

 const tsOnly=dashboardServer({allowTailscaleNoAuth:true,password:''});
 await new Promise(resolve=>tsOnly.listen(0,'127.0.0.1',resolve));
 try{
  const port=tsOnly.address().port;
  assert.equal((await req(port,'/',{Host:`100.125.33.64:${port}`})).status,200);
  assert.equal((await req(port,'/',{Host:`radar.tail1234.ts.net:${port}`})).status,200);
  assert.equal((await req(port,'/',{Host:`192.168.0.10:${port}`})).status,403);
  assert.equal((await req(port,'/',{Host:`example.com:${port}`})).status,403);
 }finally{await new Promise(resolve=>tsOnly.close(resolve));}

 const pub=dashboardServer({readOnly:true,publicUrl:'https://radar-passagens.tail050eea.ts.net/'});
 await new Promise(resolve=>pub.listen(0,'127.0.0.1',resolve));
 try{
  const port=pub.address().port;
  assert.equal((await req(port,'/',{Host:`radar.tail1234.ts.net`})).status,200);
  const htmlRes=await fetch(`http://127.0.0.1:${port}/`);
  const html=await htmlRes.text();
  assert.match(html,/property="og:image" content="https:\/\/radar-passagens\.tail050eea\.ts\.net\/og-image\.jpg"/);
  assert.match(html,/property="og:description" content="[^"]+Telegram[^"]+"/);
  assert.match(html,/name="twitter:card" content="summary_large_image"/);
  const ogHead=await fetch(`http://127.0.0.1:${port}/og-image.jpg`,{method:'HEAD'});
  assert.equal(ogHead.status,200);
  assert.equal(ogHead.headers.get('content-type'),'image/jpeg');
  assert.match(ogHead.headers.get('cache-control')??'',/public/);
  const fav=await fetch(`http://127.0.0.1:${port}/favicon.ico`,{method:'HEAD'});
  assert.equal(fav.status,200);
  assert.equal(fav.headers.get('content-type'),'image/png');
  const ctrl=await (await fetch(`http://127.0.0.1:${port}/api/control`)).json();
  assert.deepEqual(ctrl,{disabled:true,readOnly:true});
  for(const path of ['/api/config','/api/search','/api/monitor/start','/api/monitor/stop','/api/usage/reset','/api/history/clear','/api/telegram/test']){
   assert.equal((await fetch(`http://127.0.0.1:${port}${path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  }
 }finally{await new Promise(resolve=>pub.close(resolve));}
});
