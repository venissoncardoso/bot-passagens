import { flightPowersBalance } from './flightpowers-quota.js';
import { consumptionReport, readConsumption } from './consumption.js';
import { quotaOverview } from './quotas.js';
import { providerSettings } from './provider-settings.js';
import { prepareHistoryRestore, readHistoryRecords } from './history.js';
import { USER_PREFS_FILE, readAllUserPrefs, sanitizeUserPrefsStore } from './user-prefs.js';
import { requestLimit } from './planner.js';
import { readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validate, dates, resolveRoutes, belongsToChat, MAX_USERS, MAX_ROUTES_PER_USER, MAX_ROUTES_PER_ADMIN, MAX_TOTAL_ROUTES } from './core.js';
import { acquireLock } from './lock.js';
import { channels } from './services.js';
import { expandDestinations } from '../web/airport-groups.js';

function cleanAirlines(inputAirlines) {
  let airlines = [];
  if (inputAirlines !== undefined && inputAirlines !== null) {
    if (!Array.isArray(inputAirlines) || inputAirlines.some(a => typeof a !== 'string')) return inputAirlines;
    const seen = new Set();
    for (const raw of inputAirlines) {
      const name = raw.trim();
      const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (!name || !seen.has(key)) { seen.add(key); airlines.push(name); }
    }
  }
  return airlines;
}

function cleanRouteFields(input) {
  const tripType = input.tripType === undefined || input.tripType === '' ? 'one_way' : input.tripType;
  const roundTripDays = tripType === 'round_trip'
    ? (input.roundTripDays === undefined || input.roundTripDays === '' ? null : input.roundTripDays)
    : null;
  const flexDays = tripType === 'round_trip'
    ? (input.flexDays === undefined || input.flexDays === '' || input.flexDays === null ? 0 : Number(input.flexDays))
    : 0;
  const origins = input.origins !== undefined ? input.origins : (typeof input.origin === 'string' && input.origin ? [input.origin] : []);
  const fields = {
    origin: Array.isArray(origins) && origins.length ? origins[0] : input.origin,
    origins,
    destinations: input.destinations,
    tripType,
    roundTripDays,
    flexDays,
    startDate: input.startDate,
    endDate: input.endDate,
    adults: input.adults === undefined ? 1 : input.adults,
    maxPrice: input.maxPrice === undefined || input.maxPrice === '' ? null : input.maxPrice,
    maxStops: input.maxStops === undefined || input.maxStops === '' ? null : input.maxStops,
    maxDurationHours: input.maxDurationHours === undefined || input.maxDurationHours === '' ? null : input.maxDurationHours,
    departureWeekdays: Array.isArray(input.departureWeekdays) ? [...new Set(input.departureWeekdays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b) : [],
    dailyDigestEnabled: Boolean(input.dailyDigestEnabled),
    weeklySummaryEnabled: Boolean(input.weeklySummaryEnabled),
    dailyDigestTime: input.dailyDigestTime === undefined || input.dailyDigestTime === null || String(input.dailyDigestTime).trim() === '' ? '19:00' : String(input.dailyDigestTime).trim(),
    ...(input.telegramUpdateId !== undefined ? { telegramUpdateId: input.telegramUpdateId } : {}),
    departureTimeStart: input.departureTimeStart === undefined || input.departureTimeStart === '' ? null : input.departureTimeStart,
    departureTimeEnd: input.departureTimeEnd === undefined || input.departureTimeEnd === '' ? null : input.departureTimeEnd,
    returnTimeStart: tripType === 'round_trip' && input.returnTimeStart !== undefined && input.returnTimeStart !== '' ? input.returnTimeStart : null,
    returnTimeEnd: tripType === 'round_trip' && input.returnTimeEnd !== undefined && input.returnTimeEnd !== '' ? input.returnTimeEnd : null,
    travelClass: input.travelClass === undefined || input.travelClass === '' || input.travelClass === null ? 1 : Number(input.travelClass),
    airlines: cleanAirlines(input.airlines),
    telegramChatId: input.telegramChatId === undefined || input.telegramChatId === null || String(input.telegramChatId).trim() === '' ? null : String(input.telegramChatId).trim()
  };
  if (input.originSelection !== undefined) {
    if (!Array.isArray(input.originSelection) || input.originSelection.some(c => typeof c !== 'string' || !/^[A-Z]{3}$/.test(c)) || JSON.stringify([...expandDestinations(input.originSelection)].sort()) !== JSON.stringify([...(Array.isArray(fields.origins) ? fields.origins : [])].sort())) throw Error('Seleção de origens inconsistente. Selecione os aeroportos novamente.');
    fields.originSelection = [...input.originSelection];
  }
  if (input.destinationSelection !== undefined) {
    if (!Array.isArray(input.destinationSelection) || input.destinationSelection.some(c => typeof c !== 'string' || !/^[A-Z]{3}$/.test(c)) || JSON.stringify([...expandDestinations(input.destinationSelection)].sort()) !== JSON.stringify([...(fields.destinations ?? [])].sort())) throw Error('Seleção de destinos inconsistente. Selecione os aeroportos novamente.');
    fields.destinationSelection = [...input.destinationSelection];
  }
  if (Array.isArray(fields.origins) && (fields.origins.length > 10 || new Set(fields.origins).size !== fields.origins.length)) throw Error('Use até 10 origens distintas.');
  if (Array.isArray(fields.destinations) && (fields.destinations.length > 10 || new Set(fields.destinations).size !== fields.destinations.length)) throw Error('Use até 10 destinos distintos e diferentes da origem.');
  if (Array.isArray(fields.origins) && Array.isArray(fields.destinations) && fields.origins.some(o => fields.destinations.includes(o))) throw Error('Use até 10 destinos distintos e diferentes da origem.');
  return fields;
}

const backupProviderIds = ['serpapi', 'flightpowers', 'searchapi'];
const isUsageSnapshot = value => value && typeof value === 'object' && !Array.isArray(value) &&
  Number.isSafeInteger(value.requests) && value.requests >= 0;
const idempotentUserRouteId = (chatId, key) => typeof key === 'string' && /^[A-Za-z\d_-]{12}$/.test(key)
  ? `u-${String(chatId).replace(/^-/, '').slice(-4)}-${createHash('sha256').update(`${chatId}:${key}`).digest('hex').slice(0, 20)}`
  : null;

async function restoreFilesAtomically(writes, renameFile) {
  const staged = [];
  const rollbackErrors = [];
  let failure = null;
  const removeIfPresent = async path => {
    try { await unlink(path); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
  const replace = async (source, target) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      try { await renameFile(source, target); return; }
      catch (error) {
        if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) {
          await sleep(25 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
  };

  try {
    for (const { target, contents } of writes) {
      let previous = null;
      try { previous = await readFile(target); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const temp = new URL(`${target.href}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
      const entry = { target, temp, previous, committed: false };
      staged.push(entry);
      await writeFile(temp, contents);
    }
    for (const entry of staged) {
      await replace(entry.temp, entry.target);
      entry.committed = true;
    }
  } catch (error) {
    failure = error;
    for (const entry of [...staged].reverse()) {
      if (!entry.committed) continue;
      try {
        if (entry.previous === null) {
          await removeIfPresent(entry.target);
        } else {
          const rollbackTemp = new URL(`${entry.target.href}.${process.pid}.${randomBytes(6).toString('hex')}.rollback`);
          try {
            await writeFile(rollbackTemp, entry.previous);
            await replace(rollbackTemp, entry.target);
          } catch (rollbackError) {
            try { await removeIfPresent(rollbackTemp); }
            catch (cleanupError) { rollbackErrors.push(`${rollbackTemp.pathname}: ${cleanupError.message}`); }
            throw rollbackError;
          }
        }
      } catch (rollbackError) {
        rollbackErrors.push(`${entry.target.pathname}: ${rollbackError.message}`);
      }
    }
  }

  for (const entry of staged) {
    try { await removeIfPresent(entry.temp); }
    catch (error) { rollbackErrors.push(`${entry.temp.pathname}: ${error.message}`); }
  }
  if (failure) {
    if (rollbackErrors.length) {
      throw new Error(`Falha ao restaurar backup: ${failure.message}. A reversão ficou incompleta: ${rollbackErrors.join('; ')}`, { cause: failure });
    }
    throw failure;
  }
  if (rollbackErrors.length) throw new Error(`Backup restaurado, mas não foi possível limpar arquivos temporários: ${rollbackErrors.join('; ')}`);
}

const cleanTime = value => (value === '' || value === undefined || value === null ? null : typeof value === 'string' ? value.trim() : value);
const cleanMinPriceDrop = value => (value === '' || value === undefined || value === null || value === 0 ? null : value);
const cleanMaxAlerts = value => (value === '' || value === undefined || value === null ? 5 : value);

export function cleanConfig(input, { allowAllPaused = false } = {}) {
  const quietHoursStart = cleanTime(input.quietHoursStart);
  const quietHoursEnd = cleanTime(input.quietHoursEnd);
  const minPriceDrop = cleanMinPriceDrop(input.minPriceDrop);
  const maxAlertsPerCycle = cleanMaxAlerts(input.maxAlertsPerCycle);
  const quietHoursEnabled = input.quietHoursEnabled !== undefined
    ? Boolean(input.quietHoursEnabled)
    : Boolean(quietHoursStart && quietHoursEnd);
  if (input.routes !== undefined) {
    if (!Array.isArray(input.routes) || !input.routes.length || input.routes.length > MAX_TOTAL_ROUTES) throw Error(`Configure entre 1 e ${MAX_TOTAL_ROUTES} rotas.`);
    const routes = input.routes.map((r, index) => {
      const fields = cleanRouteFields(r ?? {});
      return {
        id: typeof r?.id === 'string' && r.id.trim() ? r.id.trim() : `rota-${index + 1}`,
        name: typeof r?.name === 'string' && r.name.trim() ? r.name.trim() : `${(fields.origins ?? []).join(', ')} ${fields.tripType === 'round_trip' ? '⇄' : '→'} ${(fields.destinations ?? []).join(', ')}`,
        enabled: r?.enabled !== false,
        ...fields
      };
    });
    const primary = routes.find(r => r.enabled) ?? routes[0];
    const { id: _id, name: _name, enabled: _enabled, ...primaryFields } = primary;
    const config = {
      ...primaryFields,
      timezone: input.timezone,
      intervalMinutes: input.intervalMinutes,
      maxDetailsPerCycle: input.maxDetailsPerCycle,
      economyEnabled: input.economyEnabled === true,
      requestBudget: input.requestBudget,
      flightProvider: input.flightProvider ?? 'serpapi',
      searchApiBudget: input.searchApiBudget ?? 0,
      maxAlertsPerCycle,
      minPriceDrop,
      quietHoursEnabled,
      quietHoursStart,
      quietHoursEnd,
      routes
    };
    validate(config);
    if (!allowAllPaused) {
      if (!routes.some(r => r.enabled)) throw Error('Mantenha pelo menos uma rota ativa.');
      if (!routes.some(r => r.enabled && dates({ ...r, timezone: config.timezone }).length > 0)) throw Error('O período da viagem já terminou em todas as rotas ativas.');
    }
    return config;
  }
  const fields = cleanRouteFields(input);
  const config = {
    ...fields,
    timezone: input.timezone,
    intervalMinutes: input.intervalMinutes,
    maxDetailsPerCycle: input.maxDetailsPerCycle,
    economyEnabled: input.economyEnabled === true,
    requestBudget: input.requestBudget,
    flightProvider: input.flightProvider ?? 'serpapi',
    searchApiBudget: input.searchApiBudget ?? 0,
    maxAlertsPerCycle,
    minPriceDrop,
    quietHoursEnabled,
    quietHoursStart,
    quietHoursEnd
  };
  validate(config);
  if (!dates(config).length) throw Error('O período da viagem já terminou.');
  return config;
}

export async function readEnvValues(base, env = process.env) {
  const values = {};
  try {
    const raw = await readFile(new URL('.env', base), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const rawValue = match[2].trim();
      const quoted = rawValue.match(/^(['"])(.*)\1(?:\s+#.*)?$/);
      values[match[1]] = quoted ? quoted[2].trim() : rawValue.replace(/(?:^|\s+)#.*$/, '').trim();
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && value.trim()) values[key] = value.trim();
  }
  return values;
}

export async function missingCredentials(base, env = process.env, config = {}) {
  const keys = [providerSettings(config).key, 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
  const values = await readEnvValues(base, env);
  return keys.filter(key => !values[key]);
}

export function localControl(base, customLaunch, customTelegram, { renameFile = rename } = {}) {
  const launch = customLaunch ?? ((config, args = ['--once']) => spawn(process.execPath, ['--env-file-if-exists=' + fileURLToPath(new URL('.env', base)), fileURLToPath(new URL('src/cli.js', base)), ...args], { cwd: fileURLToPath(base), windowsHide: true, stdio: args.includes('--once') ? 'ignore' : ['ignore', 'ignore', 'ignore', 'ipc'] }));
  const verifyEnv = async config => {
    if (customLaunch) return;
    const missing = await missingCredentials(base, process.env, config);
    if (missing.length) throw Error(`Configure ${missing.join(', ')} no arquivo .env antes de iniciar.`);
  };
  let job = null, userSearchJob = null, busy = false;
  let monitorProc = null, stoppingMonitor = false;
  let monitorInfo = { state: 'stopped', managed: false, pid: null, startedAt: null, stoppedAt: null, exitCode: null };
  const read = async () => JSON.parse(await readFile(new URL('config.json', base), 'utf8'));
  const userLimitsPath = new URL('data/user-search-limits.json', base);
  const readUserLimits = async () => {
    let limits;
    try { limits = JSON.parse(await readFile(userLimitsPath, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return {};
      if (error instanceof SyntaxError) throw new Error('Arquivo de limite de buscas inválido.', { cause: error });
      throw error;
    }
    if (!limits || typeof limits !== 'object' || Array.isArray(limits)) {
      throw new Error('Arquivo de limite de buscas inválido.');
    }
    for (const [chatId, timestamp] of Object.entries(limits)) {
      if (!/^-?\d{5,20}$/.test(chatId) || !Number.isSafeInteger(timestamp) || timestamp <= 0) {
        throw new Error('Arquivo de limite de buscas inválido.');
      }
    }
    return limits;
  };
  const writeUserLimits = async limits => {
    await mkdir(new URL('data/', base), { recursive: true });
    const tempPath = new URL('data/user-search-limits.tmp', base);
    const body = JSON.stringify(limits, null, 2);
    for (let attempt = 0; attempt < 6; attempt++) {
      await writeFile(tempPath, body);
      try { await rename(tempPath, userLimitsPath); return; }
      catch (error) {
        if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) { await sleep(25 * (attempt + 1)); continue; }
        throw error;
      }
    }
  };
  const restoreUserSearchLimit = async (chatId, attemptedAt, previousTimestamp) => {
    const latest = await readUserLimits();
    if (latest[chatId] !== attemptedAt) return;
    if (previousTimestamp) latest[chatId] = previousTimestamp;
    else delete latest[chatId];
    await writeUserLimits(latest);
  };
  const readUsage = async (config, overview = false) => {
    try { return JSON.parse(await readFile(new URL(providerSettings(config, { overview }).usage, base), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return { requests: 0 }; throw error; }
  };
  const assertAvailable = (config, usage) => {
    if (config.flightProvider === 'flightpowers' && !flightPowersBalance(usage).available) {
      throw Error('FlightPowers sem saldo operacional. Confira a cota na RapidAPI.');
    }
  };
  const readExternalLock = async () => {
    try {
      const lock = JSON.parse(await readFile(new URL('data/monitor.lock', base), 'utf8'));
      if (Number.isInteger(lock?.pid) && lock.pid > 0) {
        try { process.kill(lock.pid, 0); return { active: true, pid: lock.pid }; } catch {}
      }
    } catch {}
    return { active: false, pid: null };
  };
  const monitorSnapshot = async () => {
    const managed = Boolean(monitorProc);
    const externalLock = managed ? { active: false, pid: null } : await readExternalLock();
    const external = externalLock.active;
    return {
      ...monitorInfo,
      state: managed ? (stoppingMonitor ? 'stopping' : 'running') : external ? 'external' : monitorInfo.state,
      managed, active: managed || external, external,
      pid: managed ? (monitorProc.pid ?? null) : (external ? externalLock.pid : null)
    };
  };
  const monitorStatePath = new URL('data/monitor-state.json', base);
  const readMonitorAutoStart = async () => {
    try { return Boolean(JSON.parse(await readFile(monitorStatePath, 'utf8')).autoStart); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };
  const saveMonitorAutoStart = async autoStart => {
    await mkdir(new URL('data/', base), { recursive: true });
    const tempPath = new URL('data/monitor-state.tmp', base);
    const body = JSON.stringify({ autoStart: Boolean(autoStart), updatedAt: new Date().toISOString() }, null, 2);
    for (let attempt = 0; attempt < 6; attempt++) {
      await writeFile(tempPath, body);
      try { await rename(tempPath, monitorStatePath); return; }
      catch (error) {
        if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) {
          await sleep(25 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
  };
  const writeConfigAtomic = async config => {
    const payload = JSON.stringify(config, null, 2) + '\n';
    const tempPath = new URL('data/config.tmp', base);
    const configPath = new URL('config.json', base);
    for (let attempt = 0; attempt < 6; attempt++) {
      await writeFile(tempPath, payload);
      try {
        await rename(tempPath, configPath);
        return;
      } catch (error) {
        if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) {
          await sleep(25 * (attempt + 1));
          continue;
        }
        if (error.code === 'EXDEV' || error.code === 'EBUSY' || error.code === 'EPERM' || error.code === 'EROFS') {
          await writeFile(configPath, payload);
          await unlink(tempPath).catch(() => {});
          return;
        }
        throw error;
      }
    }
  };
  const routeSearchSignature = r => JSON.stringify({
    enabled: r?.enabled !== false,
    origins: [...(Array.isArray(r?.origins) && r.origins.length ? r.origins : (r?.origin ? [r.origin] : []))].sort(),
    destinations: [...(Array.isArray(r?.destinations) ? r.destinations : [])].sort(),
    tripType: r?.tripType ?? 'one_way',
    flexDays: Number.isInteger(r?.flexDays) ? r.flexDays : 0,
    travelClass: Number.isInteger(r?.travelClass) ? r.travelClass : 1,
    roundTripDays: r?.roundTripDays ?? null,
    startDate: r?.startDate ?? '',
    endDate: r?.endDate ?? '',
    adults: r?.adults ?? 1
  });
  return {
    async get() {
      const config = await read();
      const usage = await readUsage(config);
      const routes = resolveRoutes(config);
      const active = routes.filter(r => {
        if (!r.enabled) return false;
        try { return dates(r).length > 0; } catch { return false; }
      });
      const calendarCalls = active.reduce((sum, r) => sum + r.origins.length * r.destinations.length, 0);
      const details = config.maxDetailsPerCycle ?? 3;
      const allSingleDay = active.length > 0 && active.every(r => {
        try { return dates(r).length === 1; } catch { return false; }
      });
      const direct = allSingleDay && calendarCalls <= details;
      const confirmations = direct ? calendarCalls : details;
      const roundTripPairs = active.filter(r => r.tripType === 'round_trip')
        .reduce((sum, r) => sum + r.origins.length * r.destinations.length, 0);
      const returns = roundTripPairs ? 3 * (direct ? roundTripPairs : confirmations) : 0;
      // Estimativa antes de repetições por resposta vazia, como no painel.
      const maxCalls = config.flightProvider === 'flightpowers' ? Math.min(calendarCalls, details) : !calendarCalls ? 0 : (direct ? 0 : calendarCalls) + confirmations + returns;
      let selectedProvider;
      if (config.flightProvider === 'auto') {
        try { selectedProvider = JSON.parse(await readFile(new URL('data/runtime.json', base), 'utf8')).selectedProvider; }
        catch { /* Ainda não há ciclo registrado. */ }
      }
      const quotas = await quotaOverview(config, await readEnvValues(base), candidate =>
        candidate.flightProvider === providerSettings(config).id ? usage : readUsage(candidate, true));
      let consumption = null;
      try {
        consumption = consumptionReport(await readConsumption(base), quotas, routes, config.timezone);
        if (!config.economyEnabled) for (const provider of consumption.providers) provider.intervalFactor = 1;
      } catch { /* Um histórico inválido não deve impedir a administração do monitor. */ }
      return {
        config, routes, job, selectedProvider, quotas, consumption,
        monitor: await monitorSnapshot(),
        usage: { requests: usage.requests ?? 0, budget: providerSettings(config).budget },
        maxCalls
      };
    },
    async save(input) {
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor antes de alterar a configuração.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(input);
        const admin = String((await readEnvValues(base)).TELEGRAM_CHAT_ID ?? '').trim();
        const owners = new Set();
        for (const route of resolveRoutes(config)) {
          const id = String(route.telegramChatId ?? '').trim();
          if (!id || id === admin) continue;
          if (owners.has(id)) throw Error('Cada usuário comum pode acompanhar apenas 1 viagem.');
          owners.add(id);
        }
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        await writeConfigAtomic(config);
        return { config };
      } finally { if (release) await release(); busy = false; }
    },
    async saveUserRoutes(chatId, userRoutes, { includeDefault = false, adminChatId = '', maxPerUser = includeDefault ? MAX_ROUTES_PER_ADMIN : MAX_ROUTES_PER_USER, idempotencyKey = null } = {}) {
      const cleanChatId = String(chatId ?? '').trim();
      if (!/^-?\d{5,20}$/.test(cleanChatId)) throw Error('Sessão do Telegram inválida.');
      const idempotentId = idempotencyKey === null ? '' : idempotentUserRouteId(cleanChatId, idempotencyKey);
      if (idempotencyKey !== null && !idempotentId) throw Error('Chave de ativação inválida.');
      if (!Array.isArray(userRoutes)) throw Error('Lista de viagens inválida.');
      if (userRoutes.length > maxPerUser) {
        throw Error(maxPerUser === 1
          ? 'Cada usuário pode acompanhar 1 viagem por vez. Edite sua viagem atual ou fale com o administrador.'
          : `Você pode acompanhar até ${maxPerUser} viagens simultaneamente.`);
      }
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running') throw Error('Há uma operação em andamento. Aguarde alguns segundos e tente novamente.');
      busy = true;
      let release;
      try {
        await mkdir(new URL('data/', base), { recursive: true });
        if (!monitorProc) release = await acquireLock(new URL('data/monitor.lock', base));
        const current = await read();
        const existingRoutes = resolveRoutes(current);
        const prevUserRoutes = existingRoutes.filter(r => belongsToChat(r, cleanChatId, includeDefault));
        const prevById = new Map(prevUserRoutes.map(r => [r.id, r]));
        const prevSigById = new Map(prevUserRoutes.map(r => [r.id, routeSearchSignature(r)]));
        const ownedIds = new Set(prevUserRoutes.map(r => r.id));
        const otherRoutes = existingRoutes.filter(r => !belongsToChat(r, cleanChatId, includeDefault));
        if (!userRoutes.length && !otherRoutes.length) throw Error('Mantenha pelo menos uma viagem configurada.');
        if (otherRoutes.length + userRoutes.length > MAX_TOTAL_ROUTES) throw Error('Limite de 10 viagens do radar atingido. Fale com o administrador.');
        if (userRoutes.length && !prevUserRoutes.length) {
          const cleanAdmin = String(adminChatId ?? '').trim();
          const ownerKey = r => {
            const owner = String(r?.telegramChatId ?? '').trim();
            if (!owner || (cleanAdmin && owner === cleanAdmin)) return '__admin__';
            return owner;
          };
          const activeOwners = new Set(otherRoutes.map(ownerKey));
          const selfKey = includeDefault || (cleanAdmin && cleanChatId === cleanAdmin) ? '__admin__' : cleanChatId;
          if (!activeOwners.has(selfKey) && activeOwners.size >= MAX_USERS) {
            throw Error(`Limite de ${MAX_USERS} usuários simultâneos atingido. Fale com o administrador.`);
          }
        }
        const usedIds = new Set(otherRoutes.map(r => r.id.toLowerCase()));
        if (idempotentId && usedIds.has(idempotentId.toLowerCase())) throw Error('Identificador de ativação já está em uso.');
        const suffix = cleanChatId.replace(/^-/, '').slice(-4) || 'usr';
        const sanitizedUserRoutes = userRoutes.map(r => {
          const requestedId = typeof r?.id === 'string' ? r.id.trim() : '';
          let id = requestedId && (ownedIds.has(requestedId) || requestedId === idempotentId) && !usedIds.has(requestedId.toLowerCase()) ? requestedId : '';
          if (!id) {
            for (let n = 0; n < 20; n++) {
              const candidate = `u-${suffix}-${randomBytes(3).toString('hex')}`;
              if (!usedIds.has(candidate.toLowerCase())) { id = candidate; break; }
            }
            if (!id) id = `u-${suffix}-${Date.now()}`;
          }
          usedIds.add(id.toLowerCase());
          const prevRoute = prevById.get(id);
          const preserveDefaultNull = includeDefault && prevRoute && !prevRoute.telegramChatId;
          return { ...(r ?? {}), id, telegramChatId: preserveDefaultNull ? null : cleanChatId };
        });
        const merged = cleanConfig({ ...current, routes: [...otherRoutes, ...sanitizedUserRoutes] }, { allowAllPaused: true });
        await writeConfigAtomic(merged);
        const savedRoutes = merged.routes.filter(r => belongsToChat(r, cleanChatId, includeDefault));
        const searchChanged = savedRoutes.some(r => r.enabled !== false && prevSigById.get(r.id) !== routeSearchSignature(r));
        return { routes: savedRoutes, searchChanged };
      } finally { if (release) await release(); busy = false; }
    },
    async validateDraftRoute(routeInput) {
      const current = await read();
      const candidate = { ...(routeInput ?? {}), id: 'draft-1', enabled: true, telegramChatId: null };
      const cleaned = cleanConfig({ ...current, routes: [candidate] });
      const { id: _id, telegramChatId: _tg, ...sanitized } = cleaned.routes[0];
      return sanitized;
    },
    async addUserRoute(chatId, routeInput, { includeDefault = false, adminChatId = '', maxPerUser = includeDefault ? MAX_ROUTES_PER_ADMIN : MAX_ROUTES_PER_USER, idempotencyKey = null } = {}) {
      const cleanChatId = String(chatId ?? '').trim();
      const idempotentId = idempotencyKey === null ? '' : idempotentUserRouteId(cleanChatId, idempotencyKey);
      if (idempotencyKey !== null && !idempotentId) throw Error('Chave de ativação inválida.');
      const current = await read();
      const existing = resolveRoutes(current);
      const owned = existing.filter(r => belongsToChat(r, cleanChatId, includeDefault));
      if (idempotentId) {
        const alreadyAdded = owned.find(route => route.id === idempotentId);
        if (alreadyAdded) return alreadyAdded;
      }
      if (owned.length >= maxPerUser) {
        throw Error(maxPerUser === 1
          ? 'Você já tem 1 viagem monitorada. Edite sua viagem atual no painel para alterá-la.'
          : `Você já tem ${maxPerUser} viagens monitoradas. Edite ou remova uma no painel para adicionar outra.`);
      }
      const nextRoute = { ...(routeInput ?? {}), id: idempotentId, enabled: true, telegramChatId: cleanChatId };
      const result = await this.saveUserRoutes(cleanChatId, [...owned, nextRoute], { includeDefault, adminChatId, maxPerUser, idempotencyKey });
      return result.routes.at(-1) ?? null;
    },
    async search() {
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor contínuo antes de executar uma busca manual.' : 'Já existe uma busca ou configuração em andamento.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(await read());
        await verifyEnv(config);
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        const usage = await readUsage(config);
        assertAvailable(config, usage);
        if (config.flightProvider !== 'flightpowers' && (!config.economyEnabled || providerSettings(config).id !== 'serpapi') && usage.requests >= (providerSettings(config).budget)) throw Error('Orçamento local esgotado. Confira sua cota antes de ajustar o limite.');
        await release(); release = null;
        const child = launch(config, ['--once']);
        job = { state: 'running', startedAt: new Date().toISOString(), exitCode: null };
        child.once('error', () => { job = { ...job, state: 'error', finishedAt: new Date().toISOString(), exitCode: null }; });
        child.once('exit', code => { job = { ...job, state: code === 0 ? 'success' : 'error', finishedAt: new Date().toISOString(), exitCode: code }; });
        return { job };
      } finally { if (release) await release(); busy = false; }
    },
    async supervision() {
      return { ...await monitorSnapshot(), wanted:await readMonitorAutoStart(),
        busy:busy || job?.state === 'running' || userSearchJob?.state === 'running' };
    },
    async recoverMonitor(pid, cancelled) {
      if (cancelled() || !await readMonitorAutoStart() || (monitorProc?.pid ?? null) !== pid) return;
      if (monitorProc) {
        await this.stopMonitor({persistStop:false});
        if (!monitorProc) monitorInfo = {...monitorInfo,state:'error',exitCode:null};
      }
      if (!cancelled() && !monitorProc && await readMonitorAutoStart()) {
        await this.startMonitor({resume:true,cancelled});
      }
    },
    async startMonitor({ resume = false, cancelled } = {}) {
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running' || monitorProc) throw Error(monitorProc ? 'O monitor já está em execução pelo painel.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(await read());
        await verifyEnv(config);
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        const usage = await readUsage(config);
        assertAvailable(config, usage);
        if (config.flightProvider === 'searchapi') throw Error('SearchApi é uma reserva sem renovação. Selecione Automático para monitoramento contínuo.');
        if (config.flightProvider !== 'flightpowers' && !config.economyEnabled && usage.requests >= providerSettings(config).budget) throw Error('Orçamento local esgotado. Confira sua cota antes de iniciar o monitor.');
        await release(); release = null;
        if (cancelled && (!await readMonitorAutoStart() || cancelled())) return;
        const child = launch(config, resume ? ['--resume'] : []);
        monitorProc = child;
        stoppingMonitor = false;
        monitorInfo = { state: 'running', managed: true, pid: child.pid ?? null, startedAt: new Date().toISOString(), stoppedAt: null, exitCode: null };
        child.on('message', msg => {
          if (monitorProc !== child || msg?.type !== 'heartbeat') return;
          monitorInfo = { ...monitorInfo, heartbeat:Date.now(), phase:msg.phase,
            nextRunAt:msg.nextRunAt, progress:msg.progress };
        });
        child.once('error', () => {
          if (monitorProc !== child) return;
          monitorProc = null;
          stoppingMonitor = false;
          monitorInfo = { ...monitorInfo, state: 'error', managed: false, pid: null, stoppedAt: new Date().toISOString(), exitCode: null };
        });
        child.once('exit', code => {
          const wasStopping = stoppingMonitor;
          if (monitorProc !== child) return;
          monitorProc = null;
          stoppingMonitor = false;
          monitorInfo = { ...monitorInfo, state: wasStopping || code === 0 ? 'stopped' : 'error', managed: false, pid: null, stoppedAt: new Date().toISOString(), exitCode: code };
        });
        if (!cancelled) await saveMonitorAutoStart(true);
        return { monitor: await monitorSnapshot() };
      } finally { if (release) await release(); busy = false; }
    },
    async stopMonitor({ persistStop = true } = {}) {
      if (persistStop) await saveMonitorAutoStart(false);
      if (!monitorProc) {
        const external = await readExternalLock();
        if (external.active) throw Error(`O monitor foi iniciado fora do painel (PID ${external.pid}). Encerre-o no terminal com Ctrl+C.`);
        throw Error('Nenhum monitor ativo iniciado pelo painel.');
      }
      if (stoppingMonitor) return { monitor: await monitorSnapshot() };
      stoppingMonitor = true;
      const child = monitorProc;
      await new Promise(resolve => {
        let settled = false;
        const done = () => { if (!settled) { settled = true; clearTimeout(fallback); clearTimeout(hardFallback); resolve(); } };
        child.once('exit', done);
        child.once('error', done);
        const hardFallback = setTimeout(() => done(), 7500);
        hardFallback.unref?.();
        const fallback = setTimeout(() => { try { child.kill?.('SIGKILL'); } catch {} }, 5000);
        fallback.unref?.();
        if (typeof child.send === 'function' && child.connected) {
          try { child.send('stop'); } catch { try { child.kill?.('SIGTERM'); } catch {} }
        } else {
          try { child.kill?.('SIGTERM'); } catch {}
        }
      });
      return { monitor: await monitorSnapshot() };
    },
    async resumeMonitorIfWanted() {
      if (!await readMonitorAutoStart()) return false;
      if (monitorProc) return true;
      await this.startMonitor({ resume: true });
      return true;
    },
    async resetUsage() {
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor antes de zerar o contador local.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const config = await read();
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        if (config.flightProvider === 'auto') throw Error('O modo automático usa contadores separados. Confira as cotas antes de selecionar um provedor manualmente.');
        if (config.flightProvider === 'flightpowers') throw Error('Confira a renovação na RapidAPI antes de redefinir a cota da FlightPowers.');
        if (config.flightProvider === 'searchapi') throw Error('A SearchApi usa créditos sem renovação. O contador é cumulativo.');
        const next = { requests: 0, resetAt: new Date().toISOString() };
        const tempPath = new URL('data/usage.tmp', base);
        const usagePath = new URL(providerSettings(config).usage, base);
        const body = JSON.stringify(next, null, 2);
        for (let attempt = 0; attempt < 6; attempt++) {
          await writeFile(tempPath, body);
          try { await rename(tempPath, usagePath); break; }
          catch (error) {
            if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) {
              await sleep(25 * (attempt + 1));
              continue;
            }
            throw error;
          }
        }
        return { usage: { requests: 0, budget: providerSettings(config).budget } };
      } finally { if (release) await release(); busy = false; }
    },
    async getUserSearchStatus(chatId, { isAdmin = false, cooldownMs = isAdmin ? 60 * 1000 : 12 * 3600 * 1000 } = {}) {
      const cleanChatId = String(chatId ?? '').trim();
      const limits = await readUserLimits();
      const last = Number(limits[cleanChatId]) || 0;
      const nextAvailableAt = last && Date.now() - last < cooldownMs ? new Date(last + cooldownMs).toISOString() : null;
      const running = Boolean(userSearchJob?.state === 'running' && userSearchJob.chatId === cleanChatId);
      const lastResult = userSearchJob?.chatId === cleanChatId ? userSearchJob.state : null;
      return { running, nextAvailableAt, lastResult };
    },
    async searchUserRoutes(chatId, { includeDefault = false, isAdmin = false, cooldownMs = isAdmin ? 60 * 1000 : 12 * 3600 * 1000 } = {}) {
      const cleanChatId = String(chatId ?? '').trim();
      if (!/^-?\d{5,20}$/.test(cleanChatId)) throw Error('Sessão do Telegram inválida.');
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running') {
        throw Error('Há uma consulta em andamento no momento. Aguarde alguns instantes e tente novamente.');
      }
      busy = true;
      let release;
      try {
        if (!monitorProc) {
          await mkdir(new URL('data/', base), { recursive: true });
          release = await acquireLock(new URL('data/monitor.lock', base));
        }
        const limits = await readUserLimits();
        const lastRun = Number(limits[cleanChatId]) || 0;
        const elapsed = Date.now() - lastRun;
        if (lastRun > 0 && elapsed < cooldownMs) {
          const remainingMin = Math.max(1, Math.ceil((cooldownMs - elapsed) / 60000));
          const h = Math.floor(remainingMin / 60);
          const m = remainingMin % 60;
          const err = new Error(`Busca rápida já utilizada recentemente. Disponível novamente em ${h > 0 ? `${h}h${m ? ` ${m}min` : ''}` : `${m}min`}.`);
          err.status = 429;
          throw err;
        }
        const config = cleanConfig(await read());
        await verifyEnv(config);
        const routes = resolveRoutes(config);
        const ownedActive = routes.filter(r => belongsToChat(r, cleanChatId, includeDefault) && r.enabled && dates(r).length > 0);
        if (!ownedActive.length) throw Error('Configure e salve pelo menos uma viagem ativa com datas futuras antes de buscar.');
        const usage = await readUsage(config);
        assertAvailable(config, usage);
        if (config.flightProvider === 'searchapi') throw Error('Busca rápida indisponível para a reserva SearchApi.');
        const budget = providerSettings(config).budget;
        const todayUtc = new Date().toISOString().slice(0, 10);
        const needsSync = config.flightProvider === 'auto' || config.flightProvider === 'serpapi' && config.economyEnabled && (!usage.account || !usage.account.renewal ||
          usage.account.renewal <= todayUtc || usage.syncFailed || usage.requests > usage.account.used);
        if ((usage.requests ?? 0) >= requestLimit(budget, true) && !needsSync) {
          throw Error('Cota compartilhada próxima do limite; sua viagem será consultada no próximo ciclo automático.');
        }
        let args = ['--once', `--route-chat=${cleanChatId}`, ...(includeDefault ? ['--include-default'] : [])];
        if (monitorProc) {
          let runtime = null;
          try { runtime = JSON.parse(await readFile(new URL('data/runtime.json', base), 'utf8')); } catch {}
          if (runtime?.phase === 'running') throw Error('O monitor automático está consultando agora. Aguarde 1 minuto e atualize as ofertas.');
          args.push('--no-lock');
        }
        const attemptedAt = Date.now();
        limits[cleanChatId] = attemptedAt;
        await writeUserLimits(limits);
        if (release) { await release(); release = null; }
        let child;
        try {
          child = launch(config, args);
        } catch (error) {
          try { await restoreUserSearchLimit(cleanChatId, attemptedAt, lastRun); }
          catch (rollbackError) {
            console.error('Falha ao liberar o limite após erro ao iniciar a busca:', rollbackError.message);
            throw new Error(`Falha ao iniciar a busca: ${error.message}. Também não foi possível liberar o limite: ${rollbackError.message}`, { cause: error });
          }
          throw error;
        }
        userSearchJob = { state: 'running', chatId: cleanChatId, startedAt: new Date().toISOString(), finishedAt: null, exitCode: null };
        let finalized = false;
        child.once('error', error => {
          if (finalized) return;
          finalized = true;
          void (async () => {
            try { await restoreUserSearchLimit(cleanChatId, attemptedAt, lastRun); }
            catch (rollbackError) { console.error('Falha ao liberar o limite após erro ao iniciar a busca:', rollbackError.message); }
            console.error('Falha ao iniciar a busca do usuário:', error.message);
            userSearchJob = { ...userSearchJob, state: 'error', finishedAt: new Date().toISOString(), exitCode: null };
          })();
        });
        child.once('exit', code => {
          if (finalized) return;
          finalized = true;
          void (async () => {
          if (code === 2) {
            // Sem saldo para uma busca útil: não gastar o intervalo pessoal de 12 horas.
            try { await restoreUserSearchLimit(cleanChatId, attemptedAt, lastRun); }
            catch (error) { console.error('Falha ao liberar busca sem saldo:', error.message); }
          }
          userSearchJob = { ...userSearchJob, state: code === 0 ? 'success' : code === 2 ? 'quota' : 'error',
            finishedAt: new Date().toISOString(), exitCode: code };
          })();
        });
        return { job: userSearchJob, nextAvailableAt: new Date(limits[cleanChatId] + cooldownMs).toISOString() };
      } finally { if (release) await release(); busy = false; }
    },
    async pruneExpiredRoutes() {
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor antes de limpar viagens expiradas.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const current = await read();
        const existing = resolveRoutes(current);
        const active = existing.filter(r => dates(r).length > 0);
        const removed = existing.length - active.length;
        if (removed === 0) return { removed: 0, remaining: existing.length, config: current };
        if (!active.length) throw Error('Todas as viagens estão expiradas. Atualize as datas de pelo menos uma viagem antes de limpar.');
        const merged = cleanConfig({ ...current, routes: active });
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        await writeConfigAtomic(merged);
        return { removed, remaining: merged.routes.length, config: merged };
      } finally { if (release) await release(); busy = false; }
    },
    async exportBackup() {
      const config = await read();
      const usageByProvider = {};
      for (const id of backupProviderIds) {
        const usage = await readUsage({ ...config, flightProvider: id }, true);
        if (!isUsageSnapshot(usage)) throw Error(`Contador de uso inválido para ${id}.`);
        usageByProvider[id] = usage;
      }
      const historyLines = await readHistoryRecords(base);
      const userPrefs = await readAllUserPrefs(base);
      return {
        exportedAt: new Date().toISOString(),
        version: 2,
        config,
        usage: usageByProvider[providerSettings(config, { overview: true }).id],
        usageByProvider,
        history: historyLines,
        ...(Object.keys(userPrefs).length ? { userPrefs } : {})
      };
    },
    async restoreBackup(payload) {
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor antes de restaurar um backup.' : 'Há uma operação em andamento. Aguarde o término.');
      if (!payload || typeof payload !== 'object' || !payload.config) throw Error('Arquivo de backup inválido: campo "config" ausente.');
      busy = true;
      let release;
      try {
        const version = payload.version ?? 1;
        if (version !== 1 && version !== 2) throw Error('Versão de backup não suportada.');
        const validatedConfig = cleanConfig(payload.config);
        const usageByProvider = {};
        if (version === 1) {
          if (payload.usage !== undefined) {
            if (!isUsageSnapshot(payload.usage)) throw Error('Contador de uso inválido no backup.');
            usageByProvider[providerSettings(validatedConfig, { overview: true }).id] = payload.usage;
          }
        } else {
          if (!payload.usageByProvider || typeof payload.usageByProvider !== 'object' || Array.isArray(payload.usageByProvider) ||
              backupProviderIds.some(id => !Object.hasOwn(payload.usageByProvider, id)) ||
              Object.keys(payload.usageByProvider).some(id => !backupProviderIds.includes(id))) {
            throw Error('Contadores por provedor ausentes ou inválidos no backup.');
          }
          for (const id of backupProviderIds) {
            if (!isUsageSnapshot(payload.usageByProvider[id])) throw Error(`Contador de uso inválido para ${id}.`);
            usageByProvider[id] = payload.usageByProvider[id];
          }
        }
        if (payload.history !== undefined && !Array.isArray(payload.history)) throw Error('Histórico inválido no backup.');
        const validatedUserPrefs = payload.userPrefs !== undefined ? sanitizeUserPrefsStore(payload.userPrefs) : null;
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        let restoredHistory = 0;
        const writes = [{
          target: new URL('config.json', base),
          contents: Buffer.from(JSON.stringify(validatedConfig, null, 2) + '\n')
        }];
        if (Array.isArray(payload.history)) {
          const history = prepareHistoryRestore(payload.history);
          restoredHistory = history.records.length;
          writes.push({ target: new URL('data/history.jsonl', base), contents: Buffer.from(history.contents) });
        }
        if (validatedUserPrefs !== null) {
          writes.push({
            target: new URL(USER_PREFS_FILE, base),
            contents: Buffer.from(JSON.stringify(validatedUserPrefs, null, 2) + '\n')
          });
        }
        for (const [id, usage] of Object.entries(usageByProvider)) {
          const target = new URL(providerSettings({ ...validatedConfig, flightProvider: id }, { overview: true }).usage, base);
          writes.push({ target, contents: Buffer.from(JSON.stringify(usage, null, 2)) });
        }
        await restoreFilesAtomically(writes, renameFile);
        return {
          ok: true,
          routes: validatedConfig.routes?.length ?? 1,
          restoredHistory,
          restoredUsageProviders: Object.keys(usageByProvider),
          preservedUsageProviders: backupProviderIds.filter(id => !Object.hasOwn(usageByProvider, id))
        };
      } finally { if (release) await release(); busy = false; }
    },
    async clearHistory() {
      if (busy || job?.state === 'running' || userSearchJob?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor antes de limpar o histórico.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        for (const file of ['data/history.jsonl', 'data/calendar.jsonl']) {
          try { await unlink(new URL(file, base)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        return { cleared: true };
      } finally { if (release) await release(); busy = false; }
    },
    async testTelegram(input = {}) {
      if (busy) throw Error('Há uma operação em andamento. Aguarde o término.');
      const rawChatId = input?.chatId === undefined || input?.chatId === null ? '' : String(input.chatId).trim();
      if (rawChatId && !/^-?\d{5,20}$/.test(rawChatId)) throw Error('Chat ID do Telegram inválido; informe apenas números (ex.: 123456789).');
      busy = true;
      try {
        const text = '✅ Teste do Radar de Passagens: sua integração com o Telegram está funcionando. Nenhuma consulta de voos foi consumida.';
        if (customTelegram) {
          await customTelegram(text, rawChatId || null);
        } else {
          const envValues = await readEnvValues(base);
          const available = channels(envValues);
          if (!available.telegram) throw Error('Configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID no arquivo .env antes de testar o Telegram.');
          await available.telegram(text, rawChatId || null);
        }
        return { ok: true, sentAt: new Date().toISOString() };
      } finally { busy = false; }
    },
    dispose() {
      if (!monitorProc) return;
      stoppingMonitor = true;
      const child = monitorProc;
      if (typeof child.send === 'function' && child.connected) {
        try { child.send('stop'); return; } catch {}
      }
      try { child.kill?.('SIGTERM'); } catch {}
    }
  };
}
