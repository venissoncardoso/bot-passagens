import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalize, normalizeReturnLeg, message } from '../src/core.js';
import { publicOffer } from '../src/dashboard.js';

async function copyTree(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const src = join(from, entry.name), dst = join(to, entry.name);
    if (entry.isDirectory()) await copyTree(src, dst);
    else await writeFile(dst, await readFile(src));
  }
}

const srcRoot = fileURLToPath(new URL('../src', import.meta.url));

test('normalize extrai conexão, escala, aeroporto, duração, pernoite e troca de aeroporto', () => {
  // Conexão (números de voo diferentes) usando layovers da SerpApi
  const conn = normalize({
    price: 920,
    total_duration: 335,
    flights: [
      { flight_number: 'LA 3100', airline: 'LATAM', duration: 130, departure_airport: { id: 'AJU', time: '2027-04-09 10:00' }, arrival_airport: { id: 'BSB', time: '2027-04-09 12:10' } },
      { flight_number: 'LA 3210', airline: 'LATAM', duration: 110, departure_airport: { id: 'BSB', time: '2027-04-09 13:45' }, arrival_airport: { id: 'GRU', time: '2027-04-09 15:35' } }
    ],
    layovers: [{ id: 'BSB', name: 'Brasília', duration: 95, overnight: false }]
  });
  assert.equal(conn.stops, 1);
  assert.equal(conn.durationMinutes, 335);
  assert.deepEqual(conn.layovers, [{ airport: 'BSB', durationMinutes: 95, kind: 'conexao' }]);

  // Escala (mesmo número de voo) sem array layovers: calcula duração pelos horários e detecta pernoite
  const escala = normalize({
    price: 880,
    flights: [
      { flight_number: 'G3 1450', airline: 'GOL', duration: 55, departure_airport: { id: 'AJU', time: '2027-04-09 22:30' }, arrival_airport: { id: 'SSA', time: '2027-04-09 23:25' } },
      { flight_number: 'G3 1450', airline: 'GOL', duration: 145, departure_airport: { id: 'SSA', time: '2027-04-10 00:10' }, arrival_airport: { id: 'GRU', time: '2027-04-10 02:35' } }
    ]
  });
  assert.equal(escala.stops, 1);
  assert.deepEqual(escala.layovers, [{ airport: 'SSA', durationMinutes: 45, kind: 'escala', overnight: true }]);

  // Troca de aeroporto na conexão (CGH -> GRU)
  const transfer = normalize({
    price: 1100,
    flights: [
      { flight_number: 'AD 2001', airline: 'Azul', duration: 150, departure_airport: { id: 'AJU', time: '2027-04-09 08:00' }, arrival_airport: { id: 'CGH', time: '2027-04-09 10:30' } },
      { flight_number: 'AD 2002', airline: 'Azul', duration: 60, departure_airport: { id: 'GRU', time: '2027-04-09 13:00' }, arrival_airport: { id: 'CWB', time: '2027-04-09 14:00' } }
    ],
    layovers: [{ id: 'CGH', duration: 150 }]
  });
  assert.deepEqual(transfer.layovers, [{ airport: 'CGH', toAirport: 'GRU', durationMinutes: 150, kind: 'conexao' }]);
});

test('normalizeReturnLeg, message e publicOffer preservam detalhes da volta e conexões com sanitização', () => {
  const retLeg = normalizeReturnLeg({
    total_duration: 270,
    flights: [
      { flight_number: 'LA 4100', airline: 'LATAM', duration: 110, departure_airport: { id: 'GRU', time: '2027-04-11 18:30' }, arrival_airport: { id: 'BSB', time: '2027-04-11 20:20' } },
      { flight_number: 'LA 4150', airline: 'LATAM', duration: 115, departure_airport: { id: 'BSB', time: '2027-04-11 21:05' }, arrival_airport: { id: 'AJU', time: '2027-04-11 23:00' } }
    ],
    layovers: [{ id: 'BSB', duration: 45 }]
  });
  assert.deepEqual(retLeg, {
    departure: '2027-04-11T18:30',
    arrival: '2027-04-11T23:00',
    stops: 1,
    carrier: 'LATAM',
    durationMinutes: 270,
    layovers: [{ airport: 'BSB', durationMinutes: 45, kind: 'conexao' }]
  });

  const offer = {
    origin: 'AJU',
    destination: 'GRU',
    departure: '2027-04-09T10:00',
    arrival: '2027-04-09T15:35',
    returnDate: '2027-04-11',
    checkedAt: '2026-12-16T14:00:00Z',
    price: 920,
    carrier: 'LATAM',
    stops: 1,
    durationMinutes: 335,
    layovers: [{ airport: 'BSB', durationMinutes: 95, kind: 'conexao' }],
    returnLeg: retLeg
  };

  const text = message(offer);
  assert.match(text, /Conexão na ida: BSB \(1h35\)/);
  assert.match(text, /Volta: 11\/04\/2027 18:30 → 23:00 \| 1 conexão · 4h30 — BSB \(45min\)/);

  const pub = publicOffer({
    ...offer,
    departure_token: 'segredo-nao-expor',
    layovers: [...offer.layovers, { airport: 'INVALIDO', durationMinutes: 999999 }],
    returnLeg: { ...retLeg, extraField: 'lixo' }
  });
  assert.equal(pub.departure_token, undefined);
  assert.equal(pub.layovers.length, 1);
  assert.equal(pub.layovers[0].airport, 'BSB');
  assert.equal(pub.returnLeg.extraField, undefined);
  assert.equal(pub.returnLeg.layovers[0].airport, 'BSB');
});

test('ciclo ida e volta consulta volta automaticamente apenas para as 2 ofertas mais baratas', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-return-leg-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const ret = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU'], tripType: 'round_trip', roundTripDays: null,
      startDate: day, endDate: ret, timezone: 'America/Fortaleza', adults: 1, maxPrice: null,
      intervalMinutes: 720, requestBudget: 240
    }));
    const mock = `
      const seenReturnTokens = [];
      const sentMessages = [];
      globalThis.fetch = async (input, opts) => {
        const url = new URL(input);
        if (url.hostname === 'api.telegram.org') {
          sentMessages.push(JSON.parse(opts.body).text);
          return { ok: true, json: async () => ({ ok: true }) };
        }
        if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
        const depTok = url.searchParams.get('departure_token');
        if (depTok) {
          seenReturnTokens.push(depTok);
          if (depTok === 'tok-cheap-1') {
            return { ok: true, json: async () => ({
              search_metadata: { status: 'Success' },
              best_flights: [{
                price: 910, total_duration: 170,
                flights: [{ flight_number: 'LA 3101', airline: 'LATAM', duration: 170, departure_airport: { id: 'GRU', time: '${ret} 19:00' }, arrival_airport: { id: 'AJU', time: '${ret} 21:50' } }]
              }]
            }) };
          }
          if (depTok === 'tok-cheap-2') {
            return { ok: true, json: async () => ({
              search_metadata: { status: 'Success' },
              best_flights: [{
                price: 940, total_duration: 280,
                flights: [
                  { flight_number: 'G3 1110', airline: 'GOL', duration: 110, departure_airport: { id: 'GRU', time: '${ret} 14:00' }, arrival_airport: { id: 'BSB', time: '${ret} 15:50' } },
                  { flight_number: 'G3 1199', airline: 'GOL', duration: 110, departure_airport: { id: 'BSB', time: '${ret} 16:50' }, arrival_airport: { id: 'AJU', time: '${ret} 18:40' } }
                ],
                layovers: [{ id: 'BSB', duration: 60 }]
              }]
            }) };
          }
          throw Error('Não deveria consultar a 3ª oferta mais cara: ' + depTok);
        }
        return { ok: true, json: async () => ({
          search_metadata: { status: 'Success', google_flights_url: 'https://www.google.com/travel/flights?tfs=abc&hl=pt-BR&curr=BRL' },
          best_flights: [
            { price: 1500, departure_token: 'tok-expensive-3', total_duration: 180, flights: [{ flight_number: 'AD 300', airline: 'Azul', duration: 180, departure_airport: { id: 'AJU', time: '${day} 07:00' }, arrival_airport: { id: 'GRU', time: '${day} 10:00' } }] },
            { price: 895, departure_token: 'tok-cheap-1', total_duration: 330, flights: [
              { flight_number: 'LA 3001', airline: 'LATAM', duration: 130, departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'BSB', time: '${day} 12:10' } },
              { flight_number: 'LA 3002', airline: 'LATAM', duration: 110, departure_airport: { id: 'BSB', time: '${day} 13:40' }, arrival_airport: { id: 'GRU', time: '${day} 15:30' } }
            ], layovers: [{ id: 'BSB', duration: 90 }] },
            { price: 940, departure_token: 'tok-cheap-2', total_duration: 175, flights: [{ flight_number: 'G3 1001', airline: 'GOL', duration: 175, departure_airport: { id: 'AJU', time: '${day} 05:00' }, arrival_airport: { id: 'GRU', time: '${day} 07:55' } }] }
          ]
        }) };
      };
      process.on('exit', () => {
        if (seenReturnTokens.length !== 2) throw Error('Esperava exatamente 2 consultas de volta, teve ' + seenReturnTokens.length);
      });
    `;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], {
      cwd: dir,
      env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' },
      encoding: 'utf8',
      timeout: 15000
    });
    assert.equal(result.status, 0, result.stderr);

    // 1 ida + 2 voltas (top 2 mais baratas) = 3 consultas
    const usage = JSON.parse(await readFile(join(dir, 'data', 'usage.json'), 'utf8'));
    assert.equal(usage.requests, 3);

    const items = (await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    assert.equal(items.length, 2);
    const cheap1 = items.find(i => i.price === 910);
    const cheap2 = items.find(i => i.price === 940);
    const exp3 = items.find(i => i.price === 1500);
    assert.equal(cheap1.departure_token, undefined);
    assert.deepEqual(cheap1.layovers, [{ airport: 'BSB', durationMinutes: 90, kind: 'conexao' }]);
    assert.equal(cheap1.returnLeg.stops, 0);
    assert.equal(cheap1.returnLeg.durationMinutes, 170);
    assert.equal(cheap2.returnLeg.stops, 1);
    assert.deepEqual(cheap2.returnLeg.layovers, [{ airport: 'BSB', durationMinutes: 60, kind: 'conexao' }]);
    assert.equal(exp3, undefined);
  } finally {
    try { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }
});

test('terceira volta só é consultada se necessária e não consome o saldo de outra viagem', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-fallback-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000 * 4).toISOString().slice(0, 10);
    const ret = new Date(Date.now() + 86400000 * 9).toISOString().slice(0, 10);
    const config = { origin: 'AJU', destinations: ['GRU'], tripType: 'round_trip', startDate: day, endDate: ret,
      timezone: 'America/Fortaleza', adults: 1, intervalMinutes: 720, requestBudget: 5,
      returnTimeStart: '18:00', maxDetailsPerCycle: 3 };
    const mock = `
      globalThis.fetch = async input => {
        const url = new URL(input);
        if (url.hostname === 'api.telegram.org') return { ok: true, json: async () => ({ ok: true }) };
        const p = url.searchParams;
        const token = p.get('departure_token');
        const dest = p.get('arrival_id');
        const day = p.get(token ? 'return_date' : 'outbound_date');
        const hour = token === '3' ? '19' : '10';
        const best_flights = (token ? [Number(token)] : [1, 2, 3]).map(n => ({
          departure_token: String(n), price: 700 + n, flights: [{ flight_number: 'G3 ' + n, airline: 'GOL',
            departure_airport: { id: token ? dest : 'AJU', time: day + ' ' + hour + ':00' },
            arrival_airport: { id: token ? 'AJU' : dest, time: day + ' 22:00' } }]
        }));
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights }) };
      };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const run = async settings => {
      await writeFile(join(dir, 'config.json'), JSON.stringify(settings));
      const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href,
        join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, encoding: 'utf8', timeout: 15000,
        env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' } });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    };
    const first = await run(config);
    assert.deepEqual(first.cycleCosts, [4]);
    const history = join(dir, 'data', 'history.jsonl');
    assert.equal(JSON.parse(await readFile(history, 'utf8')).price, 703);
    const second = await run({ ...config, requestBudget: 8, routes: [
      { ...config, id: 'rt', name: 'Volta', enabled: true },
      { ...config, id: 'ow', name: 'Ida', enabled: true, destinations: ['SSA'], tripType: 'one_way', endDate: day, returnTimeStart: null }
    ] });
    assert.deepEqual(second.cycleCosts, [4, 4]);
    assert.match(await readFile(history, 'utf8'), /"destination":"SSA"/);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
