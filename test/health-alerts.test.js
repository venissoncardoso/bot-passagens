import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAdminHealthAlerts } from '../src/health-alerts.js';

test('alerta admin ao atingir 80% e 95% da cota sem repetir e rearma ao zerar', () => {
  const r1 = evaluateAdminHealthAlerts({ usageRequests: 150, requestBudget: 240, prevState: {} });
  assert.equal(r1.alerts.length, 0);

  const r2 = evaluateAdminHealthAlerts({ usageRequests: 192, requestBudget: 240, prevState: r1.nextState });
  assert.equal(r2.alerts.length, 1);
  assert.match(r2.alerts[0], /80%/);

  // Não repete em 85%
  const r3 = evaluateAdminHealthAlerts({ usageRequests: 204, requestBudget: 240, prevState: r2.nextState });
  assert.equal(r3.alerts.length, 0);

  // Alerta crítico em 95%
  const r4 = evaluateAdminHealthAlerts({ usageRequests: 228, requestBudget: 240, prevState: r3.nextState });
  assert.equal(r4.alerts.length, 1);
  assert.match(r4.alerts[0], /95%/);

  // Após zerar o contador local (<80%), rearma
  const r5 = evaluateAdminHealthAlerts({ usageRequests: 0, requestBudget: 240, prevState: r4.nextState });
  assert.equal(r5.nextState.lastQuotaLevel, 0);
  const r6 = evaluateAdminHealthAlerts({ usageRequests: 195, requestBudget: 240, prevState: r5.nextState });
  assert.equal(r6.alerts.length, 1);
  assert.match(r6.alerts[0], /81%/);
});

test('alerta admin em 2 falhas consecutivas da API e limpa ao recuperar', () => {
  const f1 = evaluateAdminHealthAlerts({ queryFailures: 2, found: 0, prevState: {} });
  assert.equal(f1.alerts.length, 0);
  assert.equal(f1.nextState.consecutiveFailures, 1);

  const f2 = evaluateAdminHealthAlerts({ queryFailures: 1, found: 0, prevState: f1.nextState });
  assert.equal(f2.alerts.length, 1);
  assert.match(f2.alerts[0], /2 ciclos seguidos/);

  const ok = evaluateAdminHealthAlerts({ queryFailures: 0, found: 4, prevState: f2.nextState });
  assert.equal(ok.alerts.length, 0);
  assert.equal(ok.nextState.consecutiveFailures, 0);
});

test('alerta admin uma única vez por viagem ativa expirada e ignora pausadas', () => {
  const routes = [
    { id: 'r1', name: 'Férias Jan', enabled: true, endDate: '2026-01-10', isExpired: true },
    { id: 'r2', name: 'Pausada', enabled: false, endDate: '2026-01-10', isExpired: true }
  ];
  const e1 = evaluateAdminHealthAlerts({ routes, prevState: {} });
  assert.equal(e1.alerts.length, 1);
  assert.match(e1.alerts[0], /Férias Jan/);
  assert.match(e1.alerts[0], /10\/01\/2026/);

  // Não repete no ciclo seguinte para a mesma data
  const e2 = evaluateAdminHealthAlerts({ routes, prevState: e1.nextState });
  assert.equal(e2.alerts.length, 0);
});
