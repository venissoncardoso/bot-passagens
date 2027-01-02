import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,cp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {deliverySignature} from '../src/deferred-alerts.js';
import {itineraryKey} from '../src/provider-routing.js';
import {enqueue,flushDeferred,revalidate,waitWithAlerts,alertPriority} from '../src/deferred-alerts.js';

const config={timezone:'America/Fortaleza',quietHoursEnabled:true,quietHoursStart:'23:00',quietHoursEnd:'07:00'};
const route={id:'a',enabled:true,telegramChatId:'123456',origin:'AJU',destinations:['GRU'],startDate:'2027-01-10',endDate:'2027-01-10',adults:1,maxPrice:800};
const offer={routeId:'a',origin:'AJU',destination:'GRU',departure:'2027-01-10T10:00',arrival:'2027-01-10T12:00',
  carrier:'GOL',stops:0,price:877,checkedAt:'2027-01-02T04:00:00.000Z'};
const ref={key:'abc',flight:itineraryKey(offer,route),provider:'serpapi',signature:deliverySignature(route),
  price:877,routeId:'a',checkedAt:offer.checkedAt};
const now=new Date('2027-01-02T10:00:00Z');

test('fila deduplica, descarta rota pausada, trocada, vencida, tarifa maior e alertas repetidos',()=>{
  const queue=enqueue([ref],[ref],now);
  assert.equal(queue.length,1);
  const valid=(r=route,list=[offer],state={})=>revalidate(queue,list,[r],config,state,now);
  assert.equal(valid()[0].chatId,'123456');
  for (const changes of [{enabled:false},{telegramChatId:'654321'},{maxPrice:900}])
    assert.deepEqual(valid({...route,...changes}),[]);
  assert.deepEqual(valid(route,[]),[]);
  assert.deepEqual(valid(route,[offer,{...offer,price:990,checkedAt:'2027-01-02T06:00:00.000Z'}]),[]);
  assert.deepEqual(valid(route,[offer],{abc:{telegram:850}}),[]);
  assert.deepEqual(enqueue(queue,[],new Date('2027-01-03T04:00:00Z')),[]);
  const drop=valid(route,[{...offer,price:1250,checkedAt:'2027-01-01T02:00:00.000Z'},offer])[0];
  assert.equal(drop.inTarget,false);
  assert.equal(drop.quoted.observedDrop.percent,30);
});

test('desperta às 7h sem antecipar buscas e mantém só falhas para nova tentativa',async()=>{
  let clock=now.getTime()-1000, queue=[ref], sends=0;
  const flush=()=>flushDeferred({queue,config,routes:[route],records:[offer],state:{},now:new Date(clock),
    send:async items=>{assert.ok(clock>=now.getTime());return ++sends===1?items:[];},save:async items=>{queue=items;}});
  await waitWithAlerts(303000,{signal:new AbortController().signal,sleep:async ms=>{clock+=ms;},now:()=>clock,flush});
  assert.equal(sends,2);
  assert.equal(clock,now.getTime()+302000);
  assert.deepEqual(queue,[]);
});

test('prioriza meta, queda expressiva e menor distância proporcional à meta',()=>{
  const data=[[710,700,false],[300,200,false],[850,800,true],[990,1000,false]].map(([price,targetPrice,isFlashDrop])=>
    ({price,quoted:{targetPrice},isFlashDrop,inTarget:price<=targetPrice}));
  assert.deepEqual(data.sort(alertPriority).map(o=>o.price),[990,850,710,300]);
});

test('monitor reinicia com saldo esgotado e envia uma vez a oferta noturna sem consultar a API',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'radar-night-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}));
  await cp(new URL('../src/',import.meta.url),join(dir,'src'),{recursive:true});
  await writeFile(join(dir,'package.json'),'{"type":"module"}');
  await writeFile(join(dir,'config.json'),JSON.stringify({...config,routes:[{...route,name:'Teste'}],
    intervalMinutes:720,requestBudget:1,maxDetailsPerCycle:1,economyEnabled:true}));
  await writeFile(join(dir,'mock.mjs'),`
    import {appendFileSync,readFileSync} from 'node:fs';
    const Real=Date;
    const time=Real.parse(process.env.CLOCK);
    globalThis.Date=class extends Real{constructor(...args){super(...(args.length?args:[time]))}static now(){return time}};
    globalThis.fetch=async(input,opts)=>{
      const u=new URL(input);
      if(u.hostname==='api.telegram.org'){
        const msg=JSON.parse(opts.body);
        if(msg.text.includes('Oferta observada'))appendFileSync('sent',String(msg.chat_id));
        return {ok:true,json:async()=>({ok:true})};
      }
      if(u.pathname==='/account.json')return {ok:true,json:async()=>({this_month_usage:0,plan_searches_left:250,searches_per_month:250})};
      appendFileSync('calls','x');
      return {ok:true,json:async()=>({search_metadata:{status:'Success'},best_flights:[{price:877,flights:[
        {flight_number:'G3 123',airline:'GOL',departure_airport:{id:'AJU',time:'2027-01-10 10:00'},arrival_airport:{id:'GRU',time:'2027-01-10 12:00'}}]}]})};
    };
    if(process.argv.includes('--resume')){
      const timer=setInterval(()=>{
        if(JSON.parse(readFileSync('data/deferred-alerts.json','utf8')).length===0){clearInterval(timer);process.emit('SIGINT')}
      },40);
      timer.unref();
    }`);
  const run=(clock,arg)=>{
    const result=spawnSync(process.execPath,['--import','./mock.mjs','src/cli.js',arg],{cwd:dir,encoding:'utf8',timeout:7000,
      env:{...process.env,CLOCK:clock,SERPAPI_API_KEY:'fake',TELEGRAM_CHAT_ID:'999999',TELEGRAM_BOT_TOKEN:'fake'}});
    assert.equal(result.status,0,result.stderr+result.stdout);
  };
  const get=f=>readFile(join(dir,f),'utf8');
  run(offer.checkedAt,'--once');
  const pending=await get('data/deferred-alerts.json');
  assert.equal(JSON.parse(pending).length,1);
  for(let i=0;i<2;i++){
    await writeFile(join(dir,'data/runtime.json'),JSON.stringify({provider:'serpapi',nextRunAt:'2027-01-02T12:00:00Z'}));
    run(now.toISOString(),'--resume');
    assert.deepEqual(JSON.parse(await get('data/deferred-alerts.json')),[]);
    if(i===0)await writeFile(join(dir,'data/deferred-alerts.json'),pending);
  }
  assert.equal(await get('sent'),'123456');
  assert.equal(await get('calls'),'x');
});

test('dez viagens recebem oportunidade com saldo pequeno e metas não anulam o rodízio',async()=>{
  const {prioritize,fitConfirmations}=await import('../src/planner.js');
  const items=Array.from({length:10},(_,i)=>({
    routeId:'r'+i,route:{maxPrice:i===9?1000:200},price:i===9?1020:500+i,
    day:'2027-01-10',destination:'GRU',origin:'AJU',returnDate:'2027-01-11'
  }));
  const order=[];
  for(let i=0;i<10;i++){
    const selected=fitConfirmations(prioritize(items,3,order),2);
    assert.equal(selected.length,1);
    order.push(selected[0].routeId);
  }
  assert.equal(order[0],'r9');
  assert.equal(new Set(order).size,10);
  assert.equal(prioritize([{...items[0],lastChecked:12},{...items[0],origin:'VCP',lastChecked:0}],1)[0].origin,'VCP');
});
