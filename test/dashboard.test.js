import { get } from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dashboardServer, history, publicOffer } from '../src/dashboard.js';

const record={origin:'AJU',destination:'GRU',price:900,departure:'2026-12-01T10:00:00',checkedAt:'2026-11-27T10:00:00Z',carrier:'GOL',stops:0};
test('filtra campos privados e ignora linhas interrompidas do histórico',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'radar-history-'));
 try{const path=join(dir,'h.jsonl');await writeFile(path,JSON.stringify({...record,token:'segredo',searchUrl:'privado'})+'\n{"incompleto"\n');const h=await history(path);assert.equal(h.records.length,1);assert.equal(h.skipped,1);assert.equal(JSON.stringify(h).includes('segredo'),false);assert.equal(publicOffer({...record,price:-1}),null);}finally{await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('servidor serve demo, bloqueia arquivos privados e métodos de escrita',async()=>{
 const server=dashboardServer({demonstration:true});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const base=`http://127.0.0.1:${server.address().port}`;const health=await(await fetch(base+'/health')).json();assert.deepEqual(health,{ok:true});const r=await fetch(base+'/api/dashboard');const d=await r.json();assert.equal(d.mode,'demo');assert.equal(d.records.length,21);assert.equal(publicOffer({...record,adults:3}).adults,3);assert.equal(publicOffer(record).adults,1);assert.equal((await fetch(base+'/.env')).status,404);assert.equal((await fetch(base+'/api/dashboard',{method:'POST'})).status,405);assert.equal(await new Promise((resolve,reject)=>{get(base,{headers:{Host:'example.com'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);}),403);assert.match(await (await fetch(base)).text(),/Radar/);}finally{await new Promise(resolve=>server.close(resolve));}
});
