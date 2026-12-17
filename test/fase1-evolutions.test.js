import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { shouldSendWeeklyBackup } from '../src/weekly-backup.js';
import { createBotDataProvider, handleTelegramUpdate } from '../src/telegram-bot.js';
import { localControl } from '../src/local-control.js';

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

test('shouldSendWeeklyBackup dispara apenas no domingo >= 09h local e não repete no mesmo dia', () => {
  // 2026-12-20 is Sunday. 12:00 UTC = 09:00 America/Fortaleza (UTC-3)
  const sat = new Date('2026-12-19T14:00:00Z');
  assert.equal(shouldSendWeeklyBackup({ now: sat, timeZone: 'America/Fortaleza' }).due, false);

  const sunEarly = new Date('2026-12-20T11:30:00Z'); // 08:30 BRT
  assert.equal(shouldSendWeeklyBackup({ now: sunEarly, timeZone: 'America/Fortaleza' }).due, false);

  const sunDue = new Date('2026-12-20T12:05:00Z'); // 09:05 BRT
  const first = shouldSendWeeklyBackup({ now: sunDue, timeZone: 'America/Fortaleza', prevState: {} });
  assert.equal(first.due, true);
  assert.equal(first.dateKey, '2026-12-20');
  assert.equal(first.nextState.lastSentDate, '2026-12-20');

  const second = shouldSendWeeklyBackup({ now: new Date('2026-12-20T18:00:00Z'), timeZone: 'America/Fortaleza', prevState: first.nextState });
  assert.equal(second.due, false);

  const nextSun = shouldSendWeeklyBackup({ now: new Date('2026-12-27T12:05:00Z'), timeZone: 'America/Fortaleza', prevState: first.nextState });
  assert.equal(nextSun.due, true);
  assert.equal(nextSun.dateKey, '2026-12-27');
});

test('botões inline dos alertas pausam, reativam, baixam valor ideal (-10%) e respeitam isolamento por usuário', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-alert-actions-'));
  try {
    const base = pathToFileURL(dir + '/');
    const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await mkdir(join(dir, 'data'), { recursive: true });
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      timezone: 'America/Fortaleza',
      intervalMinutes: 720,
      maxDetailsPerCycle: 3,
      requestBudget: 240,
      routes: [
        { id: 'r-ana', name: 'Férias Ana', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU'], startDate: day, endDate: day, adults: 1, maxPrice: 1000, telegramChatId: '555111222' },
        { id: 'r-bob', name: 'Viagem Bob', enabled: true, origin: 'SSA', origins: ['SSA'], destinations: ['GIG'], startDate: day, endDate: day, adults: 1, maxPrice: null, telegramChatId: '999444333' }
      ]
    }, null, 2));
    await writeFile(join(dir, 'data', 'history.jsonl'), JSON.stringify({
      origin: 'SSA', destination: 'GIG', price: 800, departure: `${day}T10:00:00`, checkedAt: new Date().toISOString(), carrier: 'GOL', stops: 0, adults: 1, tripType: 'one_way', returnDate: null, routeId: 'r-bob', routeName: 'Viagem Bob'
    }) + '\n');

    const controller = localControl(base);
    const dataProvider = await createBotDataProvider(base, controller);
    const sent = [];
    const fetchImpl = async (url, opts) => {
      const method = url.split('/').pop();
      if (method === 'sendMessage') sent.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({ ok: true }) };
    };
    const ctx = { token: '123:tok', publicUrl: 'https://radar.example.ts.net', adminChatId: '111000111', dataProvider, fetchImpl };

    // Bob tenta pausar a viagem da Ana -> bloqueado (isolamento!)
    await handleTelegramUpdate({ callback_query: { id: 'cb1', data: 'alert:pause:r-ana', from: { id: 999444333, first_name: 'Bob' }, message: { chat: { id: 999444333, type: 'private' } } } }, ctx);
    assert.match(sent.at(-1).text, /não foi encontrada/i);

    // Ana pausa sua própria viagem
    await handleTelegramUpdate({ callback_query: { id: 'cb2', data: 'alert:pause:r-ana', from: { id: 555111222, first_name: 'Ana' }, message: { chat: { id: 555111222, type: 'private' } } } }, ctx);
    assert.match(sent.at(-1).text, /Férias Ana.*pausada/i);
    let cfg = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));
    assert.equal(cfg.routes.find(r => r.id === 'r-ana').enabled, false);
    assert.equal(cfg.routes.find(r => r.id === 'r-bob').enabled, true);

    // Ana reativa sua viagem
    await handleTelegramUpdate({ callback_query: { id: 'cb3', data: 'alert:resume:r-ana', from: { id: 555111222, first_name: 'Ana' }, message: { chat: { id: 555111222, type: 'private' } } } }, ctx);
    cfg = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));
    assert.equal(cfg.routes.find(r => r.id === 'r-ana').enabled, true);

    // Ana reduz valor ideal em 10% (1000 -> 900)
    await handleTelegramUpdate({ callback_query: { id: 'cb4', data: 'alert:drop10:r-ana', from: { id: 555111222, first_name: 'Ana' }, message: { chat: { id: 555111222, type: 'private' } } } }, ctx);
    assert.match(sent.at(-1).text, /900,00/);
    cfg = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));
    assert.equal(cfg.routes.find(r => r.id === 'r-ana').maxPrice, 900);

    // Bob (sem maxPrice) reduz em 10% com base na menor oferta do histórico (800 -> 720)
    await handleTelegramUpdate({ callback_query: { id: 'cb5', data: 'alert:drop10:r-bob', from: { id: 999444333, first_name: 'Bob' }, message: { chat: { id: 999444333, type: 'private' } } } }, ctx);
    assert.match(sent.at(-1).text, /720,00/);
    cfg = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));
    assert.equal(cfg.routes.find(r => r.id === 'r-bob').maxPrice, 720);

    // Bob consulta melhores ofertas da viagem específica
    await handleTelegramUpdate({ callback_query: { id: 'cb6', data: 'alert:best:r-bob', from: { id: 999444333, first_name: 'Bob' }, message: { chat: { id: 999444333, type: 'private' } } } }, ctx);
    assert.match(sent.at(-1).text, /800,00/);
    assert.match(sent.at(-1).text, /SSA → GIG/);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('cli.js envia botões inline de ação rápida junto com o alerta de passagem', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cli-buttons-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      timezone: 'America/Fortaleza', intervalMinutes: 720, maxDetailsPerCycle: 2, requestBudget: 240,
      routes: [{ id: 'viagem-sp', name: 'Aracaju → SP', enabled: true, origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day, adults: 1, maxPrice: 900 }]
    }));
    const mock = `globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const fs = await import('node:fs/promises');
        await fs.writeFile('tg-payload.json', opts.body);
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{ price: 750, flights: [{ flight_number: 'G3 1', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:45' } }] }] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: '123456' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(await readFile(join(dir, 'tg-payload.json'), 'utf8'));
    const kb = payload.reply_markup?.inline_keyboard ?? [];
    const flat = kb.flat();
    assert.ok(flat.some(b => b.url?.startsWith('https://www.google.com/travel/flights')), 'Faltou botão URL do Google Voos');
    assert.ok(flat.some(b => b.callback_data === 'alert:pause:viagem-sp'), 'Faltou botão de pausar viagem');
    assert.ok(flat.some(b => b.callback_data === 'alert:drop10:viagem-sp'), 'Faltou botão de baixar valor ideal');
    assert.ok(flat.some(b => b.callback_data === 'alert:best:viagem-sp'), 'Faltou botão de melhores ofertas');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
