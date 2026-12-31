import { matchesFilters, matchesLegFilters, inClockWindow, normalizeReturnLeg } from './core.js';

function returnCandidates(offers, route) {
  const sorted = offers
    .filter(({ raw, offer }) => typeof raw?.departure_token === 'string' &&
      raw.departure_token.trim() && matchesFilters(offer, route))
    .sort((a, b) => a.offer.price - b.offer.price || a.offer.stops - b.offer.stops);
  const tokens = new Set();
  const candidates = [];
  for (const item of sorted) {
    if (tokens.has(item.raw.departure_token)) continue;
    tokens.add(item.raw.departure_token);
    candidates.push(item);
    if (candidates.length === 3) break;
  }
  return candidates;
}

function compare(a, b) {
  return a.price - b.price || a.leg.stops - b.leg.stops ||
    (a.leg.durationMinutes ?? Infinity) - (b.leg.durationMinutes ?? Infinity);
}

export function bestReturn(results, { route, origin, destination, returnDate }) {
  let best = null;
  for (const raw of results) {
    if (!Number.isFinite(raw?.price) || raw.price <= 0) continue;
    const leg = normalizeReturnLeg(raw);
    if (!leg || leg.departure.slice(0, 10) !== returnDate ||
        raw.flights[0].departure_airport.id !== destination ||
        raw.flights.at(-1).arrival_airport.id !== origin) continue;
    if (!matchesLegFilters(leg, route) ||
        !inClockWindow(leg.departure, route.returnTimeStart, route.returnTimeEnd)) continue;
    const candidate = { price: raw.price, leg };
    if (!best || compare(candidate, best) < 0) best = candidate;
  }
  return best;
}

// Atualiza apenas as ofertas com preço total confirmado para os dois trechos.
export async function confirmReturns(offers, trip, { lookup, canSearch, onError }) {
  let confirmed = false;
  const candidates = returnCandidates(offers, trip.route);
  for (const [index, { raw, offer }] of candidates.entries()) {
    if (index === 2 && confirmed) break;
    if (!canSearch(raw.departure_token)) continue;
    try {
      const best = bestReturn(await lookup(raw.departure_token), trip);
      if (!best) continue;
      confirmed = true;
      offer.returnLeg = best.leg;
      offer.price = best.price;
    } catch (error) {
      onError(error);
    }
  }
}
