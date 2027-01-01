import { writeFile, rename, mkdir, appendFile, readFile, unlink } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildSetupUrl, buildAdminUrl } from './telegram-links.js';
import { belongsToChat, isQuietHours } from './core.js';
import { telegramCall, telegramSendDocument, syncBotCommands } from './telegram-api.js';
import { readJsonSafe, createBotDataProvider } from './telegram-data.js';
import { brMoney, brDate, welcomeMessage, buildMainKeyboard, formatUserTripsReply, formatUserOffersReply, formatUserFavoritesReply, formatHelpReply, formatAdminStatusReply, formatAdminAllTripsReply } from './telegram-messages.js';
import { shouldSendWeeklyBackup } from './weekly-backup.js';
import { evaluateWeeklySummaries } from './weekly-summary.js';

export { syncBotCommands, createBotDataProvider, welcomeMessage };

export function createTelegramRateLimiter({ maxEntries = 5000, clock = Date.now } = {}) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || typeof clock !== 'function') {
    throw new Error('Configuração inválida para o limite de mensagens do Telegram.');
  }
  const windowMs = 30000;
  const maxHits = 12;
  const hits = new Map();
  let lastPruneAt = 0;
  return chatId => {
    const now = clock();
    if (now - lastPruneAt >= windowMs) {
      for (const [key, timestamps] of hits) {
        if (!timestamps.some(timestamp => now - timestamp < windowMs)) hits.delete(key);
      }
      lastPruneAt = now;
    }
    const key = String(chatId);
    const recent = (hits.get(key) ?? []).filter(timestamp => now - timestamp < windowMs);
    hits.delete(key);
    if (recent.length >= maxHits) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    if (!hits.has(key) && hits.size >= maxEntries) hits.delete(hits.keys().next().value);
    hits.set(key, recent);
    return true;
  };
}

function parseCommand(text) {
  const clean = String(text ?? '').trim();
  const match = clean.match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+(.*))?$/i);
  if (!match) return { cmd: '', arg: '' };
  return { cmd: match[1].toLowerCase(), arg: (match[2] ?? '').trim() };
}

function isOwner(chatId, adminChatId) {
  return Boolean(adminChatId && String(chatId).trim() === String(adminChatId).trim());
}

export async function handleTelegramUpdate(update, {
  token,
  publicUrl,
  adminChatId = '',
  adminSecret = '',
  dataProvider = null,
  pendingTrips = null,
  rateLimiter = null,
  fetchImpl = fetch
}) {
  const callback = update?.callback_query;
  const msg = callback?.message ?? update?.message;
  const chat = msg?.chat;
  if (!chat?.id || chat.type !== 'private') return false;

  const chatId = String(chat.id);
  const from = callback?.from ?? msg?.from ?? chat;
  const firstName = from.first_name || chat.first_name || '';
  const fullName = [from.first_name || chat.first_name, from.last_name || chat.last_name].filter(Boolean).join(' ').trim() || from.username || chat.username || '';
  const isAdmin = isOwner(chatId, adminChatId);

  if (callback?.id) {
    try { await telegramCall(token, 'answerCallbackQuery', { callback_query_id: callback.id }, fetchImpl); } catch {}
  }

  if (rateLimiter && !rateLimiter(chatId)) return false;

  const url = buildSetupUrl(publicUrl, token, { chatId, name: fullName, ttlSeconds: 7 * 86400 });
  const adminUrl = isAdmin && adminSecret ? buildAdminUrl(publicUrl, adminSecret, { ttlSeconds: 86400 }) : '';
  const sendReply = async (text, keyboard = []) => {
    const body = {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {})
    };
    await telegramCall(token, 'sendMessage', body, fetchImpl);
    return true;
  };

  // Determine intent from callback_data or slash command
  const action = callback?.data ? String(callback.data) : '';
  const { cmd, arg } = callback ? { cmd: '', arg: '' } : parseCommand(msg?.text);
  const updateId = Number.isSafeInteger(update?.update_id) && update.update_id >= 0 ? update.update_id : null;

  // Pending trip activation from website draft: show trip summary and require explicit confirmation tap (prevents 1-click login CSRF)
  if (cmd === 'start' && arg.startsWith('v_') && pendingTrips) {
    const code = arg.slice(2).trim();
    const pending = await pendingTrips.get(code);
    if (!pending || pending.status !== 'pending') {
      const keyboard = buildMainKeyboard({ url, isAdmin, adminUrl });
      return sendReply('⏳ Esse link de ativação já foi usado ou expirou (valem por 30 minutos).\n\nUse os botões abaixo para abrir o painel já vinculado ao seu Telegram:', keyboard);
    }
    const r = pending.route;
    const origs = (r.originSelection?.length ? r.originSelection : r.origins ?? []).join(', ');
    const dests = (r.destinationSelection?.length ? r.destinationSelection : r.destinations ?? []).join(', ');
    const arrow = r.tripType === 'round_trip' ? '⇄' : '→';
    const datesText = r.startDate === r.endDate ? brDate(r.startDate) : `${brDate(r.startDate)} até ${brDate(r.endDate)}`;
    const targetLine = Number.isFinite(r.maxPrice) && r.maxPrice > 0 ? `\n⭐ Valor ideal: ${brMoney(r.maxPrice)}` : '';
    const promptText = `✈️ Confirmar ativação desta viagem?\n\n${origs} ${arrow} ${dests}\n📅 ${datesText}${targetLine}\n\nSe foi você quem montou esta viagem no site, toque abaixo para ativar os alertas e vincular seu navegador. Caso contrário, toque em Cancelar.`;
    return sendReply(promptText, [
      [{ text: '✅ Confirmar e ativar viagem', callback_data: `pending:confirm:${code}` }],
      [{ text: '❌ Cancelar', callback_data: `pending:cancel:${code}` }]
    ]);
  }

  if (action.startsWith('pending:cancel:') && pendingTrips) {
    const code = action.slice('pending:cancel:'.length).trim();
    await pendingTrips.cancel(code);
    return sendReply('Operação cancelada. Nenhuma viagem foi adicionada e nenhum navegador foi vinculado.');
  }

  if (action.startsWith('pending:confirm:') && pendingTrips) {
    const code = action.slice('pending:confirm:'.length).trim();
    const pending = await pendingTrips.get(code);
    if (!pending || pending.status !== 'pending') {
      const keyboard = buildMainKeyboard({ url, isAdmin, adminUrl });
      return sendReply('⏳ Esse link de ativação já foi usado ou expirou (valem por 30 minutos).\n\nUse os botões abaixo para abrir o painel já vinculado ao seu Telegram:', keyboard);
    }
    try {
      const saved = dataProvider?.addUserRoute
        ? await dataProvider.addUserRoute(chatId, pending.route, { includeDefault: isAdmin, adminChatId, idempotencyKey: code })
        : pending.route;
      await pendingTrips.confirm(code, { chatId, name: fullName, savedRoute: saved });
      const r = saved || pending.route;
      const origs = (r.originSelection?.length ? r.originSelection : r.origins ?? []).join(', ');
      const dests = (r.destinationSelection?.length ? r.destinationSelection : r.destinations ?? []).join(', ');
      const arrow = r.tripType === 'round_trip' ? '⇄' : '→';
      const datesText = r.startDate === r.endDate ? brDate(r.startDate) : `${brDate(r.startDate)} até ${brDate(r.endDate)}`;
      const targetLine = Number.isFinite(r.maxPrice) && r.maxPrice > 0 ? `\n⭐ Valor ideal: ${brMoney(r.maxPrice)}` : '';
      const replyText = `✅ Viagem ativada com sucesso!\n\n✈️ ${origs} ${arrow} ${dests}\n📅 ${datesText}${targetLine}\n\nSeu Telegram já foi vinculado automaticamente. Se a aba do navegador estiver aberta, ela já atualizou sozinha — e você receberá os alertas direto aqui!`;
      const keyboard = [
        [{ text: '⚡ Verificar preços agora', callback_data: 'user:check' }],
        ...(url.startsWith('https://') ? [[{ text: '✈️ Abrir minhas viagens', url }]] : []),
        [{ text: '📋 Minhas viagens', callback_data: 'user:trips' }, { text: '🏷️ Melhores ofertas', callback_data: 'user:offers' }]
      ];
      return sendReply(replyText, keyboard);
    } catch (err) {
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Abrir minhas viagens', url }]] : [];
      return sendReply(`Não foi possível ativar essa viagem automaticamente: ${err.message}`, keyboard);
    }
  }

  // Admin-only actions (strictly verified against adminChatId)
  if (action === 'admin:status' || cmd === 'status') {
    if (!isAdmin) {
      return sendReply(welcomeMessage(url, firstName || fullName), buildMainKeyboard({ url, isAdmin: false, adminUrl: '' }));
    }
    const snapshot = dataProvider ? await dataProvider.getSnapshot() : { routes: [], usage: { requests: 0, budget: 240 }, runtime: null, monitorActive: false, records: [] };
    const { text, keyboard } = formatAdminStatusReply(snapshot, adminUrl);
    return sendReply(text, keyboard);
  }

  if (action === 'admin:trips') {
    if (!isAdmin) {
      return sendReply(welcomeMessage(url, firstName || fullName), buildMainKeyboard({ url, isAdmin: false, adminUrl: '' }));
    }
    const snapshot = dataProvider ? await dataProvider.getSnapshot() : { routes: [], usage: { requests: 0, budget: 240 }, runtime: null, monitorActive: false, records: [] };
    const { text, keyboard } = formatAdminAllTripsReply(snapshot, adminUrl);
    return sendReply(text, keyboard);
  }

  if (cmd === 'admin') {
    if (!isAdmin) {
      return sendReply(welcomeMessage(url, firstName || fullName), buildMainKeyboard({ url, isAdmin: false, adminUrl: '' }));
    }
    if (!adminUrl) {
      return sendReply('🛠️ Defina DASHBOARD_ADMIN_PASSWORD no servidor para habilitar o link direto do Painel Admin.');
    }
    const text = adminUrl.startsWith('https://')
      ? '🛠️ Acesso rápido ao Painel Admin\n\nToque no botão abaixo para abrir o painel completo já autenticado (link exclusivo válido por 24h).'
      : `🛠️ Painel Admin:\n${adminUrl}`;
    const keyboard = adminUrl.startsWith('https://')
      ? [
          [{ text: '🛠️ Abrir Painel Admin', url: adminUrl }],
          [{ text: '📊 Status', callback_data: 'admin:status' }, { text: '💾 Backup', callback_data: 'admin:backup' }]
        ]
      : [];
    return sendReply(text, keyboard);
  }

  if (cmd === 'monitor' || action === 'admin:monitor:start' || action === 'admin:monitor:stop') {
    if (!isAdmin) {
      return sendReply(welcomeMessage(url, firstName || fullName), buildMainKeyboard({ url, isAdmin: false, adminUrl: '' }));
    }
    if (action === 'admin:monitor:start') {
      try {
        await dataProvider?.startMonitor?.();
        return sendReply('🟢 Monitor contínuo iniciado com sucesso!', [[{ text: '📊 Ver status', callback_data: 'admin:status' }]]);
      } catch (err) {
        return sendReply(`Não foi possível iniciar o monitor: ${err.message}`);
      }
    }
    if (action === 'admin:monitor:stop') {
      try {
        await dataProvider?.stopMonitor?.();
        return sendReply('🔴 Monitor contínuo encerrado com sucesso.', [[{ text: '▶️ Iniciar novamente', callback_data: 'admin:monitor:start' }]]);
      } catch (err) {
        return sendReply(`Não foi possível parar o monitor: ${err.message}`);
      }
    }
    const snapshot = dataProvider ? await dataProvider.getSnapshot() : { monitorActive: false };
    const statusText = snapshot.monitorActive ? '🟢 Ativo no momento' : '🔴 Parado no momento';
    const toggleBtn = snapshot.monitorActive
      ? { text: '⏹️ Parar monitor agora', callback_data: 'admin:monitor:stop' }
      : { text: '▶️ Iniciar monitor agora', callback_data: 'admin:monitor:start' };
    return sendReply(`⚙️ Controle do Monitor (Admin)\n\nEstado atual: ${statusText}\n\nToque abaixo para confirmar a ação:`, [[toggleBtn], [{ text: '📊 Ver status completo', callback_data: 'admin:status' }]]);
  }

  if (cmd === 'buscar' || action === 'admin:search:run') {
    if (!isAdmin) {
      return sendReply(welcomeMessage(url, firstName || fullName), buildMainKeyboard({ url, isAdmin: false, adminUrl: '' }));
    }
    if (action === 'admin:search:run') {
      try {
        await dataProvider?.runSearch?.();
        return sendReply('⚡ Busca manual iniciada! Assim que concluir, as ofertas elegíveis chegam aqui e o histórico é atualizado.', [[{ text: '📊 Ver status', callback_data: 'admin:status' }]]);
      } catch (err) {
        return sendReply(`Não foi possível iniciar a busca manual: ${err.message}`);
      }
    }
    return sendReply('⚡ Busca manual (Admin)\n\nEsta ação executa 1 ciclo agora usando a cota do provedor ativo. Deseja confirmar?', [[{ text: '⚡ Confirmar busca manual agora', callback_data: 'admin:search:run' }]]);
  }

  if (cmd === 'backup' || action === 'admin:backup') {
    if (!isAdmin) {
      return sendReply(welcomeMessage(url, firstName || fullName), buildMainKeyboard({ url, isAdmin: false, adminUrl: '' }));
    }
    if (!dataProvider?.exportBackup) return sendReply('Backup indisponível neste modo.');
    try {
      const backup = await dataProvider.exportBackup();
      const day = new Date().toISOString().slice(0, 10);
      const filename = `radar-backup-${day}.json`;
      const routesCount = backup.config?.routes?.length ?? 1;
      const histCount = backup.history?.length ?? 0;
      const caption = `💾 Backup do Radar de Passagens (${day})\n• ${routesCount} viagem(ns) · ${histCount} cotação(ões)\nGuarde este arquivo para restaurar no /admin quando precisar.`;
      await telegramSendDocument(token, chatId, filename, JSON.stringify(backup, null, 2), caption, fetchImpl);
      return true;
    } catch (err) {
      return sendReply(`Falha ao gerar backup: ${err.message}`);
    }
  }

  if (action.startsWith('alert:pause:') || action.startsWith('alert:resume:')) {
    const isPause = action.startsWith('alert:pause:');
    const routeId = action.slice(isPause ? 'alert:pause:'.length : 'alert:resume:'.length).trim();
    if (!dataProvider?.setSingleRouteEnabled) {
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Gerenciar no painel', url }]] : [];
      return sendReply('Use o painel pelo botão abaixo para pausar ou reativar esta viagem.', keyboard);
    }
    try {
      const res = await dataProvider.setSingleRouteEnabled(chatId, routeId, !isPause, { includeDefault: isAdmin });
      if (!res.found) return sendReply('Essa viagem não foi encontrada na sua conta (pode ter sido removida).');
      const label = res.route.name || routeId;
      const keyboard = [
        [{ text: isPause ? '▶️ Reativar esta viagem' : '🔕 Pausar esta viagem', callback_data: `${isPause ? 'alert:resume:' : 'alert:pause:'}${routeId}` }],
        ...(url.startsWith('https://') ? [[{ text: '✈️ Abrir minhas viagens', url }]] : [])
      ];
      return sendReply(
        isPause
          ? `🔕 Viagem "${label}" pausada! Você não receberá alertas dela até reativar.`
          : `▶️ Viagem "${label}" reativada! O radar voltou a monitorar tarifas para ela.`,
        keyboard
      );
    } catch (err) {
      return sendReply(`Não foi possível atualizar a viagem agora: ${err.message}`);
    }
  }

  if (action.startsWith('alert:drop10:')) {
    const routeId = action.slice('alert:drop10:'.length).trim();
    if (!dataProvider?.lowerRouteTargetPrice) {
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Ajustar no painel', url }]] : [];
      return sendReply('Abra o painel abaixo para ajustar o valor ideal desta viagem.', keyboard);
    }
    try {
      const res = await dataProvider.lowerRouteTargetPrice(chatId, routeId, { includeDefault: isAdmin, updateId });
      if (!res.found) return sendReply('Essa viagem não foi encontrada na sua conta (pode ter sido removida).');
      const label = res.route.name || routeId;
      const keyboard = [
        [{ text: '🗓️ Melhores ofertas desta viagem', callback_data: `alert:best:${routeId}` }],
        ...(url.startsWith('https://') ? [[{ text: '✈️ Ajustar no painel', url }]] : [])
      ];
      if (res.duplicate) {
        const current = Number.isFinite(res.maxPrice) ? ` Valor ideal atual: ${brMoney(res.maxPrice)}.` : '';
        return sendReply(`Esse ajuste para "${label}" já foi aplicado.${current}`, keyboard);
      }
      if (res.noBasePrice) return sendReply(`Defina um valor ideal inicial para "${label}" no painel para usar o ajuste rápido.`, keyboard);
      if (res.alreadyMinimum) return sendReply(`💰 "${label}" já está no valor ideal mínimo (${brMoney(res.maxPrice)}).`, keyboard);
      return sendReply(
        `💰 Valor ideal de "${label}" reduzido em 10%!\n\n• Antes: ${brMoney(res.previousPrice)}\n• Novo alvo: ${brMoney(res.nextPrice)}\n\nPassagens até ${brMoney(res.nextPrice)} agora ganham destaque especial nos próximos alertas.`,
        keyboard
      );
    } catch (err) {
      return sendReply(`Não foi possível ajustar o valor ideal agora: ${err.message}`);
    }
  }

  if (action.startsWith('alert:best:')) {
    const routeId = action.slice('alert:best:'.length).trim();
    const snapshot = dataProvider ? await dataProvider.getSnapshot() : { routes: [], records: [] };
    const owned = snapshot.routes.filter(r => belongsToChat(r, chatId, isAdmin) && r.id === routeId);
    if (!owned.length) return sendReply('Essa viagem não foi encontrada na sua conta (pode ter sido removida).');
    const { text, keyboard } = formatUserOffersReply(owned, snapshot.records ?? [], url, snapshot.config?.timezone);
    return sendReply(text, keyboard);
  }

  // User actions (available to everyone, strictly scoped to own chatId)
  if (action === 'user:check' || cmd === 'verificar') {
    if (!dataProvider?.checkUserRoutesNow) {
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Abrir minhas viagens', url }]] : [];
      return sendReply('Verificação imediata indisponível no momento. Abra o painel pelo botão abaixo.', keyboard);
    }
    try {
      await dataProvider.checkUserRoutesNow(chatId, { includeDefault: isAdmin, isAdmin });
      const keyboard = [
        [{ text: '🏷️ Ver melhores ofertas', callback_data: 'user:offers' }],
        ...(url.startsWith('https://') ? [[{ text: '✈️ Abrir painel', url }]] : [])
      ];
      return sendReply('⚡ Verificando preços das suas viagens salvas agora!\n\nIsso leva alguns segundos — assim que concluir, as melhores tarifas chegam aqui e ficam disponíveis no painel.', keyboard);
    } catch (err) {
      const keyboard = [
        [{ text: '📋 Minhas viagens', callback_data: 'user:trips' }, { text: '🏷️ Melhores ofertas', callback_data: 'user:offers' }],
        ...(url.startsWith('https://') ? [[{ text: '✈️ Abrir painel', url }]] : [])
      ];
      return sendReply(`⏳ ${err.message}`, keyboard);
    }
  }

  if (action === 'user:trips' || cmd === 'viagens') {
    const snapshot = dataProvider ? await dataProvider.getSnapshot() : { routes: [], records: [] };
    const owned = snapshot.routes.filter(r => belongsToChat(r, chatId, isAdmin));
    const { text, keyboard } = formatUserTripsReply(owned, url);
    return sendReply(text, keyboard);
  }

  if (action === 'user:offers' || cmd === 'ofertas') {
    const snapshot = dataProvider ? await dataProvider.getSnapshot() : { routes: [], records: [] };
    const owned = snapshot.routes.filter(r => belongsToChat(r, chatId, isAdmin));
    const { text, keyboard } = formatUserOffersReply(owned, snapshot.records ?? [], url, snapshot.config?.timezone);
    return sendReply(text, keyboard);
  }

  if (action === 'user:favorites' || cmd === 'favoritos') {
    const snapshot = dataProvider ? await dataProvider.getSnapshot() : { routes: [], records: [] };
    const owned = snapshot.routes.filter(r => belongsToChat(r, chatId, isAdmin));
    const prefs = dataProvider?.getUserPrefs
      ? await dataProvider.getUserPrefs(chatId)
      : (snapshot.userPrefs?.[chatId] ?? { favorites: [] });
    const { text, keyboard } = formatUserFavoritesReply(owned, snapshot.records ?? [], prefs?.favorites ?? [], url, snapshot.config?.timezone);
    return sendReply(text, keyboard);
  }

  if (action === 'user:toggle' || cmd === 'pausar') {
    if (!dataProvider?.toggleUserRoutes) {
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Gerenciar no painel', url }]] : [];
      return sendReply('Use o painel pelo botão abaixo para pausar ou reativar suas viagens.', keyboard);
    }
    try {
      const result = await dataProvider.toggleUserRoutes(chatId, { includeDefault: isAdmin, updateId });
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Abrir minhas viagens', url }], [{ text: '📋 Minhas viagens', callback_data: 'user:trips' }]] : [];
      if (result.empty) return sendReply('Você ainda não tem viagens cadastradas para pausar ou reativar.', keyboard);
      if (result.duplicate) return sendReply('Essa ação já foi aplicada e não será repetida.', keyboard);
      const statusMsg = result.paused
        ? `⏸️ Suas viagens (${result.count}) foram pausadas. Você pode reativar quando quiser usando /pausar ou pelo painel.`
        : `▶️ Suas viagens (${result.count}) foram reativadas! Você voltará a receber alertas automáticos aqui.`;
      return sendReply(statusMsg, keyboard);
    } catch (err) {
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Abrir painel', url }]] : [];
      return sendReply(`Não foi possível alterar o status agora: ${err.message}`, keyboard);
    }
  }

  if (action === 'user:help' || cmd === 'ajuda' || cmd === 'help') {
    const { text, keyboard } = formatHelpReply(url, { isAdmin, adminUrl });
    return sendReply(text, keyboard);
  }

  // Default (/start or any free text): show clean menu
  const text = welcomeMessage(url, firstName || fullName, { isAdmin, adminUrl });
  const keyboard = buildMainKeyboard({ url, isAdmin, adminUrl });
  return sendReply(text, keyboard);
}

export function startTelegramBot({
  token,
  publicUrl,
  adminChatId = '',
  adminSecret = '',
  base = null,
  controller = null,
  pendingTrips = null,
  signal,
  fetchImpl = fetch,
  logger = console
}) {
  const cleanToken = String(token ?? '').trim();
  const cleanUrl = String(publicUrl ?? '').trim().replace(/\/+$/, '');
  if (!cleanToken || !/^https?:\/\/.+/.test(cleanUrl)) return null;

  const rateLimiter = createTelegramRateLimiter();

  const maybeSendWeeklyBackup = async (dataProvider) => {
    const cleanAdmin = String(adminChatId ?? '').trim();
    if (!/^-?\d{5,20}$/.test(cleanAdmin) || !base || !dataProvider?.exportBackup) return false;
    const statePath = new URL('data/backup-state.json', base);
    const prevState = await readJsonSafe(statePath, {});
    const config = await readJsonSafe(new URL('config.json', base), {});
    const evaluation = shouldSendWeeklyBackup({ timeZone: config.timezone || 'America/Fortaleza', prevState });
    if (!evaluation.due) return false;
    try {
      const backup = await dataProvider.exportBackup();
      const filename = `radar-backup-${evaluation.dateKey}.json`;
      const routesCount = backup.config?.routes?.length ?? 1;
      const histCount = backup.history?.length ?? 0;
      const caption = `💾 Backup semanal automático (${brDate(evaluation.dateKey)})\n• ${routesCount} viagem(ns) · ${histCount} cotação(ões)\nGuarde este arquivo para restaurar no /admin quando precisar.`;
      await telegramSendDocument(cleanToken, cleanAdmin, filename, JSON.stringify(backup, null, 2), caption, fetchImpl);
      await mkdir(new URL('data/', base), { recursive: true });
      const tmpPath = new URL(`data/backup-state.${process.pid}.tmp`, base);
      await writeFile(tmpPath, JSON.stringify(evaluation.nextState, null, 2));
      await rename(tmpPath, statePath);
      logger.log(`Backup semanal automático enviado ao admin (${evaluation.dateKey}).`);
      return true;
    } catch (err) {
      logger.error('Bot Telegram: falha no backup semanal automático:', err.message);
      return false;
    }
  };

  const maybeSendWeeklySummaries = async (dataProvider) => {
    if (!base || !dataProvider?.getSnapshot) return 0;
    const statePath = new URL('data/weekly-summary-state.json', base);
    const prevState = await readJsonSafe(statePath, {});
    const snapshot = await dataProvider.getSnapshot();
    const config = snapshot.config ?? {};
    if (isQuietHours(config)) return 0;
    const evaluated = evaluateWeeklySummaries({
      routes: snapshot.routes ?? [],
      records: snapshot.records ?? [],
      timezone: config.timezone || 'America/Fortaleza',
      prevState
    });
    if (!evaluated.summaries.length) return 0;
    let sentCount = 0;
    const deliveredState = { ...prevState };
    for (const item of evaluated.summaries) {
      const targetChat = item.chatId || String(adminChatId ?? '').trim();
      if (!targetChat) continue;
      try {
        await telegramCall(cleanToken, 'sendMessage', { chat_id: targetChat, text: item.text, disable_web_page_preview: true }, fetchImpl);
        sentCount++;
        if (evaluated.nextState[item.routeId]) deliveredState[item.routeId] = evaluated.nextState[item.routeId];
        try {
          await appendFile(new URL('data/sent-alerts.jsonl', base), JSON.stringify({
            sentAt: new Date().toISOString(),
            kind: 'weekly_summary',
            routeName: item.routeName || item.routeId,
            origin: item.origin || '',
            destination: item.destination || '',
            departure: item.departure || '',
            returnDate: item.returnDate ?? null,
            price: item.price ?? null,
            recipient: item.chatId ? `Usuário …${String(item.chatId).slice(-4)}` : 'Admin'
          }) + '\n');
        } catch {}
      } catch (err) {
        logger.error('Bot Telegram: falha ao enviar relatório semanal:', err.message);
      }
    }
    if (sentCount > 0) {
      await mkdir(new URL('data/', base), { recursive: true });
      const tmpPath = new URL(`data/weekly-summary-state.${process.pid}.tmp`, base);
      await writeFile(tmpPath, JSON.stringify(deliveredState, null, 2));
      await rename(tmpPath, statePath);
      logger.log(`Relatório semanal enviado para ${sentCount} viagem(ns).`);
    }
    return sentCount;
  };

  const loop = (async () => {
    const dataProvider = base ? await createBotDataProvider(base, controller) : null;
    await syncBotCommands({ token: cleanToken, adminChatId, fetchImpl, logger });
    const offsetPath = base ? new URL('data/telegram-update-offset.json', base) : null;
    const loadOffset = async () => {
      if (!offsetPath) return 0;
      let state;
      try { state = JSON.parse(await readFile(offsetPath, 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
      if (state?.version !== 1 || !Number.isSafeInteger(state.offset) || state.offset < 0) {
        throw Error('Arquivo de posição do Telegram inválido.');
      }
      return state.offset;
    };
    const saveOffset = async offset => {
      if (!offsetPath) return;
      await mkdir(new URL('data/', base), { recursive: true });
      const tempPath = new URL(`data/telegram-update-offset.${process.pid}.tmp`, base);
      await writeFile(tempPath, JSON.stringify({ version: 1, offset }, null, 2));
      try { await rename(tempPath, offsetPath); }
      catch (error) {
        try { await unlink(tempPath); } catch (cleanupError) { if (cleanupError.code !== 'ENOENT') throw cleanupError; }
        throw error;
      }
    };
    let lastBackupCheckAt = 0;
    const checkWeeklyBackup = async () => {
      const now = Date.now();
      if (now - lastBackupCheckAt < 30 * 60000) return;
      lastBackupCheckAt = now;
      await maybeSendWeeklyBackup(dataProvider);
      await maybeSendWeeklySummaries(dataProvider);
    };
    const safeCheckWeeklyBackup = async () => {
      try { await checkWeeklyBackup(); }
      catch (error) { logger.error('Bot Telegram: falha ao verificar backup/resumo semanal:', error.message); }
    };
    await safeCheckWeeklyBackup();
    let offset = await loadOffset();
    let backoffMs = 3000;
    logger.log('Bot Telegram ativo: comandos interativos e links seguros habilitados.');
    while (!signal?.aborted) {
      try {
        await safeCheckWeeklyBackup();
        const params = new URLSearchParams({
          offset: String(offset),
          timeout: '25',
          allowed_updates: JSON.stringify(['message', 'callback_query'])
        });
        const res = await fetchImpl(`https://api.telegram.org/bot${cleanToken}/getUpdates?${params}`, { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data.ok || !Array.isArray(data.result)) throw new Error('Resposta inválida do Telegram.');
        for (const update of data.result) {
          if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0 || update.update_id === Number.MAX_SAFE_INTEGER) {
            throw Error('Atualização do Telegram sem identificador válido.');
          }
          if (update.update_id < offset) continue;
          try {
            await handleTelegramUpdate(update, {
              token: cleanToken,
              publicUrl: cleanUrl,
              adminChatId,
              adminSecret,
              dataProvider,
              pendingTrips,
              rateLimiter,
              fetchImpl
            });
          } catch (err) {
            logger.error(`Bot Telegram: falha ao processar atualização ${update.update_id}; será tentada novamente:`, err.message);
            throw err;
          }
          const nextOffset = update.update_id + 1;
          await saveOffset(nextOffset);
          offset = nextOffset;
        }
        backoffMs = 3000;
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
