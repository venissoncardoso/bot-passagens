import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { provider } from '../src/services.js';
import { localControl, missingCredentials, cleanConfig } from '../src/local-control.js';
import { providerSettings } from '../src/provider-settings.js';
import { dashboardServer } from '../src/dashboard.js';

const settings = { flightProvider: 'searchapi', searchApiBudget: 3, requestBudget: 240, economyEnabled: true };
const options = { providerName: 'searchapi' };
const env = { SEARCHAPI_API_KEY: 'fake-search', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: '123456' };

test('SearchApi exige ativação explícita, limite e credencial independente', () => {
  assert.equal(providerSettings({}).id, 'serpapi');
  assert.throws(() => providerSettings({ ...settings, searchApiBudget: 0 }), /limite/);
  assert.throws(() => providerSettings({ flightProvider: 'outro' }), /inválido/);
  assert.throws(() => provider({ SERPAPI_API_KEY: 'fake' }, undefined, options), /SEARCHAPI_API_KEY/);
  assert.throws(() => provider(env), /SERPAPI_API_KEY/);
});

test('SearchApi mantém só ida em BRL, reutiliza consultas e não aceita erro como lista vazia', async t => {
  let calls = 0, hits = 0;
  const api = provider(env, () => { calls++; }, { ...options, cacheEnabled: () => true, onHit: () => { hits++; } });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://www.searchapi.io');
    assert.equal(init.headers.Authorization, 'Bearer fake-search');
    assert.equal(u.searchParams.get('currency'), 'BRL');
    assert.equal(u.searchParams.get('flight_type'), 'one_way');
    assert.equal(u.searchParams.has('return_date'), false);
    assert.equal(u.searchParams.has('api_key'), false);
    return { ok: true, json: async () => calls === 1 ? { best_flights: [] } : { error: 'fake-search' } };
  });
  for (let i = 0; i < 2; i++) assert.deepEqual(await api({ origin: 'AJU' }, 'GRU', '2027-01-01'), []);
  assert.equal(hits, 1);
  await assert.rejects(api({ origin: 'AJU' }, 'CGH', '2027-01-01'), e => !e.message.includes('fake-search'));
  assert.equal(calls, 2);
});

test('ciclo SearchApi confirma ida e volta, preserva cota da SerpAPI e interrompe ao atingir o teto', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-searchapi-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const base = pathToFileURL(dir + '/');
  await cp(new URL('../src/', import.meta.url), join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, 'data'));
  await writeFile(join(dir, 'package.json'), '{"type":"module"}');
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const config = cleanConfig({ ...settings, origin: 'AJU', destinations: ['GRU'], tripType: 'round_trip',
    roundTripDays: 7, startDate: day(10), endDate: day(12), adults: 2, travelClass: 3,
    timezone: 'America/Sao_Paulo', intervalMinutes: 720, maxDetailsPerCycle: 1 });
  await writeFile(join(dir, 'config.json'), JSON.stringify(config));
  await writeFile(join(dir, 'data/usage.json'), '{"requests":111}');
  assert.deepEqual(await missingCredentials(base, env, config), []);
  const mock = `
    import assert from 'node:assert/strict';
    import { appendFileSync } from 'node:fs';
    globalThis.fetch = async (input, opts) => {
      const u = new URL(input), q = u.searchParams;
      if (u.hostname === 'api.telegram.org') return { ok: true, json: async () => ({ ok: true }) };
      assert.equal(u.hostname, 'www.searchapi.io');
      assert.equal(opts.headers.Authorization, 'Bearer fake-search');
      assert.equal(q.get('travel_class'), 'business');
      assert.equal(q.get('adults'), '2');
      assert.equal(q.get('flight_type'), 'round_trip');
      appendFileSync('calls', 'x');
      if (q.get('engine') === 'google_flights_calendar') {
        assert.equal(q.get('return_date_end'), '${day(19)}');
        return { ok: true, json: async () => ({ calendar: [
          { departure: '${day(10)}', return: '${day(18)}', price: 400 },
          { departure: '${day(11)}', return: '${day(18)}', price: 900 }
        ] }) };
      }
      assert.equal(q.get('outbound_date'), '${day(11)}');
      assert.equal(q.get('return_date'), '${day(18)}');
      const ret = q.get('departure_token') === 'secret-token';
      const date = ret ? '${day(18)}' : '${day(11)}';
      return { ok: true, json: async () => ({ best_flights: [{ price: ret ? 970 : 900, departure_token: 'secret-token',
        flights: [{ flight_number: 'G3 10', airline: 'GOL',
          departure_airport: { id: ret ? 'GRU' : 'AJU', date, time: '10:00' },
          arrival_airport: { id: ret ? 'AJU' : 'GRU', date, time: '13:00' } }] }] }) };
    };`;
  await writeFile(join(dir, 'mock.mjs'), mock);
  const run = () => spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href,
    join(dir, 'src/cli.js'), '--once'], { cwd: dir, env: { ...process.env, ...env, SERPAPI_API_KEY: '' }, encoding: 'utf8', timeout: 15000 });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const raw = await readFile(join(dir, 'data/history.jsonl'), 'utf8');
  assert.doesNotMatch(raw, /fake-search|secret-token/);
  const offer = JSON.parse(raw);
  assert.equal(offer.environment, 'searchapi');
  assert.equal(offer.price, 970);
  assert.equal(offer.returnLeg.departure, day(18) + 'T10:00');
  const controller = localControl(base);
  assert.deepEqual((await controller.get()).usage, { requests: 3, budget: 3 });
  assert.equal(run().status, 1);
  assert.equal(await readFile(join(dir, 'calls'), 'utf8'), 'xxx');
  const server = dashboardServer({ base, controller });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const data = await (await fetch('http://127.0.0.1:' + server.address().port + '/api/dashboard')).json();
    assert.equal(data.provider, 'SearchApi');
    assert.equal(data.usage.requests, 3);
  } finally { await new Promise(resolve => server.close(resolve)); }
  await assert.rejects(controller.resetUsage(), /sem renovação/);
  assert.equal((await controller.get()).usage.requests, 3);
  assert.equal(JSON.parse(await readFile(join(dir, 'data/usage.json'), 'utf8')).requests, 111);
});
