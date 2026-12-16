import { setTimeout as sleep } from 'node:timers/promises';
import { buildSetupUrl, buildAdminUrl } from './telegram-links.js';

export function welcomeMessage(url, name = '', { isAdmin = false, adminUrl = '' } = {}) {
  const greeting = name ? `Olá, ${name}! ✈️` : 'Olá! ✈️';
  const base = `${greeting}\n\nToque no link abaixo para configurar sua viagem no Radar de Passagens.\nSeu Telegram já será vinculado automaticamente — não precisa informar nenhum ID!\n\n${url}`;
  if (isAdmin && adminUrl && !adminUrl.startsWith('https://')) {
    return `${base}\n\n🛠️ Painel Admin:\n${adminUrl}`;
  }
  if (isAdmin) {
    return `${base}\n\n🛠️ Como administrador, você também tem acesso direto ao Painel Admin pelo botão abaixo.`;
  }
  return base;
}

export async function handleTelegramUpdate(update, { token, publicUrl, adminChatId = '', adminSecret = '', fetchImpl = fetch }) {
  const msg = update?.message;
  const chat = msg?.chat;
  if (!chat?.id || chat.type !== 'private') return false;
  const chatId = String(chat.id);
  const name = [chat.first_name, chat.last_name].filter(Boolean).join(' ').trim() || chat.username || '';
  const url = buildSetupUrl(publicUrl, token, { chatId, name });
  const isAdmin = Boolean(adminChatId && adminSecret && chatId === String(adminChatId).trim());
  const adminUrl = isAdmin ? buildAdminUrl(publicUrl, adminSecret) : '';
  const text = welcomeMessage(url, chat.first_name || name, { isAdmin, adminUrl });
  const keyboard = [];
  if (url.startsWith('https://')) keyboard.push([{ text: '✈️ Configurar minha viagem', url }]);
  if (isAdmin && adminUrl.startsWith('https://')) keyboard.push([{ text: '🛠️ Abrir Painel Admin', url: adminUrl }]);
  const body = {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {})
  };
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`Telegram sendMessage HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error('Telegram recusou o envio do link.');
  return true;
}

export function startTelegramBot({ token, publicUrl, adminChatId = '', adminSecret = '', signal, fetchImpl = fetch, logger = console }) {
  const cleanToken = String(token ?? '').trim();
  const cleanUrl = String(publicUrl ?? '').trim().replace(/\/+$/, '');
  if (!cleanToken || !/^https?:\/\/.+/.test(cleanUrl)) return null;

  const loop = (async () => {
    let offset = 0;
    let backoffMs = 3000;
    try {
      const initRes = await fetchImpl(`https://api.telegram.org/bot${cleanToken}/getUpdates?offset=-1&limit=1&timeout=0`, { signal });
      if (initRes.ok) {
        const initData = await initRes.json();
        const last = initData.result?.at(-1);
        if (last?.update_id !== undefined) offset = last.update_id + 1;
      }
    } catch (error) {
      if (signal?.aborted) return;
      logger.error('Bot Telegram: falha inicial ao sincronizar atualizações:', error.message);
    }
    logger.log('Bot Telegram ativo: enviando link personalizado para quem iniciar conversa.');
    while (!signal?.aborted) {
      try {
        const params = new URLSearchParams({
          offset: String(offset),
          timeout: '25',
          allowed_updates: JSON.stringify(['message'])
        });
        const res = await fetchImpl(`https://api.telegram.org/bot${cleanToken}/getUpdates?${params}`, { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data.ok || !Array.isArray(data.result)) throw new Error('Resposta inválida do Telegram.');
        backoffMs = 3000;
        for (const update of data.result) {
          if (typeof update.update_id === 'number' && update.update_id >= offset) offset = update.update_id + 1;
          try {
            await handleTelegramUpdate(update, { token: cleanToken, publicUrl: cleanUrl, adminChatId, adminSecret, fetchImpl });
          } catch (err) {
            logger.error('Bot Telegram: falha ao responder mensagem:', err.message);
          }
        }
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') break;
        logger.error('Bot Telegram: erro no polling, tentando novamente:', error.message);
        try { await sleep(backoffMs, undefined, { signal }); } catch { break; }
        backoffMs = Math.min(backoffMs * 2, 30000);
      }
    }
  })();

  return loop;
}
