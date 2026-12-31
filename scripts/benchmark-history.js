// Medição opcional com dados fictícios. Execute com Node 26.
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { HISTORY_LIMIT, readHistory, validHistoryRecord } from '../src/history.js';

async function measure(read, expected) {
  assert.deepEqual(await read(), expected);
  const times = [];
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    const rows = await read();
    times.push(performance.now() - start);
    assert.equal(rows.length, expected.length);
  }
  return times.sort((a, b) => a - b)[5].toFixed(2);
}

const dir = await mkdtemp(join(tmpdir(), 'radar-bench-'));
let db;
try {
  const rows = Array.from({ length: HISTORY_LIMIT }, (_, i) => ({
    key: 'voo-' + i, routeId: 'rota-' + (i % 50), origin: 'AJU', destination: 'GRU',
    adults: 1, carrier: 'Exemplo', stops: 0, durationMinutes: 170, tripType: 'one_way',
    departure: '2028-05-01T10:00', arrival: '2028-05-01T12:50', price: 500 + i % 300,
    checkedAt: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString()
  }));
  const path = join(dir, 'history.jsonl');
  await writeFile(path, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  db = new DatabaseSync(join(dir, 'history.db'));
  db.exec('CREATE TABLE quotes(route TEXT, body TEXT); CREATE INDEX by_route ON quotes(route); BEGIN');
  const insert = db.prepare('INSERT INTO quotes VALUES (?, ?)');
  for (const row of rows) insert.run(row.routeId, JSON.stringify(row));
  db.exec('COMMIT');
  for (const route of [null, 'rota-1']) {
    const select = db.prepare('SELECT body FROM quotes' + (route ? ' WHERE route = ?' : '') + ' ORDER BY rowid');
    const filter = row => !route || row.routeId === route;
    const expected = rows.filter(filter);
    const jsonl = await measure(async () => (await readHistory(path)).records.filter(filter), expected);
    const sqlite = await measure(() => (route ? select.all(route) : select.all())
      .map(row => JSON.parse(row.body)).filter(validHistoryRecord), expected);
    console.log(expected.length + ' registros: JSONL ' + jsonl + ' ms, SQLite ' + sqlite + ' ms');
  }
} finally {
  db?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
