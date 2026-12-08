export function candidates(prices, destination, days, maxPrice) {
  return prices.filter(p => days.includes(p.outbound_date) && typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0 && p.price <= maxPrice)
    .map(p => ({ day: p.outbound_date, destination, price: p.price }));
}

export function prioritize(items, limit) {
  const unique = new Map();
  for (const item of items) {
    const key = `${item.destination}:${item.day}`;
    if (!unique.has(key) || unique.get(key).price > item.price) unique.set(key, item);
  }
  return [...unique.values()].sort((a, b) => a.price - b.price || a.day.localeCompare(b.day) || a.destination.localeCompare(b.destination)).slice(0, limit);
}

// Reserva antes da chamada: falhas e quedas também contam, de forma conservadora.
export async function reserveUsage(state, limit, save) {
  if (!Number.isInteger(state.requests) || state.requests < 0) throw new Error('Contador de consultas inválido.');
  if (state.requests >= limit) throw new Error('Limite local de consultas atingido; confira data/usage.json e a cota no painel.');
  state.requests++;
  await save(state);
}
