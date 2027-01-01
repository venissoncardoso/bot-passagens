import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm, readdir, rename as fsRename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { localControl, missingCredentials } from '../src/local-control.js';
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
 await assert.rejects(readFile(join(f.dir,'config.tmp')),{code:'ENOENT'});
 await assert.rejects(readFile(join(f.dir,'data','config.tmp')),{code:'ENOENT'});
 await assert.rejects(c.save({...f.config,destinations:['GRU','GRU']}));
 await writeFile(join(f.dir,'data/monitor.lock'),JSON.stringify({pid:process.pid}));
 await assert.rejects(c.save(f.config),/monitor ativo/);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('backup restaura cotas de todos os provedores e mantém contadores ausentes em backups v1',async()=>{
 const f=await fixture();
 try{
  const config={...f.config,flightProvider:'auto',economyEnabled:true,searchApiBudget:100};
  await writeFile(join(f.dir,'config.json'),JSON.stringify(config));
  await mkdir(join(f.dir,'data'),{recursive:true});
  const c=localControl(f.base);
  const backup=await c.exportBackup();
  assert.equal(backup.version,2);
  assert.deepEqual(Object.keys(backup.usageByProvider).sort(),['flightpowers','searchapi','serpapi']);

  backup.usageByProvider={
   serpapi:{requests:11,account:{used:18,limit:120}},
   flightpowers:{requests:2,remaining:40},
   searchapi:{requests:7}
  };
  const restored=await c.restoreBackup(backup);
  assert.deepEqual(restored.restoredUsageProviders.sort(),['flightpowers','searchapi','serpapi']);
  assert.equal(JSON.parse(await readFile(join(f.dir,'data/usage.json'),'utf8')).requests,11);
  assert.equal(JSON.parse(await readFile(join(f.dir,'data/usage-flightpowers.json'),'utf8')).remaining,40);
  assert.equal(JSON.parse(await readFile(join(f.dir,'data/usage-searchapi.json'),'utf8')).requests,7);

  const legacyRestore=await c.restoreBackup({version:1,config,usage:{requests:5},history:[]});
  assert.deepEqual(legacyRestore.restoredUsageProviders,['serpapi']);
  assert.deepEqual(legacyRestore.preservedUsageProviders,['flightpowers','searchapi']);
  assert.equal(JSON.parse(await readFile(join(f.dir,'data/usage.json'),'utf8')).requests,5);
  assert.equal(JSON.parse(await readFile(join(f.dir,'data/usage-flightpowers.json'),'utf8')).requests,2);
  assert.equal(JSON.parse(await readFile(join(f.dir,'data/usage-searchapi.json'),'utf8')).requests,7);

  const invalid={...backup,usageByProvider:{...backup.usageByProvider,searchapi:{requests:-1}}};
  await assert.rejects(c.restoreBackup(invalid),/Contador de uso inválido para searchapi/);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('falha no meio da restauração reverte todos os arquivos já substituídos',async()=>{
 const f=await fixture();
 try{
  await mkdir(join(f.dir,'data'),{recursive:true});
  await writeFile(join(f.dir,'data/history.jsonl'),'histórico anterior\n');
  await writeFile(join(f.dir,'data/usage.json'),'{"requests":10}');
  await writeFile(join(f.dir,'data/usage-flightpowers.json'),'{"requests":20}');
  await writeFile(join(f.dir,'data/usage-searchapi.json'),'{"requests":30}');
  let renames=0;
  const c=localControl(f.base,undefined,undefined,{renameFile:async(source,target)=>{
   renames++;
   if(renames===3){const error=new Error('falha de gravação injetada');error.code='EIO';throw error;}
   await fsRename(source,target);
  }});
  const backup={
   version:2,
   config:{...f.config,origin:'SSA',origins:['SSA']},
   usageByProvider:{serpapi:{requests:1},flightpowers:{requests:2},searchapi:{requests:3}},
   history:[]
  };
  await assert.rejects(c.restoreBackup(backup),/falha de gravação injetada/);
  assert.deepEqual(JSON.parse(await readFile(join(f.dir,'config.json'),'utf8')),f.config);
  assert.equal(await readFile(join(f.dir,'data/history.jsonl'),'utf8'),'histórico anterior\n');
  assert.deepEqual(JSON.parse(await readFile(join(f.dir,'data/usage.json'),'utf8')),{requests:10});
  assert.deepEqual(JSON.parse(await readFile(join(f.dir,'data/usage-flightpowers.json'),'utf8')),{requests:20});
  assert.deepEqual(JSON.parse(await readFile(join(f.dir,'data/usage-searchapi.json'),'utf8')),{requests:30});
  assert.equal((await readdir(join(f.dir,'data'))).some(name=>name.endsWith('.tmp')||name.endsWith('.rollback')),false);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('busca manual impede duplicação e respeita orçamento sem rede',async()=>{
 const f=await fixture();let launched=0;const child=new EventEmitter();
 try{const c=localControl(f.base,()=>{launched++;return child;});await c.search();assert.equal(launched,1);await assert.rejects(c.search(),/andamento/);child.emit('exit',1);assert.equal((await c.get()).job.state,'error');await writeFile(join(f.dir,'data/usage.json'),'{"requests":240}');await assert.rejects(c.search(),/esgotado/);assert.equal(launched,1);}
 finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('busca individual falha fechada quando o arquivo de cooldown está corrompido ou ilegível',async()=>{
 const f=await fixture();let launched=0;
 try{
  await mkdir(join(f.dir,'data'),{recursive:true});
  const limitsPath=join(f.dir,'data/user-search-limits.json');
  await writeFile(limitsPath,'{');
  const c=localControl(f.base,()=>{launched++;return new EventEmitter();});
  await assert.rejects(c.getUserSearchStatus('8936308502'),/Arquivo de limite de buscas inválido/);
  await assert.rejects(c.searchUserRoutes('8936308502',{includeDefault:true}),/Arquivo de limite de buscas inválido/);
  await rm(limitsPath,{force:true});
  await mkdir(limitsPath);
  await assert.rejects(c.searchUserRoutes('8936308502',{includeDefault:true}),{code:'EISDIR'});
  assert.equal(launched,0);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('busca individual restaura o cooldown após falhas síncronas e assíncronas do launcher',async()=>{
 const f=await fixture();
 try{
  await mkdir(join(f.dir,'data'),{recursive:true});
  const limitsPath=join(f.dir,'data/user-search-limits.json');
  const prior=Date.now()-13*60*60*1000;
  await writeFile(limitsPath,JSON.stringify({'8936308502':prior}));
  const syncFailure=localControl(f.base,()=>{throw new Error('spawn falhou');});
  await assert.rejects(syncFailure.searchUserRoutes('8936308502',{includeDefault:true}),/spawn falhou/);
  assert.deepEqual(JSON.parse(await readFile(limitsPath,'utf8')),{ '8936308502': prior });

  const child=new EventEmitter();
  const asyncFailure=localControl(f.base,()=>child);
  await asyncFailure.searchUserRoutes('8936308502',{includeDefault:true});
  assert.notEqual(JSON.parse(await readFile(limitsPath,'utf8'))['8936308502'],prior);
  child.emit('error',new Error('spawn assíncrono falhou'));
  let status;
  for(let attempt=0;attempt<50;attempt++){
   status=await asyncFailure.getUserSearchStatus('8936308502');
   if(status.lastResult==='error')break;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(status.lastResult,'error');
  assert.deepEqual(JSON.parse(await readFile(limitsPath,'utf8')),{ '8936308502': prior });
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('ativação de rascunho com a mesma chave não duplica a viagem após uma repetição',async()=>{
 const f=await fixture();
 try{
  const c=localControl(f.base);
  const route={origin:'AJU',origins:['AJU'],destinations:['REC'],startDate:f.config.startDate,endDate:f.config.endDate,adults:1};
  const first=await c.addUserRoute('12345678',route,{idempotencyKey:'pending-code'});
  const retry=await c.addUserRoute('12345678',route,{idempotencyKey:'pending-code'});
  assert.equal(retry.id,first.id);
  const saved=await c.get();
  assert.equal(saved.routes.filter(item=>item.telegramChatId==='12345678').length,1);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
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
 }finally{await new Promise(resolve=>server.close(resolve));await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
 const demo=dashboardServer({demonstration:true});await new Promise(resolve=>demo.listen(0,'127.0.0.1',resolve));
 try{assert.equal((await fetch(`http://127.0.0.1:${demo.address().port}/api/search`,{method:'POST'})).status,403);}finally{await new Promise(resolve=>demo.close(resolve));}
});

test('salva filtros de voo normalizados e rejeita filtros inválidos',async()=>{
 const f=await fixture();
 try{const c=localControl(f.base);
 const {config}=await c.save({...f.config,tripType:'round_trip',roundTripDays:5,adults:3,maxStops:0,departureTimeStart:'07:00',departureTimeEnd:'19:00',airlines:[' GOL ','gol','Azul']});
 assert.equal(config.tripType,'round_trip');assert.equal(config.roundTripDays,5);
 assert.equal(config.adults,3);assert.equal(config.maxStops,0);assert.equal(config.departureTimeStart,'07:00');assert.equal(config.departureTimeEnd,'19:00');assert.deepEqual(config.airlines,['GOL','Azul']);
 await assert.rejects(c.save({...f.config,tripType:'round_trip',roundTripDays:null}),/posterior à data de ida/);
 const rtExact=await c.save({...f.config,tripType:'round_trip',roundTripDays:null,startDate:f.config.startDate,endDate:new Date(Date.now()+5*86400000).toISOString().slice(0,10)});
 assert.equal(rtExact.config.tripType,'round_trip');assert.equal(rtExact.config.roundTripDays,null);
 await assert.rejects(c.save({...f.config,adults:0}),/adultos/);
 await assert.rejects(c.save({...f.config,adults:10}),/adultos/);
 await assert.rejects(c.save({...f.config,maxStops:-2}),/escalas/);
 await assert.rejects(c.save({...f.config,departureTimeStart:'99:00'}),/horário/);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('inicia e encerra monitor contínuo via IPC, bloqueia ações concorrentes e zera contador local',async()=>{
 const f=await fixture();
 const calls=[];let stopMessages=0;
 try{
  const child=Object.assign(new EventEmitter(),{pid:43210,connected:true,send(msg){if(msg==='stop'){stopMessages++;setImmediate(()=>child.emit('exit',0));}}});
  const c=localControl(f.base,(cfg,args)=>{calls.push(args);return child;});
  await mkdir(join(f.dir,'data'),{recursive:true});
  await writeFile(join(f.dir,'data/usage.json'),JSON.stringify({requests:75}));
  const started=await c.startMonitor();
  assert.deepEqual(calls,[[]]);
  assert.equal(started.monitor.managed,true);
  assert.equal(started.monitor.state,'running');
  await assert.rejects(c.startMonitor(),/execução/);
  await assert.rejects(c.save(f.config),/Pare o monitor/);
  await assert.rejects(c.search(),/Pare o monitor/);
  await assert.rejects(c.resetUsage(),/Pare o monitor/);
  const stopped=await c.stopMonitor();
  assert.equal(stopMessages,1);
  assert.equal(stopped.monitor.active,false);
  assert.equal(stopped.monitor.state,'stopped');
  const reset=await c.resetUsage();
  assert.equal(reset.usage.requests,0);
  assert.equal(JSON.parse(await readFile(join(f.dir,'data/usage.json'),'utf8')).requests,0);
  await writeFile(join(f.dir,'data/monitor.lock'),JSON.stringify({pid:process.pid}));
  await assert.rejects(c.stopMonitor(),/fora do painel/);
  await assert.rejects(c.resetUsage(),/monitor ativo/);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('rotas HTTP de monitor e reset exigem token local e ficam bloqueadas no modo demo',async()=>{
 const f=await fixture();
 const hits=[];
 const controller={
  get:async()=>({config:f.config}),
  save:async()=>({ok:true}),
  search:async()=>({job:{state:'running'}}),
  startMonitor:async()=>{hits.push('start');return {monitor:{state:'running'}};},
  stopMonitor:async()=>{hits.push('stop');return {monitor:{state:'stopped'}};},
  resetUsage:async()=>{hits.push('reset');return {usage:{requests:0}};},
  clearHistory:async()=>{hits.push('clear-history');return {cleared:true};},
  testTelegram:async()=>{hits.push('telegram-test');return {ok:true};}
 };
 const server=dashboardServer({base:f.base,controller});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const base=`http://127.0.0.1:${server.address().port}`;
  const {token}=await(await fetch(base+'/api/control')).json();
  const headers={'Content-Type':'application/json','Origin':base,'X-Local-Token':token};
  assert.equal((await fetch(base+'/api/monitor/start',{method:'POST',headers:{'Content-Type':'application/json','Origin':base},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/monitor/start',{method:'POST',headers,body:'{}'})).status,202);
  assert.equal((await fetch(base+'/api/monitor/stop',{method:'POST',headers,body:'{}'})).status,200);
  assert.equal((await fetch(base+'/api/usage/reset',{method:'POST',headers,body:'{}'})).status,200);
  assert.equal((await fetch(base+'/api/history/clear',{method:'POST',headers,body:'{}'})).status,200);
  assert.equal((await fetch(base+'/api/telegram/test',{method:'POST',headers,body:'{}'})).status,200);
  assert.deepEqual(hits,['start','stop','reset','clear-history','telegram-test']);
 }finally{await new Promise(resolve=>server.close(resolve));await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
 const demo=dashboardServer({demonstration:true});
 await new Promise(resolve=>demo.listen(0,'127.0.0.1',resolve));
 try{
  const base=`http://127.0.0.1:${demo.address().port}`;
  for(const path of ['/api/monitor/start','/api/monitor/stop','/api/usage/reset','/api/history/clear','/api/telegram/test']){
   assert.equal((await fetch(base+path,{method:'POST'})).status,403);
  }
 }finally{await new Promise(resolve=>demo.close(resolve));}
});

test('salva múltiplas rotas com orçamento compartilhado e exige pelo menos uma rota ativa',async()=>{
 const f=await fixture();
 try{
  const c=localControl(f.base);
  const {config}=await c.save({
   timezone:'America/Fortaleza',intervalMinutes:720,maxDetailsPerCycle:4,requestBudget:240,
   routes:[
    {id:'sp',name:'Férias SP',enabled:true,origins:['GRU','CGH','VCP'],originSelection:['SAO'],destinations:['GIG','SDU'],destinationSelection:['RIO'],startDate:f.config.startDate,endDate:f.config.endDate,adults:1,maxPrice:900},
    {id:'rj',name:'Feriado RJ',enabled:false,origin:'AJU',destinations:['GIG','SDU'],tripType:'round_trip',roundTripDays:5,startDate:f.config.startDate,endDate:f.config.endDate,adults:2,maxPrice:null}
   ]
  });
  assert.equal(config.routes.length,2);
  assert.equal(config.origin,'GRU');
  assert.deepEqual(config.origins,['GRU','CGH','VCP']);
  assert.deepEqual(config.destinations,['GIG','SDU']);
  const state=await c.get();
  assert.equal(state.routes.length,2);
  assert.equal(state.maxCalls,10);
  await c.save({
   timezone:'America/Fortaleza',intervalMinutes:720,maxDetailsPerCycle:3,requestBudget:240,
   routes:[{id:'exata',name:'Exata',enabled:true,origin:'AJU',destinations:['GRU'],tripType:'round_trip',roundTripDays:null,startDate:f.config.startDate,endDate:new Date(Date.now()+6*86400000).toISOString().slice(0,10),adults:1,maxPrice:null}]
  });
  assert.equal((await c.get()).maxCalls,4);
  await assert.rejects(c.save({
   timezone:'America/Fortaleza',intervalMinutes:720,maxDetailsPerCycle:3,requestBudget:240,
   routes:[{id:'pausada',name:'Pausada',enabled:false,origin:'AJU',destinations:['GRU'],startDate:f.config.startDate,endDate:f.config.endDate,adults:1,maxPrice:null}]
  }),/pelo menos uma rota ativa/);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('missingCredentials detecta chaves ausentes e lê .env sem expor valores',async()=>{
 const f=await fixture();
 try{
  assert.deepEqual(await missingCredentials(f.base,{}),['SERPAPI_API_KEY','TELEGRAM_BOT_TOKEN','TELEGRAM_CHAT_ID']);
  await writeFile(join(f.dir,'.env'),'export SERPAPI_API_KEY=abc # comentario inline\nTELEGRAM_BOT_TOKEN="tok" # comentario\nTELEGRAM_CHAT_ID= # vazio\n');
  assert.deepEqual(await missingCredentials(f.base,{}),['TELEGRAM_CHAT_ID']);
  assert.deepEqual(await missingCredentials(f.base,{TELEGRAM_CHAT_ID:'123'}),[]);
  await writeFile(join(f.dir,'config.json'),JSON.stringify({origin:'',origins:[],destinations:[],routes:[],timezone:'America/Fortaleza',intervalMinutes:720,maxDetailsPerCycle:3,requestBudget:240}));
  assert.equal((await localControl(f.base).get()).maxCalls,0);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('testTelegram envia mensagem sem gastar cota e salva horário de silêncio',async()=>{
 const f=await fixture();
 try{
  const sent=[];
  const c=localControl(f.base,undefined,async (text, chatId)=>{sent.push({text, chatId});});
  const res=await c.testTelegram();
  assert.equal(res.ok,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].chatId,null);
  assert.match(sent[0].text,/Teste do Radar de Passagens/);
  await c.testTelegram({chatId:'987654321'});
  assert.equal(sent[1].chatId,'987654321');
  await assert.rejects(c.testTelegram({chatId:'invalido'}),/Chat ID/);
  assert.equal((await c.get()).usage.requests,0);
  const {config}=await c.save({...f.config,telegramChatId:'987654321',quietHoursEnabled:true,quietHoursStart:'23:00',quietHoursEnd:'07:00'});
  assert.equal(config.telegramChatId,'987654321');
  assert.equal(config.quietHoursEnabled,true);
  assert.equal(config.quietHoursStart,'23:00');
  assert.equal(config.quietHoursEnd,'07:00');
  const {config:disabled}=await c.save({...f.config,minPriceDrop:25,quietHoursEnabled:false,quietHoursStart:'23:00',quietHoursEnd:'07:00'});
  assert.equal(disabled.minPriceDrop,25);
  assert.equal(disabled.quietHoursEnabled,false);
  assert.equal(disabled.quietHoursStart,'23:00');
  await mkdir(join(f.dir,'data'),{recursive:true});
  await writeFile(join(f.dir,'data','history.jsonl'),'{"a":1}\n');
  await writeFile(join(f.dir,'data','usage.json'),'{"requests":7}');
  assert.deepEqual(await c.clearHistory(),{cleared:true});
  await assert.rejects(readFile(join(f.dir,'data','history.jsonl')),{code:'ENOENT'});
  assert.equal((await c.get()).usage.requests,7);
  await assert.rejects(c.save({...f.config,quietHoursEnabled:true,quietHoursStart:'23:00',quietHoursEnd:''}),/início e fim/);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('monitor contínuo retoma automaticamente após reinício mas respeita parada manual',async()=>{
 const f=await fixture();
 try{
  const makeChild=()=>{
   const child=new EventEmitter();
   child.pid=55555; child.connected=true;
   child.send=()=>{setImmediate(()=>child.emit('exit',0));};
   child.kill=()=>{setImmediate(()=>child.emit('exit',0));};
   return child;
  };
  let starts=0;
  const launchedArgs=[];
  const c1=localControl(f.base,(_cfg,args)=>{starts++; launchedArgs.push(args); return makeChild();});
  await c1.startMonitor();
  assert.equal(starts,1);
  assert.deepEqual(launchedArgs[0],[]);
  // Simula encerramento por reinício do container/EC2 (não grava parada manual)
  await c1.stopMonitor({persistStop:false});
  const c2=localControl(f.base,(_cfg,args)=>{starts++; launchedArgs.push(args); return makeChild();});
  assert.equal(await c2.resumeMonitorIfWanted(),true);
  assert.equal(starts,2);
  assert.deepEqual(launchedArgs[1],['--resume']);
  // Parada manual pelo usuário desativa auto-retomada
  await c2.stopMonitor();
  const c3=localControl(f.base,()=>{starts++; return makeChild();});
  assert.equal(await c3.resumeMonitorIfWanted(),false);
  assert.equal(starts,2);
 }finally{await rm(f.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('auto-retomada não trata estado de monitor corrompido como parada manual', async () => {
 const f = await fixture();
 try {
  const c = localControl(f.base);
  assert.equal(await c.resumeMonitorIfWanted(), false);
  await mkdir(join(f.dir, 'data'), { recursive: true });
  await writeFile(join(f.dir, 'data/monitor-state.json'), '{invalid');
  await assert.rejects(c.resumeMonitorIfWanted(), SyntaxError);
 } finally { await rm(f.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('primeiro cadastro parte do modelo vazio sem criar viagem padrão inválida', async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  await writeFile(join(f.dir, 'config.json'), JSON.stringify({
    ...f.config, origin: '', origins: [], destinations: [], startDate: '', endDate: ''
  }));
  const c = localControl(f.base);
  assert.deepEqual((await c.get()).routes, []);
  await c.saveUserRoutes('123456', [f.config]);
  const state = await c.get();
  assert.equal(state.routes.length, 1);
  assert.equal(state.routes[0].telegramChatId, '123456');
});
