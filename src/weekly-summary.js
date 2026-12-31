import { confirmedTrip, dates, flightLink, offerMatchesRoute, matchesFilters, isFutureDeparture, TRAVEL_CLASS_LABELS } from './core.js';

const WEEKDAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const brMoney = n => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : String(iso ?? ''));
const brDateTime = iso => (typeof iso === 'string' && iso.length >= 16 ? `${brDate(iso)} ${iso.slice(11, 16)}` : brDate(iso));

function localParts(now, timeZone) {
  const tz = timeZone || 'America/Fortaleza';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    weekday: 'short'
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const weekday = WEEKDAY_MAP[map.weekday] ?? -1;
  const dateKey = `${map.year}-${map.month}-${map.day}`;
  return { dateKey, weekday, hour };
}

export function evaluateWeeklySummaries({
  routes = [],
  records = [],
  now = new Date(),
  timezone = 'America/Fortaleza',
  prevState = {},
  targetWeekday = 0,
  targetHour = 19
} = {}) {
  const summaries = [];
  const nextState = { ...(prevState ?? {}) };
  const { dateKey, weekday, hour } = localParts(now, timezone);
  if (weekday !== targetWeekday || hour < targetHour) return { summaries, nextState };

  const nowMs = now.getTime();
  const oneWeekAgo = nowMs - 7 * 86400000;
  const twoWeeksAgo = nowMs - 14 * 86400000;

  for (const route of routes) {
    if (!route?.enabled || !route?.weeklySummaryEnabled) continue;
    if (nextState[route.id] === dateKey) continue;
    const tz = route.timezone || timezone;
    let activeDays = [];
    try { activeDays = dates({ ...route, timezone: tz }, now); } catch { continue; }
    if (!activeDays.length) continue;

    const routeRecords = records.filter(o => {
      if (!o || !Number.isFinite(o.price) || o.price <= 0) return false;
      if (o.routeId && o.routeId !== route.id) return false;
      if (!o.routeId && routes.length > 1) return false;
      return confirmedTrip(o) && offerMatchesRoute(o, route) && matchesFilters(o, route) && isFutureDeparture(o.departure, tz, now);
    });

    const thisWeek = routeRecords.filter(o => {
      const ts = Date.parse(o.checkedAt);
      return Number.isFinite(ts) && ts >= oneWeekAgo && ts <= nowMs;
    });
    if (!thisWeek.length) continue;

    const prevWeek = routeRecords.filter(o => {
      const ts = Date.parse(o.checkedAt);
      return Number.isFinite(ts) && ts >= twoWeeksAgo && ts < oneWeekAgo;
    });

    const best = thisWeek.reduce((a, b) => (b.price < a.price ? b : a));
    const prevMin = prevWeek.length ? Math.min(...prevWeek.map(o => o.price)) : null;

    let compareLine = 'Primeira semana completa de monitoramento desta viagem.';
    if (prevMin !== null && prevMin > 0) {
      const diff = best.price - prevMin;
      const pct = Math.round((Math.abs(diff) / prevMin) * 100);
      if (diff <= -1) {
        compareLine = `📉 ${brMoney(Math.abs(diff))} mais barato (-${pct}%) que na semana passada (${brMoney(prevMin)}).`;
      } else if (diff >= 1) {
        compareLine = `📈 ${brMoney(diff)} mais caro (+${pct}%) que na semana passada (${brMoney(prevMin)}).`;
      } else {
        compareLine = `Estável em relação à semana passada (${brMoney(prevMin)}).`;
      }
    }

    const arrow = best.returnDate ? '⇄' : '→';
    const stopsLabel = best.stops === 0 ? 'Voo direto' : Number.isInteger(best.stops) ? `${best.stops} ${best.stops === 1 ? 'escala' : 'escalas'}` : '—';
    const inTarget = Number.isFinite(route.maxPrice) && route.maxPrice > 0 && best.price <= route.maxPrice;
    const targetTag = inTarget
      ? `\n🔥 Dentro do seu valor ideal (${brMoney(route.maxPrice)})!`
      : (Number.isFinite(route.maxPrice) && route.maxPrice > 0 ? `\nValor ideal definido: ${brMoney(route.maxPrice)}` : '');
    const classTag = (route.travelClass ?? 1) > 1 && TRAVEL_CLASS_LABELS[route.travelClass]
      ? ` · ${TRAVEL_CLASS_LABELS[route.travelClass]}`
      : '';
    const retLine = best.returnDate ? `\nVolta: ${brDate(best.returnDate)}` : '';

    const text = [
      `📊 Relatório semanal — ${route.name}`,
      '',
      `Menor tarifa da semana: ${brMoney(best.price)}${targetTag}`,
      compareLine,
      '',
      `✈️ ${best.origin} ${arrow} ${best.destination}${classTag}`,
      `📅 Melhor data: ${brDateTime(best.departure)}${retLine}`,
      `Companhia: ${best.carrier || '—'} · ${stopsLabel}`,
      `Cotações analisadas na semana: ${thisWeek.length}`,
      '',
      `Ver voos: ${flightLink({ ...best, travelClass: route.travelClass ?? 1 }, best.adults ?? route.adults ?? 1)}`
    ].join('\n');

    summaries.push({
      routeId: route.id,
      routeName: route.name,
      chatId: route.telegramChatId ?? null,
      origin: best.origin,
      destination: best.destination,
      departure: best.departure,
      returnDate: best.returnDate ?? null,
      price: best.price,
      text
    });
    nextState[route.id] = dateKey;
  }

  return { summaries, nextState };
}
