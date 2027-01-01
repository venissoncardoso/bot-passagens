import test from 'node:test';
import assert from 'node:assert/strict';
import { offerTools } from '../web/offer-tools.js';

const offer = {origin:'AJU',destination:'GRU',departure:'2027-03-05T07:15',price:888,
  checkedAt:'2027-01-01',current:true,url:'private-link'};
function fixture() {
  const db = new Map();
  const storage = () => ({getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)});
  return {db,load:id=>offerTools(id,storage)};
}
const snapshot = (tools,records) => tools.collect(records,()=>null,()=>1100);

test('favoritos acompanham a tarifa mais recente e ficam separados por conta',()=>{
  const {load,db} = fixture();
  load('a').toggle(offer,'favorites');
  const next = {...offer,price:920,checkedAt:'2027-01-02'};
  assert.deepEqual(snapshot(load('a'),[next,offer]).favorites,[next]);
  assert.deepEqual(snapshot(load('b'),[offer]).favorites,[]);
  assert.ok(![...db.values()].join('').includes(offer.url));
  load('a').toggle(next,'favorites');
  assert.deepEqual(snapshot(load('a'),[offer]).favorites,[]);
});

test('comparação limita a três, ordena por preço e permite substituir uma opção',()=>{
  const {load}=fixture();
  const tools=load('a');
  const flights=[950,900,800,700].map((price,i)=>({...offer,price,carrier:String(i)}));
  for (const o of flights) tools.toggle(o,'compare');
  const prices=()=>snapshot(tools,flights).compare.map(o=>o.price);
  assert.deepEqual(prices(),[800,900,950]);
  tools.toggle(flights[0],'compare');
  tools.toggle(flights[3],'compare');
  assert.deepEqual(prices(),[700,800,900]);
  assert.deepEqual(snapshot(load('a'),flights).compare,[]);
});

test('avisos lidos persistem e mudanças de tarifa geram novos avisos',()=>{
  const {load}=fixture();
  const tools=load('a');
  const alerts=snapshot(tools,[offer]).alerts;
  assert.equal(alerts[0].reason,'Meta atingida');
  tools.markRead(alerts);
  assert.equal(snapshot(load('a'),[offer]).alerts[0].unread,false);
  assert.equal(snapshot(load('a'),[{...offer,price:890}]).alerts[0].unread,true);
  assert.equal(snapshot(load('b'),[offer]).alerts[0].unread,true);
});

test('avisos excluem histórico e respeitam meta e avaliação',()=>{
  const tools=fixture().load('a');
  for(const fields of [{ageBand:'older'},{current:false},{comparable:false},{price:1200}])
    assert.deepEqual(snapshot(tools,[{...offer,...fields}]).alerts,[]);
  assert.equal(tools.collect([offer],()=>({score:80}),()=>0).alerts[0].reason,'Boa oportunidade');
});

test('armazenamento bloqueado mantém favoritos em memória',()=>{
  const tools=offerTools('a',()=>{throw Error('blocked')});
  tools.toggle(offer,'favorites');
  assert.deepEqual(snapshot(tools,[offer]).favorites,[offer]);
});
