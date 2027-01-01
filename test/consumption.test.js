import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { consumptionReport, cycleMeter, mergeConsumption } from '../src/consumption.js';
import { forecast } from '../web/consumption.js';
import { localControl } from '../src/local-control.js';
import { quotaOverview } from '../src/quotas.js';

const now = new Date('2027-01-10T13:00:00Z');
const zone = 'America/Fortaleza';
const q = {id:'serpapi', label:'SerpAPI', operational:21, configured:true, renewal:'2027-01-15'};
const a = {id:'trip-1', name:'Aracaju', telegramChatId:'secret-chat'};
const b = {id:'trip-2', name:'Fortaleza'};
const cycle = requests => ({requests, saved:0, offers:2, failures:0, routes:{}});
const report = (history,quota=q) => consumptionReport(history,[quota],[a,b],zone,now);

test('rateio conserva tentativas, inclusive repetição e volta compartilhada', () => {
  const meter = cycleMeter();
  meter.assign([a,b]); meter.reserve(); meter.reserve();
  const owners = [a];
  meter.assign(owners); meter.reserve(); owners.push(b);
  meter.assign([b]); meter.reserve();
  meter.reuse(2); meter.reuse(); meter.offer('flight'); meter.offer('flight');
  const data = meter.result(1);
  assert.deepEqual([data.requests,data.saved,data.offers,data.failures],[4,3,1,1]);
  assert.doesNotMatch(JSON.stringify(data),/secret-chat|Aracaju|trip-1|flight/);
  const r = report(mergeConsumption([], '2027-01-10', 'serpapi', data));
  assert.deepEqual(r.trips,[{name:'Fortaleza',requests:2.5},{name:'Aracaju',requests:1.5}]);
  assert.equal(r.providers[0].efficiency,0.25);
});

test('consolidação por dia e provedor preserva 30 dias na virada do ano', () => {
  let rows = mergeConsumption([], '2026-12-11', 'serpapi',cycle(1));
  rows = mergeConsumption(rows,'2026-12-12','serpapi',cycle(1));
  rows = mergeConsumption(rows,'2027-01-10','searchapi',cycle(2));
  rows = mergeConsumption(rows,'2027-01-10','serpapi',cycle(3));
  rows = mergeConsumption(rows,'2027-01-10','serpapi',cycle(4));
  assert.equal(rows.length,3);
  assert.equal(report(rows).providers[0].requests,8);
  assert.equal(report(rows).providers[0].rate,null);
});

test('previsão exclui primeiro dia parcial e hoje e inclui dia sem consulta', () => {
  let rows=[];
  for (const [day,n] of [['06',50],['07',6],['09',6],['10',2]])
    rows=mergeConsumption(rows,'2027-01-'+day,'serpapi',cycle(n));
  const p = report(rows).providers[0];
  assert.deepEqual([p.rate,p.days,p.dailyBudget,p.until],[4,3,4,5]);
  assert.deepEqual(forecast(p),{coverage:5,demand:18,margin:3});
  assert.deepEqual(forecast(p,1.5),{coverage:3,demand:28,margin:-7});
  assert.equal(forecast({...p,stale:true}),null);
  assert.equal(forecast({...p,blocked:true}),null);
  assert.equal(forecast({...p,until:null}),null);
  assert.equal(forecast({...p,balance:null}),null);
  assert.equal(forecast({...p,renewal:null,until:null}).margin,null);
  assert.equal(forecast({...p,balance:0}).coverage,0);
});

test('sem histórico ou com dois dias completos não inventa tendência', () => {
  const rows = mergeConsumption([], '2027-01-07','serpapi',cycle(2));
  for (const list of [[],rows]) assert.equal(forecast(report(list).providers[0]),null);
  assert.equal(consumptionReport([],[],[],zone,new Date('2027-01-10T01:00Z')).day,'2027-01-09');
});

test('saldo operacional considera uso externo, margem e chave ausente',async()=>{
  const quotas = await quotaOverview({timezone:zone, searchApiBudget:90},
    {SERPAPI_API_KEY:'token',FLIGHTPOWERS_API_KEY:'token'},async c =>
      c.flightProvider==='serpapi' ? {requests:105,account:{used:100,remaining:20,renewal:'2027-01-15'}} :
        {requests:7,remote:{limit:50,remaining:10,resetAt:'2099-01-15T01:00:00Z'}});
  assert.deepEqual(consumptionReport([],quotas,[],zone,now).providers.map(p=>p.balance),[15,5,null]);
  assert.equal(quotas[1].renewal,'2099-01-14');
  assert.equal(quotas[0].stale,true);
});

test('falha no arquivo analítico não interrompe a leitura do painel nem reescreve dados',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'consumption-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'data'));
  await writeFile(join(dir,'config.json'),JSON.stringify({origin:'AJU',destinations:['GRU'],startDate:'2055-03-01',endDate:'2055-03-01',timezone:zone}));
  const controller = localControl(pathToFileURL(dir+'/'));
  assert.equal((await controller.get()).consumption.from,null);
  const file = join(dir,'data/consumption.json');
  await writeFile(file,'[{}]');
  assert.equal((await controller.get()).consumption,null);
  assert.equal(await readFile(file,'utf8'),'[{}]');
});
