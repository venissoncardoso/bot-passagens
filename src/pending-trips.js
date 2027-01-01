import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const DEFAULT_TTL_MS = 30 * 60 * 1000;
const MAX_PENDING = 200;

function secretHash(secret) {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

function safeTokenEqual(storedHash, providedToken) {
  if (typeof storedHash !== 'string' || !/^[a-f\d]{64}$/i.test(storedHash) ||
      typeof providedToken !== 'string' || !providedToken) return false;
  const expected = Buffer.from(storedHash, 'hex');
  const actual = Buffer.from(secretHash(providedToken), 'hex');
  return timingSafeEqual(expected, actual);
}

function validEntry(entry) {
  return entry && typeof entry === 'object' && !Array.isArray(entry) &&
    typeof entry.code === 'string' && /^[A-Za-z\d_-]{12}$/.test(entry.code) &&
    typeof entry.claimSecretHash === 'string' && /^[a-f\d]{64}$/i.test(entry.claimSecretHash) &&
    entry.route && typeof entry.route === 'object' && !Array.isArray(entry.route) &&
    (entry.status === 'pending' || entry.status === 'confirmed') &&
    Number.isSafeInteger(entry.createdAt) && Number.isSafeInteger(entry.expiresAt) &&
    (entry.confirmedBy === null || entry.confirmedBy && typeof entry.confirmedBy.chatId === 'string') &&
    (entry.savedRoute === null || entry.savedRoute && typeof entry.savedRoute === 'object') &&
    typeof entry.claimed === 'boolean';
}

export function createPendingTripStore({ ttlMs = DEFAULT_TTL_MS, storagePath = null } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw Error('Prazo de viagem pendente inválido.');

  const entries = new Map();
  let loadPromise = null;
  let queue = Promise.resolve();

  async function load() {
    if (!storagePath) return;
    if (!loadPromise) {
      loadPromise = (async () => {
        let raw;
        try { raw = await readFile(storagePath, 'utf8'); }
        catch (error) { if (error.code === 'ENOENT') return; throw error; }
        let data;
        try { data = JSON.parse(raw); }
        catch (error) { throw new Error('Arquivo de viagens pendentes inválido.', { cause: error }); }
        if (data?.version !== 1 || !Array.isArray(data.entries) || data.entries.some(entry => !validEntry(entry))) {
          throw Error('Arquivo de viagens pendentes inválido.');
        }
        for (const entry of data.entries) {
          if (entries.has(entry.code)) throw Error('Arquivo de viagens pendentes contém códigos duplicados.');
          entries.set(entry.code, entry);
        }
      })();
    }
    await loadPromise;
  }

  function prune(now = Date.now()) {
    let changed = false;
    for (const [code, item] of entries) {
      if (now >= item.expiresAt) {
        entries.delete(code);
        changed = true;
      }
    }
    return changed;
  }

  async function persist() {
    if (!storagePath) return;
    const body = JSON.stringify({ version: 1, entries: [...entries.values()] }, null, 2);
    const suffix = `${process.pid}-${randomBytes(6).toString('hex')}`;
    const tempPath = storagePath instanceof URL ? new URL(`${storagePath.href}.${suffix}.tmp`) : `${storagePath}.${suffix}.tmp`;
    if (storagePath instanceof URL) await mkdir(new URL('.', storagePath), { recursive: true });
    else await mkdir(dirname(storagePath), { recursive: true });
    for (let attempt = 0; attempt < 6; attempt++) {
      await writeFile(tempPath, body, { mode: 0o600 });
      try { await rename(tempPath, storagePath); return; }
      catch (error) {
        if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) {
          await sleep(25 * (attempt + 1));
          continue;
        }
        try { await unlink(tempPath); } catch (cleanupError) { if (cleanupError.code !== 'ENOENT') throw cleanupError; }
        throw error;
      }
    }
  }

  function run(operation, now = Date.now()) {
    const result = queue.then(async () => {
      await load();
      const wasPruned = prune(now);
      const { value, changed = false } = operation();
      if (wasPruned || changed) await persist();
      return value;
    });
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  const publicEntry = item => {
    if (!item) return null;
    const { claimSecretHash: _claimSecretHash, ...visible } = item;
    return structuredClone(visible);
  };

  return {
    ready() {
      return run(() => ({ value: true }));
    },

    create(route, { now = Date.now() } = {}) {
      return run(() => {
        if (entries.size >= MAX_PENDING) {
          const oldestKey = entries.keys().next().value;
          if (oldestKey) entries.delete(oldestKey);
        }
        const code = randomBytes(9).toString('base64url');
        const claimSecret = randomBytes(16).toString('base64url');
        const item = {
          code,
          claimSecretHash: secretHash(claimSecret),
          route,
          status: 'pending',
          createdAt: now,
          expiresAt: now + ttlMs,
          confirmedBy: null,
          savedRoute: null,
          claimed: false
        };
        entries.set(code, item);
        return {
          value: { code, claimSecret, expiresAt: new Date(item.expiresAt).toISOString() },
          changed: true
        };
      }, now);
    },

    get(code, { now = Date.now() } = {}) {
      return run(() => ({ value: publicEntry(entries.get(String(code ?? '').trim()) ?? null) }), now);
    },

    confirm(code, { chatId, name = '', savedRoute = null }, { now = Date.now() } = {}) {
      return run(() => {
        const item = entries.get(String(code ?? '').trim());
        if (!item || item.status !== 'pending') return { value: null };
        item.status = 'confirmed';
        item.confirmedBy = { chatId: String(chatId).trim(), name: String(name ?? '').trim() };
        item.savedRoute = savedRoute;
        return { value: publicEntry(item), changed: true };
      }, now);
    },

    cancel(code, { now = Date.now() } = {}) {
      return run(() => {
        const key = String(code ?? '').trim();
        const item = entries.get(key);
        if (!item || item.status !== 'pending') return { value: false };
        entries.delete(key);
        return { value: true, changed: true };
      }, now);
    },

    checkAndClaim(code, claimSecret, { now = Date.now() } = {}) {
      return run(() => {
        const item = entries.get(String(code ?? '').trim());
        if (!item || !safeTokenEqual(item.claimSecretHash, claimSecret)) return { value: null };
        if (item.status !== 'confirmed') return { value: { status: 'pending' } };
        if (item.claimed) return { value: { status: 'claimed', user: item.confirmedBy } };
        item.claimed = true;
        return { value: { status: 'confirmed', user: item.confirmedBy, savedRoute: item.savedRoute }, changed: true };
      }, now);
    }
  };
}
