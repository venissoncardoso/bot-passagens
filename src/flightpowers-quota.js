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
  const local = Math.max(0, settings.budget - state.requests);
  const provider = current ? remote.remaining : null;
  const available = state.blocked ? 0 : provider === null ? local :
    Math.max(0, Math.min(local, provider - settings.reserve));
  return { available, provider, blocked: Boolean(state.blocked) };
}

// Uma única chamada em andamento evita aplicar respostas antigas fora de ordem.
export async function withFlightPowersQuota(dir, now, send, { onUsage = () => {}, limit = settings.budget } = {}) {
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
    if (!balance.available || state.requests >= limit) throw Error('Contador bloqueado ou limite da FlightPowers atingido.');
    state.requests++;
    if (balance.provider !== null) state.remote.remaining--;
    else delete state.remote;
    await save(true);
    const response = await send();
    const remote = snapshot(response.headers, now);
    if (remote) state.remote = remote;
    if (response.status === 429) state.blocked = true;
    if (remote || state.blocked) await save();
    return response;
  } finally { await release(); }
}
