import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dates, normalize, matchesFilters, filterSummary, message } from '../src/core.js';
import { evaluateDailyDigests } from '../src/daily-digest.js';
import { computePresetRange } from '../web/date-range-picker.js';
import { dashboardServer } from '../src/dashboard.js';
import { localControl } from '../src/local-control.js';
import { signTelegramLink } from '../src/telegram-links.js';

function futureDate(offsetDays) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

test('duração máxima do voo normaliza total_duration, filtra voos longos e exibe na mensagem', () => {
  const offer = normalize({
    price: 950,
    total_duration: 170,
    flights: [{
      flight_number: 'G3 1000',
      airline: 'GOL',
      departure_airport: { id: 'GRU', time: '2027-01-10 08:00' },
      arrival_airport: { id: 'MCZ', time: '2027-01-10 10:50' }
    }]
  });
  assert.equal(offer.durationMinutes, 170);
  assert.equal(matchesFilters(offer, { maxDurationHours: 4 }), true);
  assert.equal(matchesFilters(offer, { maxDurationHours: 2 }), false);
  assert.match(filterSummary({ maxDurationHours: 6 }), /até 6h/);
  assert.match(message(offer), /Duração: 2h50/);
});

test('dias da semana preferidos filtram datas do calendário e ofertas', () => {
  // 2027-01-01 é sexta (5), 02 é sábado (6), 03 é domingo (0)
  const onlyFriSat = dates({
    tripType: 'one_way',
    startDate: '2027-01-01',
    endDate: '2027-01-10',
    timezone: 'America/Fortaleza',
    departureWeekdays: [5, 6]
  }, new Date('2026-12-20T12:00:00Z'));
  assert.deepEqual(onlyFriSat, ['2027-01-01', '2027-01-02', '2027-01-08', '2027-01-09']);
  assert.equal(matchesFilters({ departure: '2027-01-01T10:00:00', stops: 0, carrier: 'GOL' }, { departureWeekdays: [5, 6] }), true);
  assert.equal(matchesFilters({ departure: '2027-01-03T10:00:00', stops: 0, carrier: 'GOL' }, { departureWeekdays: [5, 6] }), false);
  assert.match(filterSummary({ departureWeekdays: [5, 6] }), /dias: Sex, Sáb/);
});

test('resumo diário dispara uma única vez no horário configurado com a melhor oferta da rota', () => {
  const routes = [
    { id: 'r1', name: 'SP → Maceió', enabled: true, dailyDigestEnabled: true, dailyDigestTime: '19:00', maxPrice: 1100, adults: 1, telegramChatId: '8936308502' }
  ];
  const records = [
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 1200, departure: '2027-01-10T08:00:00', carrier: 'GOL', stops: 0, adults: 1 },
    { routeId: 'r1', origin: 'GRU', destination: 'MCZ', price: 980, departure: '2027-01-14T09:00:00', carrier: 'LATAM', stops: 0, adults: 1 }
  ];
  for (const record of records) record.checkedAt = '2026-12-20T21:00:00Z';
  // 18:30 em Fortaleza (21:30 UTC): ainda antes das 19:00
  const early = evaluateDailyDigests({ routes, records, timezone: 'America/Fortaleza', prevState: {}, now: new Date('2026-12-20T21:30:00Z') });
  assert.equal(early.digests.length, 0);

  // 19:05 em Fortaleza (22:05 UTC): envia uma vez
  const onTime = evaluateDailyDigests({ routes, records, timezone: 'America/Fortaleza', prevState: early.nextState, now: new Date('2026-12-20T22:05:00Z') });
  assert.equal(onTime.digests.length, 1);
  assert.equal(onTime.digests[0].chatId, '8936308502');
  assert.match(onTime.digests[0].text, /Resumo diário — SP → Maceió/);
  assert.match(onTime.digests[0].text, /980,00/);
  assert.match(onTime.digests[0].text, /Dentro do seu valor ideal/);

  // Não repete no mesmo dia
  const repeat = evaluateDailyDigests({ routes, records, timezone: 'America/Fortaleza', prevState: onTime.nextState, now: new Date('2026-12-20T23:30:00Z') });
  assert.equal(repeat.digests.length, 0);
});

test('atalhos rápidos do calendário calculam fim de semana, +7/+15 dias e próximo mês', () => {
  // 2026-12-16 é quarta-feira
  const now = new Date(2026, 11, 16, 10, 0, 0);
  const wk = computePresetRange('weekend', { now });
  assert.equal(wk.startDate, '2026-12-18'); // sexta
  assert.equal(wk.endDate, '2026-12-20');   // domingo

  const p7 = computePresetRange('plus7', { startDate: '2027-01-10', now });
  assert.deepEqual(p7, { startDate: '2027-01-10', endDate: '2027-01-17' });

  const nextOw = computePresetRange('nextMonth', { isRoundTrip: false, now });
  assert.deepEqual(nextOw, { startDate: '2027-01-01', endDate: '2027-01-31' });

  const nextRt = computePresetRange('nextMonth', { isRoundTrip: true, now });
  assert.deepEqual(nextRt, { startDate: '2027-01-01', endDate: '2027-01-15' });
});

test('busca rápida de usuário respeita trava de 12h e proteção de 85% da cota; admin limpa expiradas e faz backup/restore', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-pack-'));
  await mkdir(join(dir, 'data'), { recursive: true });
  const start = futureDate(20);
  const end = futureDate(30);
  const pastStart = '2024-01-01';
  const pastEnd = '2024-01-10';
  const config = {
    origin: 'GRU', origins: ['GRU'], destinations: ['MCZ'], tripType: 'one_way', roundTripDays: null,
    startDate: start, endDate: end, adults: 1, timezone: 'America/Fortaleza', intervalMinutes: 720,
    maxPrice: 1200, maxDetailsPerCycle: 3, requestBudget: 100,
    routes: [
      { id: 'r-ativa', name: 'Ativa Admin', enabled: true, origin: 'GRU', origins: ['GRU'], destinations: ['MCZ'], tripType: 'one_way', roundTripDays: null, startDate: start, endDate: end, adults: 1, maxPrice: 1200, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], telegramChatId: null },
      { id: 'r-expirada', name: 'Antiga', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GIG'], tripType: 'one_way', roundTripDays: null, startDate: pastStart, endDate: pastEnd, adults: 1, maxPrice: 900, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], telegramChatId: null },
      { id: 'u-8502-1', name: 'Viagem Soanny', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', roundTripDays: null, startDate: start, endDate: end, adults: 1, maxPrice: 900, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], telegramChatId: '8936308502' }
    ]
  };
  await writeFile(join(dir, 'config.json'), JSON.stringify(config, null, 2));
  await writeFile(join(dir, 'data', 'usage.json'), JSON.stringify({ requests: 10 }));
  await writeFile(join(dir, 'data', 'history.jsonl'), JSON.stringify({ routeId: 'r-ativa', origin: 'GRU', destination: 'MCZ', price: 1100, departure: `${start}T10:00:00`, checkedAt: new Date().toISOString(), carrier: 'GOL', stops: 0, adults: 1 }) + '\n');

  const launches = [];
  const fakeLaunch = (_cfg, args) => {
    launches.push(args);
    const child = new EventEmitter();
    setImmediate(() => child.emit('exit', 0));
    return child;
  };
  const baseUrl = pathToFileURL(dir + '/');
  const controller = localControl(baseUrl, fakeLaunch);
  const server = dashboardServer({
    base: baseUrl,
    controller,
    adminPassword: 'senha-super-admin',
    botToken: '123456:segredo-pack',
    adminChatId: '524372768'
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    // Usuário faz vínculo
    const tgToken = signTelegramLink('123456:segredo-pack', { chatId: '8936308502', name: 'Soanny' });
    const sessRes = await fetch(`${origin}/api/telegram/session?tg=${encodeURIComponent(tgToken)}`);
    const userCookie = (sessRes.headers.get('set-cookie') || '').split(';')[0];

    // Primeira busca rápida dispara com --route-chat=8936308502 (202)
    const s1 = await fetch(`${origin}/api/user/search`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: '{}'
    });
    assert.equal(s1.status, 202);
    assert.ok(launches[0].includes('--route-chat=8936308502'));

    // Segunda tentativa imediata bloqueada por cooldown (429)
    await new Promise(r => setImmediate(r));
    const s2 = await fetch(`${origin}/api/user/search`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: '{}'
    });
    assert.equal(s2.status, 429);

    // Alterar apenas o valor ideal não dispara busca automática (searchChanged = false)
    const prefSave = await fetch(`${origin}/api/user/routes`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        autoSearch: true,
        routes: [{ id: 'u-8502-1', name: 'Viagem Soanny', enabled: true, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: start, endDate: end, adults: 1, maxPrice: 750 }]
      })
    });
    assert.equal(prefSave.status, 200);
    const prefJson = await prefSave.json();
    assert.equal(prefJson.searchChanged, false);
    assert.equal(prefJson.searchStarted, false);

    // Alterar datas detecta mudança e filtra cotações antigas fora das novas datas em /api/user/state
    const newStart = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
    const newEnd = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'data', 'history.jsonl'),
      JSON.stringify({ routeId: 'r-ativa', origin: 'GRU', destination: 'MCZ', price: 1100, departure: `${start}T10:00:00`, checkedAt: new Date().toISOString(), carrier: 'GOL', stops: 0, adults: 1 }) + '\n' +
      JSON.stringify({ routeId: 'u-8502-1', origin: 'AJU', destination: 'GRU', price: 895, departure: `${start}T10:00:00`, checkedAt: new Date().toISOString(), carrier: 'LATAM', stops: 0, adults: 1 }) + '\n'
    );
    const dateSave = await fetch(`${origin}/api/user/routes`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        autoSearch: true,
        routes: [{ id: 'u-8502-1', name: 'Viagem Soanny', enabled: true, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: newStart, endDate: newEnd, adults: 1, maxPrice: 750 }]
      })
    });
    assert.equal(dateSave.status, 200);
    const dateJson = await dateSave.json();
    assert.equal(dateJson.searchChanged, true);
    const stAfterDateChange = await (await fetch(`${origin}/api/user/state`, { headers: { Cookie: userCookie } })).json();
    assert.equal(stAfterDateChange.records.length, 0, 'ofertas de datas antigas não devem aparecer após mudar datas');

    // Limpa limite para testar autoSearch disparando busca real após mudar datas
    await writeFile(join(dir, 'data', 'user-search-limits.json'), '{}');
    const newStart2 = new Date(Date.now() + 50 * 86400000).toISOString().slice(0, 10);
    const newEnd2 = new Date(Date.now() + 55 * 86400000).toISOString().slice(0, 10);
    const dateSave2 = await fetch(`${origin}/api/user/routes`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        autoSearch: true,
        routes: [{ id: 'u-8502-1', name: 'Viagem Soanny', enabled: true, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: newStart2, endDate: newEnd2, adults: 1, maxPrice: 750 }]
      })
    });
    const dateJson2 = await dateSave2.json();
    assert.equal(dateJson2.searchChanged, true);
    assert.equal(dateJson2.searchStarted, true);
    assert.equal(launches.length, 2);

    // Rotas de backup e prune são bloqueadas sem admin (401)
    assert.equal((await fetch(`${origin}/api/admin/backup`)).status, 401);
    assert.equal((await fetch(`${origin}/api/admin/prune-expired`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' })).status, 401);

    // Login como admin
    const loginRes = await fetch(`${origin}/admin/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ password: 'senha-super-admin' })
    });
    const adminCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    const ctrl = await (await fetch(`${origin}/api/control`, { headers: { Cookie: adminCookie } })).json();
    const adminHeaders = { Origin: origin, 'Content-Type': 'application/json', 'X-Local-Token': ctrl.token, Cookie: adminCookie };

    // Backup retorna config + histórico
    const backupRes = await fetch(`${origin}/api/admin/backup`, { headers: { Cookie: adminCookie } });
    assert.equal(backupRes.status, 200);
    const backup = await backupRes.json();
    assert.equal(backup.version, 2);
    assert.equal(backup.config.routes.length, 3);
    assert.equal(backup.history.length, 2);
    assert.deepEqual(Object.keys(backup.usageByProvider).sort(), ['flightpowers', 'searchapi', 'serpapi']);

    // Limpar viagens expiradas remove r-expirada e preserva as 2 ativas
    const pruneRes = await fetch(`${origin}/api/admin/prune-expired`, { method: 'POST', headers: adminHeaders, body: '{}' });
    assert.equal(pruneRes.status, 200);
    const pruned = await pruneRes.json();
    assert.equal(pruned.removed, 1);
    assert.equal(pruned.remaining, 2);

    // Restaurar backup traz de volta as 3 rotas e o histórico
    const restoreRes = await fetch(`${origin}/api/admin/restore`, { method: 'POST', headers: adminHeaders, body: JSON.stringify(backup) });
    assert.equal(restoreRes.status, 200);
    const restored = await restoreRes.json();
    assert.equal(restored.routes, 3);
    assert.equal(restored.restoredHistory, 2);
    assert.deepEqual(restored.restoredUsageProviders.sort(), ['flightpowers', 'searchapi', 'serpapi']);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
