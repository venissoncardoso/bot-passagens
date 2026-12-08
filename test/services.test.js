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

test('distingue erro do serviço de pesquisa bem sucedida sem voos', async t => {
  let payload = { error: 'quota exceeded' };
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => payload }));
  const search = provider({ SERPAPI_API_KEY: 'fake' });
  await assert.rejects(search({ origin: 'AJU', adults: 1 }, 'GRU', '2026-12-01'), /SerpApi/);
  payload = { search_metadata: { status: 'Success' } };
  assert.deepEqual(await search({ origin: 'AJU', adults: 1 }, 'GRU', '2026-12-01'), []);
});
