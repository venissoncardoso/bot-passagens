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

export function buildPriceStats(records, { timeZone = null } = {}) {
  const groups = new Map();
  const formatter = dayFormatter(timeZone);
  for (const o of (Array.isArray(records) ? records : [])) {
    if (!o || o.comparable === false || !Number.isFinite(o.price) || o.price <= 0) continue;
    const key = insightGroupKey(o);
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
