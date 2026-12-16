export function insightGroupKey(o) {
  if (!o) return '';
  if (o.routeId) return `r:${o.routeId}`;
  const trip = o.returnDate || o.tripType === 'round_trip' ? 'rt' : 'ow';
  return `${o.origin || ''}|${o.destination || ''}|${trip}`;
}

export function buildPriceStats(records) {
  const groups = new Map();
  for (const o of (Array.isArray(records) ? records : [])) {
    if (!o || !Number.isFinite(o.price) || o.price <= 0) continue;
    const key = insightGroupKey(o);
    if (!key) continue;
    let g = groups.get(key);
    if (!g) {
      g = { minPrice: Infinity, sum: 0, count: 0, bestOffer: null };
      groups.set(key, g);
    }
    g.sum += o.price;
    g.count += 1;
    if (o.price < g.minPrice) {
      g.minPrice = o.price;
      g.bestOffer = o;
    }
  }
  const stats = new Map();
  for (const [key, g] of groups) {
    stats.set(key, {
      minPrice: g.minPrice,
      avgPrice: g.sum / g.count,
      samples: g.count,
      bestOffer: g.bestOffer
    });
  }
  return stats;
}

export function priceInsightFor(offer, stats, { strictLowerThanHistory = false } = {}) {
  if (!offer || !Number.isFinite(offer.price) || offer.price <= 0 || !(stats instanceof Map)) return null;
  const g = stats.get(insightGroupKey(offer));
  if (!g || g.samples < 2) return null;
  const isHistoricalLow = strictLowerThanHistory
    ? offer.price < g.minPrice - 1e-9
    : offer.price <= g.minPrice + 1e-9;
  const rawPct = g.avgPrice > 0 ? Math.round(((g.avgPrice - offer.price) / g.avgPrice) * 100) : 0;
  const discountPct = g.samples >= 3 && rawPct >= 5 ? rawPct : 0;
  if (!isHistoricalLow && !discountPct) return null;
  return {
    isHistoricalLow,
    discountPct,
    avgPrice: g.avgPrice,
    minPrice: g.minPrice,
    samples: g.samples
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
