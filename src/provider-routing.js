import { providerSettings, supportsFlightPowers } from './provider-settings.js';
import { flightPowersBalance } from './flightpowers-quota.js';
import { requestLimit } from './planner.js';
import { today, diffDays } from './core.js';

export function failureDelay(error) {
  const status = Number(/HTTP (\d{3})/.exec(error?.message)?.[1]);
  if ([401, 403, 429].includes(status)) return 60 * 60_000;
  if (status === 408 || status >= 500 || error?.name === 'TimeoutError' ||
      error?.message === 'fetch failed') return 15 * 60_000;
  return 0;
}

// Seleciona antes do calendário. Nunca reaproveitar tokens de outro provedor.
export async function chooseProvider({ config, due, primary, ceiling, routing, env, readUsage,
  quick = false, now = new Date() }) {
  if (!Number.isSafeInteger(primary?.requests) || primary.requests < 0) throw Error('Contador da SerpAPI inválido.');
  const minimum = Math.min(...due.map(({ route }) => route.tripType === 'round_trip' ? 2 : 1)) +
    Number(due.some(({ days }) => days.length > 1));
  const cooling = id => routing.until?.[id] > now.getTime();
  const monthly = Math.min(config.requestBudget ?? 240, primary.account
    ? primary.account.used + primary.account.remaining : Infinity);
  if (!cooling('serpapi') && monthly - primary.requests >= minimum) {
    // Limites diários, horários e de busca rápida não autorizam consumir a reserva.
    return { id: 'serpapi', paused: ceiling - primary.requests < minimum };
  }
  const reason = cooling('serpapi') ? 'indisponibilidade temporária' : 'saldo insuficiente na SerpAPI';
  let exhausted = false;
  for (const id of ['flightpowers', 'searchapi']) {
    let emergency;
    if (id === 'searchapi') {
      if (!exhausted || quick || primary.syncFailed || !primary.account || cooling('serpapi')) continue;
      emergency = due.filter(({ route, days }) => {
        const lead = diffDays(today(route.timezone ?? config.timezone, now), days[0]);
        return days.length === 1 && lead >= 0 && lead <= 3;
      }).sort((a,b) => a.days[0].localeCompare(b.days[0]))[0];
      if (!emergency || monthly - primary.requests >= (emergency.route.tripType === 'round_trip' ? 2 : 1)) continue;
    }
    if (cooling(id) || (id === 'searchapi' && !config.searchApiBudget)) continue;
    if (id === 'flightpowers' && !due.every(({ route }) => supportsFlightPowers(route))) continue;
    const backend = providerSettings({ ...config, flightProvider: id });
    if (!env[backend.key]?.trim()) continue;
    let usage, available;
    try {
      usage = await readUsage(backend);
      if (!Number.isSafeInteger(usage?.requests) || usage.requests < 0) continue;
      available = backend.budget - usage.requests;
      if (id === 'flightpowers') {
        const balance = flightPowersBalance(usage, now);
        available = balance.available;
        if (balance.verify && !quick) return { id, backend, usage, limit: usage.requests + 1, reason };
        exhausted = !balance.blocked && available === 0;
      }
    } catch { continue; }
    if (emergency) {
      const cost = emergency.route.tripType === 'round_trip' ? 2 : 1;
      if (available < cost || (usage.lastEmergencyAt != null &&
          !(now.getTime() - Date.parse(usage.lastEmergencyAt) >= 86400000))) continue;
      return { id, backend, usage, limit: usage.requests + cost, emergency,
        reason: 'partida em até três dias e cotas dos dois provedores insuficientes' };
    }
    const cost = 1;
    if (available < cost) continue;
    const limit = Math.min(requestLimit(backend.budget, quick), usage.requests + available);
    if (limit - usage.requests < cost) return { id: 'serpapi', paused: true };
    return { id, backend, usage, limit, reason };
  }
  return { id: null, reason: 'sem provedor compatível com saldo disponível' };
}

export function itineraryKey(offer, route) {
  const carrier = value => String(value ?? '').trim().toLowerCase().split(/[,|]/)[0].replace(/\s+(airlines|linhas aéreas).*$/, '');
  const leg = x => x ? [x.departure, x.arrival, x.stops, carrier(x.carrier),
    (x.layovers ?? []).map(l => l.airport)] : null;
  return 'itinerary:v1:' + JSON.stringify([route.id, route.telegramChatId ?? null,
    route.adults ?? 1, route.travelClass ?? 1, offer.origin, offer.destination, leg(offer), leg(offer.returnLeg)]);
}
