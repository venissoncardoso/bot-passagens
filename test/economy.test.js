import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { provider } from '../src/services.js';
import { syncAccount, cycleLimit, intervalHours, dueRoutes, scheduleKey, groupRoutes, publicEconomy, nextWait } from '../src/economy.js';

const now = new Date('2027-01-01T12:00Z');
const config = { economyEnabled: true, timezone: 'America/Sao_Paulo', requestBudget: 240 };
const account = { this_month_usage: 0, plan_searches_left: 250, searches_per_month: 250,
  plan_renewal_date: '2027-01-31', account_rate_limit_per_hour: 50, this_hour_searches: 2 };

test('sincroniza somente números e datas, limita o gasto e preserva saldo em falhas', async () => {
  const usage = { requests: 240, saved: 9, account: { renewal: '2027-01-01' } };
  assert.ok(await syncAccount(usage, async () => ({ ...account, api_key: 'segredo', email: 'privado' }), now));
  assert.equal(usage.requests, 0);
  assert.equal(usage.saved, 0);
  assert.doesNotMatch(JSON.stringify(usage), /segredo|privado/);
  assert.equal(cycleLimit(usage, config, { now }), 8);
  usage.requests = 4;
  usage.daily.spent = 4;
  assert.equal(cycleLimit(usage, config, { now }), 8);
  assert.equal(cycleLimit(usage, config, { manual: true, now }), 48);
  assert.equal(publicEconomy(usage, true).remaining, 246);
  assert.equal(await syncAccount(usage, async () => ({ error: 'falha' }), now), false);
  assert.equal(await syncAccount(usage, async () => { throw Error(); }, now), false);
  assert.equal(usage.requests, 4);
  assert.equal(cycleLimit(usage, config, { now }), 8);
  assert.equal(publicEconomy(usage, false), null);
});

test('teto rápido, saldo remoto e crédito acumulado para passagens de ida e volta', async () => {
  const usage = { requests: 0 };
  await syncAccount(usage, async () => ({ ...account, this_month_usage: 203, plan_searches_left: 47 }), now);
  assert.equal(cycleLimit(usage, config, { quick: true, now }), 204);
  assert.equal(cycleLimit(usage, config, { now }), 205);
  assert.ok(cycleLimit(usage, config, { now: new Date('2027-01-02T12:00Z') }) >= 206);
  await syncAccount(usage, async () => ({ ...account, plan_searches_left: 0 }), now);
  assert.equal(cycleLimit(usage, config, { manual: true, now }), 0);
});

test('agenda adaptativa protege os próximos 30 dias e limita o intervalo a 96 horas', () => {
  const route = {id:'a',timezone:'America/Fortaleza'};
  const start = new Date('2027-01-01T12:00:00Z');
  const schedule = {[scheduleKey(route)]:start.toISOString()};
  for (const [day,factor,hours] of [['2027-01-31',1.5,12],['2027-02-01',1.25,30],
    ['2027-02-01',1.5,36],['2027-04-01',1.5,72],['2027-07-01',1.5,96]]) {
    const active = [{route,days:[day],intervalFactor:factor}];
    assert.equal(nextWait(active,schedule,100*3600000,start),hours*3600000);
    assert.equal(dueRoutes(active,{},start).length,1);
  }
});

test('agenda respeita faixas, alterações e grupos com filtros locais independentes', () => {
  assert.deepEqual([121,120,61,60,31,30,16,15].map(intervalHours), [72,48,48,24,24,12,12,6]);
  const route = { id: 'a', origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', adults: 1, timezone: config.timezone };
  const item = { route, days: ['2027-01-10'] };
  const schedule = { [scheduleKey(route)]: '2027-01-01T07:00Z' };
  const before = new Date('2027-01-01T12:30Z');
  assert.equal(nextWait([item], schedule, 21600000, before), 1800000);
  assert.equal(nextWait([item], schedule, 60000, before), 60000);
  assert.equal(nextWait([item], {}, 60000, before), 60000);
  assert.equal(dueRoutes([item], schedule, now).length, 0);
  assert.equal(dueRoutes([item], schedule, new Date('2027-01-01T13:00Z')).length, 1);
  const second = { ...item, route: { ...route, id: 'b', maxStops: 0, telegramChatId: '123456' } };
  assert.equal(dueRoutes([second], schedule, now).length, 1);
  const groups = groupRoutes([item, second, { ...item, route: { ...route, travelClass: 3 } }]);
  assert.deepEqual(groups.map(g => g.members.length), [2,1]);
});

test('cache compartilha só consultas idênticas por uma hora e não altera o original', async t => {
  let calls = 0, hits = 0, clock = 0;
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({
    search_metadata: { status: 'Success' }, best_flights: [{ price: 900 }]
  }) }));
  const search = provider({ SERPAPI_API_KEY: 'fake' }, () => { calls++; },
    { cacheEnabled: () => true, onHit: () => { hits++; }, clock: () => clock });
  const run = (adults = 1) => search({ origin: 'AJU', adults }, 'GRU', '2027-04-01');
  (await run())[0].price = 1;
  assert.equal((await run())[0].price, 900);
  await run(2);
  clock = 3600000;
  await run();
  assert.deepEqual([calls,hits], [3,1]);
});

for (const count of [3,10]) test(count+' viagens com filtros diferentes usam uma busca e enviam alertas separados com saldo de uma consulta', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-economy-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  await cp(new URL('../src/', import.meta.url), join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'package.json'), '{"type":"module"}');
  const day = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const owners = Array.from({length:count},(_,i)=>String(123456+i));
  const routes = owners.map((telegramChatId, index) => ({
    id: 'r' + index, name: 'Viagem ' + index, telegramChatId, origin: 'AJU', destinations: ['GRU'],
    startDate: day, endDate: day, adults: 1, enabled: true, departureTimeStart: index === 2 ? '16:00' : null
  }));
  await writeFile(join(dir, 'config.json'), JSON.stringify({ ...config, routes, maxDetailsPerCycle: 1, intervalMinutes: 720, requestBudget: 1 }));
  const mock = `
    import { appendFileSync } from 'node:fs';
    globalThis.fetch = async (input, opts) => {
      const u = new URL(input);
      if (u.hostname === 'api.telegram.org') {
        const msg = JSON.parse(opts.body);
        appendFileSync('chats.jsonl', JSON.stringify(msg) + '\\n');
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (u.pathname === '/account.json') return { ok: true, json: async () => (${JSON.stringify(account)}) };
      appendFileSync('calls', 'x');
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' },
        best_flights: [{ price: 800, flights: [{ flight_number: 'G3 123', airline: 'GOL',
          departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:40' } }] }] }) };
    };`;
  await writeFile(join(dir, 'mock.mjs'), mock);
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src/cli.js'), '--once'],
    { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: '99999' }, encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(join(dir, 'calls'), 'utf8'), 'x');
  const messages = (await readFile(join(dir, 'chats.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse).filter(m => String(m.chat_id) !== '99999');
  assert.deepEqual(messages.map(m => String(m.chat_id)), owners.filter((_,i)=>i!==2));
  assert.doesNotMatch(messages[0].text, /Viagem 1/);
  const usage = JSON.parse(await readFile(join(dir, 'data/usage.json'), 'utf8'));
  assert.equal(usage.requests, 1);
  assert.equal(usage.saved, count-1);
});

test('monitor respeita a agenda persistida ao reiniciar e volta a consultar após mudança', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-agenda-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  await cp(new URL('../src/', import.meta.url), join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'package.json'), '{"type":"module"}');
  const day = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  const plan = { ...config, origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day, adults: 1, intervalMinutes: 720 };
  const mock = `
    import { appendFileSync } from 'node:fs';
    import { readFile } from 'node:fs/promises';
    globalThis.fetch = async input => {
      if (new URL(input).pathname === '/account.json') return { ok: true, json: async () => (${JSON.stringify(account)}) };
      appendFileSync('calls', 'x');
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [] }) };
    };
    const timer = setInterval(async () => {
      try {
        if (JSON.parse(await readFile('data/runtime.json', 'utf8')).phase === 'waiting') {
          clearInterval(timer);
          process.emit('SIGINT');
        }
      } catch {}
    }, 30);
    timer.unref();`;
  await writeFile(join(dir, 'mock.mjs'), mock);
  const run = async settings => {
    await writeFile(join(dir, 'config.json'), JSON.stringify(settings));
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src/cli.js')],
      { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 12000 });
    assert.equal(result.status, 0, result.stderr);
    return readFile(join(dir, 'calls'), 'utf8');
  };
  assert.equal(await run(plan), 'x');
  assert.equal(await run(plan), 'x');
  assert.equal(await run({ ...plan, destinations: ['CGH'] }), 'xx');
});
