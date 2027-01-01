import test from 'node:test';
import assert from 'node:assert/strict';
import { quotaOverview } from '../src/quotas.js';

test('cotas independentes, sem revelar chaves nem permitir saldo negativo', async () => {
  const quotas = await quotaOverview({ flightProvider: 'searchapi', searchApiBudget: 10 },
    { SEARCHAPI_API_KEY: 'privada' }, async c => ({ requests: c.flightProvider === 'serpapi' ? 130 : 11 }));
  assert.deepEqual(quotas.map(q => [q.active, q.configured, q.remaining]), [[false,false,110],[false,false,34],[true,true,0]]);
  assert.ok(!JSON.stringify(quotas).includes('privada'));
});

test('limite desativado não requer arquivo e contador ilegível não concede saldo', async () => {
  const read = async c => {
    if (c.flightProvider === 'searchapi') throw new SyntaxError();
    return { requests: -1 };
  };
  assert.deepEqual((await quotaOverview({}, {}, read)).map(q => q.remaining), [null,null,0]);
  assert.equal((await quotaOverview({ searchApiBudget: 5 }, {}, read))[2].remaining, null);
});
