const B64URL_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function bytesToBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64URL_ALPHA[(n >> 18) & 63] + B64URL_ALPHA[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B64URL_ALPHA[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += B64URL_ALPHA[n & 63];
  }
  return out;
}
function pbVarint(n) {
  const out = [];
  while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n >>= 7; }
  out.push(n & 0x7f);
  return out;
}
function pbAscii(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 0x7f);
  return out;
}
function pbVarintField(num, val) { return [...pbVarint((num << 3) | 0), ...pbVarint(val)]; }
function pbBytesField(num, payload) { return [...pbVarint((num << 3) | 2), ...pbVarint(payload.length), ...payload]; }

export function encodeGoogleFlightsTfs({ origin, destination, departureDate, returnDate = null, adults = 1, travelClass = 1 } = {}) {
  const from = String(origin ?? '').trim().toUpperCase();
  const to = String(destination ?? '').trim().toUpperCase();
  const dep = typeof departureDate === 'string' ? departureDate.slice(0, 10) : '';
  const ret = typeof returnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(returnDate.slice(0, 10)) ? returnDate.slice(0, 10) : null;
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || !/^\d{4}-\d{2}-\d{2}$/.test(dep)) return null;
  const count = Number.isInteger(adults) && adults >= 1 && adults <= 9 ? adults : 1;
  const cabin = Number.isInteger(travelClass) && travelClass >= 1 && travelClass <= 4 ? travelClass : 1;
  const place = iata => [...pbVarintField(1, 1), ...pbBytesField(2, pbAscii(iata))];
  const leg = (date, o, d) => [...pbBytesField(2, pbAscii(date)), ...pbBytesField(13, place(o)), ...pbBytesField(14, place(d))];
  const passengers = [];
  for (let i = 0; i < count; i++) passengers.push(...pbVarintField(8, 1));
  const bytes = [
    ...pbVarintField(1, 28),
    ...pbVarintField(2, 2),
    ...pbBytesField(3, leg(dep, from, to)),
    ...(ret ? pbBytesField(3, leg(ret, to, from)) : []),
    ...passengers,
    ...pbVarintField(9, cabin),
    ...pbVarintField(14, 1),
    ...pbVarintField(19, ret ? 1 : 2)
  ];
  return bytesToBase64Url(bytes);
}

export function sanitizeFlightUrl(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && url.hostname === 'www.google.com' && url.pathname === '/travel/flights' && url.searchParams.has('tfs') && !url.searchParams.has('api_key')) {
      return url.href;
    }
  } catch {}
  return null;
}

export function flightLink(offer, adults = offer.adults ?? 1) {
  const safe = sanitizeFlightUrl(offer?.searchUrl);
  if (safe) return safe;
  const tfs = encodeGoogleFlightsTfs({
    origin: offer?.origin,
    destination: offer?.destination,
    departureDate: offer?.departure,
    returnDate: offer?.returnDate ?? null,
    adults,
    travelClass: offer?.travelClass ?? 1
  });
  const url = new URL('https://www.google.com/travel/flights');
  url.searchParams.set('hl', 'pt-BR');
  url.searchParams.set('gl', 'BR');
  url.searchParams.set('curr', 'BRL');
  if (tfs) url.searchParams.set('tfs', tfs);
  return url.href;
}
