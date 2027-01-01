export function insightGroupKey(o) {
  if (!o) return '';
  const trip = o.returnDate || o.tripType === 'round_trip' ? 'rt' : 'ow';
  const adults = Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : 1;
  const base = `${o.origin || ''}|${o.destination || ''}|${trip}|a${adults}|c${o.travelClass ?? 1}`;
  return o.routeId ? `r:${o.routeId}|${base}` : base;
}

function dayFormatter(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone ? { timeZone } : {})
    });
  } catch { return null; }
}

function observationDay(o, formatter) {
  const raw = typeof o?.checkedAt === 'string' ? o.checkedAt : '';
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (formatter && Number.isFinite(ms)) return formatter.format(ms);
  const iso = raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function dateKey(o) {
  const date = o.departure?.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (o.tripType === 'round_trip' && !o.returnDate)) return null;
  return `date|${insightGroupKey(o)}|${date}|${o.returnDate || ''}`;
}

export function buildPriceStats(records, { timeZone = null, byDate = false } = {}) {
  const groups = new Map();
  const formatter = dayFormatter(timeZone);
  for (const o of (Array.isArray(records) ? records : [])) {
    if (!o || o.comparable === false || !Number.isFinite(o.price) || o.price <= 0) continue;
    const key = byDate ? dateKey(o) : insightGroupKey(o);
    const day = observationDay(o, formatter);
    if (!key || !day) continue;
    let g = groups.get(key);
    if (!g) {
      g = { dailyMin: new Map(), minPrice: Infinity, bestOffer: null };
      groups.set(key, g);
    }
    const prevDayMin = g.dailyMin.get(day);
    if (prevDayMin === undefined || o.price < prevDayMin) g.dailyMin.set(day, o.price);
    if (o.price < g.minPrice) {
      g.minPrice = o.price;
      g.bestOffer = o;
    }
  }
  const stats = new Map();
  for (const [key, g] of groups) {
    const lows = [...g.dailyMin.values()];
    if (!lows.length) continue;
    const minPrice = Math.min(...lows);
    const maxDailyLow = Math.max(...lows);
    const avgPrice = lows.reduce((sum, v) => sum + v, 0) / lows.length;
    stats.set(key, {
      minPrice,
      maxDailyLow,
      avgPrice,
      days: lows.length,
      dailyMin: g.dailyMin,
      bestOffer: g.bestOffer
    });
  }
  return stats;
}

export function priceInsightFor(offer, stats, { strictLowerThanHistory = false, currentDay = null, timeZone = null } = {}) {
  if (!offer || !Number.isFinite(offer.price) || offer.price <= 0 || !(stats instanceof Map)) return null;
  const g = stats.get(insightGroupKey(offer));
  if (!g) return null;

  if (strictLowerThanHistory) {
    const todayKey = typeof currentDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(currentDay)
      ? currentDay
      : (observationDay(offer, dayFormatter(timeZone)) || new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone ? { timeZone } : {}) }).format(new Date()));
    const priorLows = [];
    for (const [day, low] of g.dailyMin) {
      if (day < todayKey) priorLows.push(low);
    }
    if (!priorLows.length) return null;
    const priorMin = Math.min(...priorLows);
    const priorAvg = priorLows.reduce((sum, v) => sum + v, 0) / priorLows.length;
    const isHistoricalLow = offer.price < priorMin - 1e-9;
    const rawPct = priorAvg > 0 ? Math.round(((priorAvg - offer.price) / priorAvg) * 100) : 0;
    const discountPct = (priorLows.length >= 2 && rawPct >= 5) || rawPct >= 20 ? rawPct : 0;
    const isFlashDrop = discountPct >= 20;
    if (!isHistoricalLow && !discountPct) return null;
    return {
      isHistoricalLow,
      isFlashDrop,
      discountPct,
      avgPrice: priorAvg,
      minPrice: priorMin,
      days: priorLows.length + 1
    };
  }

  if (g.days < 2) return null;
  const hasVariation = g.maxDailyLow > g.minPrice + 1e-9;
  const isHistoricalLow = hasVariation && offer.price <= g.minPrice + 1e-9;
  const rawPct = g.avgPrice > 0 ? Math.round(((g.avgPrice - offer.price) / g.avgPrice) * 100) : 0;
  const discountPct = (g.days >= 3 && rawPct >= 5) || rawPct >= 20 ? rawPct : 0;
  const isFlashDrop = discountPct >= 20;
  if (!isHistoricalLow && !discountPct) return null;
  return {
    isHistoricalLow,
    isFlashDrop,
    discountPct,
    avgPrice: g.avgPrice,
    minPrice: g.minPrice,
    days: g.days
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}

export function fareAdvice(offer, dateStats, target, timeZone) {
  if (!offer || offer.comparable === false || !Number.isFinite(offer.price) || offer.price <= 0) return null;
  const group = dateStats?.get(dateKey(offer));
  if (!group) return null;
  const day = observationDay(offer, dayFormatter(timeZone));
  const now = Date.parse(day);
  const lead = (Date.parse(offer.departure.slice(0, 10)) - now) / 86400000;
  if (!Number.isFinite(lead) || lead < 0) return null;
  const rows = [...group.dailyMin].filter(([d]) => d < day && now - Date.parse(d) <= 30 * 86400000)
    .sort(([a], [b]) => a.localeCompare(b));
  if (rows.length < 3 || now - Date.parse(rows.at(-1)[0]) > 3 * 86400000) return null;
  const prices = rows.map(([, price]) => price);
  const reference = median(prices);
  const ratio = offer.price / reference;
  const tier = ratio <= 0.9 ? 'baixa' : ratio >= 1.1 ? 'alta' : 'típica';
  let trend = null;
  if (prices.length >= 6) {
    const change = median(prices.slice(-3)) / median(prices.slice(-6, -3));
    trend = change >= 1.05 ? 'alta' : change <= 0.95 ? 'queda' : 'estável';
  }
  const deviation = median(prices.map(p => Math.abs(p - reference)));
  const confidence = prices.length < 6 ? 'baixa' :
    prices.length >= 10 && deviation <= reference * 0.1 ? 'alta' : 'média';
  const exceptional = prices.length >= 7 && ratio <= 0.75 &&
    offer.price < Math.min(...prices) && reference - offer.price >= 2 * deviation;
  const hasTarget = Number.isFinite(target) && target > 0;
  let action = 'Acompanhar';
  if (hasTarget ? offer.price <= target : tier === 'baixa') action = 'Considerar compra';
  else if (lead > 7 && trend && (tier === 'alta' || trend === 'queda') && trend !== 'alta') action = 'Aguardar';
  const score = Math.max(0, Math.min(100, Math.round(50 + 150 * (1 - ratio))));
  return { action, score, exceptional, targetMet: hasTarget && offer.price <= target, tier, trend, confidence, days: prices.length, reference, saving: Math.max(0, reference - offer.price) };
}

export function adviceText(a, money) {
  const trend = a.trend === 'estável' ? ' · tendência estável' : a.trend ? ` · tendência de ${a.trend}` : '';
  const saving = a.saving > 0 ? ` · economia estimada de ${money(a.saving)}` : '';
  const score = Number.isInteger(a.score) ? `${a.exceptional ? 'Tarifa excepcional · ' : ''}Oportunidade ${a.score}/100 · ` : '';
  return `${score}${a.action}${a.targetMet ? ' (meta atingida)' : ''} · tarifa ${a.tier}${trend} · confiança ${a.confidence} · mediana de ${money(a.reference)} em ${a.days} dias para estas datas${saving}`;
}

// Uma observação por combinação e dia. A meta atual não recalcula decisões passadas.
export function adviceResults(records, timeZone, now = Date.now()) {
  const formatter = dayFormatter(timeZone);
  const groups = new Map();
  for (const o of records) {
    if (!o?.routeId || o.comparable === false || !Number.isFinite(o.price) || o.price <= 0) continue;
    const key = dateKey(o);
    const at = Date.parse(o.checkedAt);
    if (!key || !Number.isFinite(at) || at > now) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({o, at});
  }
  const actions = ['Considerar compra','Aguardar'];
  const results = [24,48,72].flatMap(hours => actions.map(action => ({
    hours, action, favorable:0, unfavorable:0, unchanged:0, missing:0, pending:0
  })));
  const hour = 3600000;
  for (const group of groups.values()) {
    group.sort((a,b) => a.at - b.at);
    const daily = new Map();
    for (const sample of group) {
      if (!sample.o.decision) continue;
      const day = observationDay(sample.o,formatter);
      if (!daily.has(day) || sample.o.price < daily.get(day).o.price) daily.set(day,sample);
    }
    // Os dias estão em ordem cronológica. Avance uma vez por janela, mesmo com histórico longo.
    for (const result of results) {
      let cursor = 0;
      for (const {o,at} of daily.values()) {
        if (result.action !== o.decision) continue;
        const start = at + result.hours * hour;
        const end = start + 6 * hour;
        if (now < end) { result.pending++; continue; }
        let low = Infinity;
        while (cursor < group.length && group[cursor].at < start) cursor++;
        for (let i = cursor; i < group.length && group[i].at < end; i++) {
          low = Math.min(low,group[i].o.price);
        }
        if (!Number.isFinite(low)) { result.missing++; continue; }
        const delta = Math.round(low * 100) - Math.round(o.price * 100);
        if (!delta) result.unchanged++;
        else if ((delta > 0) === (o.decision === actions[0])) result.favorable++;
        else result.unfavorable++;
      }
    }
  }
  return results.filter(r => r.favorable + r.unfavorable + r.unchanged + r.missing + r.pending);
}

// Uma mínima por data e par de aeroportos. Nunca misture viagens de usuários distintos.
export function marketHighlights(records, adviceFor) {
  const minima = new Map();
  for (const o of records) {
    if (!o?.routeId || !o.current || o.comparable === false || o.ageBand === 'older' ||
        !Number.isFinite(o.price) || o.price <= 0 || !Number.isFinite(Date.parse(o.checkedAt))) continue;
    const key = dateKey(o);
    if (!key) continue;
    const prev = minima.get(key);
    if (!prev || o.price < prev.price || (o.price === prev.price && o.checkedAt > prev.checkedAt)) minima.set(key,o);
  }
  const ranking = [];
  const groups = new Map();
  for (const o of minima.values()) {
    const advice = adviceFor(o);
    if (advice?.score >= 65) ranking.push({offer:o,advice});
    for (const axis of ['origin','destination']) {
      const key = axis + dateKey({...o,[axis]:'*'});
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(o);
    }
  }
  ranking.sort((a,b) => b.advice.score - a.advice.score || b.advice.saving - a.advice.saving ||
    a.offer.departure.localeCompare(b.offer.departure));
  const alternatives = [];
  for (const offers of groups.values()) {
    if (offers.length < 2) continue;
    offers.sort((a,b) => a.price - b.price);
    const best = offers[0];
    const other = offers.slice(1).find(o => Math.abs(Date.parse(o.checkedAt) - Date.parse(best.checkedAt)) <= 3600000);
    if (other && other.price > best.price) alternatives.push({best,other,difference:other.price-best.price});
  }
  alternatives.sort((a,b) => b.difference-a.difference);
  return {ranking:ranking.slice(0,3), alternatives:alternatives.slice(0,3)};
}

function comparePeriods(buckets, minimumGroups) {
  const periods = [];
  for (const [key,values] of buckets) {
    if (values.length >= 3) periods.push({key,price:median(values),dates:values.length});
  }
  if (periods.length < minimumGroups) return null;
  return periods.sort((a,b) => a.price-b.price || String(a.key).localeCompare(String(b.key)));
}

// A mediana das mínimas diárias representa uma partida, independentemente da frequência de busca.
export function departurePatterns(dateStats) {
  const groups = new Map();
  for (const [id,stats] of dateStats) {
    const o = stats.bestOffer;
    if (!o?.routeId || id !== dateKey(o)) continue;
    const day = o.departure.slice(0,10);
    const stay = o.returnDate ? (Date.parse(o.returnDate)-Date.parse(day))/86400000 : 0;
    if (!Number.isInteger(stay) || stay < 0 || !Number.isFinite(Date.parse(day))) continue;
    const key = insightGroupKey(o) + '|' + stay;
    if (!groups.has(key)) groups.set(key,{offer:o,stay,week:new Map(),months:new Map()});
    const {week,months} = groups.get(key);
    const price = median([...stats.dailyMin.values()]);
    for (const [map,period] of [[week,new Date(day).getUTCDay()],[months,day.slice(0,7)]]) {
      if (!map.has(period)) map.set(period,[]);
      map.get(period).push(price);
    }
  }
  return [...groups.values()].map(({offer,stay,week,months}) => ({
    offer,stay,week:comparePeriods(week,2),months:comparePeriods(months,3)
  })).filter(g => g.week || g.months);
}

export function bestDayOffer(records) {
  let best = null;
  for (const o of (Array.isArray(records) ? records : [])) {
    if (!o || !Number.isFinite(o.price) || o.price <= 0 || typeof o.departure !== 'string') continue;
    if (!best || o.price < best.price || (o.price === best.price && o.departure < best.departure)) {
      best = o;
    }
  }
  return best;
}

export function buildPriceCalendar(records, targetPrice = null) {
  const byDay = new Map();
  for (const o of (Array.isArray(records) ? records : [])) {
    if (!o || !Number.isFinite(o.price) || o.price <= 0 || typeof o.departure !== 'string') continue;
    const day = o.departure.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const prev = byDay.get(day);
    if (!prev) {
      byDay.set(day, { day, minPrice: o.price, count: 1, bestOffer: o });
    } else {
      prev.count += 1;
      if (o.price < prev.minPrice) {
        prev.minPrice = o.price;
        prev.bestOffer = o;
      }
    }
  }
  if (!byDay.size) return { months: [], days: new Map(), minPrice: null, maxPrice: null, bestDay: null };
  const allPrices = [...byDay.values()].map(d => d.minPrice);
  const minPrice = Math.min(...allPrices);
  const maxPrice = Math.max(...allPrices);
  const spread = maxPrice - minPrice;
  const lowCutoff = Number.isFinite(targetPrice) && targetPrice > 0
    ? targetPrice
    : (spread > 0 ? minPrice + spread * 0.35 : minPrice);
  const midCutoff = spread > 0 ? minPrice + spread * 0.72 : maxPrice;

  let bestDay = null;
  const monthSet = new Set();
  const days = new Map();
  for (const [day, entry] of byDay) {
    monthSet.add(day.slice(0, 7));
    const isBest = entry.minPrice <= minPrice + 1e-9;
    if (isBest && (!bestDay || day < bestDay)) bestDay = day;
    const tier = entry.minPrice <= lowCutoff + 1e-9 ? 'low' : (entry.minPrice <= midCutoff + 1e-9 ? 'mid' : 'high');
    days.set(day, { ...entry, tier, isBest });
  }
  const months = [...monthSet].sort();
  return { months, days, minPrice, maxPrice, bestDay };
}
