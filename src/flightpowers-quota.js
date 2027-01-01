import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { flightPowersSettings as settings } from './provider-settings.js';
import { acquireLock } from './lock.js';

const count = n => Number.isSafeInteger(n) && n >= 0;

function snapshot(headers, now) {
  const number = field => {
    const raw = headers?.get('x-ratelimit-requests-' + field);
    return /^\d+$/.test(raw) ? Number(raw) : null;
  };
  const limit = number('limit'), remaining = number('remaining'), seconds = number('reset');
  if (!count(limit) || !limit || !count(remaining) || remaining > limit ||
      !count(seconds) || !seconds || seconds > 32 * 86400) return null;
  return { limit, remaining, checkedAt: now.toISOString(),
    resetAt: new Date(now.getTime() + seconds * 1000).toISOString() };
}

export function flightPowersBalance(state, now = new Date()) {
  if (!count(state?.requests)) throw Error('Contador inválido da FlightPowers.');
  const remote = state.remote;
  if (remote != null && (!count(remote.limit) || !remote.limit || !count(remote.remaining) ||
      remote.remaining > remote.limit || !Number.isFinite(Date.parse(remote.resetAt)))) {
    throw Error('Contador remoto inválido da FlightPowers.');
  }
  const current = remote && Date.parse(remote.resetAt) > now.getTime();
  // Só a primeira consulta real após o prazo pode confirmar um novo período.
  const verify = remote && !current && Date.parse(remote.checkedAt) < Date.parse(remote.resetAt);
  const cooling = state.blocked && !(Date.parse(state.retryAt) <= now.getTime());
  if (verify && !state.pendingRenewal && !(Date.parse(state.retryAt) > now.getTime())) {
    return { available: 1, provider: null, blocked: false, verify: true };
  }
  const local = Math.max(0, settings.budget - state.requests);
  const provider = current ? remote.remaining : null;
  const blocked = Boolean(cooling || state.pendingRenewal);
  const available = blocked ? 0 : provider === null ? local :
    Math.max(0, Math.min(local, provider - settings.reserve));
  return { available, provider, blocked, ...(state.pendingRenewal ? { pendingRenewal: true } : {}) };
}

// Uma única chamada em andamento evita aplicar respostas antigas fora de ordem.
export async function withFlightPowersQuota(dir, now, send, { onUsage = () => {}, limit } = {}) {
  await mkdir(dir, { recursive: true });
  const release = await acquireLock(new URL('flightpowers.lock', dir));
  try {
    const path = new URL(settings.usage.split('/').at(-1), dir);
    const temp = new URL('usage-flightpowers.tmp', dir);
    let state;
    try { state = JSON.parse(await readFile(path, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; state = { requests: 0 }; }
    const save = async (reservedNow = false) => {
      await writeFile(temp, JSON.stringify(state));
      await rename(temp, path);
      onUsage(state, reservedNow);
    };
    const balance = flightPowersBalance(state, now);
    if (!balance.available || (limit != null && state.requests >= limit)) throw Error('Contador bloqueado ou limite da FlightPowers atingido.');
    delete state.blocked;
    delete state.retryAt;
    if (balance.verify) state.pendingRenewal = { requests: state.requests, resetAt: state.remote.resetAt };
    state.requests++;
    if (balance.provider !== null) state.remote.remaining--;
    else if (!balance.verify) delete state.remote;
    await save(true);
    const response = await send();
    const remote = snapshot(response.headers, now);
    if (balance.verify) {
      if (response.ok && remote && remote.limit === state.remote.limit &&
          Date.parse(remote.resetAt) > now.getTime() + 86400000) {
        state.previousPeriod = state.pendingRenewal;
        delete state.pendingRenewal;
        state.requests = Math.max(1, remote.limit - remote.remaining);
        state.remote = remote;
      }
    } else if (remote) state.remote = remote;
    if (response.status === 429) {
      state.blocked = true;
      const header = response.headers?.get('retry-after');
      const retry = /^\d+$/.test(header) ? now.getTime() + Number(header) * 1000 : Date.parse(header);
      const earliest = now.getTime() + 3600000;
      state.retryAt = new Date(Number.isFinite(new Date(retry).getTime()) ? Math.max(earliest, retry) : earliest).toISOString();
    }
    if (remote || state.blocked) await save();
    return response;
  } finally { await release(); }
}
