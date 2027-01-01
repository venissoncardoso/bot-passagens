import { providerSettings, supportsFlightPowers } from './provider-settings.js';
import { foldText, sanitizeReturnLeg, TRAVEL_CLASS_LABELS } from './flight-data.js';
export { TRAVEL_CLASS_LABELS, normalize, normalizeReturnLeg, sanitizeReturnLeg, sanitizeLayovers, sanitizeBaggageNote, extractBaggageNote } from './flight-data.js';
export { encodeGoogleFlightsTfs, sanitizeFlightUrl, flightLink } from './flight-links.js';
export { message } from './offer-message.js';

export const MAX_USERS = 10;
export const MAX_ROUTES_PER_USER = 1;
export const MAX_ROUTES_PER_ADMIN = 10;
export const MAX_TOTAL_ROUTES = 20;

export function belongsToChat(route, chatId, includeDefault = false) {
  const owner = String(route?.telegramChatId ?? '').trim();
  return owner ? owner === String(chatId ?? '').trim() : Boolean(includeDefault);
}

export function today(timezone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function localTimestamp(timezone, now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now).map(part => [part.type, part.value])
  );
  const current = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  return current;
}

export function isFutureDeparture(departure, timezone, now = new Date()) {
  return afterTimestamp(departure, localTimestamp(timezone, now));
}

function afterTimestamp(departure, current) {
  if (typeof departure !== 'string') return false;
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
  if (!Array.isArray(origins) || !origins.length || origins.length > 10 || new Set(origins).size !== origins.length ||
      origins.some(o => !/^[A-Z]{3}$/.test(o)) || !Array.isArray(r.destinations) || !r.destinations.length ||
      r.destinations.length > 10 || new Set(r.destinations).size !== r.destinations.length ||
      r.destinations.some(d => !/^[A-Z]{3}$/.test(d)) || origins.some(o => r.destinations.includes(o))) {
    throw new Error('Aeroportos inválidos.');
  }
  if (r.origin !== undefined && !/^[A-Z]{3}$/.test(r.origin)) throw new Error('Aeroportos inválidos.');
  if (r.telegramUpdateId !== undefined && (!Number.isSafeInteger(r.telegramUpdateId) || r.telegramUpdateId < 0)) {
    throw new Error('Identificador de atualização do Telegram inválido.');
  }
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
        ...(Number.isSafeInteger(r.telegramUpdateId) ? { telegramUpdateId: r.telegramUpdateId } : {}),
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
  if (!origins.length && !c.destinations?.length && !c.startDate && !c.endDate) return [];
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
    ...(Number.isSafeInteger(c.telegramUpdateId) ? { telegramUpdateId: c.telegramUpdateId } : {}),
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
  providerSettings(c);
  if (c.flightProvider === 'auto' && !c.economyEnabled) throw Error('Ative o modo econômico para usar a seleção automática.');
  if (c.flightProvider === 'flightpowers') {
    for (const route of resolveRoutes(c)) {
      if (route.enabled && !supportsFlightPowers(route)) throw Error('FlightPowers exige uma data de ida fixa, um adulto e classe econômica.');
    }
  }
  if (c.economyEnabled !== undefined && typeof c.economyEnabled !== 'boolean') throw Error('Modo econômico inválido.');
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
    if (!Array.isArray(c.routes) || !c.routes.length || c.routes.length > MAX_TOTAL_ROUTES) throw new Error(`Configure entre 1 e ${MAX_TOTAL_ROUTES} rotas.`);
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

export function confirmedTrip(o) {
  if (!o.returnDate && o.tripType !== 'round_trip') return true;
  const leg = sanitizeReturnLeg(o.returnLeg);
  return Boolean(o.returnDate && leg?.departure && leg.arrival && leg.departure.slice(0, 10) === o.returnDate);
}

// Escolha a última observação antes de aplicar filtros. Uma alta de preço
// ou mudança de horário não deve ressuscitar uma cotação anterior.
export function currentOffers(records, routes, timezone = 'America/Sao_Paulo', now = new Date()) {
  const byId = new Map(routes.map(r => [r.id, r]));
  const latest = new Map();
  for (const o of records) {
    if (!o || !byId.has(o.routeId) || !Number.isFinite(o.price) || o.price <= 0) continue;
    const checked = Date.parse(o.checkedAt);
    const age = now.getTime() - checked;
    if (!Number.isFinite(age) || age < 0 || age > 86400000) continue;
    const key = JSON.stringify([o.routeId, o.key ?? [o.carrier, o.stops], o.origin, o.destination,
      o.departure, o.returnDate, o.adults ?? 1, o.travelClass ?? 1]);
    if (!latest.has(key) || checked >= latest.get(key).checked) latest.set(key, { checked, o });
  }
  const clocks = new Map();
  return Array.from(latest.values(), entry => entry.o).filter(o => {
    const route = byId.get(o.routeId);
    const zone = route.timezone || timezone;
    if (!clocks.has(zone)) clocks.set(zone, localTimestamp(zone, now));
    return confirmedTrip(o) && offerMatchesRoute(o, route) && matchesFilters(o, route) &&
      afterTimestamp(o.departure, clocks.get(zone));
  });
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

export function shouldAlert(previous, price, minPriceDrop = 0) {
  if (previous === undefined) return true;
  if (price >= previous) return false;
  const minDrop = Number.isFinite(minPriceDrop) && minPriceDrop > 0 ? minPriceDrop : 0;
  return previous - price >= minDrop - 1e-9;
}
