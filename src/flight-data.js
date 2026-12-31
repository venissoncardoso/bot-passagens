export const foldText = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const TRAVEL_CLASS_LABELS = { 1: 'Econômica', 2: 'Econômica Premium', 3: 'Executiva', 4: 'Primeira' };

function diffLocalMinutes(startTime, endTime) {
  if (typeof startTime !== 'string' || typeof endTime !== 'string') return null;
  const a = Date.parse(startTime.replace(' ', 'T') + ':00Z');
  const b = Date.parse(endTime.replace(' ', 'T') + ':00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return Math.round((b - a) / 60000);
}

function extractLayovers(segments, rawLayovers) {
  if (!Array.isArray(segments) || segments.length < 2) return [];
  const out = [];
  for (let i = 0; i < segments.length - 1; i++) {
    const prev = segments[i], next = segments[i + 1];
    const raw = Array.isArray(rawLayovers) ? rawLayovers[i] : null;
    const rawId = typeof raw?.id === 'string' ? raw.id.trim().toUpperCase() : '';
    const airport = /^[A-Z]{3}$/.test(rawId) ? rawId : prev.arrival_airport.id;
    const toAirport = next.departure_airport.id !== prev.arrival_airport.id ? next.departure_airport.id : null;
    const durationMinutes = Number.isInteger(raw?.duration) && raw.duration > 0
      ? raw.duration
      : diffLocalMinutes(prev.arrival_airport.time, next.departure_airport.time);
    const overnight = Boolean(raw?.overnight) || next.departure_airport.time.slice(0, 10) > prev.arrival_airport.time.slice(0, 10);
    const sameFlight = prev.flight_number.trim().toUpperCase() === next.flight_number.trim().toUpperCase() && !toAirport;
    out.push({
      airport,
      ...(toAirport ? { toAirport } : {}),
      ...(Number.isInteger(durationMinutes) && durationMinutes > 0 ? { durationMinutes } : {}),
      kind: sameFlight ? 'escala' : 'conexao',
      ...(overnight ? { overnight: true } : {})
    });
  }
  return out;
}

export function sanitizeLayovers(list) {
  if (!Array.isArray(list) || !list.length) return [];
  const out = [];
  for (const item of list.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const airport = typeof item.airport === 'string' ? item.airport.trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(airport)) continue;
    const toAirport = typeof item.toAirport === 'string' && /^[A-Z]{3}$/.test(item.toAirport.trim().toUpperCase()) ? item.toAirport.trim().toUpperCase() : null;
    const durationMinutes = Number.isInteger(item.durationMinutes) && item.durationMinutes > 0 && item.durationMinutes <= 7200 ? item.durationMinutes : null;
    const kind = item.kind === 'escala' ? 'escala' : 'conexao';
    const overnight = item.overnight === true;
    out.push({
      airport,
      ...(toAirport && toAirport !== airport ? { toAirport } : {}),
      ...(durationMinutes ? { durationMinutes } : {}),
      kind,
      ...(overnight ? { overnight: true } : {})
    });
  }
  return out;
}

export function sanitizeReturnLeg(leg) {
  if (!leg || typeof leg !== 'object') return null;
  if (!Number.isInteger(leg.stops) || leg.stops < 0 || leg.stops > 5) return null;
  const departure = typeof leg.departure === 'string' && Number.isFinite(Date.parse(leg.departure)) ? leg.departure : null;
  const arrival = typeof leg.arrival === 'string' && Number.isFinite(Date.parse(leg.arrival)) ? leg.arrival : null;
  const durationMinutes = Number.isInteger(leg.durationMinutes) && leg.durationMinutes > 0 && leg.durationMinutes <= 7200 ? leg.durationMinutes : null;
  const carrier = typeof leg.carrier === 'string' && leg.carrier.trim() ? leg.carrier.trim().slice(0, 80) : null;
  const layovers = sanitizeLayovers(leg.layovers);
  return {
    ...(departure ? { departure } : {}),
    ...(arrival ? { arrival } : {}),
    stops: leg.stops,
    ...(durationMinutes ? { durationMinutes } : {}),
    ...(carrier ? { carrier } : {}),
    ...(layovers.length ? { layovers } : {})
  };
}

export function normalizeReturnLeg(offer) {
  const segments = offer?.flights;
  if (!Array.isArray(segments) || !segments.length) return null;
  if (segments.some(s => !s.flight_number || !/^[A-Z]{3}$/.test(s.departure_airport?.id) || !/^[A-Z]{3}$/.test(s.arrival_airport?.id) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.departure_airport?.time) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.arrival_airport?.time))) return null;
  const first = segments[0], last = segments.at(-1);
  const layovers = extractLayovers(segments, offer.layovers);
  const segDuration = segments.reduce((sum, s) => sum + (Number.isInteger(s.duration) && s.duration > 0 ? s.duration : 0), 0);
  const layoverDuration = layovers.reduce((sum, l) => sum + (Number.isInteger(l.durationMinutes) ? l.durationMinutes : 0), 0);
  const durationMinutes = Number.isInteger(offer.total_duration) && offer.total_duration > 0
    ? offer.total_duration
    : (segDuration > 0 ? segDuration + layoverDuration : null);
  return {
    departure: first.departure_airport.time.replace(' ', 'T'),
    arrival: last.arrival_airport.time.replace(' ', 'T'),
    stops: segments.length - 1,
    carrier: [...new Set(segments.map(s => s.airline || s.flight_number))].join(', '),
    ...(durationMinutes ? { durationMinutes } : {}),
    ...(layovers.length ? { layovers } : {})
  };
}

export function sanitizeBaggageNote(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 90);
  return clean || null;
}

function translateBaggageItem(text) {
  const s = String(text ?? '').trim();
  const low = foldText(s);
  if (!low) return '';
  if (/no carry-on|sem bagagem de mao|nao inclui bagagem de mao/.test(low)) return 'Sem bagagem de mão';
  if (/carry-on.*(fee|extra|paid)|bagagem de mao.*paga/.test(low)) return 'Bagagem de mão paga';
  if (/carry-on|bagagem de mao/.test(low)) return 'Bagagem de mão incluída';
  if (/no checked bag|sem bagagem despachada|nao inclui bagagem despachada/.test(low)) return 'Sem bagagem despachada';
  if (/checked bag.*(fee|extra|paid)|bagagem despachada.*paga|bag fee/.test(low)) return 'Bagagem despachada paga';
  if (/checked bag|free bag|bagagem despachada|mala despachada/.test(low)) return 'Bagagem despachada incluída';
  if (/bagagem|bag|luggage|mala/.test(low)) return s.slice(0, 60);
  return '';
}

export function extractBaggageNote(offer, segments = []) {
  const pool = [
    ...(Array.isArray(offer?.extensions) ? offer.extensions : []),
    ...(Array.isArray(segments?.[0]?.extensions) ? segments[0].extensions : [])
  ];
  const found = [];
  for (const item of pool) {
    if (typeof item !== 'string') continue;
    const translated = translateBaggageItem(item);
    if (translated && !found.includes(translated)) found.push(translated);
    if (found.length >= 2) break;
  }
  return found.length ? sanitizeBaggageNote(found.join(' · ')) : null;
}

export function normalize(offer) {
  const segments = offer.flights;
  const price = offer.price;
  if (!Array.isArray(segments) || !segments.length || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null;
  if (segments.some(s => !s.flight_number || !/^[A-Z]{3}$/.test(s.departure_airport?.id) || !/^[A-Z]{3}$/.test(s.arrival_airport?.id) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.departure_airport?.time) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.arrival_airport?.time))) return null;
  const first = segments[0], last = segments.at(-1);
  const layovers = extractLayovers(segments, offer.layovers);
  const segDuration = segments.reduce((sum, s) => sum + (Number.isInteger(s.duration) && s.duration > 0 ? s.duration : 0), 0);
  const layoverDuration = layovers.reduce((sum, l) => sum + (Number.isInteger(l.durationMinutes) ? l.durationMinutes : 0), 0);
  const durationMinutes = Number.isInteger(offer.total_duration) && offer.total_duration > 0
    ? offer.total_duration
    : (segDuration > 0 ? segDuration + layoverDuration : null);
  const baggageNote = extractBaggageNote(offer, segments);
  return { searchUrl: offer.searchUrl, key: segments.map(s => s.flight_number + ':' + s.departure_airport.time + ':' + s.departure_airport.id + '-' + s.arrival_airport.id).join('|'), price, origin: first.departure_airport.id, destination: last.arrival_airport.id, departure: first.departure_airport.time.replace(' ', 'T'), arrival: last.arrival_airport.time.replace(' ', 'T'), stops: segments.length - 1, carrier: [...new Set(segments.map(s => s.airline || s.flight_number))].join(', '), ...(durationMinutes ? { durationMinutes } : {}), ...(layovers.length ? { layovers } : {}), ...(baggageNote ? { baggageNote } : {}) };
}
