export function today(timezone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function dates(config, now = new Date()) {
  const start = [config.startDate, today(config.timezone, now)].sort().at(-1);
  const result = [];
  for (let d = new Date(`${start}T12:00:00Z`); d.toISOString().slice(0, 10) <= config.endDate; d.setUTCDate(d.getUTCDate() + 1)) result.push(d.toISOString().slice(0, 10));
  return result;
}

export function validate(c) {
  if (!/^[A-Z]{3}$/.test(c.origin) || !Array.isArray(c.destinations) || !c.destinations.length || c.destinations.some(d => !/^[A-Z]{3}$/.test(d))) throw new Error('Aeroportos inválidos.');
  for (const key of ['startDate', 'endDate']) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c[key]) || !Number.isFinite(Date.parse(c[key])) || new Date(c[key]).toISOString().slice(0, 10) !== c[key]) throw new Error('Data inválida.');
  }
  if (c.startDate > c.endDate || !Number.isInteger(c.adults) || c.adults !== 1 || (c.maxPrice !== null && (!Number.isFinite(c.maxPrice) || c.maxPrice <= 0)) || !Number.isFinite(c.intervalMinutes) || c.intervalMinutes < 1) throw new Error('Configuração inválida; esta versão suporta 1 adulto.');
  today(c.timezone);
  if (!Number.isInteger(c.maxDetailsPerCycle ?? 3) || (c.maxDetailsPerCycle ?? 3) < 1 || !Number.isInteger(c.requestBudget ?? 240) || (c.requestBudget ?? 240) < 1) throw new Error('Limites de consultas inválidos.');
}

export function flightLink(offer) {
  try {
    const url = new URL(offer.searchUrl);
    if (url.protocol === 'https:' && url.hostname === 'www.google.com' && url.pathname === '/travel/flights' && url.searchParams.has('tfs') && !url.searchParams.has('api_key')) return url.href;
  } catch {}
  const url = new URL('https://www.google.com/travel/flights');
  url.searchParams.set('q', 'One way flights from ' + offer.origin + ' to ' + offer.destination + ' on ' + offer.departure.slice(0,10) + ' for 1 adult');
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
  return `Passagem só de ida: ${o.origin} → ${o.destination}\nR$ ${o.price.toFixed(2)} por adulto (total cotado)\nSaída: ${o.departure.replace('T', ' ')}\nChegada: ${o.arrival.replace('T', ' ')}\nCompanhia: ${o.carrier} | Escalas: ${o.stops}\nConsultar voos no Google Flights (mesma rota e data):\n${flightLink(o)}\nHorários locais dos aeroportos. Bagagem depende da tarifa. Confirme preço e disponibilidade na companhia antes de comprar.`;
}
