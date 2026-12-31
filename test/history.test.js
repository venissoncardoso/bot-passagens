import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appendQuote, readHistoryRecords, readHistory, restoreHistory } from '../src/history.js';
import { history } from '../src/dashboard-history.js';
import { belongsToChat } from '../src/core.js';

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'radar-history-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  await mkdir(join(dir, 'data'));
  return pathToFileURL(dir + sep);
}

const quote = { origin: 'AJU', destination: 'GRU', departure: '2028-01-01T14:00',
  price: 520, checkedAt: '2027-11-03T12:00:00Z', routeId: 'r', key: 'interno' };

test('histórico ignora registros inválidos, preserva os últimos e protege campos internos', async t => {
  const base = await setup(t);
  const path = new URL('data/history.jsonl', base);
  assert.deepEqual(await readHistoryRecords(base), []);
  await appendQuote(base, quote);
  await appendFile(path, '{"parcial"\n');
  await appendQuote(base, { ...quote, price: -1 });
  await appendQuote(base, { ...quote, price: 600 });
  const result = await readHistory(path, { limit: 1 });
  assert.deepEqual(result, { skipped: 2, truncated: true, records: [{ ...quote, price: 600 }] });
  const dashboard = await history(path, [{ id: 'r' }]);
  assert.equal(dashboard.records.length, 2);
  assert.ok(dashboard.records.every(item => !('key' in item)));
});

test('restauração substitui o histórico e aceita somente cotações válidas', async t => {
  const base = await setup(t);
  await appendQuote(base, { ...quote, price: 1000 });
  assert.equal(await restoreHistory(base, [null, quote, { ...quote, origin: 'invalida' }]), 1);
  assert.deepEqual(await readHistoryRecords(base), [quote]);
  assert.equal(await restoreHistory(base, []), 0);
  assert.deepEqual(await readHistoryRecords(base), []);
});

test('viagens padrão exigem inclusão explícita e não dão acesso a outro chat', () => {
  assert.equal(belongsToChat({}, '12345'), false);
  assert.equal(belongsToChat({}, '12345', true), true);
  assert.equal(belongsToChat({ telegramChatId: ' 12345 ' }, '12345'), true);
  assert.equal(belongsToChat({ telegramChatId: '99999' }, '12345', true), false);
});

test('painel pessoal recebe exclusivamente o histórico das viagens vinculadas', async t => {
  const base = await setup(t);
  const path = new URL('data/history.jsonl', base);
  await appendQuote(base, quote);
  await appendQuote(base, { ...quote, routeId: 'outra', routeName: 'Privada' });
  await appendQuote(base, { ...quote, routeId: null });
  const options = { onlyOwned: true };
  const mine = await history(path, [{ id: 'r' }], 'America/Sao_Paulo', options);
  assert.deepEqual(mine.records.map(o => o.routeId), ['r']);
  assert.deepEqual((await history(path, [], 'America/Sao_Paulo', options)).records, []);
  assert.equal((await history(path)).records.length, 3);
});
