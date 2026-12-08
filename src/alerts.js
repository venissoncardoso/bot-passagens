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
