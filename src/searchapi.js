import { addDays, diffDays } from './core.js';

const classes = ['economy', 'premium_economy', 'business', 'first_class'];

function airport(value) {
  if (!value?.date || !value.time) throw Error('Horário de aeroporto inválido na SearchApi.');
  return { id: value.id, time: value.date + ' ' + value.time };
}

function flights(data) {
  const lists = [data.best_flights, data.other_flights];
  if (!lists.some(Array.isArray) || lists.some(list => list !== undefined && !Array.isArray(list))) {
    throw Error('Resposta de voos inválida da SearchApi.');
  }
  return lists.filter(Array.isArray).flat().map(item => {
    if (!Array.isArray(item?.flights) || !item.flights.length) throw Error('Voo inválido da SearchApi.');
    return {
      price: item.price, total_duration: item.total_duration, layovers: item.layovers,
      extensions: item.extensions, departure_token: item.departure_token,
      flights: item.flights.map(segment => ({
        ...segment, departure_airport: airport(segment.departure_airport),
        arrival_airport: airport(segment.arrival_airport)
      }))
    };
  });
}

export function searchApi(env, beforeRequest, { signal, cacheEnabled = () => false, onHit = () => {}, clock = Date.now } = {}) {
  const key = env.SEARCHAPI_API_KEY?.trim();
  if (!key) throw Error('Preencha SEARCHAPI_API_KEY no arquivo .env.');
  const cache = new Map();
  async function query(params, parse) {
    const queryString = new URLSearchParams(params).toString();
    const cached = cacheEnabled() && cache.get(queryString);
    if (cached && cached.until > clock()) {
      onHit();
      return structuredClone(cached.result);
    }
    await beforeRequest();
    const timeout = AbortSignal.timeout(30000);
    const response = await fetch('https://www.searchapi.io/api/v1/search?' + queryString, {
      headers: { Authorization: 'Bearer ' + key }, redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    if (!response.ok) throw Error('SearchApi respondeu HTTP ' + response.status);
    const body = await response.json();
    if (!body || body.error || body.errors?.length || ['error', 'failed'].includes(String(body.search_metadata?.status).toLowerCase())) {
      throw Error('A SearchApi não concluiu a pesquisa.');
    }
    if (body.search_parameters?.currency && body.search_parameters.currency !== 'BRL') {
      throw Error('A SearchApi retornou uma moeda diferente de BRL.');
    }
    const result = parse(body);
    if (cacheEnabled() && Buffer.byteLength(JSON.stringify(result)) <= 1000000) {
      if (cache.size >= 16) cache.delete(cache.keys().next().value);
      cache.set(queryString, { until: clock() + 3600000, result: structuredClone(result) });
    }
    return result;
  }

  function parameters(route, origin, destination, day, ret) {
    const params = {
      engine: 'google_flights', departure_id: origin, arrival_id: destination,
      outbound_date: day, flight_type: route.tripType === 'round_trip' ? 'round_trip' : 'one_way',
      travel_class: classes[(route.travelClass ?? 1) - 1], adults: route.adults ?? 1, currency: 'BRL', gl: 'br', hl: 'pt-BR'
    };
    if (params.flight_type === 'round_trip') {
      params.return_date = ret ?? (route.roundTripDays ? addDays(day, route.roundTripDays) : route.endDate);
      if (!params.return_date) throw Error('Data da volta ausente.');
    }
    return params;
  }
  const search = (route, dest, day, ret, origin = route.origin) =>
    query(parameters(route, origin, dest, day, ret), flights);
  search.returnFlights = async (route, dest, day, ret, token, origin = route.origin) => {
    if (!token || !ret) return [];
    return query({ ...parameters(route, origin, dest, day, ret), departure_token: token }, flights);
  };
  search.calendar = (route, dest, start, end, origin = route.origin) => {
    const days = route.tripType === 'round_trip' ? route.roundTripDays ?? diffDays(route.startDate, route.endDate) : null;
    const params = parameters(route, origin, dest, start, days ? addDays(start, days) : null);
    params.engine = 'google_flights_calendar';
    params.outbound_date_start = start;
    params.outbound_date_end = end;
    if (days) {
      params.return_date_start = params.return_date;
      params.return_date_end = addDays(end, days);
    }
    return query(params, body => {
      if (!Array.isArray(body.calendar)) throw Error('Calendário inválido da SearchApi.');
      return body.calendar.filter(row => row?.departure >= start && row.departure <= end &&
        (!days || row.return === addDays(row.departure, days)))
        .map(row => ({ outbound_date: row.departure, price: row.price, ...(days ? { return_date: row.return } : {}) }));
    });
  };
  return search;
}
