import test from 'node:test';
import assert from 'node:assert/strict';
import { prioritize } from '../src/planner.js';
import { currentOffers, matchesFilters, offerMatchesRoute, dates } from '../src/core.js';
import { buildPriceStats, priceInsightFor } from '../src/price-insights.js';
import { evaluateDailyDigests } from '../src/daily-digest.js';
import { signTelegramLink, verifyTelegramLink } from '../src/telegram-links.js';

test('prioritize distribui slots entre rotas distintas sem deixar rotas mais caras sem confirmação', () => {
  const eligible = [
    { routeId: 'barata', origin: 'AJU', destination: 'SSA', day: '2027-01-10', price: 350 },
    { routeId: 'barata', origin: 'AJU', destination: 'SSA', day: '2027-01-11', price: 360 },
    { routeId: 'barata', origin: 'AJU', destination: 'SSA', day: '2027-01-12', price: 370 },
    { routeId: 'cara', origin: 'GRU', destination: 'LIS', day: '2027-01-10', price: 3800 },
    { routeId: 'cara', origin: 'GRU', destination: 'LIS', day: '2027-01-11', price: 3900 }
  ];
  const picked = prioritize(eligible, 3);
  assert.equal(picked.length, 3);
  assert.equal(picked[0].routeId, 'barata');
  assert.equal(picked[1].routeId, 'cara');
  assert.equal(picked[1].price, 3800);
  assert.equal(picked[2].routeId, 'barata');
});

test('matchesFilters valida returnLeg e offerMatchesRoute valida roundTripDays', () => {
  const offer = {
    origin: 'AJU', destination: 'GRU', departure: '2027-04-09T10:00', returnDate: '2027-04-11',
    stops: 0, durationMinutes: 170, carrier: 'LATAM', adults: 1,
    returnLeg: { stops: 1, durationMinutes: 320, carrier: 'LATAM' }
  };
  assert.equal(matchesFilters(offer, { maxStops: 0 }), false);
  assert.equal(matchesFilters(offer, { maxDurationHours: 4 }), false);
  assert.equal(matchesFilters({ ...offer, returnLeg: { stops: 0, durationMinutes: 165, carrier: 'LATAM' } }, { maxStops: 0, maxDurationHours: 4 }), true);

  const flexRoute = { origins: ['AJU'], destinations: ['GRU'], tripType: 'round_trip', roundTripDays: 5, startDate: '2027-04-01', endDate: '2027-04-30', adults: 1 };
  assert.equal(offerMatchesRoute(offer, flexRoute), false);
  assert.equal(offerMatchesRoute({ ...offer, returnDate: '2027-04-14' }, flexRoute), true);

  // Ida e volta exata também respeita departureWeekdays
  // 2027-04-09 é sexta-feira (5)
  assert.deepEqual(dates({ tripType: 'round_trip', roundTripDays: null, startDate: '2027-04-09', endDate: '2027-04-11', timezone: 'America/Fortaleza', departureWeekdays: [1] }, new Date('2026-12-16T12:00:00Z')), []);
  assert.deepEqual(dates({ tripType: 'round_trip', roundTripDays: null, startDate: '2027-04-09', endDate: '2027-04-11', timezone: 'America/Fortaleza', departureWeekdays: [5] }, new Date('2026-12-16T12:00:00Z')), ['2027-04-09']);
});

test('price-insights agrupa por fuso horário local (evita falso 2 dias entre 19h e 22h BRT) e separa rotas editadas', () => {
  const sameBrtDay = [
    // 19:00 BRT = 22:00 UTC do dia 16
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 1100, departure: '2027-04-09T10:00', checkedAt: '2026-12-16T22:00:00Z', adults: 1 },
    // 22:00 BRT = 01:00 UTC do dia 17 (ainda é dia 16 em America/Fortaleza!)
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 900, departure: '2027-04-09T10:00', checkedAt: '2026-12-17T01:00:00Z', adults: 1 }
  ];
  const stats = buildPriceStats(sameBrtDay, { timeZone: 'America/Fortaleza' });
  assert.equal(priceInsightFor(sameBrtDay[1], stats, { timeZone: 'America/Fortaleza' }), null);

  // Mudar destino na mesma rota (mesmo routeId) não mistura histórico antigo
  const edited = [
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 1500, departure: '2027-04-09T10:00', checkedAt: '2026-12-14T15:00:00Z', adults: 1 },
    { routeId: 'r1', origin: 'AJU', destination: 'GIG', price: 900, departure: '2027-04-09T10:00', checkedAt: '2026-12-16T15:00:00Z', adults: 1 }
  ];
  const editedStats = buildPriceStats(edited, { timeZone: 'America/Fortaleza' });
  assert.equal(priceInsightFor(edited[1], editedStats, { timeZone: 'America/Fortaleza' }), null);
});

test('daily-digest ignora rotas expiradas e ofertas fora dos filtros ou no passado', () => {
  const now = new Date('2026-12-20T22:05:00Z'); // 19:05 em Fortaleza
  const routes = [
    { id: 'exp', name: 'Expirada', enabled: true, origins: ['AJU'], destinations: ['GRU'], startDate: '2026-12-01', endDate: '2026-12-10', dailyDigestEnabled: true, dailyDigestTime: '19:00', adults: 1 },
    { id: 'ok', name: 'Direto', enabled: true, origins: ['AJU'], destinations: ['GRU'], startDate: '2027-01-01', endDate: '2027-01-31', maxStops: 0, dailyDigestEnabled: true, dailyDigestTime: '19:00', adults: 1 }
  ];
  const records = [
    { routeId: 'exp', origin: 'AJU', destination: 'GRU', price: 500, departure: '2026-12-05T10:00', stops: 0, adults: 1 },
    { routeId: 'ok', origin: 'AJU', destination: 'GRU', price: 700, departure: '2027-01-10T10:00', stops: 1, adults: 1 }, // fora de maxStops=0
    { routeId: 'ok', origin: 'AJU', destination: 'GRU', price: 950, departure: '2027-01-12T10:00', stops: 0, adults: 1 }
  ];
  for (const record of records) record.checkedAt = now.toISOString();
  records.push({ ...records[2], price: 100, checkedAt: '2026-12-19T22:04:00Z', key: 'antigo' },
    { ...records[2], price: 500, checkedAt: '2026-12-20T20:00:00Z' },
    { ...records[2], price: 200, checkedAt: undefined });
  const res = evaluateDailyDigests({ routes, records, timezone: 'America/Fortaleza', prevState: {}, now });
  assert.equal(res.digests.length, 1);
  assert.equal(res.digests[0].routeId, 'ok');
  assert.equal(res.digests[0].price, 950);
});

test('signTelegramLink sempre inclui expiração e verifyTelegramLink rejeita tokens sem claim e', () => {
  const secret = '123456:segredo-exp';
  const token = signTelegramLink(secret, { chatId: '524372768', name: 'Admin' });
  const parsed = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
  assert.ok(Number.isInteger(parsed.e));
  assert.ok(verifyTelegramLink(secret, token));
});

test('rotas não atendidas ganham prioridade mesmo com preços estáveis', () => {
  const items = [1, 2, 3, 4].map(price => ({ routeId: String(price), price, day: '2027-01-01', destination: 'GRU' }));
  const first = prioritize(items, 3).map(i => i.routeId);
  assert.deepEqual(prioritize(items, 3, first).map(i => i.routeId), ['4', '1', '2']);
  assert.deepEqual(prioritize(items, 2, ['3', '4', '1', '2']).map(i => i.routeId), ['3', '4']);
});

test('recomendações usam o preço mais recente e exigem confirmação da volta', () => {
  const now = new Date('2027-04-01T12:00Z');
  const route = { id: 'r', tripType: 'round_trip', roundTripDays: 7, returnTimeStart: '18:00' };
  const offer = { routeId: 'r', key: 'voo', price: 650, departure: '2027-05-01T10:00',
    returnDate: '2027-05-08', checkedAt: '2027-03-31T12:00Z',
    returnLeg: { departure: '2027-05-08T19:00', arrival: '2027-05-08T21:00', stops: 0 } };
  const latest = { ...offer, price: 890, checkedAt: '2027-04-01T11:00Z' };
  const select = records => currentOffers(records, [route], 'America/Fortaleza', now);
  assert.deepEqual(select([latest, offer]), [latest]);
  assert.deepEqual(select([{ ...offer, checkedAt: '2027-03-31T11:59Z' }]), []);
  assert.deepEqual(select([{ ...offer, returnLeg: undefined }]), []);
  assert.deepEqual(select([{ ...offer, returnLeg: { ...offer.returnLeg, departure: '2027-05-09T19:00' } }]), []);
  assert.deepEqual(select([offer, { ...latest, returnLeg: { ...offer.returnLeg, departure: '2027-05-08T15:00' } }]), []);
});
