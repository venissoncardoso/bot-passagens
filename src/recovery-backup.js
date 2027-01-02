import { mkdir, readFile, writeFile, rename, readdir, unlink, stat } from 'node:fs/promises';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { acquireLock } from './lock.js';
import { validate, resolveRoutes } from './core.js';
import { validateUserPrefsStore } from './user-prefs.js';

const compress = promisify(gzip), decompress = promisify(gunzip);
const files = [
  'config.json', ...[
    'history.jsonl','calendar.jsonl','sent-alerts.jsonl','alerts.json','admin-alerts.json',
    'admin-alerts-flightpowers.json','admin-alerts-searchapi.json','usage.json','usage-flightpowers.json',
    'deferred-alerts.json','usage-searchapi.json','provider-routing.json','schedule.json','route-order.json','consumption.json',
    'digest-state.json','weekly-summary-state.json','backup-state.json','user-search-limits.json','user-prefs.json','monitor-state.json'
  ].map(name => 'data/' + name)
];
const pattern = /^radar-\d{4}-\d{2}-\d{2}\.json\.gz$/;
const digest = entries => createHash('sha256').update(JSON.stringify(entries)).digest('hex');
const maxBytes = 32 * 1024 * 1024;

function check(name, text) {
  if (!files.includes(name) || typeof text !== 'string') throw Error('Arquivo inválido no backup.');
  if (name.endsWith('.jsonl')) {
    for (const line of text.split('\n')) if (line.trim()) {
      const item = JSON.parse(line);
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('Registro inválido.');
    }
    return;
  }
  const data = JSON.parse(text);
  const list = ['data/deferred-alerts.json','data/route-order.json','data/consumption.json'].includes(name);
  if (!data || typeof data !== 'object' || Array.isArray(data) !== list) throw Error('Formato inválido.');
  if (name === 'config.json') {
    if (!data.timezone || !Number.isFinite(data.intervalMinutes)) throw Error('Configuração incompleta.');
    if (resolveRoutes(data).length) validate(data);
  }
  if (name === 'data/monitor-state.json' && typeof data.autoStart !== 'boolean') throw Error('Estado inválido.');
  if (name.startsWith('data/usage') && (!Number.isSafeInteger(data.requests) || data.requests < 0)) {
    throw Error('Contador inválido.');
  }
  if (name === 'data/user-prefs.json') validateUserPrefsStore(data);
}

export async function unpackBackup(path) {
  const raw = await decompress(Buffer.isBuffer(path) ? path : await readFile(path), { maxOutputLength: maxBytes });
  const { version, entries, checksum } = JSON.parse(raw);
  if (version !== 1 || !entries?.['config.json'] || digest(entries) !== checksum) throw Error('Backup corrompido.');
  for (const [name,text] of Object.entries(entries)) check(name,text);
  return entries;
}

// A restauração de teste nunca sobrescreve uma instalação ou diretório existente.
export async function restoreCopy(path, destination) {
  const entries = await unpackBackup(path);
  if (!(destination instanceof URL) || destination.protocol !== 'file:' || !destination.pathname.endsWith('/')) throw Error('Destino inválido.');
  await mkdir(destination, { mode: 0o700 });
  await mkdir(new URL('data/', destination), { mode: 0o700 });
  for (const [name,text] of Object.entries(entries)) {
    await writeFile(new URL(name, destination), text, {flag:'wx',mode:0o600});
  }
  return Object.keys(entries).length;
}

export async function inspectAndBackup(base, now = new Date()) {
  const dir = new URL('data/backups/',base);
  await mkdir(dir,{recursive:true,mode:0o700});
  const release = await acquireLock(new URL('data/cycle.lock',base));
  const entries = {};
  try {
    let bytes = 0;
    for (const name of files) {
      const path = new URL(name,base);
      try {
        bytes += (await stat(path)).size;
        if (bytes > maxBytes / 2) throw Error('Dados acima do limite seguro.');
        entries[name] = await readFile(path,'utf8');
        check(name,entries[name]);
      } catch (e) { if (name === 'config.json' || e.code !== 'ENOENT') throw e; }
    }
  } finally { await release(); }
  const day = now.toISOString().slice(0,10);
  const file = new URL('radar-' + day + '.json.gz',dir);
  try { await unpackBackup(file); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const tmp = new URL(randomUUID()+'.tmp',dir);
    const json = JSON.stringify({version:1,entries,checksum:digest(entries)});
    if (Buffer.byteLength(json) > maxBytes) throw Error('Backup excede o limite seguro.');
    try {
      await writeFile(tmp,await compress(json),{flag:'wx',mode:0o600});
      await unpackBackup(tmp);
      await rename(tmp,file);
    } finally { await unlink(tmp).catch(()=>{}); }
  }
  const backups = (await readdir(dir)).filter(name=>pattern.test(name)).sort();
  for (const name of backups.slice(0,-7)) await unlink(new URL(name,dir));
  return { day, count:Math.min(7,backups.length), checkedAt:now.toISOString() };
}
