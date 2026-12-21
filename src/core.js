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

export function diffDays(startIso, endIso) {
  return Math.round((new Date(`${endIso}T12:00:00Z`) - new Date(`${startIso}T12:00:00Z`)) / 86400000);
}

const weekdayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function dates(config, now = new Date()) {
  const allowed = Array.isArray(config.departureWeekdays) && config.departureWeekdays.length
    ? new Set(config.departureWeekdays)
    : null;
  if ((config.tripType ?? 'one_way') === 'round_trip' && !Number.isInteger(config.roundTripDays)) {
    const flex = Number.isInteger(config.flexDays) && config.flexDays > 0 ? config.flexDays : 0;
    const todayStr = today(config.timezone, now);
    if (flex > 0) {
      const windowStart = [addDays(config.startDate, -flex), todayStr].sort().at(-1);
      const windowEnd = addDays(config.startDate, flex);
      const result = [];
      for (let d = new Date(`${windowStart}T12:00:00Z`); d.toISOString().slice(0, 10) <= windowEnd; d.setUTCDate(d.getUTCDate() + 1)) {
        if (!allowed || allowed.has(d.getUTCDay())) result.push(d.toISOString().slice(0, 10));
      }
      return result;
    }
    if (config.startDate < todayStr) return [];
    if (allowed) {
      const dow = new Date(`${config.startDate}T12:00:00Z`).getUTCDay();
      if (!allowed.has(dow)) return [];
    }
    return [config.startDate];
  }
  const start = [config.startDate, today(config.timezone, now)].sort().at(-1);
  const result = [];
  for (let d = new Date(`${start}T12:00:00Z`); d.toISOString().slice(0, 10) <= config.endDate; d.setUTCDate(d.getUTCDate() + 1)) {
    if (!allowed || allowed.has(d.getUTCDay())) result.push(d.toISOString().slice(0, 10));
  }
  return result;
}

const foldText = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const chatIdPattern = /^-?\d{5,20}$/;
const routeIdPattern = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

export function resolveOrigins(r) {
  if (Array.isArray(r?.origins) && r.origins.length) return [...r.origins];
  if (typeof r?.origin === 'string' && r.origin) return [r.origin];
  return [];
}

function validateRoute(r, fallbackTimezone) {
  if (!r || typeof r !== 'object') throw new Error('Rota inválida.');
  if (r.id !== undefined && (typeof r.id !== 'string' || !routeIdPattern.test(r.id))) throw new Error('Identificador de rota inválido.');
  if (r.name !== undefined && r.name !== null && (typeof r.name !== 'string' || !r.name.trim() || r.name.trim().length > 80)) throw new Error('Nome da rota inválido.');
  if (r.enabled !== undefined && typeof r.enabled !== 'boolean') throw new Error('Status da rota inválido.');
  const origins = r.origins !== undefined ? r.origins : (r.origin !== undefined ? [r.origin] : []);
  if (!Array.isArray(origins) || !origins.length || origins.length > 10 || origins.some(o => !/^[A-Z]{3}$/.test(o)) || !Array.isArray(r.destinations) || !r.destinations.length || r.destinations.some(d => !/^[A-Z]{3}$/.test(d))) throw new Error('Aeroportos inválidos.');
  if (r.origin !== undefined && !/^[A-Z]{3}$/.test(r.origin)) throw new Error('Aeroportos inválidos.');
  for (const key of ['startDate', 'endDate']) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r[key]) || !Number.isFinite(Date.parse(r[key])) || new Date(r[key]).toISOString().slice(0, 10) !== r[key]) throw new Error('Data inválida.');
  }
  const adults = r.adults ?? 1;
  const maxPrice = r.maxPrice === undefined ? null : r.maxPrice;
  if (r.startDate > r.endDate || !Number.isInteger(adults) || adults < 1 || adults > 9 || (maxPrice !== null && (!Number.isFinite(maxPrice) || maxPrice <= 0))) throw new Error('Configuração inválida; informe entre 1 e 9 adultos.');
  today(r.timezone ?? fallbackTimezone);
  if (r.maxStops !== undefined && r.maxStops !== null && (!Number.isInteger(r.maxStops) || r.maxStops < 0)) throw new Error('Filtro de escalas inválido.');
  if (r.maxDurationHours !== undefined && r.maxDurationHours !== null && (!Number.isInteger(r.maxDurationHours) || r.maxDurationHours < 1 || r.maxDurationHours > 48)) throw new Error('Filtro de duração máxima inválido; informe entre 1 e 48 horas.');
  if (r.departureWeekdays !== undefined && r.departureWeekdays !== null) {
    if (!Array.isArray(r.departureWeekdays) || r.departureWeekdays.length > 7 || r.departureWeekdays.some(w => !Number.isInteger(w) || w < 0 || w > 6)) throw new Error('Filtro de dias da semana inválido.');
  }
  if (r.dailyDigestEnabled !== undefined && typeof r.dailyDigestEnabled !== 'boolean') throw new Error('Opção de resumo diário inválida.');
  if (r.weeklySummaryEnabled !== undefined && typeof r.weeklySummaryEnabled !== 'boolean') throw new Error('Opção de relatório semanal inválida.');
  if (r.dailyDigestTime !== undefined && r.dailyDigestTime !== null && (typeof r.dailyDigestTime !== 'string' || !timePattern.test(r.dailyDigestTime))) throw new Error('Horário do resumo diário inválido.');
  for (const key of ['departureTimeStart', 'departureTimeEnd', 'returnTimeStart', 'returnTimeEnd']) {
    if (r[key] !== undefined && r[key] !== null && (typeof r[key] !== 'string' || !timePattern.test(r[key]))) throw new Error('Faixa de horário inválida.');
  }
  if (r.travelClass !== undefined && r.travelClass !== null && (!Number.isInteger(r.travelClass) || r.travelClass < 1 || r.travelClass > 4)) throw new Error('Classe de cabine inválida; escolha entre 1 (Econômica) e 4 (Primeira).');
  if (r.airlines !== undefined && (!Array.isArray(r.airlines) || r.airlines.length > 10 || r.airlines.some(a => typeof a !== 'string' || !a.trim() || a.trim().length > 60))) throw new Error('Filtro de companhias inválido.');
  if (r.telegramChatId !== undefined && r.telegramChatId !== null && (typeof r.telegramChatId !== 'string' || !chatIdPattern.test(r.telegramChatId.trim()))) throw new Error('Chat ID do Telegram inválido; informe apenas números (ex.: 123456789).');
  const tripType = r.tripType ?? 'one_way';
  if (tripType !== 'one_way' && tripType !== 'round_trip') throw new Error('Tipo de viagem inválido; use one_way ou round_trip.');
  if (r.roundTripDays !== undefined && r.roundTripDays !== null && (!Number.isInteger(r.roundTripDays) || r.roundTripDays < 1 || r.roundTripDays > 90)) throw new Error('Duração da viagem inválida; informe entre 1 e 90 dias.');
  if (r.flexDays !== undefined && r.flexDays !== null && (!Number.isInteger(r.flexDays) || r.flexDays < 0 || r.flexDays > 3)) throw new Error('Flexibilidade de datas inválida; escolha entre 0 e 3 dias.');
  if (tripType === 'round_trip' && (r.roundTripDays === undefined || r.roundTripDays === null)) {
    if (r.endDate <= r.startDate) throw new Error('Na opção ida e volta, a data de volta deve ser posterior à data de ida.');
    if (diffDays(r.startDate, r.endDate) > 330) throw new Error('Na opção ida e volta, o intervalo máximo entre ida e volta é de 330 dias.');
  }
}

export function resolveRoutes(c) {
  if (Array.isArray(c.routes) && c.routes.length) {
    return c.routes.map((r, index) => {
      const origins = resolveOrigins(r);
      const origin = origins[0] ?? r.origin ?? '';
      return {
        id: r.id ?? `rota-${index + 1}`,
        name: r.name?.trim() || (origins.length || r.destinations?.length ? `${origins.join(', ') || '---'} ${(r.tripType ?? 'one_way') === 'round_trip' ? '⇄' : '→'} ${(r.destinations ?? []).join(', ') || '---'}` : `Nova rota ${index + 1}`),
        enabled: r.enabled !== false,
        origin,
        origins,
        ...(r.originSelection ? { originSelection: [...r.originSelection] } : {}),
        destinations: [...(r.destinations ?? [])],
        ...(r.destinationSelection ? { destinationSelection: [...r.destinationSelection] } : {}),
        tripType: r.tripType ?? 'one_way',
        roundTripDays: (r.tripType ?? 'one_way') === 'round_trip' ? (r.roundTripDays ?? null) : null,
        flexDays: (r.tripType ?? 'one_way') === 'round_trip' && Number.isInteger(r.flexDays) && r.flexDays > 0 ? r.flexDays : 0,
        startDate: r.startDate,
        endDate: r.endDate,
        timezone: r.timezone ?? c.timezone,
        adults: r.adults ?? 1,
        maxPrice: r.maxPrice === undefined ? null : r.maxPrice,
        maxStops: r.maxStops === undefined ? null : r.maxStops,
        maxDurationHours: r.maxDurationHours === undefined ? null : r.maxDurationHours,
        departureWeekdays: Array.isArray(r.departureWeekdays) ? [...new Set(r.departureWeekdays)].sort((a, b) => a - b) : [],
        dailyDigestEnabled: Boolean(r.dailyDigestEnabled),
        weeklySummaryEnabled: Boolean(r.weeklySummaryEnabled),
        dailyDigestTime: typeof r.dailyDigestTime === 'string' && timePattern.test(r.dailyDigestTime) ? r.dailyDigestTime : '19:00',
        departureTimeStart: r.departureTimeStart ?? null,
        departureTimeEnd: r.departureTimeEnd ?? null,
        returnTimeStart: (r.tripType ?? 'one_way') === 'round_trip' ? (r.returnTimeStart ?? null) : null,
        returnTimeEnd: (r.tripType ?? 'one_way') === 'round_trip' ? (r.returnTimeEnd ?? null) : null,
        travelClass: Number.isInteger(r.travelClass) && r.travelClass >= 1 && r.travelClass <= 4 ? r.travelClass : 1,
        airlines: Array.isArray(r.airlines) ? [...r.airlines] : [],
        telegramChatId: typeof r.telegramChatId === 'string' && r.telegramChatId.trim() ? r.telegramChatId.trim() : null
      };
    });
  }
  const origins = resolveOrigins(c);
  const origin = origins[0] ?? c.origin ?? '';
  const defaultName = origins.length || c.destinations?.length
    ? `${origins.join(', ') || '---'} ${(c.tripType ?? 'one_way') === 'round_trip' ? '⇄' : '→'} ${(c.destinations ?? []).join(', ') || '---'}`
    : 'Nova rota';
  return [{
    id: 'default',
    name: defaultName,
    enabled: true,
    origin,
    origins,
    ...(c.originSelection ? { originSelection: [...c.originSelection] } : {}),
    destinations: [...(c.destinations ?? [])],
    ...(c.destinationSelection ? { destinationSelection: [...c.destinationSelection] } : {}),
    tripType: c.tripType ?? 'one_way',
    roundTripDays: (c.tripType ?? 'one_way') === 'round_trip' ? (c.roundTripDays ?? null) : null,
    flexDays: (c.tripType ?? 'one_way') === 'round_trip' && Number.isInteger(c.flexDays) && c.flexDays > 0 ? c.flexDays : 0,
    startDate: c.startDate,
    endDate: c.endDate,
    timezone: c.timezone,
    adults: c.adults ?? 1,
    maxPrice: c.maxPrice === undefined ? null : c.maxPrice,
    maxStops: c.maxStops === undefined ? null : c.maxStops,
    maxDurationHours: c.maxDurationHours === undefined ? null : c.maxDurationHours,
    departureWeekdays: Array.isArray(c.departureWeekdays) ? [...new Set(c.departureWeekdays)].sort((a, b) => a - b) : [],
    dailyDigestEnabled: Boolean(c.dailyDigestEnabled),
    weeklySummaryEnabled: Boolean(c.weeklySummaryEnabled),
    dailyDigestTime: typeof c.dailyDigestTime === 'string' && timePattern.test(c.dailyDigestTime) ? c.dailyDigestTime : '19:00',
    departureTimeStart: c.departureTimeStart ?? null,
    departureTimeEnd: c.departureTimeEnd ?? null,
    returnTimeStart: (c.tripType ?? 'one_way') === 'round_trip' ? (c.returnTimeStart ?? null) : null,
    returnTimeEnd: (c.tripType ?? 'one_way') === 'round_trip' ? (c.returnTimeEnd ?? null) : null,
    travelClass: Number.isInteger(c.travelClass) && c.travelClass >= 1 && c.travelClass <= 4 ? c.travelClass : 1,
    airlines: Array.isArray(c.airlines) ? [...c.airlines] : [],
    telegramChatId: typeof c.telegramChatId === 'string' && c.telegramChatId.trim() ? c.telegramChatId.trim() : null
  }];
}

export function isQuietHours(config, now = new Date()) {
  if (config?.quietHoursEnabled === false) return false;
  const start = config?.quietHoursStart ?? null;
  const end = config?.quietHoursEnd ?? null;
  if (!start || !end || start === end) return false;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: config.timezone,
      hour: '2-digit', minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now).map(part => [part.type, part.value])
  );
  const current = `${parts.hour}:${parts.minute}`;
  return start < end ? (current >= start && current < end) : (current >= start || current < end);
}

export function validate(c) {
  if (!Number.isFinite(c.intervalMinutes) || c.intervalMinutes < 1) throw new Error('Configuração inválida; intervalo deve ser de pelo menos 1 minuto.');
  today(c.timezone);
  if (!Number.isInteger(c.maxDetailsPerCycle ?? 3) || (c.maxDetailsPerCycle ?? 3) < 1 || !Number.isInteger(c.requestBudget ?? 240) || (c.requestBudget ?? 240) < 1) throw new Error('Limites de consultas inválidos.');
  if (c.maxAlertsPerCycle !== undefined && c.maxAlertsPerCycle !== null && (!Number.isInteger(c.maxAlertsPerCycle) || c.maxAlertsPerCycle < 1 || c.maxAlertsPerCycle > 50)) throw new Error('Limite de alertas por ciclo inválido; informe entre 1 e 50.');
  if (c.minPriceDrop !== undefined && c.minPriceDrop !== null && (!Number.isFinite(c.minPriceDrop) || c.minPriceDrop < 0)) throw new Error('Queda mínima para novo alerta inválida.');
  if (c.quietHoursEnabled !== undefined && typeof c.quietHoursEnabled !== 'boolean') throw new Error('Opção de horário de silêncio inválida.');
  const qs = c.quietHoursStart ?? null;
  const qe = c.quietHoursEnd ?? null;
  if ((qs !== null && (typeof qs !== 'string' || !timePattern.test(qs))) || (qe !== null && (typeof qe !== 'string' || !timePattern.test(qe)))) throw new Error('Horário de silêncio inválido.');
  if (c.quietHoursEnabled === true && (!qs || !qe)) throw new Error('Informe início e fim do horário de silêncio para ativá-lo.');
  if (c.quietHoursEnabled !== false && Boolean(qs) !== Boolean(qe)) throw new Error('Informe início e fim do horário de silêncio ou deixe ambos em branco.');
  if (c.routes !== undefined) {
    if (!Array.isArray(c.routes) || !c.routes.length || c.routes.length > 10) throw new Error('Configure entre 1 e 10 rotas.');
    const ids = new Set();
    for (const [index, route] of c.routes.entries()) {
      try {
        validateRoute(route, c.timezone);
      } catch (error) {
        if (c.routes.length > 1) {
          const label = typeof route?.name === 'string' && route.name.trim() ? route.name.trim() : `Viagem ${index + 1}`;
          throw new Error(`${label}: ${error.message}`);
        }
        throw error;
      }
      const id = (route.id ?? `rota-${index + 1}`).toLowerCase();
      if (ids.has(id)) throw new Error('Identificadores de rotas duplicados.');
      ids.add(id);
    }
    return;
  }
  validateRoute(c, c.timezone);
}

export function offerMatchesRoute(offer, route) {
  if (!offer || !route) return false;
  const origins = Array.isArray(route.origins) && route.origins.length ? route.origins : (route.origin ? [route.origin] : []);
  const destinations = Array.isArray(route.destinations) ? route.destinations : [];
  if (origins.length && !origins.includes(offer.origin)) return false;
  if (destinations.length && !destinations.includes(offer.destination)) return false;
  const routeTrip = route.tripType ?? 'one_way';
  const offerTrip = offer.returnDate || offer.tripType === 'round_trip' ? 'round_trip' : 'one_way';
  if (offerTrip !== routeTrip) return false;
  if (Number.isInteger(route.adults) && (offer.adults ?? 1) !== route.adults) return false;
  if ((route.travelClass ?? 1) !== (offer.travelClass ?? 1)) return false;
  const depDate = typeof offer.departure === 'string' ? offer.departure.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(depDate)) return false;
  if (routeTrip === 'round_trip' && !Number.isInteger(route.roundTripDays)) {
    const flex = Number.isInteger(route.flexDays) && route.flexDays > 0 ? route.flexDays : 0;
    if (flex > 0 && route.startDate && route.endDate) {
      const minDep = addDays(route.startDate, -flex);
      const maxDep = addDays(route.startDate, flex);
      if (depDate < minDep || depDate > maxDep) return false;
      if (typeof offer.returnDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(offer.returnDate)) return false;
      if (diffDays(depDate, offer.returnDate) !== diffDays(route.startDate, route.endDate)) return false;
    } else {
      if (route.startDate && depDate !== route.startDate) return false;
      if (route.endDate && offer.returnDate !== route.endDate) return false;
    }
  } else {
    if (route.startDate && depDate < route.startDate) return false;
    if (route.endDate && depDate > route.endDate) return false;
    if (routeTrip === 'round_trip' && Number.isInteger(route.roundTripDays) && typeof offer.returnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(offer.returnDate)) {
      if (diffDays(depDate, offer.returnDate) !== route.roundTripDays) return false;
    }
  }
  return true;
}

export function matchesLegFilters(leg, config = {}) {
  if (!leg) return true;
  if (config.maxStops !== undefined && config.maxStops !== null) {
    if (!Number.isInteger(leg.stops) || leg.stops > config.maxStops) return false;
  }
  if (Number.isInteger(config.maxDurationHours) && config.maxDurationHours > 0) {
    if (Number.isInteger(leg.durationMinutes) && leg.durationMinutes > config.maxDurationHours * 60) return false;
  }
  if (Array.isArray(config.airlines) && config.airlines.length && leg.carrier) {
    const carrier = foldText(leg.carrier);
    if (!config.airlines.some(a => carrier.includes(foldText(a)))) return false;
  }
  return true;
}

export function inClockWindow(isoDateTime, start, end) {
  if (!start && !end) return true;
  const time = typeof isoDateTime === 'string' ? isoDateTime.slice(11, 16) : '';
  if (!timePattern.test(time)) return false;
  if (start && end) {
    return start <= end ? (time >= start && time <= end) : (time >= start || time <= end);
  }
  if (start && time < start) return false;
  if (end && time > end) return false;
  return true;
}

export function matchesFilters(offer, config = {}) {
  if (!matchesLegFilters(offer, config)) return false;
  if (offer.returnLeg && !matchesLegFilters(offer.returnLeg, config)) return false;
  if (Array.isArray(config.departureWeekdays) && config.departureWeekdays.length) {
    const depDate = typeof offer.departure === 'string' ? offer.departure.slice(0, 10) : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(depDate)) {
      const dow = new Date(`${depDate}T12:00:00Z`).getUTCDay();
      if (!config.departureWeekdays.includes(dow)) return false;
    }
  }
  if (!inClockWindow(offer.departure, config.departureTimeStart ?? null, config.departureTimeEnd ?? null)) return false;
  if (offer.returnLeg?.departure && !inClockWindow(offer.returnLeg.departure, config.returnTimeStart ?? null, config.returnTimeEnd ?? null)) return false;
  return true;
}

export const TRAVEL_CLASS_LABELS = { 1: 'Econômica', 2: 'Econômica Premium', 3: 'Executiva', 4: 'Primeira' };

export function filterSummary(config = {}) {
  const parts = [];
  if (Number.isInteger(config.travelClass) && config.travelClass > 1 && TRAVEL_CLASS_LABELS[config.travelClass]) parts.push(TRAVEL_CLASS_LABELS[config.travelClass]);
  if ((config.tripType ?? 'one_way') === 'round_trip' && Number.isInteger(config.flexDays) && config.flexDays > 0) parts.push(`±${config.flexDays} ${config.flexDays === 1 ? 'dia' : 'dias'}`);
  if (config.maxStops === 0) parts.push('somente voo direto');
  else if (Number.isInteger(config.maxStops) && config.maxStops > 0) parts.push(`até ${config.maxStops} ${config.maxStops === 1 ? 'escala' : 'escalas'}`);
  if (Number.isInteger(config.maxDurationHours) && config.maxDurationHours > 0) parts.push(`até ${config.maxDurationHours}h`);
  if (Array.isArray(config.departureWeekdays) && config.departureWeekdays.length && config.departureWeekdays.length < 7) {
    parts.push('dias: ' + config.departureWeekdays.map(w => weekdayNames[w]).filter(Boolean).join(', '));
  }
  if (config.departureTimeStart && config.departureTimeEnd) parts.push(`saída ${config.departureTimeStart}–${config.departureTimeEnd}`);
  else if (config.departureTimeStart) parts.push(`saída a partir de ${config.departureTimeStart}`);
  else if (config.departureTimeEnd) parts.push(`saída até ${config.departureTimeEnd}`);
  if (config.returnTimeStart && config.returnTimeEnd) parts.push(`volta ${config.returnTimeStart}–${config.returnTimeEnd}`);
  else if (config.returnTimeStart) parts.push(`volta a partir de ${config.returnTimeStart}`);
  else if (config.returnTimeEnd) parts.push(`volta até ${config.returnTimeEnd}`);
  if (Array.isArray(config.airlines) && config.airlines.length) parts.push(`companhias: ${config.airlines.join(', ')}`);
  return parts.join(' · ');
}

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

export function shouldAlert(previous, price, minPriceDrop = 0) {
  if (previous === undefined) return true;
  if (price >= previous) return false;
  const minDrop = Number.isFinite(minPriceDrop) && minPriceDrop > 0 ? minPriceDrop : 0;
  return previous - price >= minDrop - 1e-9;
}

const brMoney = n => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : String(iso ?? ''));
const brDateTime = iso => {
  if (typeof iso !== 'string') return '';
  const datePart = brDate(iso);
  const timePart = iso.length >= 16 ? iso.slice(11, 16) : '';
  return timePart ? `${datePart} ${timePart}` : datePart;
};

const fmtDur = mins => {
  if (!Number.isInteger(mins) || mins <= 0) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
};
function formatLayoverItem(l) {
  const place = l.toAirport ? `${l.airport}→${l.toAirport}` : l.airport;
  const dur = fmtDur(l.durationMinutes);
  const parts = [place, dur ? `(${dur})` : ''].filter(Boolean).join(' ');
  return l.overnight ? `${parts} · pernoite` : parts;
}
function formatLayoverSummary(stops, layovers, durationMinutes) {
  const dur = fmtDur(durationMinutes);
  if (stops === 0) return dur ? `Voo direto · ${dur}` : 'Voo direto';
  const list = Array.isArray(layovers) ? layovers : [];
  const allEscala = list.length > 0 && list.every(l => l.kind === 'escala');
  const allConexao = list.length > 0 && list.every(l => l.kind === 'conexao');
  const word = allEscala
    ? (stops === 1 ? 'escala' : 'escalas')
    : allConexao
      ? (stops === 1 ? 'conexão' : 'conexões')
      : (stops === 1 ? 'parada' : 'paradas');
  const head = dur ? `${stops} ${word} · ${dur}` : `${stops} ${word}`;
  if (!list.length) return head;
  return `${head} — ${list.map(formatLayoverItem).join(', ')}`;
}

export function message(o) {
  const adults = Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : 1;
  const roundTrip = Boolean(o.returnDate);
  const hasTarget = Number.isFinite(o.targetPrice) && o.targetPrice > 0;
  const inTarget = hasTarget && o.price <= o.targetPrice;
  const ins = o.priceInsight;
  const isFlashDrop = Boolean(ins?.isFlashDrop || (Number.isFinite(ins?.discountPct) && ins.discountPct >= 20));
  const targetBanner = inTarget
    ? `🔥 ÓTIMO PREÇO (até ${brMoney(o.targetPrice)})!\n`
    : isFlashDrop
      ? `⚡ QUEDA RELÂMPAGO (-${ins.discountPct}% abaixo da média)!\n`
      : '';
  const routeHeader = o.routeName ? `📌 ${o.routeName}\n` : '';
  const title = roundTrip
    ? `Passagem ida e volta: ${o.origin} ⇄ ${o.destination}`
    : `Passagem só de ida: ${o.origin} → ${o.destination}`;
  const targetNote = hasTarget && !inTarget ? ` — acima do valor ideal de ${brMoney(o.targetPrice)}` : '';
  const priceLine = (adults === 1
    ? `${brMoney(o.price)} por adulto (total cotado)`
    : `${brMoney(o.price)} para ${adults} adultos (total cotado; ~${brMoney(o.price / adults)} por adulto)`) + targetNote;
  let insightLine = '';
  const daysLabel = Number.isInteger(ins?.days) && ins.days >= 2 ? `nos ${ins.days} dias monitorados` : 'nos dias monitorados';
  if (ins?.isHistoricalLow && ins?.discountPct >= 5 && Number.isFinite(ins.avgPrice)) {
    insightLine = `\n🏆 Menor preço ${daysLabel}! (📉 ${ins.discountPct}% abaixo da média diária de ${brMoney(ins.avgPrice)})`;
  } else if (ins?.isHistoricalLow) {
    insightLine = `\n🏆 Menor preço ${daysLabel}!`;
  } else if (ins?.discountPct >= 5 && Number.isFinite(ins.avgPrice)) {
    insightLine = `\n📉 ${ins.discountPct}% abaixo da média diária observada (${brMoney(ins.avgPrice)})`;
  }
  let returnLine = '';
  if (roundTrip) {
    const rl = o.returnLeg;
    if (rl && Number.isInteger(rl.stops)) {
      const retTime = rl.departure ? `${brDateTime(rl.departure)}${rl.arrival ? ' → ' + String(rl.arrival).slice(11, 16) : ''}` : brDate(o.returnDate);
      returnLine = `\nVolta: ${retTime} | ${formatLayoverSummary(rl.stops, rl.layovers, rl.durationMinutes)}`;
    } else {
      returnLine = `\nVolta: ${brDate(o.returnDate)}`;
    }
  }
  const linkLabel = roundTrip
    ? 'Consultar voos no Google Flights (ida e volta nas mesmas datas):'
    : 'Consultar voos no Google Flights (mesma rota e data):';
  const durationPart = Number.isInteger(o.durationMinutes) && o.durationMinutes > 0
    ? ` | Duração: ${Math.floor(o.durationMinutes / 60)}h${String(o.durationMinutes % 60).padStart(2, '0')}`
    : '';
  const classPart = Number.isInteger(o.travelClass) && o.travelClass > 1 && TRAVEL_CLASS_LABELS[o.travelClass]
    ? ` | Classe: ${TRAVEL_CLASS_LABELS[o.travelClass]}`
    : '';
  const baggageLine = o.baggageNote ? `\nBagagem: ${o.baggageNote}` : '';
  const outboundLayovers = Array.isArray(o.layovers) && o.layovers.length
    ? `\n${o.layovers.every(l => l.kind === 'escala') ? (o.layovers.length === 1 ? 'Escala na ida' : 'Escalas na ida') : (o.layovers.length === 1 ? 'Conexão na ida' : 'Conexões na ida')}: ${o.layovers.map(formatLayoverItem).join(', ')}`
    : '';
  return `${targetBanner}${routeHeader}${title}\n${priceLine}${insightLine}\nSaída: ${brDateTime(o.departure)}\nChegada: ${brDateTime(o.arrival)}${returnLine}\nCompanhia: ${o.carrier} | Escalas: ${o.stops}${durationPart}${classPart}${baggageLine}${outboundLayovers}\n${linkLabel}\n${flightLink(o, adults)}\nHorários locais dos aeroportos. Bagagem depende da tarifa. Confirme preço e disponibilidade na companhia antes de comprar.`;
}
