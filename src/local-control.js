import { readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validate, dates } from './core.js';
import { acquireLock } from './lock.js';
import { expandDestinations } from '../web/airport-groups.js';

export function cleanConfig(input) {
  let airlines = [];
  if (input.airlines !== undefined && input.airlines !== null) {
    if (!Array.isArray(input.airlines) || input.airlines.some(a => typeof a !== 'string')) airlines = input.airlines;
    else {
      const seen = new Set();
      for (const raw of input.airlines) {
        const name = raw.trim();
        const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (!name || !seen.has(key)) { seen.add(key); airlines.push(name); }
      }
    }
  }
  const tripType = input.tripType === undefined || input.tripType === '' ? 'one_way' : input.tripType;
  const roundTripDays = tripType === 'round_trip'
    ? (input.roundTripDays === undefined || input.roundTripDays === '' ? null : input.roundTripDays)
    : null;
  const config = {
    origin: input.origin, destinations: input.destinations,
    tripType, roundTripDays,
    startDate: input.startDate, endDate: input.endDate,
    timezone: input.timezone, adults: input.adults === undefined ? 1 : input.adults, maxPrice: input.maxPrice,
    maxStops: input.maxStops === undefined || input.maxStops === '' ? null : input.maxStops,
    departureTimeStart: input.departureTimeStart === undefined || input.departureTimeStart === '' ? null : input.departureTimeStart,
    departureTimeEnd: input.departureTimeEnd === undefined || input.departureTimeEnd === '' ? null : input.departureTimeEnd,
    airlines,
    intervalMinutes: input.intervalMinutes, maxDetailsPerCycle: input.maxDetailsPerCycle, requestBudget: input.requestBudget
  };
  validate(config);
  if (input.destinationSelection !== undefined) {
    if (!Array.isArray(input.destinationSelection) || input.destinationSelection.some(c=>typeof c!=='string'||!/^[A-Z]{3}$/.test(c)) || JSON.stringify([...expandDestinations(input.destinationSelection)].sort()) !== JSON.stringify([...config.destinations].sort())) throw Error('Seleção de destinos inconsistente. Selecione os aeroportos novamente.');
    config.destinationSelection = [...input.destinationSelection];
  }
  if (config.destinations.length > 10 || new Set(config.destinations).size !== config.destinations.length || config.destinations.includes(config.origin)) throw Error('Use até 10 destinos distintos e diferentes da origem.');
  if (!dates(config).length) throw Error('O período da viagem já terminou.');
  return config;
}

export function localControl(base, launch = (config, args = ['--once']) => spawn(process.execPath, ['--env-file-if-exists=' + fileURLToPath(new URL('.env', base)), fileURLToPath(new URL('src/cli.js', base)), ...args], { cwd: fileURLToPath(base), windowsHide: true, stdio: args.includes('--once') ? 'ignore' : ['ignore', 'ignore', 'ignore', 'ipc'] })) {
  let job = null, busy = false;
  let monitorProc = null, stoppingMonitor = false;
  let monitorInfo = { state: 'stopped', managed: false, pid: null, startedAt: null, stoppedAt: null, exitCode: null };
  const read = async () => JSON.parse(await readFile(new URL('config.json', base), 'utf8'));
  const readUsage = async () => {
    try { return JSON.parse(await readFile(new URL('data/usage.json', base), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return { requests: 0 }; throw error; }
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
  return {
    async get() {
      const config = await read();
      const usage = await readUsage();
      return {
        config, job,
        monitor: await monitorSnapshot(),
        usage: { requests: usage.requests ?? 0, budget: config.requestBudget ?? 240 },
        maxCalls: config.destinations.length + (config.maxDetailsPerCycle ?? 3)
      };
    },
    async save(input) {
      if (busy || job?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor antes de alterar a configuração.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(input);
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        const payload = JSON.stringify(config, null, 2) + '\n';
        const tempPath = new URL('data/config.tmp', base);
        const configPath = new URL('config.json', base);
        await writeFile(tempPath, payload);
        try {
          await rename(tempPath, configPath);
        } catch (error) {
          if (error.code === 'EXDEV' || error.code === 'EBUSY' || error.code === 'EROFS') {
            await writeFile(configPath, payload);
            await unlink(tempPath).catch(() => {});
          } else {
            throw error;
          }
        }
        return { config };
      } finally { if (release) await release(); busy = false; }
    },
    async search() {
      if (busy || job?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor contínuo antes de executar uma busca manual.' : 'Já existe uma busca ou configuração em andamento.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(await read());
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        const usage = await readUsage();
        if (usage.requests >= (config.requestBudget ?? 240)) throw Error('Orçamento local esgotado. Confira sua cota antes de ajustar o limite.');
        await release(); release = null;
        const child = launch(config, ['--once']);
        job = { state: 'running', startedAt: new Date().toISOString(), exitCode: null };
        child.once('error', () => { job = { ...job, state: 'error', finishedAt: new Date().toISOString(), exitCode: null }; });
        child.once('exit', code => { job = { ...job, state: code === 0 ? 'success' : 'error', finishedAt: new Date().toISOString(), exitCode: code }; });
        return { job };
      } finally { if (release) await release(); busy = false; }
    },
    async startMonitor() {
      if (busy || job?.state === 'running' || monitorProc) throw Error(monitorProc ? 'O monitor já está em execução pelo painel.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(await read());
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        const usage = await readUsage();
        if (usage.requests >= (config.requestBudget ?? 240)) throw Error('Orçamento local esgotado. Confira sua cota antes de iniciar o monitor.');
        await release(); release = null;
        const child = launch(config, []);
        monitorProc = child;
        stoppingMonitor = false;
        monitorInfo = { state: 'running', managed: true, pid: child.pid ?? null, startedAt: new Date().toISOString(), stoppedAt: null, exitCode: null };
        child.once('error', () => {
          if (monitorProc === child) monitorProc = null;
          stoppingMonitor = false;
          monitorInfo = { ...monitorInfo, state: 'error', managed: false, pid: null, stoppedAt: new Date().toISOString(), exitCode: null };
        });
        child.once('exit', code => {
          const wasStopping = stoppingMonitor;
          if (monitorProc === child) monitorProc = null;
          stoppingMonitor = false;
          monitorInfo = { ...monitorInfo, state: wasStopping || code === 0 ? 'stopped' : 'error', managed: false, pid: null, stoppedAt: new Date().toISOString(), exitCode: code };
        });
        return { monitor: await monitorSnapshot() };
      } finally { if (release) await release(); busy = false; }
    },
    async stopMonitor() {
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
        const done = () => { if (!settled) { settled = true; clearTimeout(fallback); resolve(); } };
        child.once('exit', done);
        child.once('error', done);
        const fallback = setTimeout(() => { try { child.kill?.(); } catch {} done(); }, 5000);
        fallback.unref?.();
        if (typeof child.send === 'function' && child.connected) {
          try { child.send('stop'); } catch { try { child.kill?.('SIGTERM'); } catch {} }
        } else {
          try { child.kill?.('SIGTERM'); } catch {}
        }
      });
      return { monitor: await monitorSnapshot() };
    },
    async resetUsage() {
      if (busy || job?.state === 'running' || monitorProc) throw Error(monitorProc ? 'Pare o monitor antes de zerar o contador local.' : 'Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const config = await read();
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        const next = { requests: 0, resetAt: new Date().toISOString() };
        await writeFile(new URL('data/usage.tmp', base), JSON.stringify(next, null, 2));
        await rename(new URL('data/usage.tmp', base), new URL('data/usage.json', base));
        return { usage: { requests: 0, budget: config.requestBudget ?? 240 } };
      } finally { if (release) await release(); busy = false; }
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
