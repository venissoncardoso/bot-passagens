import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { consumptionReport, cycleMeter, mergeConsumption } from '../src/consumption.js';
import { forecast, shortfallDay, renderConsumption } from '../web/consumption.js';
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

test('preserva economia anterior e distingue cache de compartilhamento', () => {
  const meter = cycleMeter();
  meter.cacheHit();
  meter.reuse(2);
  const prior = [{...cycle(4),saved:5,day:'2027-01-10',provider:'serpapi'}];
  const rows = mergeConsumption(prior,'2027-01-10','serpapi',meter.result(0));
  const p = report(rows).providers[0];
  assert.deepEqual([p.requests,p.saved,p.cacheHits,p.shared],[4,8,1,2]);
});

test('pressão de cota só espaça o provedor ativo com renovação e saldo confiáveis', () => {
  const rows = ['06','07','08','09'].map(d => ({...cycle(4),day:'2027-01-'+d,provider:'serpapi'}));
  const current = opts => report(rows,{...q,active:true,operational:12,...opts}).providers[0];
  assert.equal(current().intervalFactor,1.5);
  assert.equal(current({operational:16}).intervalFactor,1.25);
  for (const override of [{active:false},{stale:true},{operational:20},{renewal:null},
    {operational:0},{pilot:{blocked:true}},{configured:false}]) {
    assert.equal(current(override).intervalFactor,1);
  }
  const emergency = report(rows.map(r=>({...r,provider:'searchapi'})),
    {...q,id:'searchapi',active:true,operational:1}).providers[0];
  assert.equal(emergency.intervalFactor,1);
  assert.equal(shortfallDay(emergency,'2027-01-10'),null);
});

test('primeiro dia de déficit considera o gasto de hoje e a virada do ano', () => {
  const p = {id:'serpapi',rate:4,balance:6,todaySpent:2,until:4,renewal:'2028-01-03'};
  assert.equal(shortfallDay(p,'2027-12-30'),'2028-01-01');
  assert.equal(shortfallDay(p,'2027-12-30',2),'2027-12-31');
  assert.equal(shortfallDay({...p,balance:1},'2027-12-30'),'2027-12-30');
  assert.equal(shortfallDay({...p,balance:14},'2027-12-30'),null);
  assert.equal(shortfallDay({...p,stale:true},'2027-12-30'),null);
});

test('semanas completas excluem hoje e o primeiro dia parcial, incluindo dias sem uso', () => {
  const rows = ['2026-12-26','2026-12-27','2027-01-02','2027-01-03','2027-01-09','2027-01-10']
    .map((day,i)=>({...cycle(i+1),day,provider:'serpapi'}));
  const {weekly,providers} = report(rows);
  assert.deepEqual(weekly,providers[0].weekly);
  assert.deepEqual([weekly.current.from,weekly.current.to,weekly.current.requests],['2027-01-03','2027-01-09',9]);
  assert.deepEqual([weekly.previous.from,weekly.previous.to,weekly.previous.requests],['2026-12-27','2027-01-02',5]);
  assert.equal(report(rows.slice(1)).weekly.previous,null);
  assert.equal(report(rows.slice(3)).weekly,null);
});

test('simulador exibe déficit e mantém o ajuste real e a reserva intactos', t => {
  class Element {
    children = [];
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute() {}
    addEventListener(event, fn) { this[event] = fn; }
    text() { return [this.textContent, ...this.children.map(n => n.text())].join(' '); }
  }
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = { createElement: () => new Element() };
  const rows = ['06','07','08','09'].map(d => ({...cycle(4),day:'2027-01-'+d,provider:'serpapi'}));
  const data = consumptionReport(rows,[{...q,active:true,operational:16},
    {id:'searchapi',label:'SearchApi',configured:true,operational:87}],[],zone,now);
  const snapshot = structuredClone(data);
  const root = new Element();
  renderConsumption(root,data);
  assert.match(root.text(),/insuficiente a partir de 14\/01\/2027/);
  const options = root.children.find(n => n.className === 'usage-options');
  options.children.find(n => n.textContent === '−25%').click();
  assert.doesNotMatch(root.text(),/insuficiente a partir/);
  assert.match(root.text(),/intervalo até 25% maior/);
  assert.match(root.text(),/Reserva de emergência sem renovação/);
  assert.deepEqual(data,snapshot);
  const week = {requests:10,offers:0,failures:0,saved:2,from:'2027-01-03',to:'2027-01-09'};
  data.weekly = data.providers[0].weekly = {current:week,previous:{...week,requests:0}};
  data.trips = [{name:'Viagem A',requests:8}];
  renderConsumption(root,data);
  assert.match(root.text(),/sem base percentual/);
  assert.match(root.text(),/Nenhuma oferta/);
  assert.match(root.text(),/1\. Viagem A · 50%/);
  week.failures = 2;
  renderConsumption(root,data);
  assert.match(root.text(),/2 falhas em 10 tentativas/);
  assert.doesNotMatch(root.text(),/Nenhuma oferta/);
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

test('concilia contador diário 6 e histórico parcial 4 sem inventar custos por viagem',async()=>{
  const [quota]=await quotaOverview({economyEnabled:true,timezone:zone},{SERPAPI_API_KEY:'test'},
    async()=>({requests:136,daily:{date:'2027-01-10',spent:6}}),['serpapi']);
  const history=mergeConsumption([], '2027-01-10','serpapi',cycle(4));
  const result=report(history,quota);
  const p=result.providers[0];
  assert.deepEqual([p.requests,p.todayRecorded,p.todayCounter,p.todaySpent,p.balance],[4,4,6,6,104]);
  assert.deepEqual(result.trips,[]);
  const next=consumptionReport(history,[quota],[],zone,new Date('2027-01-11T04:00:00Z')).providers[0];
  assert.deepEqual([next.todayCounter,next.todaySpent],[null,0]);
  const ahead=report(history,{...quota,daily:{date:'2027-01-10',spent:2}}).providers[0];
  assert.equal(ahead.todaySpent,4);
});
