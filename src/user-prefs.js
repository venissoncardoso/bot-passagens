import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { waitForCycle } from './lock.js';

const writeQueues = new Map();
function enqueueWrite(baseKey, fn) {
  const prev = writeQueues.get(baseKey) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(() => { if (writeQueues.get(baseKey) === cleanup) writeQueues.delete(baseKey); },
    () => { if (writeQueues.get(baseKey) === cleanup) writeQueues.delete(baseKey); });
  writeQueues.set(baseKey, cleanup);
  return next;
}

export const USER_PREFS_FILE = 'data/user-prefs.json';
export const MAX_FAVORITES = 100;
export const MAX_READ_ALERTS = 500;
export const READ_RETENTION_MS = 30 * 86400000;
const MAX_ID_LENGTH = 512;
const MAX_ACCOUNTS = 500;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Mantém paridade exata com web/offer-tools.js; nunca inclui links ou tokens.
export function flightId(o) {
  return JSON.stringify([
    o.routeId, o.origin, o.destination, o.departure, o.arrival, o.carrier, o.stops,
    o.returnDate, o.returnLeg?.departure, o.returnLeg?.arrival, o.adults ?? 1, o.travelClass ?? 1
  ]);
}

function cleanChatId(chatId) {
  const key = String(chatId ?? '').trim();
  if (!key || FORBIDDEN_KEYS.has(key) || !/^[A-Za-z0-9_-]{1,64}$/.test(key)) {
    throw Error('Identificador de conta inválido.');
  }
  return key;
}

function validItemId(value) {
  if (typeof value !== 'string' || value.length < 2 || value.length > MAX_ID_LENGTH) return false;
  if (!value.startsWith('[') || !value.endsWith(']')) return false;
  if (/https?:\/\//i.test(value)) return false;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) && parsed.length >= 3 && parsed.length <= 16;
  } catch {
    return false;
  }
}

function normalizeTimestamp(raw, nowMs) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= nowMs - READ_RETENTION_MS) return null;
  return Math.min(Math.trunc(num), nowMs + 60000);
}

export function sanitizeUserPrefsEntry(raw, nowMs = Date.now()) {
  const favs = [];
  const favSeen = new Set();
  if (Array.isArray(raw?.favorites)) {
    for (const id of raw.favorites) {
      if (!validItemId(id) || favSeen.has(id)) continue;
      favSeen.add(id);
      favs.push(id);
    }
  }
  const favorites = favs.length > MAX_FAVORITES ? favs.slice(-MAX_FAVORITES) : favs;

  const readPairs = [];
  if (raw?.read && typeof raw.read === 'object' && !Array.isArray(raw.read)) {
    for (const [id, ts] of Object.entries(raw.read)) {
      if (!validItemId(id)) continue;
      const at = normalizeTimestamp(ts, nowMs);
      if (at !== null) readPairs.push([id, at]);
    }
  }
  readPairs.sort((a, b) => b[1] - a[1]);
  const read = {};
  for (const [id, at] of readPairs.slice(0, MAX_READ_ALERTS)) read[id] = at;

  const updatedAt = typeof raw?.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt))
    ? raw.updatedAt
    : null;
  return { favorites, read, updatedAt };
}

export function validateUserPrefsStore(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Preferências de usuário inválidas.');
  const keys = Object.keys(data);
  if (keys.length > MAX_ACCOUNTS) throw Error('Limite de contas nas preferências excedido.');
  for (const key of keys) {
    cleanChatId(key);
    const entry = data[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw Error('Entrada de preferências inválida.');
    if (entry.favorites !== undefined && !Array.isArray(entry.favorites)) throw Error('Lista de favoritos inválida.');
    if (entry.read !== undefined && (!entry.read || typeof entry.read !== 'object' || Array.isArray(entry.read))) {
      throw Error('Mapa de avisos lidos inválido.');
    }
  }
  return true;
}

export function sanitizeUserPrefsStore(data, now = new Date()) {
  validateUserPrefsStore(data);
  const nowMs = now.getTime();
  const out = {};
  for (const [key, entry] of Object.entries(data)) {
    const clean = sanitizeUserPrefsEntry(entry, nowMs);
    if (clean.favorites.length || Object.keys(clean.read).length || clean.updatedAt) {
      out[key] = clean;
    }
  }
  return out;
}

export async function readAllUserPrefs(base, now = new Date()) {
  try {
    const raw = JSON.parse(await readFile(new URL(USER_PREFS_FILE, base), 'utf8'));
    return sanitizeUserPrefsStore(raw, now);
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

export async function readUserPrefs(base, chatId, now = new Date()) {
  const key = cleanChatId(chatId);
  const store = await readAllUserPrefs(base, now);
  return Object.hasOwn(store, key)
    ? store[key]
    : { favorites: [], read: {}, updatedAt: null };
}

function validateIdList(list, fieldName, maxLen) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw Error(`Campo ${fieldName} inválido.`);
  if (list.length > maxLen) throw Error(`Campo ${fieldName} excede o limite permitido.`);
  const out = [];
  for (const id of list) {
    if (!validItemId(id)) throw Error(`Identificador inválido em ${fieldName}.`);
    out.push(id);
  }
  return out;
}

function validateReadInput(input, nowMs) {
  if (input === undefined) return [];
  if (Array.isArray(input)) {
    if (input.length > MAX_READ_ALERTS) throw Error('Lista de avisos lidos excede o limite.');
    return input.map(id => {
      if (!validItemId(id)) throw Error('Identificador de aviso inválido.');
      return [id, nowMs];
    });
  }
  if (input && typeof input === 'object') {
    const entries = Object.entries(input);
    if (entries.length > MAX_READ_ALERTS) throw Error('Mapa de avisos lidos excede o limite.');
    const out = [];
    for (const [id, ts] of entries) {
      if (!validItemId(id)) throw Error('Identificador de aviso inválido.');
      const at = normalizeTimestamp(ts, nowMs);
      if (at !== null) out.push([id, at]);
    }
    return out;
  }
  throw Error('Campo de avisos lidos inválido.');
}

async function writeStoreAtomic(base, store) {
  const target = new URL(USER_PREFS_FILE, base);
  const tmp = new URL(`data/user-prefs.${randomUUID()}.tmp`, base);
  const body = JSON.stringify(store, null, 2) + '\n';
  try {
    await writeFile(tmp, body, { flag: 'wx', mode: 0o600 });
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await rename(tmp, target);
        return;
      } catch (error) {
        if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) {
          await sleep(25 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

export async function patchUserPrefs(base, chatId, patch, { now = new Date() } = {}) {
  const key = cleanChatId(chatId);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw Error('Alteração de preferências inválida.');
  }
  const allowed = new Set(['addFavorites', 'removeFavorites', 'markRead', 'merge']);
  for (const field of Object.keys(patch)) {
    if (!allowed.has(field)) throw Error('Campo não permitido nas preferências.');
  }

  const nowMs = now.getTime();
  const mergeFavs = patch.merge !== undefined ? validateIdList(patch.merge?.favorites, 'merge.favorites', MAX_FAVORITES) : [];
  const mergeRead = patch.merge !== undefined ? validateReadInput(patch.merge?.read, nowMs) : [];
  const addFavs = validateIdList(patch.addFavorites, 'addFavorites', MAX_FAVORITES);
  const removeFavs = validateIdList(patch.removeFavorites, 'removeFavorites', MAX_FAVORITES);
  const markRead = validateReadInput(patch.markRead, nowMs);

  await mkdir(new URL('data/', base), { recursive: true });
  return enqueueWrite(String(base), async () => {
    const release = await waitForCycle(new URL('data/user-prefs.lock', base), AbortSignal.timeout(5000));
    if (!release) throw Error('Tempo esgotado ao salvar preferências.');
    try {
      const store = await readAllUserPrefs(base, now);
      if (!Object.hasOwn(store, key) && Object.keys(store).length >= MAX_ACCOUNTS) {
        throw Error('Limite de contas com preferências sincronizadas atingido.');
      }
      const current = Object.hasOwn(store, key)
        ? store[key]
        : { favorites: [], read: {}, updatedAt: null };

      const favSet = new Set(current.favorites);
      for (const id of mergeFavs) favSet.add(id);
      for (const id of addFavs) favSet.add(id);
      for (const id of removeFavs) favSet.delete(id);

      const readMap = new Map(Object.entries(current.read));
      for (const [id, at] of [...mergeRead, ...markRead]) {
        const prev = readMap.get(id) ?? 0;
        if (at > prev) readMap.set(id, at);
      }

      const updated = sanitizeUserPrefsEntry({
        favorites: [...favSet],
        read: Object.fromEntries(readMap),
        updatedAt: now.toISOString()
      }, nowMs);
      store[key] = updated;
      await writeStoreAtomic(base, store);
      return updated;
    } finally {
      await release();
    }
  });
}
