import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { localControl } from './local-control.js';

const root = new URL('../', import.meta.url);
export function monitorStatus(runtime, processPresent) {
  const labels = { starting: 'Iniciando', running: 'Consultando preços', waiting: 'Aguardando próximo ciclo', stopped: 'Parado', error: 'Erro no monitor' };
  const last = runtime?.lastCycle;
  return {
    label: processPresent ? labels[runtime?.phase] ?? 'Processo presente, sem status de execução' : 'Parado — sem processo confirmado',
    nextRunAt: processPresent && runtime?.phase === 'waiting' ? runtime.nextRunAt ?? null : null,
    lastCycle: last ? { startedAt: last.startedAt, finishedAt: last.finishedAt, result: last.result, found: last.found, queryFailures: last.queryFailures, alertFailures: last.alertFailures, alertsSent: last.alertsSent } : null
  };
}
async function json(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
export function publicOffer(o) {
  if (!o || !Number.isFinite(o.price) || o.price <= 0 || !/^[A-Z]{3}$/.test(o.origin) || !/^[A-Z]{3}$/.test(o.destination) || !Number.isFinite(Date.parse(o.checkedAt)) || !Number.isFinite(Date.parse(o.departure))) return null;
  return { price: o.price, origin: o.origin, destination: o.destination, departure: o.departure, checkedAt: o.checkedAt, carrier: String(o.carrier ?? ''), stops: Number.isInteger(o.stops) ? o.stops : null };
}
export async function history(path) {
  const records = [];
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let skipped = 0, total = 0;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      try { const item = publicOffer(JSON.parse(line)); if (!item) { skipped++; continue; } records.push(item); total++; if (records.length > 5000) records.shift(); }
      catch { skipped++; }
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  finally { lines.close(); input.destroy(); }
  return { records, skipped, truncated: total > 5000 };
}
function demo() {
  const records = [];
  for (let day = 0; day < 7; day++) for (const [i, destination] of ['GRU', 'CGH', 'VCP'].entries()) {
    const checkedAt = new Date(Date.now() - (6 - day) * 86400000).toISOString();
    records.push({ origin: 'AJU', destination, price: 1050 + i * 130 - day * 27 + (day % 3) * 45, departure: '2026-12-05T10:30:00', checkedAt, carrier: ['GOL', 'LATAM', 'Azul'][i], stops: i === 1 ? 1 : 0 });
  }
  return { mode: 'demo', config: { origin: 'AJU', destinations: ['GRU', 'CGH', 'VCP'], endDate: '2026-12-08', intervalMinutes: 720, maxPrice: null }, usage: { requests: 42, budget: 240 }, monitor: 'Demonstração', records, skipped: 0, truncated: false };
}
export function dashboardServer({ base = root, demonstration = false, controller = localControl(base) } = {}) {
  const token = randomBytes(32).toString('hex');
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'");
    const allowedHosts = ['127.0.0.1', 'localhost'];
    const host = (req.headers.host ?? '').split(':')[0];
    if (!allowedHosts.includes(host)) { res.writeHead(403); res.end('Host inválido'); return; }
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      const respond = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
      if (path === '/api/control' && req.method === 'GET') {
        respond(200, demonstration ? { disabled: true } : { ...await controller.get(), token }); return;
      }
      if (['/api/config', '/api/search'].includes(path) && req.method === 'POST') {
        if (demonstration) { respond(403, { error: 'A demonstração não altera configurações nem executa buscas.' }); return; }
        if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-local-token'] !== token || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Reabra o painel local para autorizar a operação.' }); return; }
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 10000) { respond(413, { error: 'Solicitação muito grande.' }); return; } }
        let input; try { input = JSON.parse(body); } catch { respond(400, { error: 'Configuração inválida.' }); return; }
        try { respond(path === '/api/search' ? 202 : 200, path === '/api/search' ? await controller.search() : await controller.save(input)); }
        catch (error) { respond(409, { error: error.message }); }
        return;
      }
      if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
      if (path === '/api/dashboard') {
        let data;
        if (demonstration) data = demo();
        else {
          const c = await json(new URL('config.json', base), {});
          const u = await json(new URL('data/usage.json', base), { requests: 0 });
          const lock = await json(new URL('data/monitor.lock', base), null).catch(() => ({}));
          let processPresent = false;
          if (Number.isInteger(lock?.pid) && lock.pid > 0) { try { process.kill(lock.pid, 0); processPresent = true; } catch {} }
          const runtime = await json(new URL('data/runtime.json', base), null);
          const health = monitorStatus(runtime, processPresent);
          data = { mode: 'live', config: { origin: c.origin, destinations: c.destinations, endDate: c.endDate, intervalMinutes: c.intervalMinutes, maxPrice: c.maxPrice }, usage: { requests: u.requests, budget: c.requestBudget ?? 240 }, monitor: health.label, health, ...await history(new URL('data/history.jsonl', base)) };
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(data)); return;
      }
      const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/control.js': ['control.js', 'text/javascript'], '/airport-search.js': ['airport-search.js', 'text/javascript'], '/airport-groups.js': ['airport-groups.js', 'text/javascript'], '/airports.json': ['airports.json', 'application/json'], '/style.css': ['style.css', 'text/css'] };
      if (!files[path]) { res.writeHead(404); res.end('Não encontrado'); return; }
      const [file, mime] = files[path]; res.setHeader('Content-Type', mime + '; charset=utf-8'); res.end(await readFile(new URL('web/' + file, root)));
    } catch { res.writeHead(500); res.end('Não foi possível ler os dados locais. Confira os arquivos do projeto.'); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = dashboardServer({ demonstration: process.argv.includes('--demo') });
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? 'Porta 3210 ocupada. Encerre o painel anterior.' : 'Falha ao iniciar painel.'); process.exitCode = 1; });
  server.listen(3210, '127.0.0.1', () => console.log('Radar de Passagens: http://127.0.0.1:3210 — painel local; buscas externas somente pelo comando Buscar agora.'));
}
