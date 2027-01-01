import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { flightPowersPilot } from '../src/flightpowers.js';

const args = ['AJU','GRU','2099-02-10'];
async function setup(t) {
  const dir = pathToFileURL(await mkdtemp(join(tmpdir(),'fp-')) + '/');
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, key: 'teste', request: async () => assert.fail('chamada inesperada') };
}

test('piloto de ida e volta usa uma tentativa por busca e preserva a chave', async t => {
  const opts = await setup(t);
  for (const ret of [undefined,'2099-02-20']) {
    opts.request = async (url, init) => {
      assert.ok(url.endsWith(ret ? '/roundtrip/v1' : '/oneway/v1'));
      assert.ok(!url.includes(opts.key));
      assert.equal(init.headers['x-rapidapi-key'],opts.key);
      const body = JSON.parse(init.body);
      assert.equal(body.currency,'brl');
      assert.equal(body.return_date,ret);
      return Response.json([{...body,...(ret ? {total_price:'R$ 800',total_price_as_number:800} :
        {price:'R$ 300',price_as_number:300})}]);
    };
    assert.equal((await flightPowersPilot(ret ? [...args,ret] : args,opts)).menorPrecoBRL,ret ? 800 : 300);
  }
  assert.equal(JSON.parse(await readFile(new URL('usage-flightpowers.json',opts.dir))).requests,2);
});

test('piloto rejeita moeda divergente e bloqueia após a última tentativa', async t => {
  const opts = await setup(t);
  await writeFile(new URL('usage-flightpowers.json',opts.dir),'{"requests":44}');
  opts.request = async () => Response.json([{from_airport:'AJU',to_airport:'GRU',departure_date:args[2],price:'$25',price_as_number:25}]);
  await assert.rejects(flightPowersPilot(args,opts),/BRL/);
  await assert.rejects(flightPowersPilot(args,opts),/limite/);
});

test('sem chave ou com data inválida não consome cota', async t => {
  const opts = await setup(t);
  await assert.rejects(flightPowersPilot(args,{...opts,key:''}),/FLIGHTPOWERS_API_KEY/);
  await assert.rejects(flightPowersPilot([...args,'2099-02-30'],opts),/data/);
  await assert.rejects(readFile(new URL('usage-flightpowers.json',opts.dir)),{code:'ENOENT'});
});

test('saldo remoto limita o piloto, sem confundir os limites gerais da RapidAPI', async t => {
  const opts = await setup(t);
  opts.request = async () => Response.json([], { headers: {
    'x-ratelimit-requests-limit':'50', 'x-ratelimit-requests-remaining':'5',
    'x-ratelimit-requests-reset':'600', 'x-ratelimit-rapid-free-plans-hard-limit-remaining':'499999'
  }});
  await flightPowersPilot(args,opts);
  const usage = JSON.parse(await readFile(new URL('usage-flightpowers.json',opts.dir)));
  assert.equal(usage.requests,1);
  assert.equal(usage.remote.remaining,5);
  await assert.rejects(flightPowersPilot(args,opts),/limite/);
});

test('HTTP 429 interrompe novas tentativas e não persiste corpo nem chave', async t => {
  const opts = await setup(t);
  opts.request = async () => new Response('segredo',{status:429});
  await assert.rejects(flightPowersPilot(args,opts),/HTTP 429/);
  await assert.rejects(flightPowersPilot(args,opts),/bloqueado/);
  assert.deepEqual(JSON.parse(await readFile(new URL('usage-flightpowers.json',opts.dir))),{requests:1,blocked:true});
});

test('duas buscas concorrentes não disputam o último crédito', async t => {
  const opts = await setup(t);
  await writeFile(new URL('usage-flightpowers.json',opts.dir),'{"requests":44}');
  let calls = 0;
  opts.request = async () => { calls++; return Response.json([]); };
  const results = await Promise.allSettled([flightPowersPilot(args,opts),flightPowersPilot(args,opts)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length,1);
  assert.equal(calls,1);
});

test('falha de rede mantém a reserva e libera a trava', async t => {
  const opts = await setup(t);
  opts.request = async () => { throw Error('offline'); };
  await assert.rejects(flightPowersPilot(args,opts),/offline/);
  opts.request = async () => Response.json([]);
  await flightPowersPilot(args,opts);
  assert.equal(JSON.parse(await readFile(new URL('usage-flightpowers.json',opts.dir))).requests,2);
});

test('tarifas de outros aeroportos e outras datas não entram no menor preço', async t => {
  const opts = await setup(t);
  const row = {from_airport:'Aracaju (AJU)',to_airport:'GRU',departure_date:args[2],price:'R$500',price_as_number:500};
  opts.request = async () => Response.json([row,{...row,to_airport:'CGH',price_as_number:1},
    {...row,departure_date:'2099-02-12',price_as_number:2}]);
  const result = await flightPowersPilot(args,opts);
  assert.equal(result.tarifasBRL,1);
  assert.equal(result.menorPrecoBRL,500);
});
