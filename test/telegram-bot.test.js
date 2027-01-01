import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { signTelegramLink, verifyTelegramLink, buildSetupUrl, signAdminToken, verifyAdminToken } from '../src/telegram-links.js';
import { createTelegramRateLimiter, handleTelegramUpdate, startTelegramBot, syncBotCommands } from '../src/telegram-bot.js';
import { createBotDataProvider, readJsonSafe } from '../src/telegram-data.js';
import { localControl } from '../src/local-control.js';

const TOKEN = '123456:token-secreto';
const PUBLIC_URL = 'https://radar-passagens.tail050eea.ts.net';
const ADMIN_CHAT = '524372768';
const USER_CHAT = '8936308502';
const ADMIN_SECRET = `senha-admin:${TOKEN}`;

function makeFakeFetch() {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const method = url.split('/').pop();
    const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
    calls.push({ method, url, body: isForm ? opts.body : JSON.parse(opts.body) });
    return { ok: true, json: async () => ({ ok: true }) };
  };
  return { calls, fetchImpl };
}

function sampleDataProvider() {
  let userEnabled = true;
  return {
    async getSnapshot() {
      return {
        monitorActive: true,
        usage: { requests: 18, budget: 240 },
        runtime: { nextRunAt: '2027-01-10T15:00:00Z', lastCycle: { finishedAt: '2027-01-10T03:00:00Z', found: 6, alertsSent: 2, queryFailures: 0 } },
        routes: [
          { id: 'rota-admin', name: 'SP ⇄ Maceió', enabled: true, origins: ['GRU'], destinations: ['MCZ'], tripType: 'round_trip', startDate: '2027-01-01', endDate: '2027-01-14', adults: 1, maxPrice: 1500, telegramChatId: null },
          { id: 'u-8502-1', name: 'Aracaju → SP', enabled: userEnabled, origins: ['AJU'], destinations: ['GRU'], tripType: 'one_way', startDate: '2027-02-01', endDate: '2027-02-10', adults: 1, maxPrice: 900, telegramChatId: USER_CHAT },
          { id: 'u-9999-1', name: 'Viagem Terceiro', enabled: true, origins: ['SSA'], destinations: ['GIG'], tripType: 'one_way', startDate: '2027-03-01', endDate: '2027-03-05', adults: 1, maxPrice: 700, telegramChatId: '999999999' }
        ],
        records: [
          { routeId: 'rota-admin', origin: 'GRU', destination: 'MCZ', price: 1400, departure: '2027-01-01T08:00:00', returnDate: '2027-01-14', carrier: 'GOL', stops: 0 },
          { routeId: 'u-8502-1', origin: 'AJU', destination: 'GRU', checkedAt: new Date().toISOString(), price: 780, departure: '2027-02-05T10:30:00', returnDate: null, carrier: 'LATAM', stops: 0 },
          { routeId: 'u-9999-1', origin: 'SSA', destination: 'GIG', price: 450, departure: '2027-03-02T09:00:00', returnDate: null, carrier: 'Azul', stops: 0 }
        ]
      };
    },
    async toggleUserRoutes(chatId) {
      if (chatId !== USER_CHAT) return { changed: false, empty: true };
      const wasActive = userEnabled;
      userEnabled = !userEnabled;
      return { changed: true, paused: wasActive, count: 1 };
    }
  };
}

test('gera e valida tokens assinados com expiração e rejeita adulteração', () => {
  const now = 1_800_000_000_000;
  const token = signTelegramLink(TOKEN, { chatId: USER_CHAT, name: 'Soanny', ttlSeconds: 3600, now });
  assert.deepEqual(verifyTelegramLink(TOKEN, token, { now: now + 1000 }), { chatId: USER_CHAT, name: 'Soanny' });
  assert.equal(verifyTelegramLink(TOKEN, token, { now: now + 3601 * 1000 }), null);
  assert.equal(verifyTelegramLink('outro-segredo', token, { now }), null);
  assert.equal(verifyTelegramLink(TOKEN, token + 'x', { now }), null);

  const url = new URL(buildSetupUrl(PUBLIC_URL + '/', TOKEN, { chatId: USER_CHAT, name: 'Soanny', now }));
  assert.equal(url.origin, PUBLIC_URL);
  assert.deepEqual(verifyTelegramLink(TOKEN, url.searchParams.get('tg'), { now }), { chatId: USER_CHAT, name: 'Soanny' });

  const adminToken = signAdminToken(ADMIN_SECRET, { ttlSeconds: 600, now });
  assert.equal(verifyAdminToken(ADMIN_SECRET, adminToken, { now: now + 1000 })?.role, 'admin');
  assert.equal(verifyAdminToken(ADMIN_SECRET, adminToken, { now: now + 601 * 1000 }), null);
});

test('leitor JSON usa fallback apenas quando o arquivo não existe', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-telegram-json-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = pathToFileURL(join(dir, 'state.json'));

  assert.deepEqual(await readJsonSafe(file, { requests: 0 }), { requests: 0 });
  await writeFile(file, '{invalid');
  await assert.rejects(readJsonSafe(file, { requests: 0 }), SyntaxError);
});

test('limita atualizações por chat, remove entradas expiradas e mantém o mapa limitado', () => {
  let now = 1000;
  const limit = createTelegramRateLimiter({ maxEntries: 2, clock: () => now });
  for (let i = 0; i < 12; i++) assert.equal(limit('chat-1'), true);
  assert.equal(limit('chat-1'), false);
  assert.equal(limit('chat-2'), true);
  assert.equal(limit('chat-3'), true);
  assert.equal(limit('chat-1'), true);
  now += 30000;
  assert.equal(limit('chat-2'), true);
});

test('reprocessar atualização após falha de resposta não repete mutações de rota', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-telegram-idempotency-'));
  const base = pathToFileURL(`${dir}/`);
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const config = {
    origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day,
    timezone: 'America/Fortaleza', intervalMinutes: 720, requestBudget: 240,
    routes: [{
      id: 'u-8502-route1', name: 'Minha viagem', enabled: true,
      origin: 'AJU', origins: ['AJU'], destinations: ['GRU'],
      startDate: day, endDate: day, adults: 1, maxPrice: 1000, telegramChatId: USER_CHAT
    }]
  };
  await writeFile(join(dir, 'config.json'), JSON.stringify(config));
  const controller = localControl(base);
  const dataProvider = await createBotDataProvider(base, controller);
  let failNextReply = true;
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.chat_id && failNextReply) {
      failNextReply = false;
      throw new Error('temporary Telegram send failure');
    }
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 1 } }) };
  };
  const options = { token: TOKEN, publicUrl: PUBLIC_URL, dataProvider, fetchImpl };
  try {
    const toggle = {
      update_id: 100,
      message: { chat: { id: Number(USER_CHAT), type: 'private' }, text: '/pausar' }
    };
    await assert.rejects(handleTelegramUpdate(toggle, options), /temporary Telegram send failure/);
    await handleTelegramUpdate(toggle, options);
    let saved = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));
    assert.equal(saved.routes[0].enabled, false);
    assert.equal(saved.routes[0].telegramUpdateId, 100);

    const lowerPrice = {
      update_id: 101,
      callback_query: {
        id: 'callback-101',
        from: { first_name: 'User' },
        message: { chat: { id: Number(USER_CHAT), type: 'private' } },
        data: 'alert:drop10:u-8502-route1'
      }
    };
    failNextReply = true;
    await assert.rejects(handleTelegramUpdate(lowerPrice, options), /temporary Telegram send failure/);
    await handleTelegramUpdate(lowerPrice, options);
    saved = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));
    assert.equal(saved.routes[0].maxPrice, 900);
    assert.equal(saved.routes[0].telegramUpdateId, 101);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('persists Telegram update offsets only after handlers succeed and resumes from the saved offset', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-telegram-offset-'));
  const base = pathToFileURL(`${dir}/`);
  await writeFile(join(dir, 'config.json'), JSON.stringify({ origin: 'AJU', destinations: ['REC'] }));
  const pollOffsets = [];
  const controller = new AbortController();
  const fetchImpl = async url => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/getUpdates')) {
      pollOffsets.push(parsed.searchParams.get('offset'));
      if (pollOffsets.length === 1) {
        return { ok: true, json: async () => ({ ok: true, result: [{ update_id: 42, message: { chat: { id: USER_CHAT, type: 'private' }, text: '/start' } }] }) };
      }
      controller.abort();
      return { ok: true, json: async () => ({ ok: true, result: [] }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  try {
    await startTelegramBot({ token: TOKEN, publicUrl: PUBLIC_URL, base, signal: controller.signal, fetchImpl, logger: { log() {}, error() {} } });
    assert.deepEqual(pollOffsets, ['0', '43']);
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'data', 'telegram-update-offset.json'), 'utf8')), { version: 1, offset: 43 });

    const restart = new AbortController();
    const restartFetch = async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/getUpdates')) {
        assert.equal(parsed.searchParams.get('offset'), '43');
        restart.abort();
      }
      return { ok: true, json: async () => ({ ok: true, result: [] }) };
    };
    await startTelegramBot({ token: TOKEN, publicUrl: PUBLIC_URL, base, signal: restart.signal, fetchImpl: restartFetch, logger: { log() {}, error() {} } });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('does not advance the Telegram update offset when processing fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-telegram-retry-'));
  const base = pathToFileURL(`${dir}/`);
  await writeFile(join(dir, 'config.json'), JSON.stringify({ origin: 'AJU', destinations: ['REC'] }));
  const controller = new AbortController();
  const errors = [];
  const fetchImpl = async url => {
    const path = new URL(url).pathname;
    if (path.endsWith('/getUpdates')) {
      return { ok: true, json: async () => ({ ok: true, result: [{ update_id: 53, message: { chat: { id: USER_CHAT, type: 'private' }, text: '/start' } }] }) };
    }
    if (path.endsWith('/sendMessage')) {
      controller.abort();
      return { ok: true, json: async () => ({ ok: false, description: 'temporary failure' }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  try {
    await startTelegramBot({
      token: TOKEN,
      publicUrl: PUBLIC_URL,
      base,
      signal: controller.signal,
      fetchImpl,
      logger: { log() {}, error(...args) { errors.push(args); } }
    });
    await assert.rejects(readFile(join(dir, 'data', 'telegram-update-offset.json'), 'utf8'), { code: 'ENOENT' });
    assert.ok(errors.some(args => String(args[0]).includes('será tentada novamente')));
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('weekly summary history errors do not prevent Telegram polling from starting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-telegram-startup-'));
  const base = pathToFileURL(`${dir}/`);
  await mkdir(join(dir, 'data', 'history.jsonl'), { recursive: true });
  await writeFile(join(dir, 'config.json'), JSON.stringify({ origin: 'AJU', destinations: ['REC'] }));
  const controller = new AbortController();
  const errors = [];
  let polled = false;
  const fetchImpl = async url => {
    if (new URL(url).pathname.endsWith('/getUpdates')) {
      polled = true;
      controller.abort();
    }
    return { ok: true, json: async () => ({ ok: true, result: [] }) };
  };
  try {
    await startTelegramBot({
      token: TOKEN,
      publicUrl: PUBLIC_URL,
      base,
      signal: controller.signal,
      fetchImpl,
      logger: { log() {}, error(...args) { errors.push(args); } }
    });
    assert.equal(polled, true);
    assert.ok(errors.some(args => String(args[0]).includes('backup/resumo semanal')));
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('usuário comum recebe menu seguro sem token no texto e sem nenhuma opção de admin', async () => {
  const { calls, fetchImpl } = makeFakeFetch();
  const dataProvider = sampleDataProvider();
  const handled = await handleTelegramUpdate({
    update_id: 10,
    message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny', last_name: 'Silva' }, text: '/start' }
  }, { token: TOKEN, publicUrl: PUBLIC_URL, adminChatId: ADMIN_CHAT, adminSecret: ADMIN_SECRET, dataProvider, fetchImpl });

  assert.equal(handled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.chat_id, USER_CHAT);
  assert.match(calls[0].body.text, /Olá, Soanny!/);
  // Segurança: não expõe ?tg= em texto visível quando há botão HTTPS
  assert.doesNotMatch(calls[0].body.text, /\?tg=/);
  assert.doesNotMatch(calls[0].body.text, /Admin/i);

  const flatButtons = calls[0].body.reply_markup.inline_keyboard.flat();
  assert.ok(!flatButtons.some(b => /admin|status|todas/i.test(b.text) || String(b.callback_data || '').startsWith('admin:')));
  const setupBtn = flatButtons.find(b => b.url);
  assert.ok(setupBtn);
  const parsed = new URL(setupBtn.url);
  assert.deepEqual(verifyTelegramLink(TOKEN, parsed.searchParams.get('tg')), { chatId: USER_CHAT, name: 'Soanny Silva' });

  // Tentativas de usuário comum acessar /admin, /status ou callback admin são bloqueadas silenciosamente
  for (const update of [
    { message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny' }, text: '/admin' } },
    { message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny' }, text: '/status' } },
    { callback_query: { id: 'cb1', from: { first_name: 'Soanny' }, message: { chat: { id: Number(USER_CHAT), type: 'private' } }, data: 'admin:status' } },
    { callback_query: { id: 'cb2', from: { first_name: 'Soanny' }, message: { chat: { id: Number(USER_CHAT), type: 'private' } }, data: 'admin:trips' } }
  ]) {
    calls.length = 0;
    await handleTelegramUpdate(update, { token: TOKEN, publicUrl: PUBLIC_URL, adminChatId: ADMIN_CHAT, adminSecret: ADMIN_SECRET, dataProvider, fetchImpl });
    const msgCall = calls.find(c => c.method === 'sendMessage');
    assert.ok(msgCall);
    assert.doesNotMatch(msgCall.body.text, /Status do Radar|Cota local|Painel Admin|Viagem Terceiro/i);
  }

  // Ignora grupos
  calls.length = 0;
  const ignored = await handleTelegramUpdate({
    message: { chat: { id: -100123456, type: 'group', title: 'Grupo' }, text: '/start' }
  }, { token: TOKEN, publicUrl: PUBLIC_URL, adminChatId: ADMIN_CHAT, adminSecret: ADMIN_SECRET, dataProvider, fetchImpl });
  assert.equal(ignored, false);
  assert.equal(calls.length, 0);
});

test('usuário comum consulta apenas suas viagens (/viagens), ofertas (/ofertas) e pausa (/pausar)', async () => {
  const { calls, fetchImpl } = makeFakeFetch();
  const dataProvider = sampleDataProvider();
  const opts = { token: TOKEN, publicUrl: PUBLIC_URL, adminChatId: ADMIN_CHAT, adminSecret: ADMIN_SECRET, dataProvider, fetchImpl };

  await handleTelegramUpdate({ message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny' }, text: '/viagens' } }, opts);
  assert.match(calls[0].body.text, /Aracaju → SP/);
  assert.doesNotMatch(calls[0].body.text, /Maceió|Viagem Terceiro/);

  calls.length = 0;
  await handleTelegramUpdate({ callback_query: { id: 'cb-off', from: { first_name: 'Soanny' }, message: { chat: { id: Number(USER_CHAT), type: 'private' } }, data: 'user:offers' } }, opts);
  assert.equal(calls[0].method, 'answerCallbackQuery');
  assert.match(calls[1].body.text, /780,00/);
  assert.match(calls[1].body.text, /🔥/);
  assert.doesNotMatch(calls[1].body.text, /1\.400|450,00/);

  calls.length = 0;
  await handleTelegramUpdate({ message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny' }, text: '/pausar' } }, opts);
  assert.match(calls[0].body.text, /foram pausadas/);

  calls.length = 0;
  await handleTelegramUpdate({ message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny' }, text: '/pausar' } }, opts);
  assert.match(calls[0].body.text, /foram reativadas/);

  // /verificar e botão user:check acionam verificação imediata das viagens salvas
  let checkedChats = [];
  const optsWithCheck = {
    ...opts,
    dataProvider: {
      ...dataProvider,
      async checkUserRoutesNow(cid) {
        if (checkedChats.includes(cid)) throw new Error('Busca rápida já utilizada recentemente. Disponível novamente em 12h.');
        checkedChats.push(cid);
        return { job: { state: 'running' } };
      }
    }
  };
  calls.length = 0;
  await handleTelegramUpdate({ message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny' }, text: '/verificar' } }, optsWithCheck);
  assert.deepEqual(checkedChats, [USER_CHAT]);
  assert.match(calls[0].body.text, /Verificando preços das suas viagens salvas agora!/);

  // Segunda tentativa retorna aviso amigável de cooldown
  calls.length = 0;
  await handleTelegramUpdate({ callback_query: { id: 'cb-chk', from: { first_name: 'Soanny' }, message: { chat: { id: Number(USER_CHAT), type: 'private' } }, data: 'user:check' } }, optsWithCheck);
  const cdMsg = calls.find(c => c.method === 'sendMessage');
  assert.match(cdMsg.body.text, /Disponível novamente em 12h/);
});

test('administrador recebe opções exclusivas (/start, /admin, /status, admin:trips) e menu próprio via setMyCommands', async () => {
  const { calls, fetchImpl } = makeFakeFetch();
  const dataProvider = sampleDataProvider();
  const opts = { token: TOKEN, publicUrl: PUBLIC_URL, adminChatId: ADMIN_CHAT, adminSecret: ADMIN_SECRET, dataProvider, fetchImpl };

  // Menu de comandos separado por escopo
  await syncBotCommands({ token: TOKEN, adminChatId: ADMIN_CHAT, fetchImpl });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].body.scope, { type: 'default' });
  assert.ok(!calls[0].body.commands.some(c => c.command === 'admin' || c.command === 'status'));
  assert.deepEqual(calls[1].body.scope, { type: 'chat', chat_id: Number(ADMIN_CHAT) });
  assert.ok(calls[1].body.commands.some(c => c.command === 'admin'));
  assert.ok(calls[1].body.commands.some(c => c.command === 'status'));

  // /start do admin traz botão de Painel Admin + status + todas as viagens
  calls.length = 0;
  await handleTelegramUpdate({ message: { chat: { id: Number(ADMIN_CHAT), type: 'private', first_name: 'Vênisson' }, text: '/start' } }, opts);
  const buttons = calls[0].body.reply_markup.inline_keyboard.flat();
  const adminBtn = buttons.find(b => b.text.includes('Painel Admin'));
  assert.ok(adminBtn);
  const adminUrl = new URL(adminBtn.url);
  assert.equal(adminUrl.pathname, '/admin');
  assert.equal(verifyAdminToken(ADMIN_SECRET, adminUrl.searchParams.get('token'))?.role, 'admin');

  // /status do admin mostra monitor, cota e total de viagens
  calls.length = 0;
  await handleTelegramUpdate({ message: { chat: { id: Number(ADMIN_CHAT), type: 'private', first_name: 'Vênisson' }, text: '/status' } }, opts);
  assert.match(calls[0].body.text, /Monitor contínuo: 🟢 Ativo/);
  assert.match(calls[0].body.text, /18 \/ 240/);
  assert.match(calls[0].body.text, /3 ativa\(s\)/);

  // admin:trips lista todas as viagens sem expor chatId completo
  calls.length = 0;
  await handleTelegramUpdate({ callback_query: { id: 'cb-adm', from: { first_name: 'Vênisson' }, message: { chat: { id: Number(ADMIN_CHAT), type: 'private' } }, data: 'admin:trips' } }, opts);
  const listMsg = calls.find(c => c.method === 'sendMessage');
  assert.match(listMsg.body.text, /Todas as viagens no servidor \(3\)/);
  assert.match(listMsg.body.text, /Usuário …8502/);
  assert.doesNotMatch(listMsg.body.text, /8936308502/);
});

test('comandos /monitor, /buscar e /backup funcionam exclusivamente para o admin e são bloqueados para terceiros', async () => {
  const { calls, fetchImpl } = makeFakeFetch();
  let started = 0, stopped = 0, searched = 0;
  const dataProvider = {
    ...sampleDataProvider(),
    async startMonitor() { started++; },
    async stopMonitor() { stopped++; },
    async runSearch() { searched++; },
    async exportBackup() { return { version: 1, config: { routes: [{ id: 'r1' }] }, history: [{ price: 900 }] }; }
  };
  const opts = { token: TOKEN, publicUrl: PUBLIC_URL, adminChatId: ADMIN_CHAT, adminSecret: ADMIN_SECRET, dataProvider, fetchImpl };

  // Usuário comum tentando /monitor, /buscar e /backup não aciona nada
  for (const cmd of ['/monitor', '/buscar', '/backup']) {
    calls.length = 0;
    await handleTelegramUpdate({ message: { chat: { id: Number(USER_CHAT), type: 'private', first_name: 'Soanny' }, text: cmd } }, opts);
    assert.equal(calls.every(c => c.method === 'sendMessage'), true);
  }
  await handleTelegramUpdate({ callback_query: { id: 'cb-bad', from: { first_name: 'Soanny' }, message: { chat: { id: Number(USER_CHAT), type: 'private' } }, data: 'admin:search:run' } }, opts);
  assert.equal(started, 0);
  assert.equal(stopped, 0);
  assert.equal(searched, 0);

  // Admin: /monitor mostra controle, callback para/inicia, /buscar confirma e /backup envia sendDocument
  calls.length = 0;
  await handleTelegramUpdate({ message: { chat: { id: Number(ADMIN_CHAT), type: 'private', first_name: 'Vênisson' }, text: '/monitor' } }, opts);
  assert.match(calls[0].body.text, /Controle do Monitor/);

  calls.length = 0;
  await handleTelegramUpdate({ callback_query: { id: 'cb-stop', from: { first_name: 'Vênisson' }, message: { chat: { id: Number(ADMIN_CHAT), type: 'private' } }, data: 'admin:monitor:stop' } }, opts);
  assert.equal(stopped, 1);

  calls.length = 0;
  await handleTelegramUpdate({ callback_query: { id: 'cb-start', from: { first_name: 'Vênisson' }, message: { chat: { id: Number(ADMIN_CHAT), type: 'private' } }, data: 'admin:monitor:start' } }, opts);
  assert.equal(started, 1);

  calls.length = 0;
  await handleTelegramUpdate({ callback_query: { id: 'cb-search', from: { first_name: 'Vênisson' }, message: { chat: { id: Number(ADMIN_CHAT), type: 'private' } }, data: 'admin:search:run' } }, opts);
  assert.equal(searched, 1);

  calls.length = 0;
  await handleTelegramUpdate({ message: { chat: { id: Number(ADMIN_CHAT), type: 'private', first_name: 'Vênisson' }, text: '/backup' } }, opts);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'sendDocument');
  assert.equal(calls[0].body.get('chat_id'), ADMIN_CHAT);
  assert.match(calls[0].body.get('caption'), /Backup do Radar/);
});
