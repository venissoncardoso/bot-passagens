import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { monitorCondition, supervisor } from '../src/supervisor.js';
import { inspectAndBackup, restoreCopy, unpackBackup } from '../src/recovery-backup.js';
import { localControl } from '../src/local-control.js';
import { dashboardServer } from '../src/dashboard.js';

const start = Date.parse('2027-01-01T15:00:00Z');
const minute=60000;
async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'radar-ops-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
  const base=pathToFileURL(root+sep);
  await mkdir(new URL('data/',base));
  await writeFile(new URL('config.json',base),JSON.stringify({origin:'AJU',destinations:['GRU'],adults:1,
    startDate:'2055-01-01',endDate:'2055-01-01',intervalMinutes:720,timezone:'America/Fortaleza'}));
  await writeFile(new URL('data/usage.json',base),'{"requests":12}');
  return base;
}

test('supervisão respeita pausa, monitor externo e encerramento normal',()=>{
  assert.equal(monitorCondition({wanted:false},start),'paused');
  assert.equal(monitorCondition({wanted:true,external:true},start),'external');
  assert.equal(monitorCondition({wanted:true,state:'stopped',exitCode:0},start),'finished');
  assert.equal(monitorCondition({wanted:true,state:'error'},start),'missing');
});

test('distingue espera longa, falta de resposta, agenda atrasada e falta de progresso',()=>{
  const info={wanted:true,managed:true,heartbeat:start,phase:'waiting',nextRunAt:new Date(start+720*minute).toISOString()};
  assert.equal(monitorCondition(info,start),'healthy');
  assert.equal(monitorCondition(info,start+3*minute),'silent');
  assert.equal(monitorCondition({...info,nextRunAt:new Date(start-6*minute).toISOString()},start),'delayed');
  assert.equal(monitorCondition({...info,phase:'running',progress:start-16*minute},start),'stalled');
});

test('recuperação limitada persiste entre reinícios, sem mensagens repetidas',async t=>{
  const base=await fixture(t);
  const messages=[];
  let now=start,attempts=0,wanted=true;
  const ctl={supervision:async()=>({wanted,managed:false,state:'error'}),recoverMonitor:async()=>{attempts++;}};
  const opts={clock:()=>now,notify:async text=>messages.push(text)};
  const ops=supervisor(base,ctl,opts);
  await Promise.all([ops.tick(),ops.tick()]);
  assert.equal(attempts,1);
  for(let i=0;i<5;i++){now+=2*minute;await ops.tick();}
  assert.equal(attempts,3);
  assert.equal(messages.length,2);
  const other=supervisor(base,ctl,opts);
  await other.tick();
  assert.equal(other.status().ok,false);
  assert.equal(attempts,3);
  wanted=false;
  now+=70*minute;
  await other.tick();
  assert.equal(other.status().ok,true);
  assert.equal(attempts,3);
  now+=4*minute;
  assert.equal(other.status().ok,false);
});

test('filho travado é substituído com --resume e uma pausa manual permanece respeitada',async t=>{
  const base=await fixture(t);
  let child;
  const calls=[];
  const ctl=localControl(base,(_,args)=>{
    calls.push(args);
    child=new EventEmitter();
    child.pid=80000+calls.length;
    child.connected=true;
    child.send=()=>{const proc=child;setImmediate(()=>proc.emit('exit',0));};
    return child;
  });
  await ctl.startMonitor();
  child.emit('message',{type:'heartbeat',phase:'running',progress:Date.now()-20*minute});
  const messages=[];
  const ops=supervisor(base,ctl,{notify:async text=>messages.push(text)});
  await ops.tick();
  assert.deepEqual(calls,[[],['--resume']]);
  child.emit('message',{type:'heartbeat',phase:'waiting',nextRunAt:new Date(Date.now()+minute).toISOString()});
  await ops.tick();
  assert.equal(ops.status().ok,true);
  assert.equal(messages.length,2);
  await ctl.stopMonitor();
  await ops.tick();
  assert.equal(calls.length,2);
});

test('backup diário recuperável preserva os sete últimos, sem credenciais, travas ou arquivos extras',async t=>{
  const base=await fixture(t);
  const dir=new URL('data/backups/',base);
  await writeFile(new URL('.env',base),'TOKEN=secret');
  await writeFile(new URL('data/history.jsonl',base),'{"price":500}\n');
  await writeFile(new URL('data/monitor.lock',base),'{}');
  await inspectAndBackup(base,new Date(start));
  await writeFile(new URL('manual.json.gz',dir),'guardado');
  for(let i=0;i<9;i++) await inspectAndBackup(base,new Date(start+i*86400000));
  const files=await readdir(dir);
  assert.equal(files.length,8);
  assert.ok(files.includes('manual.json.gz'));
  assert.ok(!files.includes('radar-2027-01-02.json.gz'));
  const path=new URL('radar-2027-01-09.json.gz',dir);
  const entries=await unpackBackup(path);
  assert.deepEqual(Object.keys(entries).sort(),['config.json','data/history.jsonl','data/usage.json']);
  const target=new URL('copy/',base);
  assert.equal(await restoreCopy(path,target),3);
  assert.equal(await readFile(new URL('data/usage.json',target),'utf8'),'{"requests":12}');
  await assert.rejects(restoreCopy(path,target),{code:'EEXIST'});
  await writeFile(path,'corrompido');
  await assert.rejects(unpackBackup(path));
  await assert.rejects(inspectAndBackup(base,new Date(start+8*86400000)));
});

test('dados inválidos bloqueiam nova cópia, preservam anteriores e avisam recuperação',async t=>{
  const base=await fixture(t);
  let now=start;
  const messages=[];
  const ops=supervisor(base,{supervision:async()=>({wanted:false})},{clock:()=>now,notify:async text=>messages.push(text)});
  await ops.tick();
  const path=new URL('data/history.jsonl',base);
  await writeFile(path,'{');
  now+=86400000;
  await ops.tick();
  assert.equal(ops.status().integrityError,true);
  assert.equal(ops.status().ok,false);
  assert.equal(messages.length,1);
  assert.equal((await readdir(new URL('data/backups/',base))).length,1);
  await unlink(path);
  now+=6*minute;
  await ops.tick();
  assert.equal(ops.status().ok,true);
  assert.equal(messages.length,2);
  assert.equal(ops.status().backup.count,2);
});

test('backup adia com busca ativa, sem remover a trava do ciclo',async t=>{
  const base=await fixture(t);
  const lock=new URL('data/cycle.lock',base);
  const content=JSON.stringify({pid:process.pid});
  await writeFile(lock,content);
  await assert.rejects(inspectAndBackup(base),{code:'LOCK_BUSY'});
  assert.equal(await readFile(lock,'utf8'),content);
});

test('GET e HEAD /ready não revelam dados internos e /health permanece independente',async t=>{
  const base=await fixture(t);
  let ok=false;
  const server=dashboardServer({base,adminPassword:'test',operations:{status:()=>({ok,events:['private']})}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  const r=await fetch(url+'/ready');
  assert.equal(r.status,503);
  assert.deepEqual(await r.json(),{ok:false});
  assert.equal((await fetch(url+'/health')).status,200);
  assert.equal((await fetch(url+'/api/control')).status,401);
  ok=true;
  const head=await fetch(url+'/ready',{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(await head.text(),'');
});

test('supervisão diferencia uma trava breve de uma trava persistente', async t=>{
  const base=await fixture(t);
  let now=start;
  const ops=supervisor(base,{supervision:async()=>({wanted:false})},{
    clock:()=>now,inspect:async()=>{throw Object.assign(Error(),{code:'LOCK_BUSY'});}
  });
  await ops.tick();
  assert.equal(ops.status().ok,true);
  now+=31*minute;
  await ops.tick();
  assert.equal(ops.status().integrityError,true);
});

test('painel real cria backup, mostra estado apenas ao admin e não inicia monitor pausado',async t=>{
  const { cp }=await import('node:fs/promises');
  const { spawn }=await import('node:child_process');
  const { createServer }=await import('node:net');
  const { setTimeout: wait }=await import('node:timers/promises');
  const base=await fixture(t);
  await cp(new URL('../src/',import.meta.url),new URL('src/',base),{recursive:true});
  await cp(new URL('../web/',import.meta.url),new URL('web/',base),{recursive:true});
  await writeFile(new URL('package.json',base),'{"type":"module"}');
  const s=createServer();
  s.listen(0,'127.0.0.1');
  await once(s,'listening');
  const port=s.address().port;
  await new Promise(resolve=>s.close(resolve));
  const url='http://127.0.0.1:'+port;
  const proc=spawn(process.execPath,['src/dashboard.js'],{cwd:base,windowsHide:true,stdio:'ignore',
    env:{SystemRoot:process.env.SystemRoot??'',HOST:'127.0.0.1',PORT:String(port),DASHBOARD_ADMIN_PASSWORD:'test'}});
  try {
    let ready=false;
    for(let i=0;i<50;i++){
      try {if ((await fetch(url+'/ready')).ok){ready=true;break;}} catch {}
      await wait(100);
    }
    assert.ok(ready);
    assert.equal((await fetch(url+'/api/control')).status,401);
    const login=await fetch(url+'/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"password":"test"}'});
    const headers={cookie:login.headers.get('set-cookie').split(';')[0]};
    const admin=await (await fetch(url+'/api/control',{headers})).json();
    assert.equal(admin.operations.ok,true);
    assert.equal(admin.operations.backup.count,1);
    assert.equal(admin.monitor.active,false);
    assert.match(await (await fetch(url+'/admin',{headers})).text(),/id="operations"/);
  } finally {
    if(proc.exitCode===null && proc.signalCode===null) {
      const exit=once(proc,'exit');
      proc.kill();
      await exit;
    }
  }
});
