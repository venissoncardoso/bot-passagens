import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseProvider, failureDelay, itineraryKey } from '../src/provider-routing.js';
import { reportedProvider } from '../src/provider-settings.js';
import { cleanConfig } from '../src/local-control.js';
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { resolveRoutes } from '../src/core.js';
import { history } from '../src/dashboard-history.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const day = '2055-02-26';
const config = { origin:'AJU', destinations:['GRU'], startDate:day, endDate:day, tripType:'one_way',
  adults:1, intervalMinutes:720, timezone:'America/Sao_Paulo', economyEnabled:true,
  flightProvider:'auto', requestBudget:240, searchApiBudget:10 };
const env = { SERPAPI_API_KEY:'mock', SEARCHAPI_API_KEY:'mock', FLIGHTPOWERS_API_KEY:'mock',
  TELEGRAM_BOT_TOKEN:'mock', TELEGRAM_CHAT_ID:'123' };
const choose = override => chooseProvider({ config, due:[{route:config,days:[day]}],
  primary:{requests:240}, ceiling:240, routing:{}, env, readUsage:async () => ({requests:0}), ...override });

test('modo automático exige economia e mantém configuração no painel', () => {
  assert.equal(cleanConfig(config).flightProvider,'auto');
  assert.throws(() => cleanConfig({...config,economyEnabled:false}),/econômico/);
});
test('prioridade, reserva de cinco, chaves ausentes e retorno ao principal', async () => {
  assert.equal((await choose()).id,'flightpowers');
  assert.equal((await choose({env:{...env,FLIGHTPOWERS_API_KEY:''}})).id,null);
  assert.equal((await choose({readUsage:async b => b.id==='flightpowers'
    ? {requests:1,remote:{limit:50,remaining:5,resetAt:'2099-01-01'}} : {requests:0}})).id,null);
  assert.equal((await choose({primary:{requests:0}})).id,'serpapi');
  assert.equal((await choose({readUsage:async () => ({requests:45})})).id,null);
  assert.equal((await choose({config:{...config,searchApiBudget:0},env:{}})).id,null);
});
test('limites diário e de busca rápida preservam a reserva', async () => {
  const primary = {requests:204};
  assert.equal((await choose({primary,ceiling:204})).paused,true);
  assert.equal((await choose({quick:true,readUsage:async () => ({requests:38})})).paused,true);
});
test('a incompatibilidade da FlightPowers não libera créditos finitos', async () => {
  for (const change of [{adults:2},{travelClass:3},{endDate:'2055-02-28'}]) {
    assert.equal((await choose({due:[{route:{...config,...change},days:[day]}]})).id,null);
  }
});
test('falha temporária expira e respostas vazias não acionam troca', async () => {
  const now = new Date();
  const routing = {until:{serpapi:now.getTime()+failureDelay(Error('HTTP 502'))}};
  assert.equal((await choose({routing,now,primary:{requests:1}})).id,'flightpowers');
  assert.equal((await choose({routing,now:new Date(+now+901000),primary:{requests:1}})).id,'serpapi');
  assert.equal(failureDelay(Error('sem resultados')),0);
  assert.equal(failureDelay(Error('HTTP 400')),0);
  assert.equal(failureDelay(Error('HTTP 429')),3600000);
});
test('identidade entre provedores separa passageiros, destinatários e trechos', () => {
  const x = {origin:'AJU',destination:'GRU',departure:day+'T10:00',arrival:day+'T12:00',stops:0,carrier:'Gol Linhas Aéreas'};
  const key = itineraryKey(x,config);
  assert.equal(key,itineraryKey({...x,price:300,key:'fp',carrier:'Gol'},config));
  assert.notEqual(key,itineraryKey({...x,carrier:'Azul'},config));
  assert.notEqual(key,itineraryKey({...x,returnLeg:x},config));
  assert.notEqual(key,itineraryKey(x,{...config,telegramChatId:'999'}));
  assert.notEqual(key,itineraryKey(x,{...config,adults:2}));
});

async function sandbox(t, emergency = false) {
  const dir = await mkdtemp(join(tmpdir(),'radar-auto-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  await cp(new URL('../src/',import.meta.url),join(dir,'src'),{recursive:true});
  await writeFile(join(dir,'package.json'),'{"type":"module"}');
  const departure = emergency ? new Date(Date.now()+2*86400000).toISOString().slice(0,10) : day;
  await writeFile(join(dir,'config.json'),JSON.stringify({...config,startDate:departure,endDate:departure}));
  if (emergency) {
    await mkdir(join(dir,'data'));
    await writeFile(join(dir,'data/usage-flightpowers.json'),'{"requests":45}');
  }
  await writeFile(join(dir,'mock.mjs'),`
    import {appendFileSync} from 'node:fs';
    const day = '${departure}';
    global.fetch = async (url, init) => {
      const host = new URL(url).hostname;
      const scenario = process.env.SCENARIO;
      if (host==='api.telegram.org') {
        const text = JSON.parse(init.body).text;
        appendFileSync('calls',text.split(' ')[0]+'\\n');
        return Response.json({ok:true,result:{message_id:1}});
      }
      if (String(url).includes('account.json')) {
        const used = scenario==='emptyBudget' ? 240 : 1;
        return Response.json({this_month_usage:used,plan_searches_left:250-used,searches_per_month:250});
      }
      appendFileSync('calls',host+'\\n');
      if (host==='serpapi.com') {
        if(scenario==='error'||scenario==='third') return new Response(null,{status:502});
        const flights = [{price:500, flights:[{flight_number:'LA 3881',airline:'LATAM',
          departure_airport:{id:'AJU',time:day+' 03:40'},arrival_airport:{id:'GRU',time:day+' 06:25'}}]}];
        return Response.json({search_metadata:{status:'Success'},best_flights:scenario==='empty'?[]:flights});
      }
      if (host.includes('rapidapi') && scenario==='third') return new Response(null,{status:503});
      if (host==='www.searchapi.io') return Response.json({best_flights:[{price:490,flights:[
        {flight_number:'LA 3881',airline:'LATAM',departure_airport:{id:'AJU',date:day,time:'03:40'},
        arrival_airport:{id:'GRU',date:day,time:'06:25'}}]}]});
      if (host.includes('rapidapi')) return Response.json([{from_airport:'AJU',to_airport:'GRU',
        departure_date:day,price:'R$500',price_as_number:500,duration:'2 hr 45 min',
        departure_description:'3:40 AM on Fri, Feb 26',arrival_description:'6:25 AM on Fri, Feb 26',
        airline:'LATAM',stops:0}]);
      throw Error('serviço inesperado');
    };`);
  return {dir,run(scenario,extra={}) {
    execFileSync(process.execPath,['--import','./mock.mjs','src/cli.js','--once'],{
      cwd:dir, timeout:10000,env:{SystemRoot:process.env.SystemRoot ?? '',...env,SCENARIO:scenario,...extra},stdio:"pipe"});
  },read:name=>readFile(join(dir,name),'utf8')};
}
test('monitor grava nota e decisão original, e o painel restringe os dados à viagem do titular',async t=>{
  const box = await sandbox(t);
  const file = join(box.dir,'data/history.jsonl');
  const [route] = resolveRoutes(config);
  await mkdir(join(box.dir,'data'));
  const prior = [1,2,3].map(days=>JSON.stringify({routeId:route.id,origin:'AJU',destination:'GRU',
    departure:day+'T03:40',checkedAt:new Date(Date.now()-days*86400000).toISOString(),price:625,stops:0}));
  await writeFile(file,prior.join('\n')+'\n');
  box.run('renewed');
  const last = JSON.parse((await readFile(file,'utf8')).trim().split('\n').at(-1));
  assert.equal(last.opportunityScore,80);
  assert.equal(last.decision,'Considerar compra');
  const read = routes=>history(file,routes,config.timezone,{onlyOwned:true});
  assert.equal((await read([{...route,maxPrice:100}])).records.at(-1).decision,last.decision);
  assert.equal((await read([])).records.length,0);
});
test('esgotamento e renovação trocam o provedor sem repetir oferta nem misturar contadores', async t => {
  const box=await sandbox(t);
  box.run('emptyBudget');
  box.run('emptyBudget');
  box.run('renewed');
  const calls=await box.read('calls');
  assert.equal(calls.match(/Passagem/g)?.length,1);
  assert.equal(calls.match(/Radar/g)?.length,2);
  assert.equal(JSON.parse(await box.read('data/usage-flightpowers.json')).requests,2);
  assert.equal(JSON.parse(await box.read('data/usage.json')).requests,2);
  assert.equal(JSON.parse(await box.read('data/provider-routing.json')).last,'serpapi');
});
test('HTTP 502 aciona reserva no mesmo comando e protege ciclos seguintes', async t => {
  const box=await sandbox(t);
  box.run('error');
  box.run('error');
  const calls=await box.read('calls');
  assert.equal(calls.match(/serpapi.com/g)?.length,1);
  assert.equal(calls.match(/rapidapi.com/g)?.length,2);
});
test('nenhum resultado é um ciclo válido sem uso de reserva',async t=>{
  const box=await sandbox(t);
  box.run('empty');
  assert.equal(await box.read('calls'),'serpapi.com\n');
});

test('falhas temporárias nos dois provedores preservam a SearchApi',async t=>{
  const box=await sandbox(t);
  assert.throws(()=>box.run('third'));
  const stats = JSON.parse(await box.read('data/consumption.json'));
  assert.deepEqual(stats.map(s => [s.provider,s.requests,s.failures,s.offers]), [
    ['serpapi',1,1,0], ['flightpowers',1,1,0]
  ]);
  assert.ok(stats.every(s => Object.values(s.routes).reduce((a,b)=>a+b,0) === 1));
  assert.doesNotMatch(await box.read('calls'), /searchapi/);
  assert.equal(JSON.parse(await box.read('data/usage-flightpowers.json')).requests,1);
  assert.equal(JSON.parse(await box.read('data/runtime.json')).selectedProvider,'waiting');
});
test('reserva extrema exige urgência, esgotamento confirmado e intervalo de 24h', async () => {
  const now = new Date('2055-02-23T12:00Z');
  const primary = {requests:240,account:{used:240,remaining:10}};
  const read = state => async b => b.id === 'flightpowers' ? {requests:45} : state;
  const args = {now,primary,readUsage:read({requests:3})};
  const result = await choose(args);
  assert.equal(result.id,'searchapi');
  assert.equal(result.limit,4);
  for (const delta of [{quick:true},{primary:{...primary,syncFailed:true}},
    {now:new Date(+now-86400000)}, {readUsage:read({requests:10})},
    {routing:{until:{serpapi:+now+1000}}},
    {readUsage:read({requests:4,lastEmergencyAt:new Date(+now-86399000).toISOString()})}]) {
    assert.equal((await choose({...args,...delta})).id,null);
  }
  const rt = {...config,tripType:'round_trip'};
  assert.equal((await choose({...args,due:[{route:rt,days:[day]}]})).limit,5);
});
test('reserva extrema persiste a tentativa entre reinícios do processo',async t=>{
  const box = await sandbox(t,true);
  box.run('emptyBudget');
  assert.throws(()=>box.run('emptyBudget'));
  const state = JSON.parse(await box.read('data/usage-searchapi.json'));
  assert.equal(state.requests,1);
  assert.ok(Date.parse(state.lastEmergencyAt));
  assert.equal((await box.read('calls')).match(/www.searchapi.io/g)?.length,1);
  assert.equal(JSON.parse(await box.read('data/history.jsonl')).price,490);
});
test('sem reserva configurada, avisa uma vez e não tenta uma busca sem saldo',async t=>{
  const box=await sandbox(t);
  for(let i=0;i<2;i++) assert.throws(()=>box.run('emptyBudget',{FLIGHTPOWERS_API_KEY:'',SEARCHAPI_API_KEY:''}));
  assert.equal(JSON.parse(await box.read('data/runtime.json')).selectedProvider,'waiting');
  const calls=await box.read('calls');
  assert.equal(calls.match(/Radar/g)?.length,1);
  assert.doesNotMatch(calls,/rapidapi|serpapi|searchapi/);
});
test('painel usa o arquivo do provedor selecionado e ignora estado antigo no modo manual', () => {
  const runtime = {selectedProvider:'flightpowers'};
  assert.equal(reportedProvider(config,runtime).usage,'data/usage-flightpowers.json');
  assert.equal(reportedProvider({...config,flightProvider:'serpapi'},runtime).usage,'data/usage.json');
  assert.equal(reportedProvider(config,{selectedProvider:'searchapi'}).budget,10);
});
test('contador inválido nunca concede saldo de reserva',async()=>{
  await assert.rejects(choose({primary:{requests:-1}}),/inválido/);
  assert.equal((await choose({readUsage:async()=>({requests:-1})})).id,null);
});
