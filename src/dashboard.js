import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { localControl, readEnvValues } from './local-control.js';
import { resolveRoutes, resolveOrigins } from './core.js';
import { verifyTelegramLink } from './telegram-links.js';
import { startTelegramBot } from './telegram-bot.js';

const root = new URL('../', import.meta.url);
export function monitorStatus(runtime, processPresent) {
  const labels = { starting: 'Iniciando', running: 'Consultando preços', waiting: 'Aguardando próximo ciclo', stopped: 'Parado', error: 'Erro no monitor' };
  const last = runtime?.lastCycle;
  return {
    label: processPresent ? labels[runtime?.phase] ?? 'Processo presente, sem status de execução' : 'Parado — sem processo confirmado',
    nextRunAt: processPresent && runtime?.phase === 'waiting' ? runtime.nextRunAt ?? null : null,
    lastError: typeof runtime?.lastError === 'string' && runtime.lastError.trim() ? runtime.lastError.trim() : null,
    lastCycle: last ? { startedAt: last.startedAt, finishedAt: last.finishedAt, result: last.result, found: last.found, queryFailures: last.queryFailures, alertFailures: last.alertFailures, alertsSent: last.alertsSent } : null
  };
}
async function json(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
export function publicOffer(o) {
  if (!o || !Number.isFinite(o.price) || o.price <= 0 || !/^[A-Z]{3}$/.test(o.origin) || !/^[A-Z]{3}$/.test(o.destination) || !Number.isFinite(Date.parse(o.checkedAt)) || !Number.isFinite(Date.parse(o.departure))) return null;
  const returnDate = typeof o.returnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.returnDate) ? o.returnDate : null;
  const tripType = returnDate || o.tripType === 'round_trip' ? 'round_trip' : 'one_way';
  const routeId = typeof o.routeId === 'string' && o.routeId.trim() ? o.routeId.trim() : null;
  const routeName = typeof o.routeName === 'string' && o.routeName.trim() ? o.routeName.trim() : null;
  return { price: o.price, origin: o.origin, destination: o.destination, departure: o.departure, checkedAt: o.checkedAt, carrier: String(o.carrier ?? ''), stops: Number.isInteger(o.stops) ? o.stops : null, adults: Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : 1, tripType, returnDate, routeId, routeName };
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
    records.push({ origin: 'AJU', destination, price: 1050 + i * 130 - day * 27 + (day % 3) * 45, departure: `2026-12-05T${['07:15:00', '13:40:00', '21:20:00'][i]}`, checkedAt, carrier: ['GOL', 'LATAM', 'Azul'][i], stops: i, adults: 1, tripType: 'one_way', returnDate: null, routeId: 'aju-sao', routeName: 'Aracaju → São Paulo' });
  }
  const routes = [{ id: 'aju-sao', name: 'Aracaju → São Paulo', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU', 'CGH', 'VCP'], tripType: 'one_way', roundTripDays: null, startDate: '2026-11-21', endDate: '2026-12-08', adults: 1, maxPrice: 1100, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [] }];
  return { mode: 'demo', config: { origin: 'AJU', origins: ['AJU'], destinations: ['GRU', 'CGH', 'VCP'], tripType: 'one_way', roundTripDays: null, startDate: '2026-11-21', endDate: '2026-12-08', adults: 1, intervalMinutes: 720, maxPrice: 1100, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], routes }, usage: { requests: 42, budget: 240 }, monitor: 'Demonstração', records, skipped: 0, truncated: false };
}
function isTailscaleHost(host) {
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/i.test(host)) return true;
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 100 && b >= 64 && b <= 127;
}
function isPrivateLanHost(host) {
  if (isTailscaleHost(host)) return true;
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.local$/i.test(host)) return true;
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}
function validBasicAuth(header, expectedUser, expectedPass) {
  if (typeof header !== 'string' || !header.startsWith('Basic ')) return false;
  let decoded;
  try { decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8'); } catch { return false; }
  const sep = decoded.indexOf(':');
  if (sep < 0) return false;
  return safeEqual(decoded.slice(0, sep), expectedUser) && safeEqual(decoded.slice(sep + 1), expectedPass);
}
export function dashboardServer({ base = root, demonstration = false, readOnly = false, controller = localControl(base), allowLan = process.env.DASHBOARD_ALLOW_LAN === 'true', allowTailscaleNoAuth = process.env.DASHBOARD_ALLOW_TAILSCALE_NOAUTH === 'true', username = process.env.DASHBOARD_USER || 'admin', password = process.env.DASHBOARD_PASSWORD || '', botToken = null } = {}) {
  const token = randomBytes(32).toString('hex');
  const authPass = readOnly ? '' : String(password ?? '').trim();
  const authUser = String(username || 'admin').trim() || 'admin';
  const lanEnabled = !readOnly && Boolean(allowLan) && authPass.length > 0 && !demonstration;
  const tailscaleNoAuth = !readOnly && Boolean(allowTailscaleNoAuth) && !demonstration;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'");
    const host = (req.headers.host ?? '').split(':')[0];
    const isLocalHost = host === '127.0.0.1' || host === 'localhost';
    const hostAllowed = readOnly || isLocalHost || (lanEnabled && isPrivateLanHost(host)) || (tailscaleNoAuth && isTailscaleHost(host));
    if (!hostAllowed) { res.writeHead(403); res.end('Host inválido'); return; }
    try {
      const reqUrl = new URL(req.url, 'http://localhost');
      const path = reqUrl.pathname;
      const respond = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
      if (path === '/health' && req.method === 'GET') { respond(200, { ok: true }); return; }
      if (authPass && !demonstration && !validBasicAuth(req.headers.authorization, authUser, authPass)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Radar de Passagens", charset="UTF-8"' });
        res.end('Autenticação necessária.');
        return;
      }
      if (path === '/api/telegram/session' && req.method === 'GET') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        const tgToken = reqUrl.searchParams.get('tg') ?? '';
        const secret = botToken ?? (await readEnvValues(base)).TELEGRAM_BOT_TOKEN ?? '';
        const session = verifyTelegramLink(secret, tgToken);
        if (!session) { respond(400, { error: 'Link do Telegram inválido. Envie /start ao bot para receber um novo link.' }); return; }
        respond(200, { ok: true, ...session });
        return;
      }
      if (path === '/api/control' && req.method === 'GET') {
        respond(200, demonstration ? { disabled: true } : readOnly ? { disabled: true, readOnly: true } : { ...await controller.get(), token }); return;
      }
      const writeActions = {
        '/api/config': [200, input => controller.save(input)],
        '/api/search': [202, () => controller.search()],
        '/api/monitor/start': [202, () => controller.startMonitor()],
        '/api/monitor/stop': [200, () => controller.stopMonitor()],
        '/api/usage/reset': [200, () => controller.resetUsage()],
        '/api/history/clear': [200, () => controller.clearHistory()],
        '/api/telegram/test': [200, input => controller.testTelegram(input)]
      };
      if (writeActions[path] && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: readOnly ? 'Modo público somente leitura: alterações e buscas estão disponíveis apenas no painel administrativo.' : 'A demonstração não altera configurações nem executa buscas.' }); return; }
        const validOrigin = req.headers.origin === 'http://' + req.headers.host || req.headers.origin === 'https://' + req.headers.host;
        if (!validOrigin || req.headers['x-local-token'] !== token || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Reabra o painel local para autorizar a operação.' }); return; }
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 50000) { respond(413, { error: 'Solicitação muito grande.' }); return; } }
        let input; try { input = JSON.parse(body); } catch { respond(400, { error: 'Configuração inválida.' }); return; }
        const [statusCode, run] = writeActions[path];
        try { respond(statusCode, await run(input)); }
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
          const origins = resolveOrigins(c);
          const routes = origins.length || Array.isArray(c.routes) ? resolveRoutes(c).map(r => ({ id: r.id, name: r.name, enabled: r.enabled, origin: r.origin, origins: r.origins, destinations: r.destinations, tripType: r.tripType, roundTripDays: r.roundTripDays, startDate: r.startDate, endDate: r.endDate, adults: r.adults, maxPrice: r.maxPrice, maxStops: r.maxStops, departureTimeStart: r.departureTimeStart, departureTimeEnd: r.departureTimeEnd, airlines: r.airlines })) : [];
          data = { mode: 'live', config: { origin: origins[0] ?? c.origin, origins, destinations: c.destinations, tripType: c.tripType ?? 'one_way', roundTripDays: c.roundTripDays ?? null, startDate: c.startDate, endDate: c.endDate, adults: c.adults ?? 1, intervalMinutes: c.intervalMinutes, maxPrice: c.maxPrice, maxStops: c.maxStops ?? null, departureTimeStart: c.departureTimeStart ?? null, departureTimeEnd: c.departureTimeEnd ?? null, airlines: c.airlines ?? [], routes }, usage: { requests: u.requests, budget: c.requestBudget ?? 240 }, monitor: health.label, health, ...await history(new URL('data/history.jsonl', base)) };
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(data)); return;
      }
      const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/control.js': ['control.js', 'text/javascript'], '/airport-search.js': ['airport-search.js', 'text/javascript'], '/airport-groups.js': ['airport-groups.js', 'text/javascript'], '/date-range-picker.js': ['date-range-picker.js', 'text/javascript'], '/airports.json': ['airports.json', 'application/json'], '/style.css': ['style.css', 'text/css'] };
      if (!files[path]) { res.writeHead(404); res.end('Não encontrado'); return; }
      const [file, mime] = files[path]; res.setHeader('Content-Type', mime + '; charset=utf-8'); res.end(await readFile(new URL('web/' + file, root)));
    } catch {
      const msg = 'Não foi possível ler os dados locais. Confira os arquivos do projeto.';
      if (req.url?.startsWith('/api/')) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: msg })); }
      else { res.writeHead(500); res.end(msg); }
    }
  });
  server.on('close', () => { if (!readOnly) controller.dispose?.(); });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const isDemo = process.argv.includes('--demo');
  const controller = localControl(root);
  const server = dashboardServer({ demonstration: isDemo, controller });
  const publicPort = !isDemo && Number(process.env.PUBLIC_READONLY_PORT) > 0 ? Number(process.env.PUBLIC_READONLY_PORT) : 0;
  const publicServer = publicPort ? dashboardServer({ readOnly: true, controller }) : null;
  const botAbort = new AbortController();
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    botAbort.abort();
    server.close();
    server.closeIdleConnections?.();
    publicServer?.close();
    publicServer?.closeIdleConnections?.();
    await Promise.race([
      controller.stopMonitor({ persistStop: false }).catch(() => controller.dispose?.()),
      new Promise(resolve => { const timer = setTimeout(resolve, 6000); timer.unref?.(); })
    ]);
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT) || 3210;
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Porta ${port} ocupada. Encerre o painel anterior.` : 'Falha ao iniciar painel.'); process.exitCode = 1; });
  server.listen(port, host, () => {
    console.log(`Radar de Passagens: http://127.0.0.1:${port} — painel local (bind ${host}:${port}); buscas externas somente pelos comandos do painel.`);
    if (!isDemo) {
      controller.resumeMonitorIfWanted?.()
        .then(resumed => { if (resumed) console.log('Monitor contínuo retomado automaticamente após reinício.'); })
        .catch(err => console.error('Não foi possível retomar o monitor automaticamente:', err.message));
      readEnvValues(root).then(envValues => {
        if (envValues.TELEGRAM_BOT_TOKEN && envValues.DASHBOARD_PUBLIC_URL) {
          startTelegramBot({ token: envValues.TELEGRAM_BOT_TOKEN, publicUrl: envValues.DASHBOARD_PUBLIC_URL, signal: botAbort.signal });
        }
      }).catch(err => console.error('Bot Telegram não iniciado:', err.message));
    }
  });
  if (publicServer) {
    publicServer.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Porta pública ${publicPort} ocupada.` : 'Falha ao iniciar painel público.'); process.exitCode = 1; });
    publicServer.listen(publicPort, host, () => console.log(`Radar de Passagens (público somente leitura): bind ${host}:${publicPort}`));
  }
}
