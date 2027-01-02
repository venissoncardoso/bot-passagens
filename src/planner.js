import { addDays } from './core.js';

export function candidates(prices, destination, days, maxPrice, roundTripDays = null, origin = null) {
  return prices.filter(p => days.includes(p.outbound_date) && typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0 && p.price <= maxPrice)
    .map(p => {
      const base = { day: p.outbound_date, ...(origin ? { origin } : {}), destination, price: p.price };
      if (!Number.isInteger(roundTripDays) || roundTripDays < 1) return base;
      const returnDate = addDays(p.outbound_date, roundTripDays);
      if (p.return_date != null && p.return_date !== returnDate) return null;
      return { ...base, returnDate };
    }).filter(Boolean);
}

export function prioritize(items, limit, previous = []) {
  const unique = new Map();
  for (const item of items) {
    const key = `${item.routeId ?? ''}:${item.origin ?? ''}:${item.destination}:${item.day}:${item.returnDate ?? ''}`;
    if (!unique.has(key) || unique.get(key).price > item.price) unique.set(key, item);
  }
  // Entre pares da mesma viagem com data fixa, reveze os aeroportos já cotados.
  const cmp = (a, b) => (a.lastChecked ?? 0) - (b.lastChecked ?? 0) || a.price - b.price || a.day.localeCompare(b.day) || (a.returnDate ?? '').localeCompare(b.returnDate ?? '') || (a.origin ?? '').localeCompare(b.origin ?? '') || a.destination.localeCompare(b.destination) || (a.routeId ?? '').localeCompare(b.routeId ?? '');
  const sorted = [...unique.values()].sort(cmp);
  const byRoute = new Map();
  for (const item of sorted) {
    const rk = item.routeId ?? '';
    if (!byRoute.has(rk)) byRoute.set(rk, []);
    byRoute.get(rk).push(item);
  }
  if (byRoute.size <= 1) return sorted.slice(0, limit);
  // Rotas ainda não atendidas vêm primeiro, depois as menos recentes.
  const rank = new Map(previous.map((id, i) => [id, i]));
  const ratio = o => o.route?.maxPrice > 0 && o.price > 0 ? o.price / o.route.maxPrice : Infinity;
  const queues = [...byRoute.values()].sort((a, b) =>
    (rank.get(a[0].routeId) ?? -1) - (rank.get(b[0].routeId) ?? -1)
    || ratio(a[0]) - ratio(b[0]));
  const result = [];
  while (result.length < limit) {
    let added = false;
    for (const q of queues) {
      if (result.length >= limit) break;
      if (q.length) { result.push(q.shift()); added = true; }
    }
    if (!added) break;
  }
  return result;
}

export function requestLimit(budget = 240, quick = false) {
  return quick ? Math.floor(budget * 0.85) : budget;
}

// Reserva antes da chamada: falhas e quedas também contam, de forma conservadora.
export async function reserveUsage(state, limit, save) {
  if (!Number.isInteger(state.requests) || state.requests < 0) throw new Error('Contador de consultas inválido.');
  if (state.requests >= limit) throw new Error('Limite local de consultas atingido; confira data/usage.json e a cota no painel.');
  state.requests++;
  await save(state);
}

// Uma ida e volta precisa de pelo menos uma chamada adicional para ser publicada.
export function confirmationCost(item) {
  return item.returnDate ? 2 : 1;
}

export function fitConfirmations(items, remaining) {
  return items.filter(item => {
    const cost = confirmationCost(item);
    if (cost > remaining) return false;
    remaining -= cost;
    return true;
  });
}

export function estimatedCoverage(samples, remaining, intervalMinutes) {
  const costs = Array.isArray(samples) ? samples.filter(n => Number.isInteger(n) && n > 0).slice(-7) : [];
  if (!costs.length || !(intervalMinutes > 0)) return null;
  const average = costs.reduce((sum, n) => sum + n, 0) / costs.length;
  const cycles = Math.floor(Math.max(0, remaining) / average);
  return { cycles, days: cycles * intervalMinutes / 1440, average, samples: costs.length };
}
