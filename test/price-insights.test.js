import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPriceStats, priceInsightFor, bestDayOffer, buildPriceCalendar } from '../src/price-insights.js';
import { message } from '../src/core.js';

test('calcula menor preço entre dias distintos usando apenas o menor preço diário', () => {
  const records = [
    // Dia 1: voo barato 1500 e voo caro 2900 na mesma busca (o caro não pode inflar a média)
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 2900, departure: '2027-01-10T09:00:00', checkedAt: '2026-12-10T10:00:00Z' },
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1500, departure: '2027-01-10T09:00:00', checkedAt: '2026-12-10T10:05:00Z' },
    // Dia 2: menor do dia = 1400
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1400, departure: '2027-01-12T09:00:00', checkedAt: '2026-12-11T10:00:00Z' },
    // Dia 3: menor do dia = 1000
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1000, departure: '2027-01-14T09:00:00', checkedAt: '2026-12-12T10:00:00Z' }
  ];
  const stats = buildPriceStats(records);
  // Média dos mínimos diários = (1500 + 1400 + 1000) / 3 = 1300; 1000 é menor em 3 dias e 23% abaixo da média diária
  const low = priceInsightFor(records[3], stats);
  assert.equal(low.isHistoricalLow, true);
  assert.equal(low.discountPct, 23);
  assert.equal(low.days, 3);

  // Modo estrito em um 4º dia (comparação contra os 3 dias anteriores)
  const strictlyLower = priceInsightFor({ routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 950, checkedAt: '2026-12-13T10:00:00Z' }, stats, { strictLowerThanHistory: true });
  assert.equal(strictlyLower.isHistoricalLow, true);
  assert.equal(strictlyLower.discountPct, 27);
  assert.equal(strictlyLower.days, 4);

  const equalToPrev = priceInsightFor({ routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1000, checkedAt: '2026-12-13T10:00:00Z' }, stats, { strictLowerThanHistory: true });
  assert.equal(equalToPrev.isHistoricalLow, false);
  assert.equal(equalToPrev.discountPct, 23);

  // Melhor dia encontrado
  const best = bestDayOffer(records);
  assert.equal(best.departure, '2027-01-14T09:00:00');
  assert.equal(best.price, 1000);
});

test('não gera selos falsos com consultas apenas no mesmo dia ou preço estável sem queda', () => {
  const sameDay = [
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 2554, departure: '2027-04-09T19:45:00', checkedAt: '2026-12-16T12:00:00Z' },
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 2304, departure: '2027-04-09T10:10:00', checkedAt: '2026-12-16T12:00:00Z' },
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 895, departure: '2027-04-09T17:20:00', checkedAt: '2026-12-16T12:00:00Z' }
  ];
  const sameDayStats = buildPriceStats(sameDay);
  assert.equal(priceInsightFor(sameDay[2], sameDayStats), null);
  assert.equal(priceInsightFor({ ...sameDay[2], price: 850 }, sameDayStats, { strictLowerThanHistory: true, currentDay: '2026-12-16' }), null);

  const flatTwoDays = [
    { routeId: 'r2', origin: 'AJU', destination: 'GRU', price: 895, departure: '2027-04-09T17:20:00', checkedAt: '2026-12-15T12:00:00Z' },
    { routeId: 'r2', origin: 'AJU', destination: 'GRU', price: 895, departure: '2027-04-09T17:20:00', checkedAt: '2026-12-16T12:00:00Z' }
  ];
  const flatStats = buildPriceStats(flatTwoDays);
  assert.equal(priceInsightFor(flatTwoDays[1], flatStats), null);
});

test('mensagem do Telegram inclui destaque de menor preço nos dias monitorados e média diária', () => {
  const text = message({
    origin: 'GRU',
    destination: 'MCZ',
    price: 1000,
    departure: '2027-01-14T09:00:00',
    arrival: '2027-01-14T11:50:00',
    carrier: 'GOL',
    stops: 0,
    priceInsight: { isHistoricalLow: true, discountPct: 23, avgPrice: 1300, days: 4 }
  });
  assert.match(text, /🏆 Menor preço nos 4 dias monitorados!/);
  assert.match(text, /📉 23% abaixo da média diária de R\$ 1\.300,00/);
});

test('buildPriceCalendar agrupa por dia/mês, marca o menor dia e classifica faixas de preço', () => {
  const records = [
    { origin: 'GRU', destination: 'MCZ', price: 1800, departure: '2027-01-05T08:00:00' },
    { origin: 'GRU', destination: 'MCZ', price: 1400, departure: '2027-01-10T08:00:00' },
    { origin: 'GRU', destination: 'MCZ', price: 1000, departure: '2027-01-14T08:00:00' },
    { origin: 'GRU', destination: 'MCZ', price: 1200, departure: '2027-01-14T15:00:00' },
    { origin: 'GRU', destination: 'MCZ', price: 1300, departure: '2027-02-02T08:00:00' }
  ];
  const cal = buildPriceCalendar(records);
  assert.deepEqual(cal.months, ['2027-01', '2027-02']);
  assert.equal(cal.bestDay, '2027-01-14');
  assert.equal(cal.minPrice, 1000);
  assert.equal(cal.days.get('2027-01-14').isBest, true);
  assert.equal(cal.days.get('2027-01-14').count, 2);
  assert.equal(cal.days.get('2027-01-14').tier, 'low');
  assert.equal(cal.days.get('2027-01-10').tier, 'mid');
  assert.equal(cal.days.get('2027-01-05').tier, 'high');
});

test('indicadores excluem cotações incompatíveis e agrupam pela data local do monitor', () => {
  const base = { origin: 'AJU', destination: 'GRU', price: 800, checkedAt: '2027-02-01T23:00:00Z' };
  const stats = buildPriceStats([base, { ...base, checkedAt: '2027-02-02T01:00:00Z', price: 750 },
    { ...base, checkedAt: '2027-01-31T18:00:00Z', price: 100, comparable: false }],
    { timeZone: 'America/Sao_Paulo' });
  const [group] = stats.values();
  assert.equal(group.days, 1);
  assert.equal(group.dailyMin.get('2027-02-01'), 750);
});
