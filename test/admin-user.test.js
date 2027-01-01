import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dashboardServer } from '../src/dashboard.js';
import { localControl } from '../src/local-control.js';
import { signTelegramLink, signAdminToken } from '../src/telegram-links.js';

const BOT_TOKEN = '123456:segredo-bot-teste';
const ADMIN_PASS = 'senha-admin-forte';
const ADMIN_SECRET = `${ADMIN_PASS}:${BOT_TOKEN}`;
const ADMIN_CHAT = '524372768';
const USER_A_CHAT = '8936308502';
const USER_B_CHAT = '777888999';

function futureDate(offsetDays) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

function cookiePair(res) {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

async function setupEnv() {
  const dir = await mkdtemp(join(tmpdir(), 'radar-split-'));
  await mkdir(join(dir, 'data'), { recursive: true });
  const start = futureDate(20);
  const end = futureDate(30);
  const initialConfig = {
    origin: 'GRU',
    origins: ['GRU'],
    destinations: ['MCZ'],
    tripType: 'one_way',
    roundTripDays: null,
    startDate: start,
    endDate: end,
    adults: 1,
    timezone: 'America/Fortaleza',
    intervalMinutes: 720,
    maxPrice: 1200,
    maxDetailsPerCycle: 3,
    requestBudget: 240,
    routes: [
      { id: 'rota-admin', name: 'Viagem Admin', enabled: true, origin: 'GRU', origins: ['GRU'], destinations: ['MCZ'], tripType: 'one_way', roundTripDays: null, startDate: start, endDate: end, adults: 1, maxPrice: 1200, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], telegramChatId: null },
      { id: 'u-8502-1', name: 'Viagem Soanny', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', roundTripDays: null, startDate: start, endDate: end, adults: 1, maxPrice: 900, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], telegramChatId: USER_A_CHAT },
      { id: 'u-8999-1', name: 'Viagem Outro', enabled: true, origin: 'SSA', origins: ['SSA'], destinations: ['GIG'], tripType: 'one_way', roundTripDays: null, startDate: start, endDate: end, adults: 1, maxPrice: 700, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], telegramChatId: USER_B_CHAT }
    ]
  };
  await writeFile(join(dir, 'config.json'), JSON.stringify(initialConfig, null, 2));
  const nowIso = new Date().toISOString();
  const depIso = `${start}T10:00:00`;
  await writeFile(join(dir, 'data', 'history.jsonl'), [
    JSON.stringify({ routeId: 'rota-admin', routeName: 'Viagem Admin', origin: 'GRU', destination: 'MCZ', price: 1100, departure: depIso, checkedAt: nowIso, carrier: 'GOL', stops: 0, adults: 1 }),
    JSON.stringify({ routeId: 'u-8502-1', origin: 'AJU', destination: 'GRU', price: 650, departure: depIso, checkedAt: new Date(Date.now() - 3600000).toISOString(), carrier: 'LATAM', stops: 0, adults: 1 }),
    JSON.stringify({ routeId: 'u-8502-1', routeName: 'Viagem Soanny', origin: 'AJU', destination: 'GRU', price: 850, departure: depIso, checkedAt: nowIso, carrier: 'LATAM', stops: 0, adults: 1 }),
    JSON.stringify({ routeId: 'u-8999-1', routeName: 'Viagem Outro', origin: 'SSA', destination: 'GIG', price: 640, departure: depIso, checkedAt: nowIso, carrier: 'Azul', stops: 0, adults: 1 })
  ].join('\n') + '\n');
  const sentTelegram = [];
  const baseUrl = pathToFileURL(dir + '/');
  const controller = localControl(baseUrl, undefined, async (text, chatId) => { sentTelegram.push({ text, chatId }); });
  const server = dashboardServer({
    base: baseUrl,
    controller,
    adminPassword: ADMIN_PASS,
    botToken: BOT_TOKEN,
    adminChatId: ADMIN_CHAT,
    botUsername: 'venisson_passagens_bot'
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    dir, origin, server, sentTelegram, start, end,
    async cleanup() {
      await new Promise(resolve => server.close(resolve));
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };
}

test('modo dividido separa versão limpa em / e protege /admin e APIs administrativas', async () => {
  const ctx = await setupEnv();
  try {
    // / entrega versão limpa de usuário (sem controles de monitor ou orçamento)
    const userHtml = await (await fetch(`${ctx.origin}/`)).text();
    assert.match(userHtml, /MEU RADAR/);
    assert.doesNotMatch(userHtml, /Iniciar monitor/);
    assert.doesNotMatch(userHtml, /ORÇAMENTO LOCAL/);

    // /admin sem cookie exibe tela de login
    const loginHtml = await (await fetch(`${ctx.origin}/admin`)).text();
    assert.match(loginHtml, /Painel do Administrador/);
    assert.match(loginHtml, /action="\/admin\/login"/);

    // APIs administrativas retornam 401 sem autenticação
    assert.equal((await fetch(`${ctx.origin}/api/control`)).status, 401);
    assert.equal((await fetch(`${ctx.origin}/api/dashboard`)).status, 401);
    for (const ep of ['/api/config', '/api/search', '/api/monitor/start', '/api/monitor/stop', '/api/usage/reset', '/api/history/clear', '/api/telegram/test']) {
      const res = await fetch(`${ctx.origin}${ep}`, { method: 'POST', headers: { Origin: ctx.origin, 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(res.status, 401, `${ep} deve exigir admin`);
    }

    // Login com senha errada falha (401)
    const badLogin = await fetch(`${ctx.origin}/admin/login`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ password: 'errada' })
    });
    assert.equal(badLogin.status, 401);

    // Login com senha correta devolve cookie HttpOnly e libera /admin e /api/control
    const okLogin = await fetch(`${ctx.origin}/admin/login`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASS })
    });
    assert.equal(okLogin.status, 200);
    const adminCookie = cookiePair(okLogin);
    assert.match(adminCookie, /^radar_admin=/);
    assert.match(okLogin.headers.get('set-cookie') || '', /HttpOnly/i);

    const adminHtml = await (await fetch(`${ctx.origin}/admin`, { headers: { Cookie: adminCookie } })).text();
    assert.match(adminHtml, /Configurações avançadas do monitor/);

    const ctrlRes = await fetch(`${ctx.origin}/api/control`, { headers: { Cookie: adminCookie } });
    assert.equal(ctrlRes.status, 200);
    const ctrl = await ctrlRes.json();
    assert.equal(ctrl.adminMode, true);
    assert.equal(ctrl.routes.length, 3);

    // Logout revoga sessão admin
    const outRes = await fetch(`${ctx.origin}/admin/logout`, {
      method: 'POST',
      headers: { Origin: ctx.origin, Accept: 'application/json', Cookie: adminCookie }
    });
    assert.equal(outRes.status, 200);
    assert.match(outRes.headers.get('set-cookie') || '', /Max-Age=0/);
  } finally {
    await ctx.cleanup();
  }
});

test('botão de admin do Telegram autentica /admin via token assinado e rejeita token inválido', async () => {
  const ctx = await setupEnv();
  try {
    const badRedirect = await fetch(`${ctx.origin}/admin?token=adulterado`, { redirect: 'manual' });
    assert.equal(badRedirect.status, 302);
    assert.equal(badRedirect.headers.get('location'), '/admin?error=token');
    assert.equal(badRedirect.headers.get('set-cookie'), null);

    const validAdminToken = signAdminToken(ADMIN_SECRET);
    const okRedirect = await fetch(`${ctx.origin}/admin?token=${encodeURIComponent(validAdminToken)}`, { redirect: 'manual' });
    assert.equal(okRedirect.status, 302);
    assert.equal(okRedirect.headers.get('location'), '/admin');
    const adminCookie = cookiePair(okRedirect);
    assert.match(adminCookie, /^radar_admin=/);

    const ctrlRes = await fetch(`${ctx.origin}/api/control`, { headers: { Cookie: adminCookie } });
    assert.equal(ctrlRes.status, 200);
  } finally {
    await ctx.cleanup();
  }
});

test('usuário comum vê e edita apenas suas próprias viagens e ofertas, sem afetar outros usuários', async () => {
  const ctx = await setupEnv();
  try {
    // Sem sessão, /api/user/state exige vínculo
    const unlinked = await fetch(`${ctx.origin}/api/user/state`);
    assert.equal(unlinked.status, 401);

    // Vincula Usuário A pelo token assinado e recebe cookie radar_tg
    const tokenA = signTelegramLink(BOT_TOKEN, { chatId: USER_A_CHAT, name: 'Soanny' });
    const sessRes = await fetch(`${ctx.origin}/api/telegram/session?tg=${encodeURIComponent(tokenA)}`);
    assert.equal(sessRes.status, 200);
    const sessData = await sessRes.json();
    assert.equal(sessData.chatId, USER_A_CHAT);
    assert.equal(sessData.botUsername, 'venisson_passagens_bot');
    const userCookie = cookiePair(sessRes);
    assert.match(userCookie, /^radar_tg=/);

    // Estado do Usuário A contém APENAS a viagem e oferta da Soanny (sem orçamento e sem terceiros)
    const stateRes = await fetch(`${ctx.origin}/api/user/state`, { headers: { Cookie: userCookie } });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.usage, undefined);
    assert.equal(state.maxRoutes, 1);
    assert.equal(state.routes.length, 1);
    assert.equal(state.routes[0].id, 'u-8502-1');
    assert.equal(state.records.length, 2);
    assert.deepEqual(state.records.filter(o => o.current).map(o => o.price), [850]);
    assert.equal(state.records.find(o => o.current).ageBand, 'fresh');
    assert.equal(state.records.find(o => !o.current).ageLabel, undefined);
    assert.equal(state.records[0].routeId, 'u-8502-1');

    // Usuário comum NÃO pode configurar mais de 1 viagem simultânea
    const multiRes = await fetch(`${ctx.origin}/api/user/routes`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        routes: [
          { id: 'u-8502-1', name: 'Soanny SP', enabled: true, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: ctx.start, endDate: ctx.end, adults: 1, maxPrice: 800 },
          { id: 'u-8502-2', name: 'Soanny Rio', enabled: true, origins: ['AJU'], destinations: ['GIG'], tripType: 'one_way', startDate: ctx.start, endDate: ctx.end, adults: 2, maxPrice: 1100 }
        ]
      })
    });
    assert.equal(multiRes.status, 409);
    assert.match((await multiRes.json()).error, /1 viagem por vez/);

    // Usuário comum edita sua 1 viagem tentando forjar telegramChatId e id do admin — servidor isola tudo
    const saveRes = await fetch(`${ctx.origin}/api/user/routes`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        routes: [
          { id: 'rota-admin', name: 'Soanny Rio', enabled: true, origins: ['AJU'], destinations: ['GIG'], tripType: 'one_way', startDate: ctx.start, endDate: ctx.end, adults: 2, maxPrice: 1100, telegramChatId: USER_B_CHAT }
        ]
      })
    });
    const saved = await saveRes.json();
    assert.equal(saveRes.status, 200, saved.error);
    assert.equal(saved.routes.length, 1);
    assert.ok(saved.routes.every(r => r.telegramChatId === USER_A_CHAT));
    assert.ok(saved.routes.every(r => r.id !== 'rota-admin'), 'usuário não pode sequestrar ID do admin');

    // Confere como admin que as viagens do admin e do Usuário B ficaram intactas
    const okLogin = await fetch(`${ctx.origin}/admin/login`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASS })
    });
    const adminCookie = cookiePair(okLogin);
    const allCtrl = await (await fetch(`${ctx.origin}/api/control`, { headers: { Cookie: adminCookie } })).json();
    assert.equal(allCtrl.routes.length, 3);
    assert.ok(allCtrl.routes.some(r => r.id === 'rota-admin' && r.name === 'Viagem Admin'));
    assert.ok(allCtrl.routes.some(r => r.id === 'u-8999-1' && r.telegramChatId === USER_B_CHAT));

    // Admin no painel de usuário tem maxRoutes=10 e pode configurar mais de uma viagem simultânea
    const adminTgToken = signTelegramLink(BOT_TOKEN, { chatId: ADMIN_CHAT, name: 'Admin' });
    const adminTgCookie = cookiePair(await fetch(`${ctx.origin}/api/telegram/session?tg=${encodeURIComponent(adminTgToken)}`));
    const adminState = await (await fetch(`${ctx.origin}/api/user/state`, { headers: { Cookie: adminTgCookie } })).json();
    assert.equal(adminState.maxRoutes, 10);
    const adminMultiRes = await fetch(`${ctx.origin}/api/user/routes`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Cookie: adminTgCookie },
      body: JSON.stringify({
        routes: [
          { id: 'rota-admin', name: 'Viagem Admin 1', enabled: true, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: ctx.start, endDate: ctx.end, adults: 1, maxPrice: 900 },
          { id: 'rota-admin-2', name: 'Viagem Admin 2', enabled: true, origins: ['AJU'], destinations: ['REC'], tripType: 'one_way', startDate: ctx.start, endDate: ctx.end, adults: 1, maxPrice: 500 }
        ]
      })
    });
    assert.equal(adminMultiRes.status, 200);
    assert.equal((await adminMultiRes.json()).routes.length, 2);

    // Aceita até 10 usuários simultâneos (Admin + 9 usuários comuns = 11 rotas) e bloqueia o 11º usuário
    for (let idx = 4; idx <= 10; idx++) {
      const chatId = String(7000000 + idx);
      const c = cookiePair(await fetch(`${ctx.origin}/api/telegram/session?tg=${encodeURIComponent(signTelegramLink(BOT_TOKEN, { chatId, name: `U${idx}` }))}`));
      const r = await fetch(`${ctx.origin}/api/user/routes`, {
        method: 'POST',
        headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Cookie: c },
        body: JSON.stringify({
          routes: [{ name: `Viagem U${idx}`, enabled: true, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: ctx.start, endDate: ctx.end, adults: 1 }]
        })
      });
      assert.equal(r.status, 200, `usuário ${idx} deveria ser aceito`);
    }
    const extraCookie = cookiePair(await fetch(`${ctx.origin}/api/telegram/session?tg=${encodeURIComponent(signTelegramLink(BOT_TOKEN, { chatId: '7000011', name: 'U11' }))}`));
    const eleventh = await fetch(`${ctx.origin}/api/user/routes`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Cookie: extraCookie },
      body: JSON.stringify({
        routes: [{ name: 'Viagem U11', enabled: true, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: ctx.start, endDate: ctx.end, adults: 1 }]
      })
    });
    assert.equal(eleventh.status, 409);
    assert.match((await eleventh.json()).error, /10 usuários simultâneos/);

    // Teste de Telegram do usuário envia SOMENTE para o chatId autenticado (ignora tentativa de spoof)
    const testTg = await fetch(`${ctx.origin}/api/user/telegram/test`, {
      method: 'POST',
      headers: { Origin: ctx.origin, 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ chatId: USER_B_CHAT })
    });
    assert.equal(testTg.status, 200);
    assert.equal(ctx.sentTelegram.length, 1);
    assert.equal(ctx.sentTelegram[0].chatId, USER_A_CHAT);
  } finally {
    await ctx.cleanup();
  }
});
