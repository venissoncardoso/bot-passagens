import test from 'node:test';
import assert from 'node:assert/strict';
import { significantDrop, monitorPerformance } from '../src/alerts.js';
import { message } from '../src/core.js';
import { insightGroupKey } from '../src/price-insights.js';
import '../web/fare-review.js';

const { trend, compare } = globalThis.RadarReview;
const best = { routeId: 'r', origin: 'AJU', destination: 'GRU', price: 900, adults: 1,
  checkedAt: '2027-01-05T14:00Z', departure: '2027-02-04T13:00', arrival: '2027-02-04T16:00', stops: 0, carrier: 'Teste' };

test('compara aeroportos por viagem e datas, sem misturar passageiros, cabines ou voltas', () => {
  const alt = { ...best, destination: 'CGH', price: 990 };
  const other = [{ adults: 2 }, { travelClass: 3 }, { routeId: 'r2' }, { returnDate: '2027-02-10' },
    { departure: '2027-02-05T10:00' }, { current: false }].map(fields => ({ ...best, price: 50, ...fields }));
  assert.deepEqual(compare([alt, ...other, best, { ...alt, price: 1000 }], best), [best, alt]);
  assert.notEqual(insightGroupKey(best), insightGroupKey({ ...best, travelClass: 3 }));
});

test('oportunidade usa mínimos de dias anteriores sem incluir o dia atual ou amostras incompatíveis', () => {
  const history = [1, 2, 3].map(d => ({ ...best, price: 1000, checkedAt: '2027-01-0' + d + 'T14:00Z' }));
  assert.equal(trend(history.slice(1), best).mean, null);
  const result = trend([...history, { ...history[0], price: 1400 }, { ...best, price: 100 },
    { ...history[1], comparable: false, price: 50 }, { ...history[2], origin: 'SSA', price: 10 }], best);
  assert.equal(result.points.length, 3);
  assert.equal(result.mean, 1000);
  assert.equal(Math.round(result.discount), 10);
});

test('queda destaca economia de 10% desde o último envio e não inventa preço inicial', () => {
  assert.equal(significantDrop(undefined, 900), null);
  assert.equal(significantDrop(1000, 901), null);
  const drop = significantDrop(1000, 900);
  assert.deepEqual(drop, { previous: 1000, saved: 100, percent: 10 });
  assert.match(message({ ...best, drop }), /Caiu 10%.*Economia de R\$\s*100,00/);
});

test('desempenho considera apenas os sete últimos ciclos gerais concluídos com consumo', () => {
  assert.equal(monitorPerformance([]), null);
  const cycle = { result: 'success', requests: 3, found: 4, alertsSent: 2, durationMs: 3000 };
  assert.deepEqual(monitorPerformance([ ...Array(7).fill(cycle), { ...cycle, result: 'error', queryFailures: 1 },
    { ...cycle, result: 'interrupted' } ]), { cycles: 7, successful: 6, requests: 21, offers: 28, alerts: 14, failures: 1, averageSeconds: 3 });
});

test('troca de datas, aeroporto e posição no gráfico atualizam a tarifa exibida', t => {
  const element = tag => ({
    tag, children: [], attrs: {}, listeners: {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(key, value) { this.attrs[key] = value; },
    addEventListener(name, handler) { this.listeners[name] = handler; },
    querySelectorAll(tag) { return this.children.filter(child => child.tag === tag); }
  });
  const box = element('section');
  globalThis.document = { getElementById: () => box, createElement: element, createElementNS: (_, tag) => element(tag) };
  t.after(() => { delete globalThis.document; });
  const other = { ...best, destination: 'CGH', price: 980 };
  const later = { ...best, departure: '2027-02-06T08:00', price: 1200 };
  globalThis.RadarReview.render([best, other, later], [{ ...other, price: 1040, checkedAt: '2027-01-01T12:00Z' }]);
  const [select, body] = box.children;
  const [, , list, chart] = body.children;
  list.children[1].listeners.click();
  assert.equal(list.children[1].attrs['aria-pressed'], 'true');
  const range = chart.children.find(c => c.tag === 'input');
  range.value = '0';
  range.listeners.input();
  assert.match(range.attrs['aria-valuetext'], /CGH.*01\/01\/2027.*1\.040/);
  select.value = '1';
  select.listeners.change();
  assert.match(body.children[1].textContent, /06\/02\/2027/);
  assert.equal(body.children[2].children.length, 1);
});
