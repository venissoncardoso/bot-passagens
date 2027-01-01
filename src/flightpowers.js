import { flightPowersOffer } from './flightpowers-offer.js';
import { withFlightPowersQuota } from './flightpowers-quota.js';

const host = 'google-flights-live-api.p.rapidapi.com';
const validDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;

async function query(args, {
  onUsage, limit, signal,
  key = process.env.FLIGHTPOWERS_API_KEY, request = fetch,
  dir = new URL('../data/', import.meta.url), now = new Date()
} = {}) {
  const [from, to, date, ret] = args;
  if (![3,4].includes(args.length) || ![from,to].every(x => /^[A-Z]{3}$/.test(x)) ||
      from === to || !validDate(date) || date < now.toISOString().slice(0,10) ||
      (args.length === 4 && (!validDate(ret) || ret <= date))) {
    throw Error('Informe origem, destino, data futura e volta opcional em AAAA-MM-DD.');
  }
  if (!key?.trim()) throw Error('Preencha FLIGHTPOWERS_API_KEY no .env.');
  const body = { from_airport: from, to_airport: to, departure_date: date, currency: 'brl', adults: 1 };
  if (ret) body.return_date = ret;
  const url = 'https://' + host + '/api/google_flights/' + (ret ? 'roundtrip' : 'oneway') + '/v1';
  const response = await withFlightPowersQuota(dir, now, () => request(url, {
    method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', 'x-rapidapi-host': host, 'x-rapidapi-key': key.trim() },
    body: JSON.stringify(body)
  }), { onUsage, limit });
  if (!response.ok) throw Error('FlightPowers respondeu HTTP ' + response.status);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw Error('Resposta inválida da FlightPowers.');
  return rows;
}

export function flightPowers(env, _beforeRequest, options = {}) {
  const key = env.FLIGHTPOWERS_API_KEY?.trim();
  if (!key) throw Error('Preencha FLIGHTPOWERS_API_KEY no .env.');
  // A reserva e a gravação do saldo são uma operação única em withFlightPowersQuota.
  return async (route, destination, day, ret, origin = route.origin) => {
    if ((route.adults ?? 1) !== 1 || (route.travelClass ?? 1) !== 1 ||
        (route.tripType === 'round_trip') !== Boolean(ret)) throw Error('Viagem incompatível com FlightPowers.');
    const args = [origin, destination, day, ...(ret ? [ret] : [])];
    const rows = await query(args, { ...options, key, limit: options.getLimit?.() });
    const offers = rows.map(row => flightPowersOffer(row, args)).filter(Boolean);
    if (rows.length && !offers.length) throw Error('A FlightPowers não confirmou os trechos.');
    return offers;
  };
}

export async function flightPowersPilot(args, options) {
  const rows = await query(args, options);
  const [from, to, date, ret] = args;
  const airport = (value, code) => typeof value === 'string' &&
    (value.trim() === code || value.trim().endsWith('(' + code + ')'));
  const fares = [];
  for (const row of rows) {
    const price = ret ? row?.total_price_as_number : row?.price_as_number;
    const formatted = ret ? row?.total_price : row?.price;
    if (!airport(row?.from_airport, from) || !airport(row?.to_airport, to) ||
        row.departure_date !== date || (ret && row.return_date !== ret) ||
        !Number.isFinite(price) || price <= 0 || !/^(R\$|BRL)/i.test(String(formatted).trim()) ||
        (row.currency && String(row.currency).toUpperCase() !== 'BRL')) continue;
    fares.push(price);
  }
  if (rows.length && !fares.length) throw Error('Nenhuma tarifa com rota, datas e moeda BRL confirmadas.');
  return { resultados: rows.length, tarifasBRL: fares.length,
    menorPrecoBRL: fares.length ? Math.min(...fares) : null,
    camposDeVoo: Object.keys(rows[0] ?? {}).filter(k => /^[a-z_]*(?:time|segment|description|airport|flight_number)[a-z_]*$/.test(k)) };
}
