import test from 'node:test';
import assert from 'node:assert/strict';
import { offerTools, flightId } from '../web/offer-tools.js';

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

test('duas abas preservam favoritos, remoções e leituras concorrentes sob bloqueio',async()=>{
  const db=new Map();
  const storage=()=>({getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)});
  let chain=Promise.resolve(), calls=0;
  const locks={request(key,fn){ calls++; return chain=chain.then(fn); }};
  const first=offerTools('a',storage,null,locks), second=offerTools('a',storage,null,locks);
  const flights=[offer,{...offer,carrier:'Outra'}];
  await Promise.all([first.toggle(flights[0],'favorites'),second.toggle(flights[1],'favorites')]);
  first.sync([...db.keys()][0]);
  assert.equal(snapshot(first,flights).favorites.length,2);
  await Promise.all([first.toggle(offer,'favorites'),second.markRead(snapshot(second,flights).alerts)]);
  const result=snapshot(offerTools('a',storage),flights);
  assert.deepEqual(result.favorites,[flights[1]]);
  assert.equal(result.alerts.filter(a=>a.unread).length,0);
  assert.equal(calls,4);
});

test('sem Web Locks, alterações sequenciais de abas desatualizadas são mescladas',()=>{
  const {load}=fixture(), a=load('a'), b=load('a');
  const other={...offer,carrier:'Outra'};
  a.toggle(offer,'favorites');
  b.toggle(other,'favorites');
  assert.equal(snapshot(load('a'),[offer,other]).favorites.length,2);
  a.sync('radar.offers.v1.b');
  assert.equal(snapshot(a,[offer,other]).favorites.length,1);
  a.sync(null);
  assert.equal(snapshot(a,[offer,other]).favorites.length,2);
});

test('favorito vencido mostra só a última observação e não entra na comparação ou nos avisos',()=>{
  const tools=fixture().load('a');
  tools.toggle(offer,'favorites');
  tools.toggle(offer,'compare');
  const old={...offer,current:false}, latest={...old,checkedAt:'2027-01-02',price:909};
  const result=snapshot(tools,[latest,old]);
  assert.deepEqual(result.expired,[latest]);
  assert.deepEqual([...result.compare,...result.alerts,...result.favorites],[]);
  assert.deepEqual(snapshot(tools,[old,offer]).expired,[]);
  assert.deepEqual(snapshot(tools,[{...old,comparable:false}]).expired,[]);
  tools.toggle(latest,'favorites');
  assert.deepEqual(snapshot(tools,[old]).expired,[]);
});

test('501 avisos persistem por 30 dias e o formato anterior permanece legível',()=>{
  const {db,load}=fixture(), tools=load('a');
  const flights=Array.from({length:501},(_,i)=>({...offer,routeId:String(i)}));
  tools.markRead(snapshot(tools,flights).alerts);
  const unread=()=>snapshot(load('a'),flights).alerts.filter(a=>a.unread).length;
  assert.equal(unread(),0);
  const [key]=db.keys(), saved=JSON.parse(db.get(key));
  saved.readAt[0]=Date.now()-31*86400000;
  db.set(key,JSON.stringify(saved));
  assert.equal(unread(),1);
  delete saved.readAt;
  db.set(key,JSON.stringify(saved));
  assert.equal(unread(),0);
});

test('sincronização remota migra dados locais uma única vez e evita favorito zumbi após remoção em outro dispositivo',async()=>{
  const db = new Map();
  const storage = () => ({ getItem: k => db.get(k), setItem: (k, v) => db.set(k, v) });
  const other = { ...offer, carrier: 'Outra' };

  // Simula favorito pré-existente da v2.7.2 no localStorage (sem flag synced)
  const localOnly = offerTools('a', storage);
  localOnly.toggle(offer, 'favorites');

  const serverFavs = new Set([flightId(other)]);
  const patches = [];
  const remote = async patch => {
    patches.push(patch);
    if (patch.merge?.favorites) for (const id of patch.merge.favorites) serverFavs.add(id);
    if (patch.addFavorites) for (const id of patch.addFavorites) serverFavs.add(id);
    if (patch.removeFavorites) for (const id of patch.removeFavorites) serverFavs.delete(id);
    return { favorites: [...serverFavs], read: {} };
  };

  // Primeira carga migra local -> servidor e recebe união dos dois dispositivos
  const synced = offerTools('a', storage, null, null, remote);
  await synced.hydrate({ favorites: [...serverFavs], read: {} });
  assert.equal(patches.length, 1);
  assert.ok(patches[0].merge);
  assert.equal(snapshot(synced, [offer, other]).favorites.length, 2);

  // Outro dispositivo remove "offer" no servidor
  serverFavs.delete(flightId(offer));

  // Nova carga neste navegador já sincronizado adota o servidor sem ressuscitar "offer"
  const reloaded = offerTools('a', storage, null, null, remote);
  await reloaded.hydrate({ favorites: [...serverFavs], read: {} });
  assert.equal(patches.length, 1);
  assert.deepEqual(snapshot(reloaded, [offer, other]).favorites, [other]);

  // Ações rápidas enfileiram patches granulares em ordem
  await Promise.all([
    reloaded.toggle(offer, 'favorites'),
    reloaded.toggle(offer, 'favorites')
  ]);
  assert.equal(patches.length, 3);
  assert.deepEqual(patches[1], { addFavorites: [flightId(offer)] });
  assert.deepEqual(patches[2], { removeFavorites: [flightId(offer)] });
  assert.deepEqual(snapshot(reloaded, [offer, other]).favorites, [other]);
});
