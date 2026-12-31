import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dates, validate, offerMatchesRoute, message, addDays } from '../src/core.js';
import { buildPriceStats, priceInsightFor } from '../src/price-insights.js';
import { easterSundayIso, holidayName, nextHolidayRange, computePresetRange } from '../web/date-range-picker.js';

const srcRoot = join(process.cwd(), 'src');

async function copyTree(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const srcPath = join(from, entry.name);
    const dstPath = join(to, entry.name);
    if (entry.isDirectory()) await copyTree(srcPath, dstPath);
    else await writeFile(dstPath, await readFile(srcPath));
  }
}

test('alerta de queda relâmpago detecta queda >= 20% mesmo sem valor ideal e formata banner no Telegram', () => {
  const records = [
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 1200, departure: '2027-05-10T09:00:00', checkedAt: '2026-12-10T12:00:00Z' },
    { routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 1100, departure: '2027-05-10T09:00:00', checkedAt: '2026-12-11T12:00:00Z' }
  ];
  const stats = buildPriceStats(records);
  // Prior average = 1150; 850 is -26% -> flash drop!
  const flash = priceInsightFor({ routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 850, checkedAt: '2026-12-12T12:00:00Z' }, stats, { strictLowerThanHistory: true });
  assert.equal(flash.isFlashDrop, true);
  assert.equal(flash.discountPct, 26);

  // Small drop (1035 is -10%) -> not a flash drop
  const normal = priceInsightFor({ routeId: 'r1', origin: 'AJU', destination: 'GRU', price: 1035, checkedAt: '2026-12-12T12:00:00Z' }, stats, { strictLowerThanHistory: true });
  assert.equal(normal.isFlashDrop, false);
  assert.equal(normal.discountPct, 10);

  // Message without targetPrice gets flash drop banner
  const msgNoTarget = message({
    origin: 'AJU', destination: 'GRU', price: 850,
    departure: '2027-05-10T09:00:00', arrival: '2027-05-10T11:45:00',
    carrier: 'GOL', stops: 0, priceInsight: flash
  });
  assert.match(msgNoTarget, /^⚡ QUEDA RELÂMPAGO \(-26% abaixo da média\)!/);

  // Message with targetPrice keeps ÓTIMO PREÇO banner first
  const msgWithTarget = message({
    origin: 'AJU', destination: 'GRU', price: 850, targetPrice: 900,
    departure: '2027-05-10T09:00:00', arrival: '2027-05-10T11:45:00',
    carrier: 'GOL', stops: 0, priceInsight: flash
  });
  assert.match(msgWithTarget, /^🔥 ÓTIMO PREÇO \(até R\$ 900,00\)!/);
});

test('datas flexíveis (±1 a ±3 dias) validam, expandem janela, filtram ofertas e consultam calendário com estadia exata', async () => {
  const baseRoute = {
    origin: 'AJU', origins: ['AJU'], destinations: ['GRU'],
    tripType: 'round_trip', startDate: '2027-06-10', endDate: '2027-06-17',
    flexDays: 2, timezone: 'America/Fortaleza', intervalMinutes: 720, adults: 1
  };
  validate(baseRoute);
  assert.throws(() => validate({ ...baseRoute, flexDays: 4 }), /Flexibilidade/);
  assert.throws(() => validate({ ...baseRoute, flexDays: -1 }), /Flexibilidade/);

  const days = dates(baseRoute, new Date('2027-05-01T12:00:00Z'));
  assert.deepEqual(days, ['2027-06-08', '2027-06-09', '2027-06-10', '2027-06-11', '2027-06-12']);

  // Matching offer shifted by -2 days keeping 7-day stay (08 -> 15)
  assert.equal(offerMatchesRoute({ origin: 'AJU', destination: 'GRU', tripType: 'round_trip', departure: '2027-06-08T10:00:00', returnDate: '2027-06-15', adults: 1 }, baseRoute), true);
  // Wrong stay length (08 -> 17 = 9 days != 7)
  assert.equal(offerMatchesRoute({ origin: 'AJU', destination: 'GRU', tripType: 'round_trip', departure: '2027-06-08T10:00:00', returnDate: '2027-06-17', adults: 1 }, baseRoute), false);
  // Out of ±2 range (07 -> 14)
  assert.equal(offerMatchesRoute({ origin: 'AJU', destination: 'GRU', tripType: 'round_trip', departure: '2027-06-07T10:00:00', returnDate: '2027-06-14', adults: 1 }, baseRoute), false);

  // End-to-end CLI cycle verifies round_trip_days = 7 on calendar request even though window starts at startDate - 2
  const dir = await mkdtemp(join(tmpdir(), 'radar-flex-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const start = addDays(new Date().toISOString().slice(0, 10), 20);
    const end = addDays(start, 7);
    const shifted = addDays(start, -1);
    const shiftedRet = addDays(shifted, 7);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      timezone: 'America/Fortaleza', intervalMinutes: 720, maxDetailsPerCycle: 1, requestBudget: 240,
      routes: [{ id: 'flex-rt', name: 'Férias Flex', enabled: true, origin: 'AJU', destinations: ['GRU'], tripType: 'round_trip', startDate: start, endDate: end, flexDays: 2, adults: 1, maxPrice: 1200 }]
    }));
    const mock = `globalThis.fetch = async (input) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') return { ok: true, json: async () => ({ ok: true }) };
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      if (url.searchParams.get('engine') === 'google_flights_calendar') {
        if (url.searchParams.get('round_trip_days') !== '7') throw Error('round_trip_days esperado 7, recebido ' + url.searchParams.get('round_trip_days'));
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, prices: [{ outbound_date: '${shifted}', return_date: '${shiftedRet}', price: 890 }] }) };
      }
      if (url.searchParams.has('departure_token')) {
        const date = url.searchParams.get('return_date');
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{
          price: 890, flights: [{ flight_number: 'G3 99', airline: 'GOL',
            departure_airport: { id: 'GRU', time: date + ' 10:00' },
            arrival_airport: { id: 'AJU', time: date + ' 12:45' } }]
        }] }) };
      }
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{ departure_token: 'ida', price: 890, flights: [{ flight_number: 'G3 9', airline: 'GOL', departure_airport: { id: 'AJU', time: '${shifted} 10:00' }, arrival_airport: { id: 'GRU', time: '${shifted} 12:45' } }] }] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: '123' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const item = JSON.parse((await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim());
    assert.equal(item.departure.slice(0, 10), shifted);
    assert.equal(item.returnDate, shiftedRet);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('feriados brasileiros calculam Páscoa/móveis corretamente e preset Próximo feriado gera janela válida', () => {
  assert.equal(easterSundayIso(2026), '2026-04-05');
  assert.equal(easterSundayIso(2027), '2027-03-28');
  assert.equal(holidayName('2026-04-21'), 'Tiradentes');
  assert.equal(holidayName('2027-02-09'), 'Carnaval');
  assert.equal(holidayName('2027-05-27'), 'Corpus Christi');
  assert.equal(holidayName('2027-11-20'), 'Consciência Negra');
  assert.equal(holidayName('2027-06-15'), '');

  // Before Tiradentes 2027 (Wed 2027-04-21)
  const hol = nextHolidayRange(new Date(2027, 3, 10, 12, 0, 0));
  assert.equal(hol.holidayDate, '2027-04-21');
  assert.equal(hol.name, 'Tiradentes');
  assert.equal(hol.startDate, '2027-04-20');
  assert.equal(hol.endDate, '2027-04-23');

  const preset = computePresetRange('nextHoliday', { now: new Date(2027, 3, 10, 12, 0, 0) });
  assert.equal(preset.startDate, '2027-04-20');
  assert.equal(preset.endDate, '2027-04-23');
});
