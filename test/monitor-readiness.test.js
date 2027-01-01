import test from 'node:test';
import assert from 'node:assert/strict';
import { hasMonitorReadyRoute } from '../web/monitor-readiness.js';

const today = '2027-01-01';
const readyRoute = {
  origins: ['AJU'],
  destinations: ['GRU'],
  startDate: '2027-02-01',
  endDate: '2027-02-07'
};

test('habilita monitor apenas quando existe viagem ativa, completa e ainda válida', () => {
  assert.equal(hasMonitorReadyRoute([readyRoute], today), true);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, enabled: false }], today), false);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, origins: [] }], today), false);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, destinations: [] }], today), false);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, startDate: '2026-12-31' }], today), false);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, endDate: '2026-12-31' }], today), false);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, endDate: '' }], today), false);
});

test('aceita configuração legada com origem singular e rejeita datas inválidas', () => {
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, origin: 'AJU', origins: undefined }], today), true);
  assert.equal(hasMonitorReadyRoute([{
    ...readyRoute,
    origins: undefined,
    originSelection: ['AJU'],
    destinations: undefined,
    destinationSelection: ['GRU']
  }], today), true);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, startDate: '2027-02-30' }], today), false);
  assert.equal(hasMonitorReadyRoute([{ ...readyRoute, endDate: '2027-01-31' }], today), false);
});
