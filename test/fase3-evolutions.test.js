import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validate, normalize, matchesFilters, offerMatchesRoute, filterSummary, message, flightLink, extractBaggageNote } from '../src/core.js';
import { provider } from '../src/services.js';
import { evaluateWeeklySummaries } from '../src/weekly-summary.js';
import { compactJsonlFile, rotateDataLogs } from '../src/log-rotation.js';
import { dashboardServer } from '../src/dashboard.js';

test('classe de cabine, bagagem e horário da volta validam, filtram e formatam corretamente', async () => {
  const baseRoute = {
    origin: 'AJU', origins: ['AJU'], destinations: ['GRU'],
    tripType: 'round_trip', startDate: '2027-07-10', endDate: '2027-07-17',
    travelClass: 3, returnTimeStart: '14:00', returnTimeEnd: '21:00',
    weeklySummaryEnabled: true, timezone: 'America/Fortaleza', intervalMinutes: 720, adults: 1
  };
  validate(baseRoute);
  assert.throws(() => validate({ ...baseRoute, travelClass: 5 }), /Classe de cabine/);
  assert.throws(() => validate({ ...baseRoute, returnTimeStart: '25:00' }), /Faixa de horário/);

  // Baggage translation & normalization
  const rawOffer = {
    price: 3200,
    total_duration: 165,
    extensions: ['Carry-on bag included', 'Checked bag for a fee'],
    flights: [{ flight_number: 'LA 300', airline: 'LATAM', departure_airport: { id: 'AJU', time: '2027-07-10 09:00' }, arrival_airport: { id: 'GRU', time: '2027-07-10 11:45' } }]
  };
  const norm = normalize(rawOffer);
  assert.equal(norm.baggageNote, 'Bagagem de mão incluída · Bagagem despachada paga');
  assert.equal(extractBaggageNote({ extensions: ['No carry-on bag'] }), 'Sem bagagem de mão');

  // Return time window filter
  const okReturn = { ...norm, returnDate: '2027-07-17', travelClass: 3, returnLeg: { departure: '2027-07-17T18:30', stops: 0 } };
  const earlyReturn = { ...norm, returnDate: '2027-07-17', travelClass: 3, returnLeg: { departure: '2027-07-17T06:15', stops: 0 } };
  assert.equal(matchesFilters(okReturn, baseRoute), true);
  assert.equal(matchesFilters(earlyReturn, baseRoute), false);

  // Cabin class isolation in offerMatchesRoute
  assert.equal(offerMatchesRoute(okReturn, baseRoute), true);
  assert.equal(offerMatchesRoute({ ...okReturn, travelClass: 1 }, baseRoute), false);

  // Filter summary & Telegram message include class, return window and baggage
  const summary = filterSummary(baseRoute);
  assert.match(summary, /Executiva/);
  assert.match(summary, /volta 14:00–21:00/);
  const text = message(okReturn);
  assert.match(text, /Classe: Executiva/);
  assert.match(text, /Bagagem: Bagagem de mão incluída · Bagagem despachada paga/);

  // Google Flights link encodes different tfs for business vs economy
  const ecoLink = flightLink({ ...okReturn, travelClass: 1 });
  const bizLink = flightLink({ ...okReturn, travelClass: 3 });
  assert.notEqual(ecoLink, bizLink);

  // SerpApi sends travel_class=3 when travelClass > 1
  const seenUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    seenUrls.push(new URL(url));
    return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [], prices: [] }) };
  };
  try {
    const search = provider({ SERPAPI_API_KEY: 'fake' });
    await search(baseRoute, 'GRU', '2027-07-10', '2027-07-17', 'AJU');
    await search.calendar(baseRoute, 'GRU', '2027-07-10', '2027-07-10', 'AJU');
    assert.equal(seenUrls[0].searchParams.get('travel_class'), '3');
    assert.equal(seenUrls[1].searchParams.get('travel_class'), '3');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('evaluateWeeklySummaries envia relatório semanal aos domingos >= 19h comparando com a semana anterior', () => {
  const route = {
    id: 'r-sem', name: 'Férias SP', enabled: true, weeklySummaryEnabled: true,
    origin: 'AJU', origins: ['AJU'], destinations: ['GRU'],
    tripType: 'one_way', startDate: '2027-02-10', endDate: '2027-02-20',
    adults: 1, maxPrice: 900, travelClass: 1, timezone: 'America/Fortaleza'
  };
  const sunday19hBrt = new Date('2026-12-20T22:15:00Z'); // Sun 19:15 BRT
  const sunday18hBrt = new Date('2026-12-20T21:15:00Z'); // Sun 18:15 BRT
  const records = [
    // Previous week (10 days ago): min = 1000
    { routeId: 'r-sem', origin: 'AJU', destination: 'GRU', price: 1000, departure: '2027-02-12T10:00:00', checkedAt: '2026-12-10T12:00:00Z', carrier: 'GOL', stops: 0, adults: 1, tripType: 'one_way' },
    // This week (2 days ago): min = 850 (-15%)
    { routeId: 'r-sem', origin: 'AJU', destination: 'GRU', price: 850, departure: '2027-02-14T08:30:00', checkedAt: '2026-12-18T12:00:00Z', carrier: 'LATAM', stops: 0, adults: 1, tripType: 'one_way' },
    { routeId: 'r-sem', origin: 'AJU', destination: 'GRU', price: 960, departure: '2027-02-15T14:00:00', checkedAt: '2026-12-19T12:00:00Z', carrier: 'GOL', stops: 1, adults: 1, tripType: 'one_way' }
  ];

  // Before 19h -> nothing
  assert.equal(evaluateWeeklySummaries({ routes: [route], records, now: sunday18hBrt }).summaries.length, 0);

  // At 19:15 -> fires once with week-over-week delta
  const res1 = evaluateWeeklySummaries({ routes: [route], records, now: sunday19hBrt, prevState: {} });
  assert.equal(res1.summaries.length, 1);
  assert.match(res1.summaries[0].text, /Relatório semanal — Férias SP/);
  assert.match(res1.summaries[0].text, /R\$ 850,00/);
  assert.match(res1.summaries[0].text, /150,00 mais barato \(-15%\)/);
  assert.equal(res1.nextState['r-sem'], '2026-12-20');

  // Same Sunday again -> does not repeat
  const res2 = evaluateWeeklySummaries({ routes: [route], records, now: sunday19hBrt, prevState: res1.nextState });
  assert.equal(res2.summaries.length, 0);
});

test('rotação automática de logs remove registros expirados, linhas corrompidas e limita quantidade', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-rotate-'));
  try {
    await mkdir(join(dir, 'data'), { recursive: true });
    const now = new Date('2026-12-21T00:00:00Z');
    const histPath = new URL('data/history.jsonl', pathToFileURL(dir + '/'));
    const lines = [
      JSON.stringify({ checkedAt: '2025-01-01T00:00:00Z', price: 500 }), // expired (> 180d)
      '{linha-corrompida',
      JSON.stringify({ checkedAt: '2026-12-10T00:00:00Z', price: 700 }),
      JSON.stringify({ checkedAt: '2026-12-15T00:00:00Z', price: 800 }),
      JSON.stringify({ checkedAt: '2026-12-20T00:00:00Z', price: 900 })
    ];
    await writeFile(histPath, lines.join('\n') + '\n');
    const r = await compactJsonlFile(histPath, { maxLines: 2, maxAgeDays: 180, dateField: 'checkedAt', now });
    assert.equal(r.pruned, 3);
    assert.equal(r.kept, 2);
    const remaining = (await readFile(histPath, 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(remaining.map(x => x.price), [800, 900]);

    const rot = await rotateDataLogs(pathToFileURL(dir + '/'), { now });
    assert.equal(rot.history.pruned, 0);
    assert.equal(rot.sentAlerts.skipped, true);
    await rm(histPath, { force: true });
    await mkdir(histPath);
    const failedRotation = await rotateDataLogs(pathToFileURL(dir + '/'), { now });
    assert.equal(failedRotation.history.error, true);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('dashboard libera domínio próprio de DASHBOARD_PUBLIC_URL e responde /health?details=1 e HEAD /health', async () => {
  const server = dashboardServer({ adminPassword: 'secret', publicUrl: 'https://radarpassagens.com.br' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const reqHost = (path, host, method = 'GET') => new Promise((resolve, reject) => {
      const req = get(`http://127.0.0.1:${port}${path}`, { headers: { Host: host }, method }, res => {
        let body = '';
        res.on('data', c => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject);
    });
    const customOk = await reqHost('/health', 'radarpassagens.com.br', 'HEAD');
    assert.equal(customOk.status, 200);
    const customDetails = await reqHost('/health?details=1', 'radarpassagens.com.br');
    assert.equal(customDetails.status, 200);
    const parsed = JSON.parse(customDetails.body);
    assert.equal(parsed.ok, true);
    assert.equal(typeof parsed.uptimeSeconds, 'number');
    assert.equal(typeof parsed.monitorActive, 'boolean');
    // Unrelated host remains blocked
    const evil = await reqHost('/', 'evil.example.com');
    assert.equal(evil.status, 403);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
