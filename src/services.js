import { flightPowers } from './flightpowers.js';
import { searchApi } from './searchapi.js';
import { addDays, diffDays } from './core.js';

async function request(url, options = {}, outerSignal = null) {
  const timeout = AbortSignal.timeout(30000);
  const signal = outerSignal && typeof AbortSignal.any === 'function' ? AbortSignal.any([outerSignal, timeout]) : timeout;
  const response = await fetch(url, { ...options, signal });
  // Não registrar URLs, respostas ou cabeçalhos que possam conter credenciais.
  if (!response.ok) throw new Error(`Serviço respondeu HTTP ${response.status}`);
  return response.json();
}

function isNoResultsError(data) {
  return data?.search_metadata?.status === 'Success' && typeof data?.error === 'string' && /hasn't returned any results|no results/i.test(data.error);
}

function shouldRetryNoCache(data) {
  const created = data?.search_metadata?.created_at;
  if (typeof created !== 'string' || !created.trim()) return true;
  const parsed = Date.parse(created.replace(' UTC', 'Z').replace(' ', 'T'));
  if (!Number.isFinite(parsed)) return true;
  return Date.now() - parsed >= 30000;
}

export function provider(env, beforeRequest = async () => {}, options = {}) {
  const adapters = { serpapi: serpApi, flightpowers: flightPowers, searchapi: searchApi, ...options.adapters };
  const name = options.providerName ?? 'serpapi';
  if (!Object.hasOwn(adapters, name)) throw new Error('Provedor de voos não configurado.');
  return adapters[name](env, beforeRequest, options);
}

function serpApi(env, beforeRequest, { signal = null, canRetry = () => true,
  cacheEnabled = () => false, onHit = () => {}, clock = Date.now } = {}) {
  if (!env.SERPAPI_API_KEY) throw new Error('Preencha SERPAPI_API_KEY no arquivo .env. Crie sua conta em https://serpapi.com/');
  const cache = new Map();
  const fetchRemote = async params => {
    const query = new URLSearchParams(params);
    await beforeRequest();
    let data = await request('https://serpapi.com/search.json?' + query, {}, signal);
    if (isNoResultsError(data)) {
      if (shouldRetryNoCache(data) && canRetry()) {
        await beforeRequest();
        const freshQuery = new URLSearchParams({ ...params, no_cache: 'true' });
        data = await request('https://serpapi.com/search.json?' + freshQuery, {}, signal);
      }
      if (isNoResultsError(data)) return { ...data, _noResults: true };
    }
    return data;
  };
  const fetchWithNoCacheRetry = async params => {
    if (!cacheEnabled()) return fetchRemote(params);
    const { api_key, ...query } = params;
    const key = JSON.stringify(query);
    const hit = cache.get(key);
    if (hit && hit.expires > clock()) {
      onHit();
      return structuredClone(hit.value);
    }
    cache.delete(key);
    const data = await fetchRemote(params);
    if (!data.error && data.search_metadata?.status === 'Success' &&
        (params.engine === 'google_flights_calendar' ? Array.isArray(data.prices) :
          [data.best_flights, data.other_flights].some(Array.isArray) &&
          [data.best_flights, data.other_flights].every(v => v === undefined || Array.isArray(v)))) {
      const { prices, best_flights, other_flights } = data;
      const value = { prices, best_flights, other_flights, search_metadata: {
        status: 'Success', google_flights_url: data.search_metadata.google_flights_url
      } };
      // Limite em bytes para não pressionar o contêiner de 256 MB.
      const bytes = Buffer.byteLength(JSON.stringify(value));
      if (bytes <= 1000000) {
        if (cache.size >= 16) cache.delete(cache.keys().next().value);
        const created = Date.parse(String(data.search_metadata.created_at ?? '').replace(' UTC', 'Z').replace(' ', 'T'));
        const start = Number.isFinite(created) ? Math.min(clock(), created) : clock();
        if (start + 3600000 > clock()) cache.set(key, { expires: start + 3600000, value: structuredClone(value) });
      }
    }
    return data;
  };
  function flights(data) {
    if (data._noResults) return [];
    if (data.error || data.search_metadata?.status !== 'Success') throw new Error('SerpApi não concluiu a pesquisa; confira chave, cota e parâmetros no painel.');
    if ([data.best_flights, data.other_flights].some(list => list !== undefined && !Array.isArray(list))) {
      throw new Error('Resposta SerpApi inválida.');
    }
    return [...(data.best_flights ?? []), ...(data.other_flights ?? [])];
  }
  const search = async (config, destination, date, returnDate = null, origin = config.origin) => {
    const isRoundTrip = (config.tripType ?? 'one_way') === 'round_trip';
    const params = { engine: 'google_flights', departure_id: origin, arrival_id: destination, outbound_date: date, type: isRoundTrip ? '1' : '2', adults: String(config.adults), currency: 'BRL', hl: 'pt-br', gl: 'br', api_key: env.SERPAPI_API_KEY };
    if (Number.isInteger(config.travelClass) && config.travelClass >= 2 && config.travelClass <= 4) params.travel_class = String(config.travelClass);
    if (isRoundTrip) {
      const resolvedReturn = returnDate ?? (Number.isInteger(config.roundTripDays) ? addDays(date, config.roundTripDays) : config.endDate);
      if (!resolvedReturn) throw new Error('Data de volta ausente para busca de ida e volta.');
      params.return_date = resolvedReturn;
    }
    const data = await fetchWithNoCacheRetry(params);
    return flights(data).map(offer => ({ ...offer, searchUrl: data.search_metadata.google_flights_url }));
  };
  search.account = () => request('https://serpapi.com/account.json?' +
    new URLSearchParams({ api_key: env.SERPAPI_API_KEY }), {}, signal);
  search.returnFlights = async (config, destination, date, returnDate, departureToken, origin = config.origin) => {
    if (!departureToken || !returnDate) return [];
    const params = { engine: 'google_flights', departure_id: origin, arrival_id: destination, outbound_date: date, return_date: returnDate, type: '1', departure_token: departureToken, adults: String(config.adults), currency: 'BRL', hl: 'pt-br', gl: 'br', api_key: env.SERPAPI_API_KEY };
    if (Number.isInteger(config.travelClass) && config.travelClass >= 2 && config.travelClass <= 4) params.travel_class = String(config.travelClass);
    const data = await fetchWithNoCacheRetry(params);
    return flights(data);
  };
  search.calendar = async (config, destination, start, end, origin = config.origin) => {
    const isRoundTrip = (config.tripType ?? 'one_way') === 'round_trip';
    const params = { engine: 'google_flights_calendar', departure_id: origin, arrival_id: destination, date_range_start: start, date_range_end: end, type: isRoundTrip ? '1' : '2', adults: String(config.adults), currency: 'BRL', hl: 'pt', gl: 'br', api_key: env.SERPAPI_API_KEY };
    if (Number.isInteger(config.travelClass) && config.travelClass >= 2 && config.travelClass <= 4) params.travel_class = String(config.travelClass);
    if (isRoundTrip) {
      const tripDays = Number.isInteger(config.roundTripDays) ? config.roundTripDays : diffDays(config.startDate ?? start, config.endDate);
      params.round_trip_days = String(tripDays);
    }
    const data = await fetchWithNoCacheRetry(params);
    if (data._noResults) return [];
    if (data.error || data.search_metadata?.status !== 'Success' || !Array.isArray(data.prices)) throw new Error('Calendário SerpApi indisponível ou inválido; confira chave e cota no painel.');
    return data.prices;
  };
  return search;
}

export function channels(env) {
  const result = {};
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) result.telegram = async (text, chatId = null, options = null) => {
    const targetChatId = (chatId && String(chatId).trim()) || env.TELEGRAM_CHAT_ID;
    const payload = { chat_id: targetChatId, text };
    if (options?.replyMarkup) payload.reply_markup = options.replyMarkup;
    const data = await request(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!data.ok) throw new Error('Telegram recusou a mensagem.');
  };
  return result;
}
