import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPriceStats, fareAdvice } from '../src/price-insights.js';
import { message } from '../src/offer-message.js';

const offer = { routeId: 'r', origin: 'GRU', destination: 'REC', departure: '2027-02-01T12:00', arrival: '2027-02-01T15:00', checkedAt: '2027-01-11T12:00Z', price: 800, stops: 0, carrier: 'Test' };
const stats = (prices, sample = offer, extra = []) => buildPriceStats([...prices.map((price, i) => ({
  ...sample, price, checkedAt: '2027-01-' + String(10-i).padStart(2,'0') + 'T12:00Z'
})), ...extra], { byDate: true, timeZone: 'UTC' });
const advice = (history, changes = {}, target = null) => fareAdvice({ ...offer, ...changes }, history, target, 'UTC');

test('exclui dia atual, futuro, duplicatas e viagens diferentes', () => {
  const h = stats([1000,1000], offer, [offer, ...[{adults:2},{travelClass:2},{routeId:'b'},{returnDate:'2027-02-05'},{departure:'2027-02-02'},{comparable:false},{checkedAt:'2027-01-12'},{checkedAt:'2027-01-10'}].map(x=>({...offer,checkedAt:'2027-01-08',...x}))]);
  assert.equal(advice(h), null);
});

test('mediana das menores tarifas diarias e meta no alerta', () => {
  const h = stats([2000,1000,1500], offer, [{...offer,price:1000,checkedAt:'2027-01-08'}]);
  const a = advice(h);
  assert.equal(a.saving,200);
  assert.equal(a.confidence,'baixa');
  assert.equal(a.trend,null);
  assert.match(message({...offer,advice:a}),/Considerar compra.*200,00/);
  assert.equal(advice(h,{},700).action,'Acompanhar');
});

test('queda permite aguardar apenas com antecedencia e fora da meta', () => {
  const h = stats([900,900,900,1100,1100,1100]);
  assert.equal(advice(h,{price:1050}).action,'Aguardar');
  assert.equal(advice(h,{price:1050},1100).action,'Considerar compra');
  const near = {...offer,departure:'2027-01-18',price:1200};
  assert.equal(advice(stats([900,900,900,1100,1100,1100],near),near).action,'Acompanhar');
});

test('alta, estabilidade e confianca', () => {
  assert.equal(advice(stats([1200,1200,1200,900,900,900])).trend,'alta');
  const a = advice(stats(Array(10).fill(1000)));
  assert.equal(a.confidence,'alta');
  assert.equal(a.trend,'estável');
});
