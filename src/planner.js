import { addDays } from './core.js';

export function candidates(prices, destination, days, maxPrice, roundTripDays = null, origin = null) {
  return prices.filter(p => days.includes(p.outbound_date) && typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0 && p.price <= maxPrice)
    .map(p => {
      const base = { day: p.outbound_date, ...(origin ? { origin } : {}), destination, price: p.price };
      if (!Number.isInteger(roundTripDays) || roundTripDays < 1) return base;
      const returnDate = typeof p.return_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.return_date) && p.return_date > p.outbound_date
        ? p.return_date
        : addDays(p.outbound_date, roundTripDays);
      return { ...base, returnDate };
    });
}

export function prioritize(items, limit) {
  const unique = new Map();
  for (const item of items) {
    const key = `${item.routeId ?? ''}:${item.origin ?? ''}:${item.destination}:${item.day}:${item.returnDate ?? ''}`;
    if (!unique.has(key) || unique.get(key).price > item.price) unique.set(key, item);
  }
  const cmp = (a, b) => a.price - b.price || a.day.localeCompare(b.day) || (a.returnDate ?? '').localeCompare(b.returnDate ?? '') || (a.origin ?? '').localeCompare(b.origin ?? '') || a.destination.localeCompare(b.destination) || (a.routeId ?? '').localeCompare(b.routeId ?? '');
  const sorted = [...unique.values()].sort(cmp);
  const byRoute = new Map();
  for (const item of sorted) {
    const rk = item.routeId ?? '';
    if (!byRoute.has(rk)) byRoute.set(rk, []);
    byRoute.get(rk).push(item);
  }
  if (byRoute.size <= 1) return sorted.slice(0, limit);
  const queues = [...byRoute.values()];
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

// Reserva antes da chamada: falhas e quedas também contam, de forma conservadora.
export async function reserveUsage(state, limit, save) {
  if (!Number.isInteger(state.requests) || state.requests < 0) throw new Error('Contador de consultas inválido.');
  if (state.requests >= limit) throw new Error('Limite local de consultas atingido; confira data/usage.json e a cota no painel.');
  state.requests++;
  await save(state);
}
