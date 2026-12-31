import test from 'node:test';
import assert from 'node:assert/strict';
import { candidates, prioritize, reserveUsage, estimatedCoverage, fitConfirmations } from '../src/planner.js';

test('calendário seleciona datas válidas até 800 inclusive', () => {
  const result = candidates([{ outbound_date: '2026-12-01', price: 800 }, { outbound_date: '2026-12-02', price: 801 }, { outbound_date: '2026-11-01', price: 100 }, { outbound_date: '2026-12-01', price: '700' }, { outbound_date: '2026-12-01', price: 0 }], 'GRU', ['2026-12-01', '2026-12-02'], 800);
  assert.deepEqual(result, [{ day: '2026-12-01', destination: 'GRU', price: 800 }]);
});

test('prioriza menores preços, remove repetidos e limita confirmações', () => {
  const items = [{ day: '2026-12-01', destination: 'GRU', price: 790 }, { day: '2026-12-01', destination: 'GRU', price: 700 }, { day: '2026-12-02', destination: 'CGH', price: 750 }];
  assert.deepEqual(prioritize(items, 1), [{ day: '2026-12-01', destination: 'GRU', price: 700 }]);
  assert.deepEqual(prioritize([], 3), []);
});

test('reserva consultas antes do envio e bloqueia acima do orçamento', async () => {
  const state = { requests: 239 };
  let saved;
  await reserveUsage(state, 240, async value => { saved = { ...value }; });
  assert.equal(saved.requests, 240);
  await assert.rejects(reserveUsage(state, 240, async () => assert.fail()), /Limite local/);
  assert.equal(state.requests, 240);
  await assert.rejects(reserveUsage({ requests: -1 }, 240, async () => {}), /inválido/);
});

test('falha ao persistir reserva impede prosseguir', async () => {
  await assert.rejects(reserveUsage({ requests: 0 }, 240, async () => { throw new Error('disco'); }), /disco/);
});

test('candidatos de ida e volta preservam return_date da API ou calculam pela duração', () => {
  const result = candidates(
    [{ outbound_date: '2026-12-01', return_date: '2026-12-08', price: 1200 }, { outbound_date: '2026-12-02', price: 1100 }],
    'GRU',
    ['2026-12-01', '2026-12-02'],
    1500,
    7
  );
  assert.deepEqual(result, [
    { day: '2026-12-01', returnDate: '2026-12-08', destination: 'GRU', price: 1200 },
    { day: '2026-12-02', returnDate: '2026-12-09', destination: 'GRU', price: 1100 }
  ]);
  assert.deepEqual(prioritize(result, 1), [{ day: '2026-12-02', returnDate: '2026-12-09', destination: 'GRU', price: 1100 }]);
});

test('descarta volta incompatível com a permanência configurada', () => {
  const day = '2027-05-01';
  for (const return_date of ['2027-05-10', '2027-04-30', 'inválida']) {
    assert.deepEqual(candidates([{ outbound_date: day, return_date, price: 700 }], 'GRU', [day], Infinity, 7), []);
  }
});

test('saldo prioriza confirmações completas e aproveita o restante para ida simples', () => {
  const rt = { returnDate: '2027-05-08' };
  const ow = { day: '2027-05-01' };
  assert.deepEqual(fitConfirmations([rt, rt, ow], 3), [rt, ow]);
  assert.deepEqual(fitConfirmations([rt, ow], 1), [ow]);
  assert.deepEqual(fitConfirmations([rt], 1), []);
});

test('autonomia usa até sete ciclos, saldo e intervalo sem inventar dados', () => {
  assert.equal(estimatedCoverage([], 240, 720), null);
  assert.deepEqual(estimatedCoverage([50, 2, 4, 3, 3, 3, 3, 3], 30, 720),
    { average: 3, cycles: 10, days: 5, samples: 7 });
  assert.equal(estimatedCoverage([3], 2, 720).cycles, 0);
});
