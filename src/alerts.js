import { shouldAlert } from './core.js';

export async function deliverAlert({ state, key, channel, price, text, send, persist, minPriceDrop = 0 }) {
  if (!shouldAlert(state[key]?.[channel], price, minPriceDrop)) return false;
  await send(text);
  const next = { ...state, [key]: { ...state[key], [channel]: price } };
  await persist(next);
  state[key] = next[key];
  return true;
}

export function cycleResult({ startedAt, found, queryFailures, alertFailures, alertsSent, interrupted = false }, now = new Date()) {
  return { startedAt, finishedAt: now.toISOString(), found, queryFailures, alertFailures, alertsSent,
    result: interrupted ? 'interrupted' : queryFailures || alertFailures ? 'error' : 'success' };
}

export function significantDrop(previous, price) {
  if (!Number.isFinite(previous) || previous <= 0 || !Number.isFinite(price) || price <= 0) return null;
  const saved = previous - price;
  if (saved + 1e-9 < previous * 0.10) return null;
  return { previous, saved, percent: Math.round(100 * saved / previous) };
}

export function monitorPerformance(cycles) {
  if (!Array.isArray(cycles)) return null;
  const recent = cycles.filter(c => c && ['success', 'error'].includes(c.result) &&
    Number.isFinite(c.requests) && c.requests > 0).slice(-7);
  if (!recent.length) return null;
  const total = field => recent.reduce((sum, c) => sum + (Number.isFinite(c[field]) ? c[field] : 0), 0);
  return {
    cycles: recent.length,
    successful: recent.filter(c => c.result === 'success').length,
    requests: total('requests'), offers: total('found'), alerts: total('alertsSent'),
    failures: total('queryFailures') + total('alertFailures'),
    averageSeconds: Math.round(total('durationMs') / recent.length / 1000)
  };
}
