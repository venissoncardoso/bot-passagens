import { randomBytes, timingSafeEqual } from 'node:crypto';

const DEFAULT_TTL_MS = 30 * 60 * 1000;
const MAX_PENDING = 200;

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function createPendingTripStore({ ttlMs = DEFAULT_TTL_MS } = {}) {
  const entries = new Map();

  function prune(now = Date.now()) {
    for (const [code, item] of entries) {
      if (now >= item.expiresAt) entries.delete(code);
    }
  }

  return {
    create(route, { now = Date.now() } = {}) {
      prune(now);
      if (entries.size >= MAX_PENDING) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey) entries.delete(oldestKey);
      }
      const code = randomBytes(9).toString('base64url');
      const claimSecret = randomBytes(16).toString('base64url');
      const item = {
        code,
        claimSecret,
        route,
        status: 'pending',
        createdAt: now,
        expiresAt: now + ttlMs,
        confirmedBy: null,
        savedRoute: null,
        claimed: false
      };
      entries.set(code, item);
      return { code, claimSecret, expiresAt: new Date(item.expiresAt).toISOString() };
    },

    get(code, { now = Date.now() } = {}) {
      prune(now);
      return entries.get(String(code ?? '').trim()) ?? null;
    },

    confirm(code, { chatId, name = '', savedRoute = null }, { now = Date.now() } = {}) {
      prune(now);
      const item = entries.get(String(code ?? '').trim());
      if (!item || item.status !== 'pending') return null;
      item.status = 'confirmed';
      item.confirmedBy = { chatId: String(chatId).trim(), name: String(name ?? '').trim() };
      item.savedRoute = savedRoute;
      return item;
    },

    cancel(code, { now = Date.now() } = {}) {
      prune(now);
      const key = String(code ?? '').trim();
      const item = entries.get(key);
      if (!item || item.status !== 'pending') return false;
      entries.delete(key);
      return true;
    },

    checkAndClaim(code, claimSecret, { now = Date.now() } = {}) {
      prune(now);
      const item = entries.get(String(code ?? '').trim());
      if (!item || !safeTokenEqual(item.claimSecret, claimSecret)) return null;
      if (item.status !== 'confirmed') return { status: 'pending' };
      if (item.claimed) return { status: 'claimed', user: item.confirmedBy };
      item.claimed = true;
      return { status: 'confirmed', user: item.confirmedBy, savedRoute: item.savedRoute };
    }
  };
}
