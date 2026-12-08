import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validate, dates } from './core.js';
import { acquireLock } from './lock.js';
import { expandDestinations } from '../web/airport-groups.js';

export function cleanConfig(input) {
  const config = { origin: input.origin, destinations: input.destinations, startDate: input.startDate, endDate: input.endDate, timezone: input.timezone, adults: 1, maxPrice: input.maxPrice, intervalMinutes: input.intervalMinutes, maxDetailsPerCycle: input.maxDetailsPerCycle, requestBudget: input.requestBudget };
  validate(config);
  if (input.destinationSelection !== undefined) {
    if (!Array.isArray(input.destinationSelection) || input.destinationSelection.some(c=>typeof c!=='string'||!/^[A-Z]{3}$/.test(c)) || JSON.stringify([...expandDestinations(input.destinationSelection)].sort()) !== JSON.stringify([...config.destinations].sort())) throw Error('Seleção de destinos inconsistente. Selecione os aeroportos novamente.');
    config.destinationSelection = [...input.destinationSelection];
  }
  if (config.destinations.length > 10 || new Set(config.destinations).size !== config.destinations.length || config.destinations.includes(config.origin)) throw Error('Use até 10 destinos distintos e diferentes da origem.');
  if (!dates(config).length) throw Error('O período da viagem já terminou.');
  return config;
}

export function localControl(base, launch = config => spawn(process.execPath, ['--env-file-if-exists=' + fileURLToPath(new URL('.env', base)), fileURLToPath(new URL('src/cli.js', base)), '--once'], { cwd: fileURLToPath(base), windowsHide: true, stdio: 'ignore' })) {
  let job = null, busy = false;
  const read = async () => JSON.parse(await readFile(new URL('config.json', base), 'utf8'));
  return {
    async get() { const config = await read(); return { config, job, maxCalls: config.destinations.length + (config.maxDetailsPerCycle ?? 3) }; },
    async save(input) {
      if (busy || job?.state === 'running') throw Error('Há uma operação em andamento. Aguarde o término.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(input);
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        await writeFile(new URL('config.tmp', base), JSON.stringify(config, null, 2) + '\n');
        await rename(new URL('config.tmp', base), new URL('config.json', base));
        return { config };
      } finally { if (release) await release(); busy = false; }
    },
    async search() {
      if (busy || job?.state === 'running') throw Error('Já existe uma busca ou configuração em andamento.');
      busy = true;
      let release;
      try {
        const config = cleanConfig(await read());
        await mkdir(new URL('data/', base), { recursive: true });
        release = await acquireLock(new URL('data/monitor.lock', base));
        let usage = { requests: 0 };
        try { usage = JSON.parse(await readFile(new URL('data/usage.json', base), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (usage.requests >= config.requestBudget) throw Error('Orçamento local esgotado. Confira sua cota antes de ajustar o limite.');
        await release(); release = null;
        const child = launch(config);
        job = { state: 'running', startedAt: new Date().toISOString(), exitCode: null };
        child.once('error', () => { job = { ...job, state: 'error', finishedAt: new Date().toISOString(), exitCode: null }; });
        child.once('exit', code => { job = { ...job, state: code === 0 ? 'success' : 'error', finishedAt: new Date().toISOString(), exitCode: code }; });
        return { job };
      } finally { if (release) await release(); busy = false; }
    }
  };
}
