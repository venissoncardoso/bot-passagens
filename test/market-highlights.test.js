import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { buildPriceStats, departurePatterns, fareAdvice, marketHighlights } from '../src/price-insights.js';
import { message } from '../src/offer-message.js';

const base = { routeId:'a',origin:'GRU',destination:'REC',departure:'2027-02-01T10:00',
  arrival:'2027-02-01T13:00',carrier:'Teste',stops:0,checkedAt:'2027-01-10T12:00Z',
  current:true,ageBand:'fresh',comparable:true,price:750 };
const stats = rows => buildPriceStats(rows,{byDate:true,timeZone:'America/Fortaleza'});

test('painel pessoal abre os links e limpa os destaques quando muda a seleção',async()=>{
  const source = await readFile(new URL('../web/user.js',import.meta.url),'utf8');
  const html = await readFile(new URL('../web/user.html',import.meta.url),'utf8');
  class Element {
    children = [];
    append(child) { this.children.push(child); }
    replaceChildren() { this.children = []; }
    text() { return [this.textContent,...this.children.map(n=>n.text())].join(' '); }
  }
  const elements = new Map();
  const $ = id=>{
    assert.ok(html.includes('id="'+id+'"'));
    if(!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
  };
  const render = vm.runInNewContext(source.slice(source.indexOf('function renderMarket('),source.indexOf('function renderOffers()'))+'\nrenderMarket',
    {$,document:{createElement:()=>new Element()},flightSearchUrl:o=>'https://example.org/'+o.origin,
      brDate:s=>s.slice(0,10),money:n=>'R$ '+n,marketHighlights,departurePatterns});
  const offers = [base,{...base,origin:'CGH',price:850}];
  render(offers,()=>({score:88,action:'Considerar compra',saving:250,confidence:'média',exceptional:true}),stats(offers));
  assert.match($('u-ranking').text(),/Tarifa excepcional/);
  assert.equal($('u-ranking').children[0].children[0].href,'https://example.org/GRU');
  assert.match($('u-alternatives').text(),/100 a menos que CGH/);
  render([],()=>null,new Map());
  assert.doesNotMatch($('u-ranking').text(),/GRU/);
  assert.doesNotMatch($('u-alternatives').text(),/CGH/);
});
const advice = (prices,offer=base) => fareAdvice(offer,stats(prices.map((price,i)=>({
  ...base,checkedAt:`2027-01-0${9-i}T12:00Z`,price
}))),null,'America/Fortaleza');

test('tarifa excepcional exige histórico, desconto, nova mínima e desvio suficiente',()=>{
  const prices = Array(7).fill(1000);
  const a = advice(prices);
  assert.equal(a.exceptional,true);
  assert.match(message({...base,advice:a}),/Tarifa excepcional · Oportunidade 88\/100/);
  assert.equal(advice(prices.slice(1)).exceptional,false);
  assert.equal(advice(prices,{...base,price:750.01}).exceptional,false);
  assert.equal(advice([750,...prices.slice(1)]).exceptional,false);
  assert.equal(advice([800,810,820,1000,1300,1400,1600]).exceptional,false);
});

test('ranking mantém três datas únicas por seleção com nota mínima e desempate por economia',()=>{
  const items = [65,90,90,80,64].map((score,i)=>({...base,departure:'2027-02-0'+(i+1),score,saving:i}));
  const {ranking} = marketHighlights([...items,{...items[0],score:100,price:800},
    {...base,routeId:'b',score:100,ageBand:'older'},{...base,routeId:'c',score:100,current:false}],
    o=>o);
  assert.deepEqual(ranking.map(x=>x.offer.saving),[2,1,3]);
  assert.equal(marketHighlights([items[4]],o=>o).ranking.length,0);
  assert.equal(marketHighlights([items[0]],o=>o).ranking.length,1);
});

test('compara uma ponta por vez e não mistura dias, horários de coleta, trajetos ou passageiros',()=>{
  const alt = {...base,origin:'CGH',price:900,checkedAt:'2027-01-10T13:00Z'};
  const compare = other=>marketHighlights([base,other],()=>null).alternatives;
  assert.equal(compare(alt)[0].difference,150);
  assert.equal(compare({...base,destination:'JPA',price:650})[0].difference,100);
  for(const changes of [{routeId:'b'},{destination:'JPA'},{departure:'2027-02-02'},
    {checkedAt:'2027-01-10T13:01Z'},{adults:2},{travelClass:2},{returnDate:'2027-02-05'},
    {comparable:false},{price:750},{ageBand:'older'}]) {
    assert.equal(compare({...alt,...changes}).length,0);
  }
  assert.equal(marketHighlights([{...base,returnDate:'2027-02-05'},{...alt,returnDate:'2027-02-06'}],()=>null).alternatives.length,0);
});

test('dias de partida usam datas distintas, não o dia local da coleta nem a quantidade de cotações',()=>{
  const rows = ['01','08','15','02','09','16'].map((d,i)=>({...base,departure:'2027-02-'+d,price:[600,650,900,800,810,850][i]}));
  const repeated = Array(50).fill({...rows[2],price:1200});
  const [g] = departurePatterns(stats([...rows,...repeated]));
  assert.deepEqual(g.week,[{key:1,dates:3,price:650},{key:2,dates:3,price:810}]);
  assert.equal(g.months,null);
  assert.deepEqual(departurePatterns(stats([...rows.slice(1),...repeated])),[]);
});

test('meses exigem três períodos do mesmo trecho, mesma classe e duração',()=>{
  const rows = ['02','03','04'].flatMap((m,i)=>['01','02','03'].map(d=>({
    ...base,departure:`2027-${m}-${d}`,returnDate:`2027-${m}-0${Number(d)+5}`,price:[900,600,800][i]})));
  const [g] = departurePatterns(stats(rows));
  assert.equal(g.stay,5);
  assert.deepEqual(g.months.map(x=>x.key),['2027-03','2027-04','2027-02']);
  for(const change of [{returnDate:'2027-02-07'},{origin:'CGH'},{travelClass:2},{comparable:false}]) {
    assert.ok(departurePatterns(stats([{...rows[0],...change},...rows.slice(1)])).every(p=>!p.months));
  }
});
