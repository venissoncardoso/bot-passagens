import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverAlert, cycleResult } from '../src/alerts.js';
import { monitorStatus } from '../src/dashboard.js';

const args = state => ({ state, key: 'flight', channel: 'telegram', price: 700, text: 'test' });
test('falha de envio não altera estado nem persiste sucesso', async () => {
  const state = {};
  await assert.rejects(deliverAlert({ ...args(state), send: async () => { throw Error('envio'); }, persist: async () => assert.fail() }));
  assert.deepEqual(state, {});
});
test('falha de persistência mantém preço anterior e permite nova tentativa', async () => {
  const state = { flight: { telegram: 800 } }; let sends = 0;
  const send = async () => { sends++; };
  await assert.rejects(deliverAlert({ ...args(state), send, persist: async () => { throw Error('disco'); } }));
  assert.equal(state.flight.telegram, 800);
  await deliverAlert({ ...args(state), send, persist: async next => assert.equal(next.flight.telegram, 700) });
  assert.equal(sends, 2); assert.equal(state.flight.telegram, 700);
  assert.equal(await deliverAlert({ ...args(state), send: async () => assert.fail(), persist: async () => assert.fail() }), false);
});
test('falhas de alerta tornam o ciclo malsucedido mesmo com consultas bem sucedidas', () => {
  const cycle = cycleResult({ startedAt: '2026-12-06T10:00:00Z', found: 1, queryFailures: 0, alertFailures: 1, alertsSent: 0 });
  assert.equal(cycle.result, 'error');
  assert.equal(cycleResult({ queryFailures: 0, alertFailures: 0, interrupted: true }).result, 'interrupted');
});
test('painel preserva último resultado e esconde previsão de processo parado', () => {
  const runtime = { phase: 'waiting', nextRunAt: '2026-12-07T00:00:00Z', lastCycle: { result: 'error', alertFailures: 1, secret: 'privado' } };
  const active = monitorStatus(runtime, true);
  assert.equal(active.nextRunAt, runtime.nextRunAt);
  assert.equal(active.lastCycle.alertFailures, 1);
  assert.equal(active.lastCycle.secret, undefined);
  const stopped = monitorStatus({ ...runtime, lastError: 'Configure o .env.' }, false);
  assert.equal(stopped.nextRunAt, null);
  assert.equal(stopped.lastCycle.result, 'error');
  assert.equal(stopped.lastError, 'Configure o .env.');
});
