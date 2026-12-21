import { readFile, writeFile, rename, mkdir, appendFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildSetupUrl, buildAdminUrl } from './telegram-links.js';
import { resolveRoutes, offerMatchesRoute, matchesFilters, isFutureDeparture, isQuietHours } from './core.js';
import { shouldSendWeeklyBackup } from './weekly-backup.js';
import { evaluateWeeklySummaries } from './weekly-summary.js';

const USER_COMMANDS = [
  { command: 'start', description: 'Menu principal e configurar viagem' },
  { command: 'viagens', description: 'Ver minhas viagens monitoradas' },
  { command: 'verificar', description: 'Verificar preços das minhas viagens agora' },
  { command: 'ofertas', description: 'Ver melhores ofertas encontradas' },
  { command: 'pausar', description: 'Pausar ou reativar minhas viagens' },
  { command: 'ajuda', description: 'Como usar o Radar de Passagens' }
];

const ADMIN_COMMANDS = [
  { command: 'start', description: 'Menu principal e acesso rápido' },
  { command: 'admin', description: 'Abrir Painel Admin (acesso direto)' },
  { command: 'status', description: 'Status do monitor, cota e viagens' },
  { command: 'monitor', description: 'Iniciar ou parar o monitor contínuo' },
  { command: 'buscar', description: 'Executar busca manual completa (todas)' },
  { command: 'backup', description: 'Baixar backup JSON aqui no chat' },
  { command: 'viagens', description: 'Ver minhas viagens monitoradas' },
  { command: 'verificar', description: 'Verificar preços das minhas viagens agora' },
  { command: 'ofertas', description: 'Ver melhores ofertas encontradas' },
  { command: 'ajuda', description: 'Comandos disponíveis' }
];

const brMoney = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const brDateTime = iso => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Fortaleza' });
};

function parseCommand(text) {
  const clean = String(text ?? '').trim();
  const match = clean.match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+(.*))?$/i);
  if (!match) return { cmd: '', arg: '' };
  return { cmd: match[1].toLowerCase(), arg: (match[2] ?? '').trim() };
}

function isOwner(chatId, adminChatId) {
  return Boolean(adminChatId && String(chatId).trim() === String(adminChatId).trim());
}

function belongsToChat(route, chatId, includeDefault) {
  const rChat = route?.telegramChatId ? String(route.telegramChatId).trim() : '';
  return rChat === chatId || (includeDefault && !rChat);
}

async function readJsonSafe(url, fallback) {
  try { return JSON.parse(await readFile(url, 'utf8')); } catch { return fallback; }
}

async function readHistoryRecords(base) {
  if (!base) return [];
  try {
    const raw = await readFile(new URL('data/history.jsonl', base), 'utf8');
    const records = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        if (o && Number.isFinite(o.price) && o.price > 0 && o.origin && o.destination && o.departure) records.push(o);
      } catch {}
    }
    return records;
  } catch {
    return [];
  }
}

export async function createBotDataProvider(base, controller = null) {
  return {
    async getSnapshot() {
      if (!base) return { config: {}, routes: [], usage: { requests: 0, budget: 240 }, runtime: null, monitorActive: false, records: [] };
      const config = await readJsonSafe(new URL('config.json', base), {});
      const usage = await readJsonSafe(new URL('data/usage.json', base), { requests: 0 });
      const runtime = await readJsonSafe(new URL('data/runtime.json', base), null);
      const lock = await readJsonSafe(new URL('data/monitor.lock', base), null);
      let monitorActive = false;
      if (Number.isInteger(lock?.pid) && lock.pid > 0) {
        try { process.kill(lock.pid, 0); monitorActive = true; } catch {}
      }
      const routes = resolveRoutes(config);
      const records = await readHistoryRecords(base);
      return {
        config,
        routes,
        usage: { requests: usage.requests ?? 0, budget: config.requestBudget ?? 240 },
        runtime,
        monitorActive,
        records
      };
    },
    async toggleUserRoutes(chatId, { includeDefault = false } = {}) {
      if (!controller?.saveUserRoutes || !base) throw new Error('Alteração rápida indisponível no momento.');
      const config = await readJsonSafe(new URL('config.json', base), {});
      const routes = resolveRoutes(config);
      const owned = routes.filter(r => belongsToChat(r, chatId, includeDefault));
      if (!owned.length) return { changed: false, empty: true };
      const anyActive = owned.some(r => r.enabled !== false);
      const updated = owned.map(r => ({ ...r, enabled: !anyActive }));
      await controller.saveUserRoutes(chatId, updated, { includeDefault });
      return { changed: true, paused: anyActive, count: updated.length };
    },
    async setSingleRouteEnabled(chatId, routeId, enabled, { includeDefault = false } = {}) {
      if (!controller?.saveUserRoutes || !base) throw new Error('Alteração rápida indisponível no momento.');
      const config = await readJsonSafe(new URL('config.json', base), {});
      const routes = resolveRoutes(config);
      const owned = routes.filter(r => belongsToChat(r, chatId, includeDefault));
      const target = owned.find(r => r.id === routeId);
      if (!target) return { found: false };
      const updated = owned.map(r => (r.id === routeId ? { ...r, enabled: Boolean(enabled) } : r));
      await controller.saveUserRoutes(chatId, updated, { includeDefault });
      return { found: true, route: { ...target, enabled: Boolean(enabled) } };
    },
    async lowerRouteTargetPrice(chatId, routeId, { includeDefault = false, factor = 0.9 } = {}) {
      if (!controller?.saveUserRoutes || !base) throw new Error('Alteração rápida indisponível no momento.');
      const config = await readJsonSafe(new URL('config.json', base), {});
      const routes = resolveRoutes(config);
      const owned = routes.filter(r => belongsToChat(r, chatId, includeDefault));
      const target = owned.find(r => r.id === routeId);
      if (!target) return { found: false };
      let basePrice = Number.isFinite(target.maxPrice) && target.maxPrice > 0 ? target.maxPrice : null;
      if (basePrice === null) {
        const records = await readHistoryRecords(base);
        const matching = records
          .filter(o => o.routeId === routeId && offerMatchesRoute(o, target) && matchesFilters(o, target) && isFutureDeparture(o.departure, target.timezone || config.timezone))
          .map(o => o.price);
        if (matching.length) basePrice = Math.min(...matching);
      }
      if (!Number.isFinite(basePrice) || basePrice <= 0) return { found: true, noBasePrice: true, route: target };
      const raw = basePrice * factor;
      const nextPrice = basePrice > 100
        ? Math.max(50, Math.min(Math.floor(basePrice - 1), Math.floor(raw / 10) * 10))
        : Math.max(50, Math.floor(raw));
      if (nextPrice >= basePrice) return { found: true, alreadyMinimum: true, route: target, maxPrice: basePrice };
      const updated = owned.map(r => (r.id === routeId ? { ...r, maxPrice: nextPrice } : r));
      await controller.saveUserRoutes(chatId, updated, { includeDefault });
      return { found: true, route: { ...target, maxPrice: nextPrice }, previousPrice: basePrice, nextPrice };
    },
    async startMonitor() {
      if (!controller?.startMonitor) throw new Error('Controle do monitor indisponível.');
      return controller.startMonitor();
    },
    async stopMonitor() {
      if (!controller?.stopMonitor) throw new Error('Controle do monitor indisponível.');
      return controller.stopMonitor();
    },
    async runSearch() {
      if (!controller?.search) throw new Error('Busca manual indisponível.');
      return controller.search();
    },
    async exportBackup() {
      if (!controller?.exportBackup) throw new Error('Exportação de backup indisponível.');
      return controller.exportBackup();
    },
    async addUserRoute(chatId, routeInput, opts = {}) {
      if (!controller?.addUserRoute) throw new Error('Ativação direta indisponível no momento.');
      return controller.addUserRoute(chatId, routeInput, opts);
    },
    async checkUserRoutesNow(chatId, opts = {}) {
      if (!controller?.searchUserRoutes) throw new Error('Verificação imediata indisponível no momento.');
      return controller.searchUserRoutes(chatId, opts);
    }
  };
}

export function welcomeMessage(url, name = '', { isAdmin = false, adminUrl = '' } = {}) {
  const greeting = name ? `Olá, ${name}! ✈️` : 'Olá! ✈️';
  const usesHttpsButton = url.startsWith('https://');
  const lines = [
    greeting,
    '',
    'Bem-vindo ao Radar de Passagens!',
    'Aqui você configura suas viagens e recebe alertas automáticos quando aparecer uma boa tarifa.',
    '',
    usesHttpsButton
      ? 'Use os botões abaixo para começar — seu Telegram já entra vinculado com segurança, sem precisar digitar nenhum ID.'
      : `Acesse o link abaixo para configurar sua viagem:\n${url}`
  ];
  if (isAdmin) {
    lines.push('');
    lines.push(adminUrl && !adminUrl.startsWith('https://')
      ? `🛠️ Painel Admin:\n${adminUrl}`
      : '🛠️ Modo Administrador reconhecido: suas opções exclusivas estão nos botões abaixo e no menu /.');
  }
  return lines.join('\n');
}

function buildMainKeyboard({ url, isAdmin, adminUrl }) {
  const keyboard = [];
  if (isAdmin && adminUrl && adminUrl.startsWith('https://')) {
    keyboard.push([{ text: '🛠️ Abrir Painel Admin', url: adminUrl }]);
  }
  if (url.startsWith('https://')) {
    keyboard.push([{ text: '✈️ Configurar minha viagem', url }]);
  }
  if (isAdmin) {
    keyboard.push([
      { text: '📊 Status do Radar', callback_data: 'admin:status' },
      { text: '👥 Todas as viagens', callback_data: 'admin:trips' }
    ]);
  }
  keyboard.push([
    { text: '📋 Minhas viagens', callback_data: 'user:trips' },
    { text: '⚡ Verificar agora', callback_data: 'user:check' }
  ]);
  keyboard.push([
    { text: '🏷️ Melhores ofertas', callback_data: 'user:offers' },
    { text: '⏸️ Pausar / Reativar', callback_data: 'user:toggle' }
  ]);
  keyboard.push([
    { text: '❓ Como funciona', callback_data: 'user:help' }
  ]);
  return keyboard;
}

function formatTripLine(route, index) {
  const status = route.enabled === false ? '⏸️ Pausada' : '🟢 Ativa';
  const origs = (route.originSelection?.length ? route.originSelection : route.origins ?? []).join(', ') || '—';
  const dests = (route.destinationSelection?.length ? route.destinationSelection : route.destinations ?? []).join(', ') || '—';
  const arrow = route.tripType === 'round_trip' ? '⇄' : '→';
  const dates = route.startDate === route.endDate
    ? brDate(route.startDate)
    : `${brDate(route.startDate)} até ${brDate(route.endDate)}`;
  const flex = route.tripType === 'round_trip' && Number.isInteger(route.flexDays) && route.flexDays > 0 ? ` (±${route.flexDays}d)` : '';
  const target = Number.isFinite(route.maxPrice) && route.maxPrice > 0 ? ` · ⭐ Ideal até ${brMoney(route.maxPrice)}` : '';
  const stops = route.maxStops === 0 ? ' · Direto' : Number.isInteger(route.maxStops) ? ` · Até ${route.maxStops} esc.` : '';
  const adults = (route.adults ?? 1) > 1 ? ` · ${route.adults} adultos` : '';
  const header = route.name && route.name !== `${origs} ${arrow} ${dests}` ? `${index + 1}. ${route.name} (${status})` : `${index + 1}. ${origs} ${arrow} ${dests} (${status})`;
  return `${header}\n   ✈️ ${origs} ${arrow} ${dests} · 📅 ${dates}${flex}${adults}${target}${stops}`;
}

function formatUserTripsReply(ownedRoutes, url) {
  const keyboard = [];
  if (url.startsWith('https://')) keyboard.push([{ text: ownedRoutes.length ? '✈️ Editar minhas viagens' : '✈️ Criar minha primeira viagem', url }]);
  if (ownedRoutes.length) {
    const anyActive = ownedRoutes.some(r => r.enabled !== false);
    keyboard.push([
      { text: '⚡ Verificar agora', callback_data: 'user:check' },
      { text: '🏷️ Melhores ofertas', callback_data: 'user:offers' }
    ]);
    keyboard.push([
      { text: anyActive ? '⏸️ Pausar minhas viagens' : '▶️ Reativar minhas viagens', callback_data: 'user:toggle' }
    ]);
  }
  if (!ownedRoutes.length) {
    return {
      text: '📋 Você ainda não tem nenhuma viagem configurada.\n\nToque no botão abaixo para escolher origem, destino e datas — leva menos de 1 minuto!',
      keyboard
    };
  }
  const list = ownedRoutes.map((r, i) => formatTripLine(r, i)).join('\n\n');
  return {
    text: `📋 Suas viagens monitoradas (${ownedRoutes.length}):\n\n${list}\n\nVocê recebe alertas automáticos aqui sempre que aparecer uma oferta melhor.`,
    keyboard
  };
}

function formatUserOffersReply(ownedRoutes, allRecords, url, timezone = 'America/Fortaleza') {
  const keyboard = [];
  if (url.startsWith('https://')) keyboard.push([{ text: '🌐 Ver todas no painel', url }]);
  keyboard.push([{ text: '📋 Minhas viagens', callback_data: 'user:trips' }]);
  if (!ownedRoutes.length) {
    return {
      text: '🏷️ Configure primeiro sua viagem para acompanhar ofertas por aqui.',
      keyboard
    };
  }
  const routeMap = new Map(ownedRoutes.map(r => [r.id, r]));
  const mine = allRecords.filter(o => {
    const route = o?.routeId ? routeMap.get(o.routeId) : null;
    if (!route) return false;
    return offerMatchesRoute(o, route) && matchesFilters(o, route) && isFutureDeparture(o.departure, route.timezone || timezone);
  });
  if (!mine.length) {
    return {
      text: '🏷️ Ainda não há cotações registradas para suas viagens.\n\nAssim que o próximo ciclo automático rodar, as melhores tarifas aparecerão aqui e no painel.',
      keyboard
    };
  }
  const unique = new Map();
  for (const o of mine) {
    const key = `${o.routeId}|${o.origin}|${o.destination}|${o.departure}|${o.returnDate ?? ''}|${o.carrier}|${o.stops ?? ''}`;
    const prev = unique.get(key);
    if (!prev || o.price < prev.price) unique.set(key, o);
  }
  const top = [...unique.values()].sort((a, b) => a.price - b.price || a.departure.localeCompare(b.departure)).slice(0, 5);
  const lines = top.map((o, i) => {
    const route = routeMap.get(o.routeId);
    const inTarget = Number.isFinite(route?.maxPrice) && o.price <= route.maxPrice;
    const badge = inTarget ? '🔥 ' : '';
    const arrow = o.returnDate ? '⇄' : '→';
    const dep = `${brDate(o.departure)} ${String(o.departure).slice(11, 16)}`;
    const ret = o.returnDate ? ` (volta ${brDate(o.returnDate)})` : '';
    const stops = o.stops === 0 ? 'direto' : Number.isInteger(o.stops) ? `${o.stops} esc.` : '—';
    return `${i + 1}. ${badge}${brMoney(o.price)} — ${o.origin} ${arrow} ${o.destination}\n   📅 ${dep}${ret} · ${o.carrier || 'Cia'} (${stops})`;
  });
  return {
    text: `🏷️ Top ${top.length} menores preços das suas viagens:\n\n${lines.join('\n\n')}\n\nToque no botão abaixo para ver todas as ofertas, gráficos e links diretos de compra.`,
    keyboard
  };
}

function formatHelpReply(url, { isAdmin = false, adminUrl = '' } = {}) {
  const lines = [
    '❓ Como usar o Radar de Passagens',
    '',
    '1. Toque em "Configurar minha viagem" para abrir sua página pessoal.',
    '2. Escolha origem, destino, datas e (se quiser) um valor ideal.',
    '3. Clique em "Salvar minha viagem" — seu Telegram já fica vinculado automaticamente.',
    '4. Pronto! O radar pesquisa automaticamente e avisa aqui quando surgir uma boa tarifa.',
    '',
    'Comandos rápidos:',
    '• /start — Menu principal e link de configuração',
    '• /viagens — Lista suas viagens cadastradas',
    '• /verificar — Consulta preços das suas viagens agora (até 1× a cada 12h)',
    '• /ofertas — Mostra os 5 menores preços encontrados',
    '• /pausar — Pausa ou reativa suas viagens',
    '• /ajuda — Mostra este guia'
  ];
  if (isAdmin) {
    lines.push('');
    lines.push('Comandos exclusivos do administrador:');
    lines.push('• /admin — Link direto autenticado para /admin');
    lines.push('• /status — Estado do monitor, cota e viagens do servidor');
    lines.push('• /monitor — Iniciar ou parar o monitor contínuo');
    lines.push('• /buscar — Executar busca manual com confirmação');
    lines.push('• /backup — Receber arquivo de backup JSON no chat');
  }
  const keyboard = [];
  if (url.startsWith('https://')) keyboard.push([{ text: '✈️ Configurar minha viagem', url }]);
  if (isAdmin && adminUrl && adminUrl.startsWith('https://')) keyboard.push([{ text: '🛠️ Abrir Painel Admin', url: adminUrl }]);
  return { text: lines.join('\n'), keyboard };
}

function formatAdminStatusReply(snapshot, adminUrl) {
  const status = snapshot.monitorActive ? '🟢 Ativo' : '🔴 Parado';
  const activeRoutes = snapshot.routes.filter(r => r.enabled !== false);
  const pausedRoutes = snapshot.routes.length - activeRoutes.length;
  const distinctUsers = new Set(snapshot.routes.map(r => r.telegramChatId || 'admin')).size;
  const last = snapshot.runtime?.lastCycle;
  const lines = [
    '📊 Status do Radar (Admin)',
    '',
    `• Monitor contínuo: ${status}`,
    `• Cota local usada: ${snapshot.usage.requests} / ${snapshot.usage.budget} tentativas`,
    `• Viagens: ${activeRoutes.length} ativa(s)${pausedRoutes ? `, ${pausedRoutes} pausada(s)` : ''} · ${distinctUsers} usuário(s)`,
    `• Cotações no histórico: ${snapshot.records.length}`
  ];
  if (snapshot.runtime?.nextRunAt && snapshot.monitorActive) {
    lines.push(`• Próxima verificação: ${brDateTime(snapshot.runtime.nextRunAt)}`);
  }
  if (last) {
    lines.push(`• Último ciclo (${brDateTime(last.finishedAt)}): ${last.found ?? 0} ofertas · ${last.alertsSent ?? 0} alertas · ${last.queryFailures ?? 0} erros`);
  }
  if (snapshot.runtime?.lastError) {
    lines.push(`• Último erro: ${snapshot.runtime.lastError}`);
  }
  const keyboard = [];
  if (adminUrl && adminUrl.startsWith('https://')) keyboard.push([{ text: '🛠️ Abrir Painel Admin', url: adminUrl }]);
  keyboard.push([
    { text: '🔄 Atualizar status', callback_data: 'admin:status' },
    { text: '👥 Todas as viagens', callback_data: 'admin:trips' }
  ]);
  return { text: lines.join('\n'), keyboard };
}

function formatAdminAllTripsReply(snapshot, adminUrl) {
  const keyboard = [];
  if (adminUrl && adminUrl.startsWith('https://')) keyboard.push([{ text: '🛠️ Gerenciar no Painel Admin', url: adminUrl }]);
  keyboard.push([{ text: '📊 Status do Radar', callback_data: 'admin:status' }]);
  if (!snapshot.routes.length) {
    return { text: '👥 Nenhuma viagem cadastrada no servidor ainda.', keyboard };
  }
  const lines = snapshot.routes.map((r, i) => {
    const ownerTag = r.telegramChatId ? `Usuário …${String(r.telegramChatId).slice(-4)}` : 'Admin (padrão)';
    return `${formatTripLine(r, i)}\n   👤 ${ownerTag}`;
  });
  return {
    text: `👥 Todas as viagens no servidor (${snapshot.routes.length}):\n\n${lines.join('\n\n')}`,
    keyboard
  };
}

async function telegramCall(token, method, payload, fetchImpl = fetch) {
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`Telegram ${method} HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram recusou ${method}.`);
  return data;
}

async function telegramSendDocument(token, chatId, filename, content, caption, fetchImpl = fetch) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption);
  form.append('document', new Blob([content], { type: 'application/json' }), filename);
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`Telegram sendDocument HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error('Telegram recusou o envio do backup.');
  return data;
}

export async function syncBotCommands({ token, adminChatId = '', fetchImpl = fetch, logger = console }) {
  try {
    await telegramCall(token, 'setMyCommands', {
      commands: USER_COMMANDS,
      scope: { type: 'default' }
    }, fetchImpl);
    const cleanAdmin = String(adminChatId ?? '').trim();
    if (/^-?\d{5,20}$/.test(cleanAdmin)) {
      await telegramCall(token, 'setMyCommands', {
        commands: ADMIN_COMMANDS,
        scope: { type: 'chat', chat_id: Number(cleanAdmin) }
      }, fetchImpl);
    }
  } catch (err) {
    logger.error('Bot Telegram: não foi possível registrar menus de comandos:', err.message);
  }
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

  // Pending trip activation from website draft: show trip summary and require explicit confirmation tap (prevents 1-click login CSRF)
  if (cmd === 'start' && arg.startsWith('v_') && pendingTrips) {
    const code = arg.slice(2).trim();
    const pending = pendingTrips.get(code);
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
    pendingTrips.cancel(code);
    return sendReply('Operação cancelada. Nenhuma viagem foi adicionada e nenhum navegador foi vinculado.');
  }

  if (action.startsWith('pending:confirm:') && pendingTrips) {
    const code = action.slice('pending:confirm:'.length).trim();
    const pending = pendingTrips.get(code);
    if (!pending || pending.status !== 'pending') {
      const keyboard = buildMainKeyboard({ url, isAdmin, adminUrl });
      return sendReply('⏳ Esse link de ativação já foi usado ou expirou (valem por 30 minutos).\n\nUse os botões abaixo para abrir o painel já vinculado ao seu Telegram:', keyboard);
    }
    try {
      const saved = dataProvider?.addUserRoute
        ? await dataProvider.addUserRoute(chatId, pending.route, { includeDefault: isAdmin })
        : pending.route;
      pendingTrips.confirm(code, { chatId, name: fullName, savedRoute: saved });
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
    return sendReply('⚡ Busca manual (Admin)\n\nEsta ação executa 1 ciclo agora usando sua cota da SerpApi. Deseja confirmar?', [[{ text: '⚡ Confirmar busca manual agora', callback_data: 'admin:search:run' }]]);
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
      const res = await dataProvider.lowerRouteTargetPrice(chatId, routeId, { includeDefault: isAdmin });
      if (!res.found) return sendReply('Essa viagem não foi encontrada na sua conta (pode ter sido removida).');
      const label = res.route.name || routeId;
      const keyboard = [
        [{ text: '🗓️ Melhores ofertas desta viagem', callback_data: `alert:best:${routeId}` }],
        ...(url.startsWith('https://') ? [[{ text: '✈️ Ajustar no painel', url }]] : [])
      ];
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

  if (action === 'user:toggle' || cmd === 'pausar') {
    if (!dataProvider?.toggleUserRoutes) {
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Gerenciar no painel', url }]] : [];
      return sendReply('Use o painel pelo botão abaixo para pausar ou reativar suas viagens.', keyboard);
    }
    try {
      const result = await dataProvider.toggleUserRoutes(chatId, { includeDefault: isAdmin });
      const keyboard = url.startsWith('https://') ? [[{ text: '✈️ Abrir minhas viagens', url }], [{ text: '📋 Minhas viagens', callback_data: 'user:trips' }]] : [];
      if (result.empty) return sendReply('Você ainda não tem viagens cadastradas para pausar ou reativar.', keyboard);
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

  const hits = new Map();
  const rateLimiter = chatId => {
    const now = Date.now();
    const recent = (hits.get(chatId) ?? []).filter(ts => now - ts < 30000);
    if (recent.length >= 12) { hits.set(chatId, recent); return false; }
    recent.push(now);
    hits.set(chatId, recent);
    return true;
  };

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
    let lastBackupCheckAt = 0;
    const checkWeeklyBackup = async () => {
      const now = Date.now();
      if (now - lastBackupCheckAt < 30 * 60000) return;
      lastBackupCheckAt = now;
      await maybeSendWeeklyBackup(dataProvider);
      await maybeSendWeeklySummaries(dataProvider);
    };
    await checkWeeklyBackup();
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
    logger.log('Bot Telegram ativo: comandos interativos e links seguros habilitados.');
    while (!signal?.aborted) {
      try {
        await checkWeeklyBackup();
        const params = new URLSearchParams({
          offset: String(offset),
          timeout: '25',
          allowed_updates: JSON.stringify(['message', 'callback_query'])
        });
        const res = await fetchImpl(`https://api.telegram.org/bot${cleanToken}/getUpdates?${params}`, { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data.ok || !Array.isArray(data.result)) throw new Error('Resposta inválida do Telegram.');
        backoffMs = 3000;
        for (const update of data.result) {
          if (typeof update.update_id === 'number' && update.update_id >= offset) offset = update.update_id + 1;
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
