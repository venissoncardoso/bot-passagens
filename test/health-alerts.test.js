import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAdminHealthAlerts, notifyQuotaRisk } from '../src/health-alerts.js';

const prediction = (changes = {}) => ({day:'2027-01-10',providers:[{
  id:'serpapi',label:'SerpAPI',balance:16,rate:4,days:7,todaySpent:0,renewal:'2027-01-20',until:10,...changes
}]});

test('aviso de déficit persiste entre ciclos e escala uma vez perto do esgotamento', async () => {
  const messages = [];
  const send = async text => messages.push(text);
  let state = await notifyQuotaRisk(prediction(),{lastQuotaLevel:80},send);
  assert.equal(state.lastQuotaLevel,80);
  assert.match(messages[0], /SerpAPI.*14\/01\/2027.*24 tentativas.*20\/01\/2027/);
  state = evaluateAdminHealthAlerts({prevState:JSON.parse(JSON.stringify(state))}).nextState;
  await notifyQuotaRisk(prediction(),state,send);
  assert.equal(messages.length,1);
  state = await notifyQuotaRisk(prediction({balance:8}),state,send);
  await notifyQuotaRisk(prediction({balance:1}),state,send);
  assert.equal(messages.length,2);
  await notifyQuotaRisk(prediction({renewal:'2027-02-20',until:41}),state,send);
  assert.equal(messages.length,3);
});

test('falha de envio permite nova tentativa e dados incertos não geram aviso', async () => {
  const state = {};
  const fail = async () => { throw Error('offline'); };
  for (const change of [{id:'searchapi'},{balance:0},{balance:40},{blocked:true},{rate:null},{stale:true},{renewal:null}]) {
    assert.equal(await notifyQuotaRisk(prediction(change),state,fail),state);
  }
  await assert.rejects(notifyQuotaRisk(prediction(),state,fail),/offline/);
  assert.deepEqual(state,{});
  assert.equal((await notifyQuotaRisk(prediction(),state,async()=>{})).forecast.level,1);
});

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
