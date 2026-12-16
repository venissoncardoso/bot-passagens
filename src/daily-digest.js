import { flightLink, today, dates, offerMatchesRoute, matchesFilters, isFutureDeparture } from './core.js';

const brMoney = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

function currentHourMinute(timezone, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now).map(p => [p.type, p.value])
  );
  return `${parts.hour}:${parts.minute}`;
}

export function evaluateDailyDigests({
  routes = [],
  records = [],
  timezone = 'America/Fortaleza',
  prevState = {},
  now = new Date()
} = {}) {
  const todayStr = today(timezone, now);
  const nowHm = currentHourMinute(timezone, now);
  const nextState = { ...(prevState && typeof prevState === 'object' ? prevState : {}) };
  const digests = [];

  for (const route of (Array.isArray(routes) ? routes : [])) {
    if (!route || route.enabled === false || !route.dailyDigestEnabled) continue;
    const targetHm = typeof route.dailyDigestTime === 'string' && /^\d{2}:\d{2}$/.test(route.dailyDigestTime) ? route.dailyDigestTime : '19:00';
    if (nowHm < targetHm) continue;
    if (nextState[route.id] === todayStr) continue;

    const routeTz = route.timezone || timezone;
    if (route.startDate && route.endDate && dates({ ...route, timezone: routeTz }, now).length === 0) continue;

    const matching = records.filter(o =>
      o && o.routeId === route.id &&
      Number.isFinite(o.price) && o.price > 0 &&
      offerMatchesRoute(o, route) &&
      matchesFilters(o, route) &&
      (typeof o.departure === 'string' ? isFutureDeparture(o.departure, routeTz, now) : true)
    );
    if (!matching.length) continue;
    let best = matching[0];
    for (const o of matching) {
      if (o.price < best.price || (o.price === best.price && o.departure < best.departure)) best = o;
    }
    const arrow = best.returnDate ? '⇄' : '→';
    const dep = `${brDate(best.departure)} ${String(best.departure).slice(11, 16)}`;
    const ret = best.returnDate ? ` · Volta ${brDate(best.returnDate)}` : '';
    const stops = best.stops === 0 ? 'Voo direto' : Number.isInteger(best.stops) ? `${best.stops} escala(s)` : '—';
    const targetNote = Number.isFinite(route.maxPrice) && route.maxPrice > 0
      ? (best.price <= route.maxPrice ? `\n🔥 Dentro do seu valor ideal (${brMoney(route.maxPrice)})!` : `\nValor ideal definido: ${brMoney(route.maxPrice)}`)
      : '';
    const text = `🗓️ Resumo diário — ${route.name}\n\nMenor preço encontrado: ${brMoney(best.price)}${targetNote}\n✈️ ${best.origin} ${arrow} ${best.destination}\n📅 Saída: ${dep}${ret}\n🛫 ${best.carrier || 'Companhia'} · ${stops}\n\nVer no Google Flights:\n${flightLink(best, best.adults ?? route.adults ?? 1)}`;
    digests.push({
      routeId: route.id,
      routeName: route.name,
      origin: best.origin,
      destination: best.destination,
      departure: best.departure,
      returnDate: best.returnDate ?? null,
      price: best.price,
      chatId: route.telegramChatId ?? null,
      text
    });
    nextState[route.id] = todayStr;
  }

  return { digests, nextState };
}
