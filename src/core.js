export function today(timezone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function isFutureDeparture(departure, timezone, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now).map(part => [part.type, part.value])
  );
  const current = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const target = departure.length === 16 ? `${departure}:00` : departure;
  return target > current;
}

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dates(config, now = new Date()) {
  const start = [config.startDate, today(config.timezone, now)].sort().at(-1);
  const result = [];
  for (let d = new Date(`${start}T12:00:00Z`); d.toISOString().slice(0, 10) <= config.endDate; d.setUTCDate(d.getUTCDate() + 1)) result.push(d.toISOString().slice(0, 10));
  return result;
}

const foldText = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validate(c) {
  if (!/^[A-Z]{3}$/.test(c.origin) || !Array.isArray(c.destinations) || !c.destinations.length || c.destinations.some(d => !/^[A-Z]{3}$/.test(d))) throw new Error('Aeroportos inválidos.');
  for (const key of ['startDate', 'endDate']) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c[key]) || !Number.isFinite(Date.parse(c[key])) || new Date(c[key]).toISOString().slice(0, 10) !== c[key]) throw new Error('Data inválida.');
  }
  if (c.startDate > c.endDate || !Number.isInteger(c.adults) || c.adults < 1 || c.adults > 9 || (c.maxPrice !== null && (!Number.isFinite(c.maxPrice) || c.maxPrice <= 0)) || !Number.isFinite(c.intervalMinutes) || c.intervalMinutes < 1) throw new Error('Configuração inválida; informe entre 1 e 9 adultos.');
  today(c.timezone);
  if (!Number.isInteger(c.maxDetailsPerCycle ?? 3) || (c.maxDetailsPerCycle ?? 3) < 1 || !Number.isInteger(c.requestBudget ?? 240) || (c.requestBudget ?? 240) < 1) throw new Error('Limites de consultas inválidos.');
  if (c.maxStops !== undefined && c.maxStops !== null && (!Number.isInteger(c.maxStops) || c.maxStops < 0)) throw new Error('Filtro de escalas inválido.');
  for (const key of ['departureTimeStart', 'departureTimeEnd']) {
    if (c[key] !== undefined && c[key] !== null && (typeof c[key] !== 'string' || !timePattern.test(c[key]))) throw new Error('Faixa de horário inválida.');
  }
  if (c.airlines !== undefined && (!Array.isArray(c.airlines) || c.airlines.length > 10 || c.airlines.some(a => typeof a !== 'string' || !a.trim() || a.trim().length > 60))) throw new Error('Filtro de companhias inválido.');
  const tripType = c.tripType ?? 'one_way';
  if (tripType !== 'one_way' && tripType !== 'round_trip') throw new Error('Tipo de viagem inválido; use one_way ou round_trip.');
  if (tripType === 'round_trip' && (!Number.isInteger(c.roundTripDays) || c.roundTripDays < 1 || c.roundTripDays > 90)) throw new Error('Duração da viagem inválida; informe entre 1 e 90 dias para ida e volta.');
  if (tripType === 'one_way' && c.roundTripDays !== undefined && c.roundTripDays !== null && (!Number.isInteger(c.roundTripDays) || c.roundTripDays < 1 || c.roundTripDays > 90)) throw new Error('Duração da viagem inválida.');
}

export function matchesFilters(offer, config = {}) {
  if (config.maxStops !== undefined && config.maxStops !== null) {
    if (!Number.isInteger(offer.stops) || offer.stops > config.maxStops) return false;
  }
  const start = config.departureTimeStart ?? null;
  const end = config.departureTimeEnd ?? null;
  if (start || end) {
    const time = typeof offer.departure === 'string' ? offer.departure.slice(11, 16) : '';
    if (!timePattern.test(time)) return false;
    if (start && end) {
      if (start <= end ? (time < start || time > end) : (time < start && time > end)) return false;
    } else if (start && time < start) return false;
    else if (end && time > end) return false;
  }
  if (Array.isArray(config.airlines) && config.airlines.length) {
    const carrier = foldText(offer.carrier);
    if (!config.airlines.some(a => carrier.includes(foldText(a)))) return false;
  }
  return true;
}

export function filterSummary(config = {}) {
  const parts = [];
  if (config.maxStops === 0) parts.push('somente voo direto');
  else if (Number.isInteger(config.maxStops) && config.maxStops > 0) parts.push(`até ${config.maxStops} ${config.maxStops === 1 ? 'escala' : 'escalas'}`);
  if (config.departureTimeStart && config.departureTimeEnd) parts.push(`saída ${config.departureTimeStart}–${config.departureTimeEnd}`);
  else if (config.departureTimeStart) parts.push(`saída a partir de ${config.departureTimeStart}`);
  else if (config.departureTimeEnd) parts.push(`saída até ${config.departureTimeEnd}`);
  if (Array.isArray(config.airlines) && config.airlines.length) parts.push(`companhias: ${config.airlines.join(', ')}`);
  return parts.join(' · ');
}

export function flightLink(offer, adults = offer.adults ?? 1) {
  try {
    const url = new URL(offer.searchUrl);
    if (url.protocol === 'https:' && url.hostname === 'www.google.com' && url.pathname === '/travel/flights' && url.searchParams.has('tfs') && !url.searchParams.has('api_key')) return url.href;
  } catch {}
  const count = Number.isInteger(adults) && adults >= 1 ? adults : 1;
  const passengerText = `${count} ${count === 1 ? 'adult' : 'adults'}`;
  const query = offer.returnDate
    ? `Round trip flights from ${offer.origin} to ${offer.destination} on ${offer.departure.slice(0,10)} returning ${offer.returnDate} for ${passengerText}`
    : `One way flights from ${offer.origin} to ${offer.destination} on ${offer.departure.slice(0,10)} for ${passengerText}`;
  const url = new URL('https://www.google.com/travel/flights');
  url.searchParams.set('q', query);
  url.searchParams.set('hl', 'pt-BR'); url.searchParams.set('curr', 'BRL');
  return url.href;
}

export function normalize(offer) {
  const segments = offer.flights;
  const price = offer.price;
  if (!Array.isArray(segments) || !segments.length || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null;
  if (segments.some(s => !s.flight_number || !/^[A-Z]{3}$/.test(s.departure_airport?.id) || !/^[A-Z]{3}$/.test(s.arrival_airport?.id) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.departure_airport?.time) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.arrival_airport?.time))) return null;
  const first = segments[0], last = segments.at(-1);
  return { searchUrl: offer.searchUrl, key: segments.map(s => s.flight_number + ':' + s.departure_airport.time + ':' + s.departure_airport.id + '-' + s.arrival_airport.id).join('|'), price, origin: first.departure_airport.id, destination: last.arrival_airport.id, departure: first.departure_airport.time.replace(' ', 'T'), arrival: last.arrival_airport.time.replace(' ', 'T'), stops: segments.length - 1, carrier: [...new Set(segments.map(s => s.airline || s.flight_number))].join(', ') };
}

export function shouldAlert(previous, price) { return previous === undefined || price < previous; }

export function message(o) {
  const adults = Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : 1;
  const roundTrip = Boolean(o.returnDate);
  const title = roundTrip
    ? `Passagem ida e volta: ${o.origin} ⇄ ${o.destination}`
    : `Passagem só de ida: ${o.origin} → ${o.destination}`;
  const priceLine = adults === 1
    ? `R$ ${o.price.toFixed(2)} por adulto (total cotado)`
    : `R$ ${o.price.toFixed(2)} para ${adults} adultos (total cotado; ~R$ ${(o.price / adults).toFixed(2)} por adulto)`;
  const returnLine = roundTrip ? `\nVolta: ${o.returnDate}` : '';
  const linkLabel = roundTrip
    ? 'Consultar voos no Google Flights (ida e volta nas mesmas datas):'
    : 'Consultar voos no Google Flights (mesma rota e data):';
  return `${title}\n${priceLine}\nSaída: ${o.departure.replace('T', ' ')}\nChegada: ${o.arrival.replace('T', ' ')}${returnLine}\nCompanhia: ${o.carrier} | Escalas: ${o.stops}\n${linkLabel}\n${flightLink(o, adults)}\nHorários locais dos aeroportos. Bagagem depende da tarifa. Confirme preço e disponibilidade na companhia antes de comprar.`;
}
