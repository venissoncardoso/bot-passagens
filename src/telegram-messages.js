import { currentOffers, confirmedTrip, offerMatchesRoute, matchesFilters } from './core.js';
import { publicOffer } from './dashboard-history.js';
import { flightId } from './user-prefs.js';

export const brMoney = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
export const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const brDateTime = iso => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Fortaleza' });
};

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

export function buildMainKeyboard({ url, isAdmin, adminUrl }) {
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
    { text: '⭐ Favoritos', callback_data: 'user:favorites' },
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

export function formatUserTripsReply(ownedRoutes, url) {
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

export function formatUserOffersReply(ownedRoutes, allRecords, url, timezone = 'America/Fortaleza') {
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
  const mine = currentOffers(allRecords, ownedRoutes, timezone);
  if (!mine.length) {
    return {
      text: '🏷️ Não há ofertas confirmadas nas últimas 24 horas para suas viagens.\n\nAssim que o próximo ciclo automático rodar, as melhores tarifas aparecerão aqui e no painel.',
      keyboard
    };
  }
  const top = mine.sort((a, b) => a.price - b.price || a.departure.localeCompare(b.departure)).slice(0, 5);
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

export function formatUserFavoritesReply(ownedRoutes, allRecords, favoriteIds, url, timezone = 'America/Fortaleza') {
  const keyboard = [];
  if (url.startsWith('https://')) keyboard.push([{ text: '🌐 Abrir favoritos no painel', url }]);
  keyboard.push([
    { text: '🏷️ Melhores ofertas', callback_data: 'user:offers' },
    { text: '📋 Minhas viagens', callback_data: 'user:trips' }
  ]);
  if (!ownedRoutes.length) {
    return {
      text: '⭐ Configure primeiro uma viagem para favoritar e acompanhar ofertas por aqui.',
      keyboard
    };
  }
  const favSet = new Set(Array.isArray(favoriteIds) ? favoriteIds.filter(id => typeof id === 'string') : []);
  if (!favSet.size) {
    return {
      text: '⭐ Você ainda não salvou voos favoritos.\n\nNo painel, toque em ☆ Favoritar em qualquer oferta — seus favoritos ficam sincronizados entre celular, PC e o comando /favoritos.',
      keyboard
    };
  }
  const routeMap = new Map(ownedRoutes.map(r => [r.id, r]));
  const eligible = allRecords.filter(record => {
    const route = record?.routeId ? routeMap.get(record.routeId) : null;
    return Boolean(route && confirmedTrip(record) && offerMatchesRoute(record, route) && matchesFilters(record, route));
  });
  const currentSet = new Set(currentOffers(eligible, ownedRoutes, timezone));
  const currentById = new Map();
  const expiredById = new Map();
  for (const record of eligible) {
    const item = publicOffer(record);
    if (!item) continue;
    const id = flightId(item);
    if (!favSet.has(id)) continue;
    if (currentSet.has(record)) {
      if (!currentById.has(id) || currentById.get(id).checkedAt < item.checkedAt) currentById.set(id, item);
    } else if (!expiredById.has(id) || expiredById.get(id).checkedAt < item.checkedAt) {
      expiredById.set(id, item);
    }
  }
  for (const id of currentById.keys()) expiredById.delete(id);

  const active = [...currentById.values()].sort((a, b) => a.price - b.price || a.departure.localeCompare(b.departure)).slice(0, 5);
  const expired = [...expiredById.values()].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt)).slice(0, 5);

  if (!active.length && !expired.length) {
    return {
      text: `⭐ Você tem ${favSet.size} favorito(s) salvo(s), mas nenhum corresponde às suas viagens e filtros atuais.\n\nAbra o painel para revisar ou remover favoritos antigos.`,
      keyboard
    };
  }

  const formatLine = (o, i, isExpired = false) => {
    const route = routeMap.get(o.routeId);
    const inTarget = !isExpired && Number.isFinite(route?.maxPrice) && o.price <= route.maxPrice;
    const badge = inTarget ? '🔥 ' : isExpired ? '⏳ ' : '⭐ ';
    const arrow = o.returnDate ? '⇄' : '→';
    const dep = `${brDate(o.departure)} ${String(o.departure).slice(11, 16)}`;
    const ret = o.returnDate ? ` (volta ${brDate(o.returnDate)})` : '';
    const stops = o.stops === 0 ? 'direto' : Number.isInteger(o.stops) ? `${o.stops} esc.` : '—';
    const tail = isExpired ? `\n   🕒 Cotação vencida (${brDateTime(o.checkedAt)}) · disponibilidade não confirmada` : '';
    return `${i + 1}. ${badge}${brMoney(o.price)} — ${o.origin} ${arrow} ${o.destination}\n   📅 ${dep}${ret} · ${o.carrier || 'Cia'} (${stops})${tail}`;
  };

  const sections = [];
  if (active.length) {
    sections.push(`⭐ Favoritos com cotação atual (${active.length}):\n\n${active.map((o, i) => formatLine(o, i, false)).join('\n\n')}`);
  }
  if (expired.length) {
    sections.push(`⏳ Favoritos com cotação vencida (${expired.length}):\n\n${expired.map((o, i) => formatLine(o, i, true)).join('\n\n')}`);
  }
  sections.push('Toque abaixo para abrir o painel sincronizado com links diretos e comparador.');
  return { text: sections.join('\n\n'), keyboard };
}

export function formatHelpReply(url, { isAdmin = false, adminUrl = '' } = {}) {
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
    '• /favoritos — Mostra seus voos favoritos sincronizados',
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

export function formatAdminStatusReply(snapshot, adminUrl) {
  const status = snapshot.monitorActive ? '🟢 Ativo' : '🔴 Parado';
  const activeRoutes = snapshot.routes.filter(r => r.enabled !== false);
  const pausedRoutes = snapshot.routes.length - activeRoutes.length;
  const distinctUsers = new Set(snapshot.routes.map(r => r.telegramChatId || 'admin')).size;
  const last = snapshot.runtime?.lastCycle;
  const automatic = snapshot.config?.flightProvider === 'auto';
  const selected = automatic ? snapshot.runtime?.selectedProvider : snapshot.config?.flightProvider;
  const lines = [
    '📊 Status do Radar (Admin)',
    '',
    `• Monitor contínuo: ${status}`,
    ...(automatic ? [selected === 'waiting' ? '• Automático em espera' : '• Seleção automática de provedor'] : []),
    `• Cota local usada: ${snapshot.usage.requests} / ${snapshot.usage.budget} tentativas (${selected === 'flightpowers' ? 'FlightPowers' : selected === 'searchapi' ? 'SearchApi' : 'SerpAPI'})`,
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

export function formatAdminAllTripsReply(snapshot, adminUrl) {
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
