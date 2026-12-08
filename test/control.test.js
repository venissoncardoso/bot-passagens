import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { localControl } from '../src/local-control.js';
import { dashboardServer } from '../src/dashboard.js';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(),'radar-control-'));
  const day = new Date(Date.now()+86400000).toISOString().slice(0,10);
  const config = {origin:'AJU',destinations:['GRU'],startDate:day,endDate:day,timezone:'America/Fortaleza',adults:1,maxPrice:null,intervalMinutes:720,maxDetailsPerCycle:3,requestBudget:240};
  await writeFile(join(dir,'config.json'),JSON.stringify(config));
  return {dir,config,base:pathToFileURL(dir+'/')};
}
test('salva configuração validada sem campos extras e bloqueia monitor ativo',async()=>{
 const f=await fixture();
 try {const c=localControl(f.base);await c.save({...f.config,origin:'SSA',secret:'não salvar'});const saved=JSON.parse(await readFile(join(f.dir,'config.json')));assert.equal(saved.origin,'SSA');assert.equal(saved.secret,undefined);
 await assert.rejects(c.save({...f.config,destinations:['GRU','GRU']}));
 await writeFile(join(f.dir,'data/monitor.lock'),JSON.stringify({pid:process.pid}));
 await assert.rejects(c.save(f.config),/monitor ativo/);
 }finally{await rm(f.dir,{recursive:true,force:true});}
});
test('busca manual impede duplicação e respeita orçamento sem rede',async()=>{
 const f=await fixture();let launched=0;const child=new EventEmitter();
 try{const c=localControl(f.base,()=>{launched++;return child;});await c.search();assert.equal(launched,1);await assert.rejects(c.search(),/andamento/);child.emit('exit',1);assert.equal((await c.get()).job.state,'error');await writeFile(join(f.dir,'data/usage.json'),'{"requests":240}');await assert.rejects(c.search(),/esgotado/);assert.equal(launched,1);}
 finally{await rm(f.dir,{recursive:true,force:true});}
});
test('API exige origem e token local e modo demo não permite mutações',async()=>{
 const f=await fixture();let saves=0;
 const server=dashboardServer({base:f.base,controller:{get:async()=>({config:f.config}),save:async()=>{saves++;return {ok:true};}}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const base=`http://127.0.0.1:${server.address().port}`;const control=await(await fetch(base+'/api/control')).json();
 const headers={'Content-Type':'application/json','Origin':base};
 assert.equal((await fetch(base+'/api/config',{method:'POST',headers,body:'{}'})).status,403);
 assert.equal((await fetch(base+'/api/config',{method:'POST',headers:{...headers,'X-Local-Token':control.token},body:'{}'})).status,200);assert.equal(saves,1);
 assert.equal((await fetch(base+'/api/config',{method:'POST',headers:{...headers,Origin:'https://example.com','X-Local-Token':control.token},body:'{}'})).status,403);
 }finally{await new Promise(resolve=>server.close(resolve));await rm(f.dir,{recursive:true,force:true});}
 const demo=dashboardServer({demonstration:true});await new Promise(resolve=>demo.listen(0,'127.0.0.1',resolve));
 try{assert.equal((await fetch(`http://127.0.0.1:${demo.address().port}/api/search`,{method:'POST'})).status,403);}finally{await new Promise(resolve=>demo.close(resolve));}
});
