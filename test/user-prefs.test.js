import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { flightId as serverFlightId, readUserPrefs, patchUserPrefs, MAX_FAVORITES } from '../src/user-prefs.js';
import { flightId as webFlightId } from '../web/offer-tools.js';
import { publicOffer } from '../src/dashboard-history.js';
import { inspectAndBackup, unpackBackup, restoreCopy } from '../src/recovery-backup.js';
import { localControl } from '../src/local-control.js';
import { dashboardServer } from '../src/dashboard.js';
import { signTelegramLink } from '../src/telegram-links.js';
import { handleTelegramUpdate, createBotDataProvider } from '../src/telegram-bot.js';

const sampleRaw = {
  key: 'r1:AJU:GRU:2027-06-10T08:00:LATAM',
  routeId: 'r1',
  routeName: 'Aracaju SP',
  origin: 'AJU',
  destination: 'GRU',
  departure: '2027-06-10T08:00',
  arrival: '2027-06-10T11:00',
  carrier: 'LATAM',
  stops: 0,
  durationMinutes: 180,
  adults: 1,
  tripType: 'round_trip',
  returnDate: '2027-06-15',
  returnLeg: { departure: '2027-06-15T18:00', arrival: '2027-06-15T21:00', stops: 0, durationMinutes: 180 },
  price: 890,
  checkedAt: new Date().toISOString()
};

function makeBase(dir) {
  return pathToFileURL(dir + sep);
}

test('flightId no backend coincide exatamente com web/offer-tools após publicOffer', () => {
  const pub = publicOffer(sampleRaw);
  assert.equal(pub.arrival, undefined);
  assert.equal(serverFlightId(pub), webFlightId(pub));
});

test('patchUserPrefs isola contas, mescla escritas concorrentes e valida limites', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-prefs-'));
  const base = makeBase(dir);
  try {
    const id1 = serverFlightId(publicOffer(sampleRaw));
    const id2 = serverFlightId(publicOffer({ ...sampleRaw, carrier: 'Gol', price: 920 }));
    const alert1 = JSON.stringify([id1, 890, 'Meta atingida']);
    const now = new Date('2027-01-10T12:00:00Z');

    await Promise.all([
      patchUserPrefs(base, '111111', { addFavorites: [id1] }, { now }),
      patchUserPrefs(base, '111111', { addFavorites: [id2], markRead: { [alert1]: now.getTime() } }, { now })
    ]);
    await patchUserPrefs(base, '222222', { addFavorites: [id2] }, { now });

    const a = await readUserPrefs(base, '111111', now);
    const b = await readUserPrefs(base, '222222', now);
    assert.deepEqual(new Set(a.favorites), new Set([id1, id2]));
    assert.equal(a.read[alert1], now.getTime());
    assert.deepEqual(b.favorites, [id2]);
    assert.deepEqual(b.read, {});

    await patchUserPrefs(base, '111111', { removeFavorites: [id1] }, { now });
    assert.deepEqual((await readUserPrefs(base, '111111', now)).favorites, [id2]);

    // Retenção de 30 dias remove avisos expirados
    const later = new Date(now.getTime() + 31 * 86400000);
    assert.deepEqual((await readUserPrefs(base, '111111', later)).read, {});

    // Validações defensivas
    await assert.rejects(patchUserPrefs(base, '__proto__', { addFavorites: [id1] }), /conta inválido/);
    await assert.rejects(patchUserPrefs(base, '111111', { addFavorites: ['["https://evil.test","a","b"]'] }), /Identificador inválido/);
    await assert.rejects(patchUserPrefs(base, '111111', { extra: true }), /não permitido/);
    const tooMany = Array.from({ length: MAX_FAVORITES + 1 }, (_, i) => JSON.stringify(['r' + i, 'AJU', 'GRU']));
    await assert.rejects(patchUserPrefs(base, '111111', { addFavorites: tooMany }), /limite/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('data/user-prefs.json entra no backup de recuperação e no backup/restore JSON do admin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-prefs-bkp-'));
  const restoreDir = join(dir, 'restored');
  const base = makeBase(dir);
  try {
    await mkdir(join(dir, 'data'), { recursive: true });
    const cfg = {
      timezone: 'America/Sao_Paulo',
      intervalMinutes: 720,
      maxDetailsPerCycle: 3,
      requestBudget: 240,
      economyEnabled: true,
      routes: [{
        id: 'r1', name: 'Aracaju SP', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU'],
        tripType: 'round_trip', startDate: '2027-06-10', endDate: '2027-06-15', adults: 1, telegramChatId: '111111'
      }]
    };
    await writeFile(join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
    const id1 = serverFlightId(publicOffer(sampleRaw));
    await patchUserPrefs(base, '111111', { addFavorites: [id1] });

    // Recovery backup diário
    const info = await inspectAndBackup(base, new Date('2027-01-10T10:00:00Z'));
    const archivePath = join(dir, 'data', 'backups', `radar-${info.day}.json.gz`);
    const entries = await unpackBackup(archivePath);
    assert.ok(entries['data/user-prefs.json']);
    await restoreCopy(archivePath, makeBase(restoreDir));
    const restoredDaily = await readUserPrefs(makeBase(restoreDir), '111111');
    assert.deepEqual(restoredDaily.favorites, [id1]);

    // Admin JSON export/restore
    const ctrl = localControl(base);
    const exported = await ctrl.exportBackup();
    assert.deepEqual(exported.userPrefs['111111'].favorites, [id1]);
    await patchUserPrefs(base, '111111', { removeFavorites: [id1] });
    assert.deepEqual((await readUserPrefs(base, '111111')).favorites, []);
    await ctrl.restoreBackup(exported);
    assert.deepEqual((await readUserPrefs(base, '111111')).favorites, [id1]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('POST /api/user/preferences exige sessão, isola contas e devolve em /api/user/state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-prefs-http-'));
  const base = makeBase(dir);
  const botToken = '123456:fake-token';
  let server;
  try {
    await mkdir(join(dir, 'data'), { recursive: true });
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      timezone: 'America/Sao_Paulo',
      intervalMinutes: 720,
      maxDetailsPerCycle: 3,
      requestBudget: 240,
      routes: [{
        id: 'r1', name: 'Aracaju SP', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU'],
        tripType: 'round_trip', startDate: '2027-06-10', endDate: '2027-06-15', adults: 1, telegramChatId: '111111'
      }]
    }, null, 2));
    server = dashboardServer({ base, botToken, adminChatId: '999999', adminPassword: 'secret-password' });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;

    // Sem sessão -> 401
    const unauth = await fetch(`${origin}/api/user/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ addFavorites: [serverFlightId(publicOffer(sampleRaw))] })
    });
    assert.equal(unauth.status, 401);

    const loginCookie = async chatId => {
      const token = signTelegramLink(botToken, { chatId, name: 'User ' + chatId });
      const res = await fetch(`${origin}/api/telegram/session?tg=${encodeURIComponent(token)}`);
      assert.equal(res.status, 200);
      const setCookie = res.headers.get('set-cookie');
      assert.ok(setCookie);
      return setCookie.split(';')[0];
    };

    const cookieA = await loginCookie('111111');
    const cookieB = await loginCookie('222222');
    const favId = serverFlightId(publicOffer(sampleRaw));

    const saveRes = await fetch(`${origin}/api/user/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookieA },
      body: JSON.stringify({ addFavorites: [favId] })
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.deepEqual(saved.preferences.favorites, [favId]);

    const stateA = await (await fetch(`${origin}/api/user/state`, { headers: { Cookie: cookieA } })).json();
    const stateB = await (await fetch(`${origin}/api/user/state`, { headers: { Cookie: cookieB } })).json();
    assert.deepEqual(stateA.preferences.favorites, [favId]);
    assert.deepEqual(stateB.preferences.favorites, []);
  } finally {
    server?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('comando /favoritos no Telegram exibe atuais e vencidos apenas das viagens do próprio chat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-prefs-tg-'));
  const base = makeBase(dir);
  try {
    await mkdir(join(dir, 'data'), { recursive: true });
    const nowIso = new Date().toISOString();
    const oldIso = new Date(Date.now() - 48 * 3600000).toISOString();
    const routeA = {
      id: 'r1', name: 'Aracaju SP', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU'],
      tripType: 'round_trip', startDate: '2027-06-10', endDate: '2027-06-15', adults: 1, maxPrice: 950, telegramChatId: '111111'
    };
    const routeB = {
      id: 'r2', name: 'Outra conta', enabled: true, origin: 'REC', origins: ['REC'], destinations: ['GIG'],
      tripType: 'one_way', startDate: '2027-07-10', endDate: '2027-07-10', adults: 1, telegramChatId: '222222'
    };
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      timezone: 'America/Sao_Paulo', intervalMinutes: 720, maxDetailsPerCycle: 3, requestBudget: 240,
      routes: [routeA, routeB]
    }, null, 2));

    const activeRec = { ...sampleRaw, checkedAt: nowIso, price: 890 };
    const expiredRec = { ...sampleRaw, carrier: 'Gol', price: 990, checkedAt: oldIso };
    const otherUserRec = {
      key: 'r2:REC:GIG:2027-07-10T09:00:Azul', routeId: 'r2', routeName: 'Outra conta',
      origin: 'REC', destination: 'GIG', departure: '2027-07-10T09:00', arrival: '2027-07-10T12:00',
      carrier: 'Azul', stops: 0, durationMinutes: 180, adults: 1, tripType: 'one_way', price: 400, checkedAt: nowIso
    };
    await writeFile(join(dir, 'data', 'history.jsonl'), [activeRec, expiredRec, otherUserRec].map(r => JSON.stringify(r)).join('\n') + '\n');

    const favActive = serverFlightId(publicOffer(activeRec));
    const favExpired = serverFlightId(publicOffer(expiredRec));
    const favOther = serverFlightId(publicOffer(otherUserRec));
    await patchUserPrefs(base, '111111', { addFavorites: [favActive, favExpired, favOther] });

    const dataProvider = await createBotDataProvider(base);
    const sent = [];
    const fetchImpl = async (url, init) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, async json() { return { ok: true, result: {} }; } };
    };

    await handleTelegramUpdate({
      update_id: 1,
      message: { chat: { id: 111111, type: 'private', first_name: 'Ana' }, from: { id: 111111, first_name: 'Ana' }, text: '/favoritos' }
    }, {
      token: '123456:fake-token',
      publicUrl: 'https://radar.example.com',
      adminChatId: '999999',
      dataProvider,
      fetchImpl
    });

    assert.equal(sent.length, 1);
    const text = sent[0].body.text;
    assert.match(text, /Favoritos com cotação atual \(1\)/);
    assert.match(text, /LATAM/);
    assert.match(text, /Favoritos com cotação vencida \(1\)/);
    assert.match(text, /Gol/);
    assert.match(text, /disponibilidade não confirmada/);
    assert.doesNotMatch(text, /REC/);
    assert.doesNotMatch(text, /Azul/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
