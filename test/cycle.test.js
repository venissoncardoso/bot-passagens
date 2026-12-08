import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, writeFile, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('--once retorna erro e persiste falha do Telegram sem gravar alerta como enviado', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-'));
  try {
    await cp(new URL('../src/', import.meta.url), join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({ origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day, timezone: 'America/Fortaleza', adults: 1, maxPrice: null, intervalMinutes: 720, requestBudget: 240 }));
    const mock = `globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') return {ok:false,status:503};
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      const data = url.searchParams.get('engine') === 'google_flights_calendar'
        ? {search_metadata:{status:'Success'}, prices:[{outbound_date:'${day}',price:900}]}
        : {search_metadata:{status:'Success'}, best_flights:[{price:900,flights:[{flight_number:'G3 123',airline:'GOL',departure_airport:{id:'AJU',time:'${day} 20:00'},arrival_airport:{id:'GRU',time:'${day} 23:00'}}]}]};
      return {ok:true,json:async()=>data};
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 1, result.stderr);
    const status = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    assert.equal(status.phase, 'stopped');
    assert.equal(status.nextRunAt, null);
    assert.equal(status.lastCycle.queryFailures, 0);
    assert.equal(status.lastCycle.alertFailures, 1);
    assert.equal(status.lastCycle.result, 'error');
    await assert.rejects(readFile(join(dir, 'data', 'alerts.json')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(dir, 'data', 'monitor.lock')), { code: 'ENOENT' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
