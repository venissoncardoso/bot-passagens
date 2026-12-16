import test from 'node:test';
import assert from 'node:assert/strict';
import { signTelegramLink, verifyTelegramLink, buildSetupUrl, verifyAdminToken } from '../src/telegram-links.js';
import { handleTelegramUpdate } from '../src/telegram-bot.js';

test('gera e valida token assinado de vínculo do Telegram e rejeita adulteração', () => {
  const secret = '123456:token-secreto';
  const token = signTelegramLink(secret, { chatId: '8936308502', name: 'Soanny' });
  assert.deepEqual(verifyTelegramLink(secret, token), { chatId: '8936308502', name: 'Soanny' });
  assert.equal(verifyTelegramLink('outro-segredo', token), null);
  assert.equal(verifyTelegramLink(secret, token + 'x'), null);
  assert.equal(verifyTelegramLink(secret, 'invalido'), null);
  const url = new URL(buildSetupUrl('https://radar-passagens.tail050eea.ts.net/', secret, { chatId: '8936308502', name: 'Soanny' }));
  assert.equal(url.origin, 'https://radar-passagens.tail050eea.ts.net');
  assert.deepEqual(verifyTelegramLink(secret, url.searchParams.get('tg')), { chatId: '8936308502', name: 'Soanny' });
});

test('bot responde /start em chat privado com link assinado e botão inline HTTPS', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const handled = await handleTelegramUpdate({
    update_id: 10,
    message: {
      chat: { id: 8936308502, type: 'private', first_name: 'Soanny', last_name: 'Silva' },
      text: '/start'
    }
  }, { token: '123456:token-secreto', publicUrl: 'https://radar-passagens.tail050eea.ts.net', fetchImpl: fakeFetch });
  assert.equal(handled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.chat_id, '8936308502');
  assert.match(calls[0].body.text, /Olá, Soanny!/);
  const buttonUrl = calls[0].body.reply_markup.inline_keyboard[0][0].url;
  assert.match(buttonUrl, /^https:\/\/radar-passagens\.tail050eea\.ts\.net\/\?tg=/);
  const parsed = new URL(buttonUrl);
  assert.deepEqual(verifyTelegramLink('123456:token-secreto', parsed.searchParams.get('tg')), { chatId: '8936308502', name: 'Soanny Silva' });

  // Ignora grupos para não gerar spam automático em grupos
  const ignored = await handleTelegramUpdate({
    update_id: 11,
    message: { chat: { id: -100123456, type: 'group', title: 'Grupo' }, text: 'oi' }
  }, { token: '123456:token-secreto', publicUrl: 'https://radar-passagens.tail050eea.ts.net', fetchImpl: fakeFetch });
  assert.equal(ignored, false);
  assert.equal(calls.length, 1);

  // Administrador recebe botão extra exclusivo para abrir /admin autenticado
  const adminHandled = await handleTelegramUpdate({
    update_id: 12,
    message: { chat: { id: 524372768, type: 'private', first_name: 'Vênisson' }, text: '/start' }
  }, {
    token: '123456:token-secreto',
    publicUrl: 'https://radar-passagens.tail050eea.ts.net',
    adminChatId: '524372768',
    adminSecret: 'senha-admin:123456:token-secreto',
    fetchImpl: fakeFetch
  });
  assert.equal(adminHandled, true);
  assert.equal(calls.length, 2);
  const keyboard = calls[1].body.reply_markup.inline_keyboard;
  assert.equal(keyboard.length, 2);
  const adminUrl = new URL(keyboard[1][0].url);
  assert.equal(adminUrl.pathname, '/admin');
  assert.equal(verifyAdminToken('senha-admin:123456:token-secreto', adminUrl.searchParams.get('token'))?.role, 'admin');
});
