import { addDays } from './core.js';

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const weekdays = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');

// As descrições são locais ao aeroporto. A data solicitada ancora o ano.
function localTime(text, day, arrival = false) {
  const parts = /^(1[0-2]|[1-9]):([0-5]\d) (AM|PM) on (\w{3}), (\w{3}) (\d{1,2})$/.exec(text);
  if (!parts) return null;
  const [, hour, minute, period, weekday, month, date] = parts;
  for (const offset of arrival ? [0, 1, 2, -1] : [0]) {
    const iso = addDays(day, offset);
    const d = new Date(iso);
    if (d.getUTCDate() !== Number(date) || months[d.getUTCMonth()] !== month ||
        weekdays[d.getUTCDay()] !== weekday) continue;
    const h = Number(hour) % 12 + (period === 'PM' ? 12 : 0);
    return iso + 'T' + String(h).padStart(2, '0') + ':' + minute;
  }
  return null;
}

function leg(row, prefix, day) {
  const get = name => row[(prefix ? prefix + '_flight_' : '') + name];
  const departure = localTime(get('departure_description'), day);
  const arrival = localTime(get('arrival_description'), day, true);
  const duration = /^(?:(\d+) hr)?\s*(?:(\d+) min)?$/.exec(get('duration'));
  const durationMinutes = Number(duration?.[1] ?? 0) * 60 + Number(duration?.[2] ?? 0);
  const stops = get('stops');
  const info = row[prefix ? prefix + '_stops_info' : 'stops_info'] ?? [];
  const airline = get('airline');
  if (!departure || !arrival || !durationMinutes || durationMinutes > 4320 || Number(duration[2]) >= 60 ||
      !Number.isInteger(stops) || stops > 5 || !Array.isArray(info) || info.length !== stops ||
      typeof airline !== 'string' || !airline.trim()) return null;
  const carrier = airline.split(/Operated by|\|/i)[0].trim();
  if (!carrier || carrier.length > 120 || /[\r\n]/.test(carrier)) return null;
  const layovers = [];
  for (const item of info) {
    const seconds = item?.stop_duration_seconds;
    if (!/^[A-Z]{3}$/.test(item?.stop_airport) || !Number.isInteger(seconds) ||
        seconds < 60 || seconds >= durationMinutes * 60) return null;
    layovers.push({ airport: item.stop_airport, durationMinutes: Math.round(seconds / 60) });
  }
  return { departure, arrival, carrier, durationMinutes, stops, ...(stops ? { layovers } : {}) };
}

export function flightPowersOffer(row, [origin, destination, day, ret]) {
  const airport = (value, code) => typeof value === 'string' &&
    (value.trim() === code || value.trim().endsWith('(' + code + ')'));
  const price = ret ? row?.total_price_as_number : row?.price_as_number;
  const formatted = ret ? row?.total_price : row?.price;
  if (!airport(row?.from_airport, origin) || !airport(row?.to_airport, destination) ||
      row.departure_date !== day || (ret ? row.return_date !== ret : row.return_date != null) ||
      !Number.isFinite(price) || price <= 0 || !/^(R\$|BRL)/i.test(String(formatted).trim()) ||
      (row.currency && String(row.currency).toUpperCase() !== 'BRL')) return null;
  const out = leg(row, ret ? 'departure' : '', day);
  const back = ret ? leg(row, 'return', ret) : null;
  if (!out || (ret && (!back || back.departure <= out.arrival))) return null;
  // O provedor não informa números de voo na ida e volta.
  const key = 'fp:' + JSON.stringify([origin, destination, out, back]);
  return { key, origin, destination, price, ...out, ...(ret ? { returnDate: ret, returnLeg: back } : {}) };
}
