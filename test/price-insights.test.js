import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPriceStats, priceInsightFor, bestDayOffer } from '../src/price-insights.js';
import { message } from '../src/core.js';

test('calcula menor preço histórico, desconto abaixo da média e melhor dia', () => {
  const records = [
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1500, departure: '2027-01-10T09:00:00' },
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1400, departure: '2027-01-12T09:00:00' },
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1000, departure: '2027-01-14T09:00:00' }
  ];
  const stats = buildPriceStats(records);
  // Média = 1300; 1000 é menor histórico e 23% abaixo da média
  const low = priceInsightFor(records[2], stats);
  assert.equal(low.isHistoricalLow, true);
  assert.equal(low.discountPct, 23);

  // Modo estrito (comparação contra histórico anterior antes de gravar nova cotação)
  const strictlyLower = priceInsightFor({ routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 950 }, stats, { strictLowerThanHistory: true });
  assert.equal(strictlyLower.isHistoricalLow, true);
  assert.equal(strictlyLower.discountPct, 27);

  const equalToPrev = priceInsightFor({ routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1000 }, stats, { strictLowerThanHistory: true });
  assert.equal(equalToPrev.isHistoricalLow, false);
  assert.equal(equalToPrev.discountPct, 23);

  // Melhor dia encontrado
  const best = bestDayOffer(records);
  assert.equal(best.departure, '2027-01-14T09:00:00');
  assert.equal(best.price, 1000);
});

test('não gera selos falsos com apenas 1 cotação no histórico', () => {
  const onlyOne = [{ routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 800, departure: '2027-02-01T10:00:00' }];
  const stats = buildPriceStats(onlyOne);
  assert.equal(priceInsightFor(onlyOne[0], stats), null);
});

test('mensagem do Telegram inclui destaque de menor preço histórico e desconto abaixo da média', () => {
  const text = message({
    origin: 'GRU',
    destination: 'MCZ',
    price: 1000,
    departure: '2027-01-14T09:00:00',
    arrival: '2027-01-14T11:50:00',
    carrier: 'GOL',
    stops: 0,
    priceInsight: { isHistoricalLow: true, discountPct: 23, avgPrice: 1300 }
  });
  assert.match(text, /🏆 Menor preço histórico!/);
  assert.match(text, /📉 23% abaixo da média de R\$ 1300\.00/);
});
