import { readHistory, validHistoryRecord } from './history.js';
import { sanitizeFlightUrl, sanitizeLayovers, sanitizeReturnLeg, sanitizeBaggageNote, currentOffers, matchesFilters, confirmedTrip, offerMatchesRoute } from './core.js';

export function publicOffer(o) {
  if (!validHistoryRecord(o)) return null;
  const returnDate = typeof o.returnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.returnDate) ? o.returnDate : null;
  const tripType = returnDate || o.tripType === 'round_trip' ? 'round_trip' : 'one_way';
  const routeId = typeof o.routeId === 'string' && o.routeId.trim() ? o.routeId.trim() : null;
  const routeName = typeof o.routeName === 'string' && o.routeName.trim() ? o.routeName.trim() : null;
  const durationMinutes = Number.isInteger(o.durationMinutes) && o.durationMinutes > 0 ? o.durationMinutes : null;
  const searchUrl = sanitizeFlightUrl(o.searchUrl);
  const layovers = sanitizeLayovers(o.layovers);
  const returnLeg = sanitizeReturnLeg(o.returnLeg);
  const baggageNote = sanitizeBaggageNote(o.baggageNote);
  const travelClass = Number.isInteger(o.travelClass) && o.travelClass >= 2 && o.travelClass <= 4 ? o.travelClass : null;
  return { price: o.price, origin: o.origin, destination: o.destination, departure: o.departure, checkedAt: o.checkedAt, carrier: String(o.carrier ?? ''), stops: Number.isInteger(o.stops) ? o.stops : null, ...(durationMinutes ? { durationMinutes } : {}), ...(layovers.length ? { layovers } : {}), ...(returnLeg ? { returnLeg } : {}), ...(baggageNote ? { baggageNote } : {}), ...(travelClass ? { travelClass } : {}), ...(searchUrl ? { searchUrl } : {}), adults: Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : 1, tripType, returnDate, routeId, routeName };
}
export async function history(path, routes, timezone, { onlyOwned = false } = {}) {
  const { records: raw, skipped, truncated } = await readHistory(path);
  const byId = new Map((routes ?? []).map(r => [r.id, r]));
  // Filtre antes de montar as respostas e calcular estatísticas do painel pessoal.
  const visible = onlyOwned
    ? raw.filter(o => o.routeId && offerMatchesRoute(o, byId.get(o.routeId)))
    : raw;
  const current = routes ? new Set(currentOffers(visible, routes, timezone)) : null;
  const records = visible.map(record => {
    const item = publicOffer(record);
    if (current) {
      item.current = current.has(record);
      const route = byId.get(record.routeId);
      item.comparable = Boolean(route && confirmedTrip(record) && offerMatchesRoute(record, route) && matchesFilters(record, route));
      if (item.comparable && ['Considerar compra','Aguardar','Acompanhar'].includes(record.decision)) {
        item.decision = record.decision;
      }
      if (item.current) {
        const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(item.checkedAt)) / 60000));
        item.ageLabel = minutes < 1 ? 'Agora' : minutes < 60 ? `Há ${minutes} min` : `Há ${Math.floor(minutes / 60)} h`;
        item.ageBand = minutes < 60 ? 'fresh' : minutes < 720 ? 'recent' : 'older';
      }
    }
    return item;
  });
  return { records, skipped, truncated };
}
