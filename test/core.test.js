import test from 'node:test';
import assert from 'node:assert/strict';
import { dates, validate, normalize, shouldAlert } from '../src/core.js';
const config = { origin: 'AJU', destinations: ['GRU', 'CGH', 'VCP'], startDate: '2026-11-21', endDate: '2026-12-08', timezone: 'America/Fortaleza', adults: 1, maxPrice: 800, intervalMinutes: 360 };
test('inclui as 18 datas e o último dia', () => {
  const result = dates(config, new Date('2026-11-21T15:00:00Z'));
  assert.equal(result.length, 18); assert.equal(result.at(-1), '2026-12-08');
});
test('usa Fortaleza na virada UTC e não pesquisa dias passados', () => {
  assert.equal(dates(config, new Date('2026-11-22T01:00:00Z'))[0], '2026-11-21');
  assert.equal(dates(config, new Date('2026-11-23T12:00:00Z'))[0], '2026-11-23');
  assert.deepEqual(dates(config, new Date('2026-12-09T12:00:00Z')), []);
});
test('valida configuração e rejeita datas inexistentes', () => {
  validate(config);
  assert.throws(() => validate({ ...config, startDate: '2026-02-30' }));
  assert.throws(() => validate({ ...config, intervalMinutes: 0 }));
});
test('normaliza preço, aeroportos e horários SerpApi', () => {
 const offer = { price: 800, flights: [{ flight_number: 'G3 1234', airline: 'GOL', departure_airport: { id: 'AJU', time: '2026-12-01 10:00' }, arrival_airport: { id: 'GRU', time: '2026-12-01 13:00' } }] };
 assert.equal(normalize(offer).price, 800);
 assert.equal(normalize(offer).departure, '2026-12-01T10:00');
 assert.equal(normalize({ ...offer, price: '800' }), null);
 assert.equal(normalize({ ...offer, flights: [{}] }), null);
});
test('alerta novo preço ou queda, sem repetir preço igual ou maior', () => {
  assert.equal(shouldAlert(undefined, 800), true);
  assert.equal(shouldAlert(800, 799), true);
  assert.equal(shouldAlert(800, 800), false);
  assert.equal(shouldAlert(799, 800), false);
});

test('permite teto nulo e gera link sem credenciais para a rota e data', async () => {
 const { flightLink, message } = await import('../src/core.js');
 validate({ ...config, maxPrice: null });
 const o = { origin: 'AJU', destination: 'GRU', departure: '2026-12-01T10:00', arrival: '2026-12-01T13:00', price: 1500, carrier: 'GOL', stops: 0, searchUrl: 'https://serpapi.com/search?api_key=segredo' };
 const url = new URL(flightLink(o));
 assert.equal(url.hostname, 'www.google.com');
 assert.match(url.searchParams.get('q'), /AJU.*GRU.*2026-12-01/);
 assert.equal(url.searchParams.has('api_key'), false);
 assert.match(message(o), /1500.00/);
 assert.ok(message(o).includes(url.href));
 const original='https://www.google.com/travel/flights?tfs=example&curr=BRL';
 assert.equal(flightLink({ ...o, searchUrl: original }), original);
});
