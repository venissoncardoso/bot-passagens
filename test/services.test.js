import test from 'node:test';
import assert from 'node:assert/strict';
import { provider } from '../src/services.js';

test('requer chave nova, sem aceitar credenciais antigas', () => {
  assert.throws(() => provider({ AMADEUS_CLIENT_ID: 'antiga' }), /SERPAPI_API_KEY/);
});

test('calendário envia período inteiro, ida e moeda BRL, reservando antes do fetch', async t => {
  let reserved = false;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(reserved, true);
    const u = new URL(url);
    for (const [key, value] of Object.entries({ engine: 'google_flights_calendar', type: '2', currency: 'BRL', arrival_id: 'VCP', date_range_start: '2026-11-21', date_range_end: '2026-12-08' })) assert.equal(u.searchParams.get(key), value);
    return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, prices: [{ outbound_date: '2026-12-01', price: 750 }] }) };
  });
  const search = provider({ SERPAPI_API_KEY: 'fake' }, async () => { reserved = true; });
  assert.equal((await search.calendar({ origin: 'AJU', adults: 1 }, 'VCP', '2026-11-21', '2026-12-08'))[0].price, 750);
});

test('calendário inválido não é tratado como ausência de ofertas', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ search_metadata: { status: 'Success' } }) }));
  await assert.rejects(provider({ SERPAPI_API_KEY: 'fake' }).calendar({ origin: 'AJU', adults: 1 }, 'GRU', '2026-11-21', '2026-12-08'), /inválido/);
});

test('orçamento esgotado impede qualquer chamada de rede', async t => {
  t.mock.method(globalThis, 'fetch', async () => assert.fail('Não deve consultar'));
  const search = provider({ SERPAPI_API_KEY: 'fake' }, async () => { throw new Error('Limite local'); });
  await assert.rejects(search.calendar({ origin: 'AJU', adults: 1 }, 'GRU', '2026-11-21', '2026-12-08'), /Limite local/);
  await assert.rejects(search({ origin: 'AJU', adults: 1 }, 'GRU', '2026-12-01'), /Limite local/);
});

test('pesquisa só ida em BRL com destinos agrupados e combina resultados', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://serpapi.com');
    for (const [k,v] of Object.entries({ engine: 'google_flights', arrival_id: 'GRU,CGH,VCP', departure_id: 'AJU', type: '2', currency: 'BRL', adults: '1', outbound_date: '2026-12-01', api_key: 'fake' })) assert.equal(u.searchParams.get(k),v);
    return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{ price: 799 }], other_flights: [{ price: 850 }] }) };
  });
  const search = provider({ SERPAPI_API_KEY: 'fake' });
  assert.equal((await search({ origin: 'AJU', adults: 1 }, 'GRU,CGH,VCP', '2026-12-01')).length, 2);
});

test('distingue erro do serviço de pesquisa bem sucedida sem voos e refaz consulta sem cache se vier vazia', async t => {
  let payload = { error: 'quota exceeded' };
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => payload }));
  const search = provider({ SERPAPI_API_KEY: 'fake' });
  await assert.rejects(search({ origin: 'AJU', adults: 1 }, 'GRU', '2026-12-01'), /SerpApi/);
  payload = { search_metadata: { status: 'Success' } };
  assert.deepEqual(await search({ origin: 'AJU', adults: 1 }, 'GRU', '2026-12-01'), []);

  // Quando SerpApi devolve cache vazio ("hasn't returned any results"), tenta 1x com no_cache=true
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    calls++;
    const u = new URL(url);
    if (calls === 1) {
      assert.equal(u.searchParams.has('no_cache'), false);
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, error: "Google Flights hasn't returned any results for this query." }) };
    }
    assert.equal(u.searchParams.get('no_cache'), 'true');
    return { ok: true, json: async () => ({ search_metadata: { status: 'Success', google_flights_url: 'https://www.google.com/travel/flights?tfs=ok' }, best_flights: [{ price: 1730 }] }) };
  });
  const retried = await search({ origin: 'AJU', adults: 1 }, 'GRU', '2027-01-08');
  assert.equal(calls, 2);
  assert.equal(retried.length, 1);
  assert.equal(retried[0].price, 1730);
});

test('ida e volta envia type=1, round_trip_days no calendário e return_date na busca detalhada', async t => {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const u = new URL(url);
    seen.push(Object.fromEntries(u.searchParams));
    if (u.searchParams.get('engine') === 'google_flights_calendar') {
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, prices: [{ outbound_date: '2026-12-01', return_date: '2026-12-08', price: 1350 }] }) };
    }
    return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{ price: 1350 }] }) };
  });
  const search = provider({ SERPAPI_API_KEY: 'fake' });
  const cfg = { origin: 'AJU', adults: 2, tripType: 'round_trip', roundTripDays: 7 };
  const cal = await search.calendar(cfg, 'GRU', '2026-12-01', '2026-12-10');
  assert.equal(cal[0].return_date, '2026-12-08');
  const offers = await search(cfg, 'GRU', '2026-12-01', '2026-12-08');
  assert.equal(offers.length, 1);
  assert.equal(seen[0].type, '1');
  assert.equal(seen[0].round_trip_days, '7');
  assert.equal(seen[0].adults, '2');
  assert.equal(seen[1].type, '1');
  assert.equal(seen[1].outbound_date, '2026-12-01');
  assert.equal(seen[1].return_date, '2026-12-08');
});

test('volta diferencia uma lista vazia de erros HTTP 200 e formatos inválidos', async t => {
  let response;
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => response }));
  const api = provider({ SERPAPI_API_KEY: 'fake' });
  const search = () => api.returnFlights({ origin: 'AJU', adults: 1 }, 'GRU', '2027-05-01', '2027-05-08', 'token');
  response = { search_metadata: { status: 'Success' }, best_flights: [] };
  assert.deepEqual(await search(), []);
  response = { search_metadata: { status: 'Error' }, error: 'falha' };
  await assert.rejects(search(), /SerpApi/);
  response = { search_metadata: { status: 'Success' }, other_flights: {} };
  await assert.rejects(search(), /inválida/);
});
