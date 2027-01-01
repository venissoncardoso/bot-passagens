import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dashboardServer } from '../src/dashboard.js';
import { localControl } from '../src/local-control.js';
import { createPendingTripStore } from '../src/pending-trips.js';
import { createBotDataProvider, handleTelegramUpdate } from '../src/telegram-bot.js';

function futureDate(offsetDays) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

test('fluxo direto sem vai-e-volta: usuário monta viagem em /, ativa em 1 toque no Telegram e a aba vincula sozinha', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-pending-'));
  await mkdir(join(dir, 'data'), { recursive: true });
  const start = futureDate(20);
  const end = futureDate(30);
  await writeFile(join(dir, 'config.json'), JSON.stringify({
    origin: 'GRU', origins: ['GRU'], destinations: ['MCZ'], tripType: 'one_way', roundTripDays: null,
    startDate: start, endDate: end, adults: 1, timezone: 'America/Fortaleza', intervalMinutes: 720,
    maxPrice: 1200, maxDetailsPerCycle: 3, requestBudget: 240,
    routes: [
      { id: 'rota-admin', name: 'Admin', enabled: true, origin: 'GRU', origins: ['GRU'], destinations: ['MCZ'], tripType: 'one_way', roundTripDays: null, startDate: start, endDate: end, adults: 1, maxPrice: 1200, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], telegramChatId: null }
    ]
  }, null, 2));

  const baseUrl = pathToFileURL(dir + '/');
  const controller = localControl(baseUrl);
  const pendingTrips = createPendingTripStore({ storagePath: new URL('data/pending-trips.json', baseUrl) });
  const botToken = '123456:segredo-pending';
  const server = dashboardServer({
    base: baseUrl,
    controller,
    pendingTrips,
    adminPassword: 'senha-admin-pending',
    botToken,
    adminChatId: '524372768',
    botUsername: 'venisson_passagens_bot'
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Usuário anônimo envia rascunho da viagem montada na página /
    const createRes = await fetch(`${origin}/api/user/pending`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        route: {
          name: 'Férias Recife',
          origins: ['AJU'],
          destinations: ['REC'],
          tripType: 'round_trip',
          startDate: start,
          endDate: end,
          adults: 2,
          maxPrice: 1500
        }
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.code);
    assert.ok(created.claimSecret);
    assert.equal(created.telegramUrl, `https://t.me/venisson_passagens_bot?start=v_${created.code}`);

    // 2. Antes do clique no Telegram, polling retorna pending; secret errado retorna 404
    const badPoll = await fetch(`${origin}/api/user/pending-status?code=${encodeURIComponent(created.code)}&secret=errado`);
    assert.equal(badPoll.status, 404);
    const waitPoll = await fetch(`${origin}/api/user/pending-status?code=${encodeURIComponent(created.code)}&secret=${encodeURIComponent(created.claimSecret)}`);
    assert.equal(waitPoll.status, 200);
    assert.equal((await waitPoll.json()).status, 'pending');

    // 3. Usuário abre /start v_<code> no Telegram -> bot mostra resumo e exige botão explícito de confirmação (anti-CSRF)
    const tgCalls = [];
    const fakeFetch = async (url, opts) => {
      tgCalls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, json: async () => ({ ok: true }) };
    };
    const dataProvider = await createBotDataProvider(baseUrl, controller);
    const botOpts = {
      token: botToken,
      publicUrl: 'https://radar-passagens.tail050eea.ts.net',
      adminChatId: '524372768',
      adminSecret: `senha-admin-pending:${botToken}`,
      dataProvider,
      pendingTrips,
      fetchImpl: fakeFetch
    };
    await handleTelegramUpdate({
      update_id: 1,
      message: {
        chat: { id: 8936308502, type: 'private', first_name: 'Soanny' },
        text: `/start v_${created.code}`
      }
    }, botOpts);
    assert.equal(tgCalls.length, 1);
    assert.match(tgCalls[0].body.text, /Confirmar ativação desta viagem/);
    assert.match(tgCalls[0].body.text, /AJU ⇄ REC/);
    // Antes do clique de confirmação, polling continua pending (não entrega sessão)
    const stillPending = await (await fetch(`${origin}/api/user/pending-status?code=${encodeURIComponent(created.code)}&secret=${encodeURIComponent(created.claimSecret)}`)).json();
    assert.equal(stillPending.status, 'pending');

    // 3b. Usuário toca em "✅ Confirmar e ativar viagem" -> bot salva viagem e confirma!
    await handleTelegramUpdate({
      update_id: 2,
      callback_query: {
        id: 'cb-confirm-1',
        from: { id: 8936308502, first_name: 'Soanny' },
        data: `pending:confirm:${created.code}`,
        message: { chat: { id: 8936308502, type: 'private', first_name: 'Soanny' } }
      }
    }, botOpts);
    const confirmMsg = tgCalls.find(c => c.url.includes('/sendMessage') && /Viagem ativada com sucesso!/.test(c.body.text));
    assert.ok(confirmMsg);
    assert.match(confirmMsg.body.text, /AJU ⇄ REC/);

    // 4. Polling da aba aberta recebe status=confirmed + cookie HttpOnly radar_tg automaticamente!
    const claimRes = await fetch(`${origin}/api/user/pending-status?code=${encodeURIComponent(created.code)}&secret=${encodeURIComponent(created.claimSecret)}`);
    assert.equal(claimRes.status, 200);
    const claimData = await claimRes.json();
    assert.equal(claimData.status, 'confirmed');
    assert.equal(claimData.user.chatId, '8936308502');
    const userCookie = (claimRes.headers.get('set-cookie') || '').split(';')[0];
    assert.match(userCookie, /^radar_tg=/);
    const retryClaim = await fetch(`${origin}/api/user/pending-status?code=${encodeURIComponent(created.code)}&secret=${encodeURIComponent(created.claimSecret)}`);
    assert.equal(retryClaim.status, 200);
    assert.equal((await retryClaim.json()).status, 'claimed');
    assert.match(retryClaim.headers.get('set-cookie') || '', /^radar_tg=/);

    // 5. Estado do usuário já mostra a viagem salva vinculada a ela
    const stateRes = await fetch(`${origin}/api/user/state`, { headers: { Cookie: userCookie } });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.routes.length, 1);
    assert.equal(state.routes[0].origin, 'AJU');
    assert.deepEqual(state.routes[0].destinations, ['REC']);
    assert.equal(state.routes[0].adults, 2);

    // 6. Reutilizar o mesmo /start v_<code> não duplica a viagem
    tgCalls.length = 0;
    await handleTelegramUpdate({
      update_id: 2,
      message: { chat: { id: 8936308502, type: 'private', first_name: 'Soanny' }, text: `/start v_${created.code}` }
    }, { token: botToken, publicUrl: 'https://radar-passagens.tail050eea.ts.net', dataProvider, pendingTrips, fetchImpl: fakeFetch });
    assert.match(tgCalls[0].body.text, /já foi usado ou expirou/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
