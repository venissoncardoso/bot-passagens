import test from 'node:test';
import assert from 'node:assert/strict';
import { candidates, prioritize, reserveUsage } from '../src/planner.js';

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
