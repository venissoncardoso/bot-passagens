import { providerSettings, reportedProvider } from './provider-settings.js';
import { publicEconomy } from './economy.js';
import { monitorPerformance } from './alerts.js';
import { estimatedCoverage } from './planner.js';
import { supervisor } from './supervisor.js';
import { channels } from './services.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { history } from './dashboard-history.js';
export { history, publicOffer } from './dashboard-history.js';
import { pathToFileURL } from 'node:url';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { localControl, readEnvValues } from './local-control.js';
import { resolveRoutes, resolveOrigins, belongsToChat, MAX_ROUTES_PER_USER, MAX_ROUTES_PER_ADMIN, MAX_TOTAL_ROUTES } from './core.js';
import { verifyTelegramLink, signTelegramLink, signAdminToken, verifyAdminToken, parseCookies } from './telegram-links.js';
import { startTelegramBot } from './telegram-bot.js';
import { createPendingTripStore } from './pending-trips.js';
import { readUserPrefs, patchUserPrefs } from './user-prefs.js';

const root = new URL('../', import.meta.url);
const SESSION_MAX_AGE = 30 * 86400;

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
async function sentAlertsLog(path, limit = 30) {
  const items = [];
  try {
    const raw = await readFile(path, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        if (o && typeof o.sentAt === 'string' && typeof o.routeName === 'string') items.push(o);
      } catch {}
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return items.slice(-limit).reverse();
}
function demo() {
  const now = Date.now();
  const dateIn = days => new Date(now + days * 86400000).toISOString().slice(0,10);
  const records = [];
  for (let day = 0; day < 7; day++) for (const [i, destination] of ['GRU', 'CGH', 'VCP'].entries()) {
    const checkedAt = new Date(Date.now() - (6 - day) * 86400000).toISOString();
    records.push({ current: day === 6, origin: 'AJU', destination, price: 1050 + i * 130 - day * 27 + (day % 3) * 45, departure: `${dateIn(28)}T${['07:15:00', '13:40:00', '21:20:00'][i]}`, checkedAt, carrier: ['GOL', 'LATAM', 'Azul'][i], stops: i, adults: 1, tripType: 'one_way', returnDate: null, routeId: 'aju-sao', routeName: 'Aracaju → São Paulo' });
  }
  const routes = [{ id: 'aju-sao', name: 'Aracaju → São Paulo', enabled: true, origin: 'AJU', origins: ['AJU'], destinations: ['GRU', 'CGH', 'VCP'], tripType: 'one_way', roundTripDays: null, startDate: dateIn(14), endDate: dateIn(31), adults: 1, maxPrice: 1100, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [] }];
  return { mode: 'demo', economy: { saved: 18, remaining: 208, checkedAt: new Date().toISOString(), daily: { allowance: 8, spent: 3, date: new Date().toISOString().slice(0,10) } }, performance: { cycles: 7, successful: 7, requests: 42, offers: 21, alerts: 4, failures: 0, averageSeconds: 8 }, config: { origin: 'AJU', origins: ['AJU'], destinations: ['GRU', 'CGH', 'VCP'], tripType: 'one_way', roundTripDays: null, startDate: dateIn(14), endDate: dateIn(31), adults: 1, intervalMinutes: 720, maxPrice: 1100, maxStops: null, departureTimeStart: null, departureTimeEnd: null, airlines: [], routes }, usage: { requests: 42, budget: 240 }, monitor: 'Demonstração', records, skipped: 0, truncated: false };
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
function isHttpsReq(req) {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  return proto === 'https' || Boolean(req.socket?.encrypted);
}
function makeCookie(name, value, { maxAge = SESSION_MAX_AGE, secure = false } = {}) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
function clearCookie(name, { secure = false } = {}) {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}
function validSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  return origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host;
}
async function readBody(req, limit = 50000) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) {
      const err = new Error('Solicitação muito grande.');
      err.status = 413;
      throw err;
    }
  }
  return body;
}

export function dashboardServer({
  base = root,
  demonstration = false,
  readOnly = false,
  controller = localControl(base),
  operations = null,
  allowLan = process.env.DASHBOARD_ALLOW_LAN === 'true',
  allowTailscaleNoAuth = process.env.DASHBOARD_ALLOW_TAILSCALE_NOAUTH === 'true',
  username = process.env.DASHBOARD_USER || 'admin',
  password = process.env.DASHBOARD_PASSWORD || '',
  adminPassword = process.env.DASHBOARD_ADMIN_PASSWORD || '',
  botToken = null,
  adminChatId = null,
  botUsername = null,
  publicUrl = process.env.DASHBOARD_PUBLIC_URL || '',
  pendingTrips = createPendingTripStore()
} = {}) {
  const token = randomBytes(32).toString('hex');
  const authPass = readOnly ? '' : String(password ?? '').trim();
  const authUser = String(username || 'admin').trim() || 'admin';
  const adminPass = readOnly || demonstration ? '' : String(adminPassword ?? '').trim();
  const splitMode = Boolean(adminPass);
  const lanEnabled = !readOnly && Boolean(allowLan) && authPass.length > 0 && !demonstration;
  const tailscaleNoAuth = !readOnly && Boolean(allowTailscaleNoAuth) && !demonstration;
  const loginAttempts = new Map();
  const draftAttempts = new Map();

  const getRuntimeSecrets = async () => {
    const envValues = botToken !== null && adminChatId !== null && botUsername !== null && publicUrl ? {} : await readEnvValues(base);
    const resolvedBotToken = String(botToken ?? envValues.TELEGRAM_BOT_TOKEN ?? '').trim();
    const resolvedAdminChatId = String(adminChatId ?? envValues.TELEGRAM_CHAT_ID ?? '').trim();
    const resolvedBotUsername = String(botUsername ?? envValues.TELEGRAM_BOT_USERNAME ?? '').trim().replace(/^@/, '');
    const resolvedPublicUrl = String(publicUrl || envValues.DASHBOARD_PUBLIC_URL || '').trim().replace(/\/+$/, '');
    const adminSecret = adminPass ? `${adminPass}:${resolvedBotToken || token}` : '';
    return { resolvedBotToken, resolvedAdminChatId, resolvedBotUsername, resolvedPublicUrl, adminSecret };
  };

  const clientKey = req => {
    const remote = req.socket?.remoteAddress || 'local';
    const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (isLoopback && typeof req.headers['x-forwarded-for'] === 'string' && req.headers['x-forwarded-for'].trim()) {
      const hops = req.headers['x-forwarded-for'].split(',').map(s => s.trim()).filter(Boolean);
      if (hops.length) return hops.at(-1);
    }
    return remote;
  };
  const pruneRateMaps = now => {
    if (loginAttempts.size > 200) {
      for (const [k, v] of loginAttempts) if (now - v.firstAt > 5 * 60000) loginAttempts.delete(k);
    }
    if (draftAttempts.size > 200) {
      for (const [k, arr] of draftAttempts) {
        const kept = arr.filter(ts => now - ts < 10 * 60000);
        if (kept.length) draftAttempts.set(k, kept); else draftAttempts.delete(k);
      }
    }
  };
  const isRateLimited = ip => {
    const now = Date.now();
    const entry = loginAttempts.get(ip);
    if (!entry) return false;
    if (now - entry.firstAt > 5 * 60000) { loginAttempts.delete(ip); return false; }
    return entry.count >= 5;
  };
  const recordLoginFailure = ip => {
    const now = Date.now();
    pruneRateMaps(now);
    const entry = loginAttempts.get(ip);
    if (!entry || now - entry.firstAt > 5 * 60000) loginAttempts.set(ip, { count: 1, firstAt: now });
    else entry.count++;
  };

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'");
    const host = (req.headers.host ?? '').split(':')[0].toLowerCase();
    const isLocalHost = host === '127.0.0.1' || host === 'localhost';
    let customPublicHost = '';
    if (publicUrl) {
      try { customPublicHost = new URL(publicUrl).hostname.toLowerCase(); } catch {}
    }
    const isConfiguredPublicHost = Boolean((tailscaleNoAuth || splitMode) && customPublicHost && host === customPublicHost);
    const hostAllowed = readOnly || isLocalHost || (lanEnabled && isPrivateLanHost(host)) || (tailscaleNoAuth && isTailscaleHost(host)) || isConfiguredPublicHost;
    if (!hostAllowed) { res.writeHead(403); res.end('Host inválido'); return; }
    try {
      const reqUrl = new URL(req.url, 'http://localhost');
      const path = reqUrl.pathname;
      const respond = (code, value, extraHeaders = {}) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
        res.end(JSON.stringify(value));
      };
      const resolvePublicOrigin = resolvedPublicUrl => {
        if (/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s"'<>]*)?$/i.test(resolvedPublicUrl)) return resolvedPublicUrl;
        const reqHost = String(req.headers.host ?? '127.0.0.1').replace(/[^a-z0-9.:-]/gi, '');
        return `${isHttpsReq(req) ? 'https' : 'http'}://${reqHost}`;
      };
      const serveWeb = async (file, mime, { publicOrigin = '', cacheControl = '' } = {}) => {
        const isText = mime.startsWith('text/') || mime.includes('json') || mime.includes('javascript');
        let body = await readFile(new URL('web/' + file, root));
        if (mime === 'text/html' && publicOrigin) {
          body = Buffer.from(body.toString('utf8').replaceAll('__PUBLIC_ORIGIN__', publicOrigin), 'utf8');
        }
        const headers = {
          'Content-Type': isText ? `${mime}; charset=utf-8` : mime,
          'Content-Length': String(body.length)
        };
        if (cacheControl) headers['Cache-Control'] = cacheControl;
        res.writeHead(200, headers);
        res.end(req.method === 'HEAD' ? undefined : body);
      };

      if (path === '/ready' && (req.method === 'GET' || req.method === 'HEAD')) {
        const ok = demonstration || Boolean(operations?.status().ok);
        res.writeHead(ok ? 200 : 503, { 'Content-Type':'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ok}));
        return;
      }
      if (path === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
        if (reqUrl.searchParams.get('details') === '1') {
          const lock = await json(new URL('data/monitor.lock', base), null).catch(() => ({}));
          let monitorActive = false;
          if (Number.isInteger(lock?.pid) && lock.pid > 0) { try { process.kill(lock.pid, 0); monitorActive = true; } catch {} }
          const runtime = await json(new URL('data/runtime.json', base), null);
          const payload = { ok: true, uptimeSeconds: Math.floor(process.uptime()), monitorActive, phase: monitorActive ? (runtime?.phase ?? 'running') : 'stopped' };
          const body = Buffer.from(JSON.stringify(payload), 'utf8');
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) });
          res.end(req.method === 'HEAD' ? undefined : body);
          return;
        }
        const body = Buffer.from('{"ok":true}', 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      if (authPass && !demonstration && !validBasicAuth(req.headers.authorization, authUser, authPass)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Radar de Passagens", charset="UTF-8"' });
        res.end('Autenticação necessária.');
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const secureCookie = isHttpsReq(req);
      const secrets = await getRuntimeSecrets();
      const isAdmin = !splitMode || Boolean(verifyAdminToken(secrets.adminSecret, cookies.radar_admin));
      const resolveUserSession = () => {
        const raw = req.headers['x-telegram-token'] || cookies.radar_tg || '';
        return verifyTelegramLink(secrets.resolvedBotToken, String(raw));
      };

      // Admin login / logout / entry
      if (path === '/admin/login' && req.method === 'POST') {
        if (!splitMode) { respond(404, { error: 'Login administrativo não configurado.' }); return; }
        if (req.headers.origin && !validSameOrigin(req)) { respond(403, { error: 'Origem inválida.' }); return; }
        const ip = clientKey(req);
        const wantsJson = req.headers['content-type']?.startsWith('application/json') || req.headers.accept?.includes('application/json');
        if (isRateLimited(ip)) {
          if (wantsJson) respond(429, { error: 'Muitas tentativas. Aguarde 5 minutos antes de tentar novamente.' });
          else { res.writeHead(302, { Location: '/admin?error=rate' }); res.end(); }
          return;
        }
        const rawBody = await readBody(req, 4096);
        let supplied = '';
        if (req.headers['content-type']?.startsWith('application/json')) {
          try { supplied = String(JSON.parse(rawBody)?.password ?? ''); } catch { supplied = ''; }
        } else {
          supplied = new URLSearchParams(rawBody).get('password') ?? '';
        }
        if (!supplied || !safeEqual(supplied, adminPass)) {
          recordLoginFailure(ip);
          if (wantsJson) respond(401, { error: 'Senha de administrador incorreta.' });
          else { res.writeHead(302, { Location: '/admin?error=invalid' }); res.end(); }
          return;
        }
        loginAttempts.delete(ip);
        const sessionCookie = signAdminToken(secrets.adminSecret, { ttlSeconds: SESSION_MAX_AGE });
        const setCookie = makeCookie('radar_admin', sessionCookie, { maxAge: SESSION_MAX_AGE, secure: secureCookie });
        if (wantsJson) respond(200, { ok: true }, { 'Set-Cookie': setCookie });
        else { res.writeHead(302, { Location: '/admin', 'Set-Cookie': setCookie }); res.end(); }
        return;
      }

      if (path === '/admin/logout' && req.method === 'POST') {
        if (!validSameOrigin(req)) { respond(403, { error: 'Origem inválida.' }); return; }
        const clear = clearCookie('radar_admin', { secure: secureCookie });
        const wantsJson = req.headers['content-type']?.startsWith('application/json') || req.headers.accept?.includes('application/json');
        if (wantsJson) respond(200, { ok: true }, { 'Set-Cookie': clear });
        else { res.writeHead(302, { Location: '/admin', 'Set-Cookie': clear }); res.end(); }
        return;
      }

      if (path === '/admin' && req.method === 'GET') {
        if (splitMode) {
          const linkToken = reqUrl.searchParams.get('token');
          if (linkToken) {
            if (verifyAdminToken(secrets.adminSecret, linkToken)) {
              const sessionCookie = signAdminToken(secrets.adminSecret, { ttlSeconds: SESSION_MAX_AGE });
              res.writeHead(302, { Location: '/admin', 'Set-Cookie': makeCookie('radar_admin', sessionCookie, { maxAge: SESSION_MAX_AGE, secure: secureCookie }) });
              res.end();
              return;
            }
            res.writeHead(302, { Location: '/admin?error=token' });
            res.end();
            return;
          }
          if (!isAdmin) { await serveWeb('admin-login.html', 'text/html'); return; }
        }
        await serveWeb('index.html', 'text/html');
        return;
      }

      // Telegram user session & clean user API
      if (path === '/api/telegram/session' && req.method === 'GET') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        const tgToken = reqUrl.searchParams.get('tg');
        if (tgToken !== null) {
          const session = verifyTelegramLink(secrets.resolvedBotToken, tgToken);
          if (!session) { respond(400, { error: 'Link do Telegram inválido. Envie /start ao bot para receber um novo link.' }); return; }
          const sessionCookie = signTelegramLink(secrets.resolvedBotToken, { chatId: session.chatId, name: session.name, ttlSeconds: SESSION_MAX_AGE });
          respond(200, { ok: true, ...session, ...(secrets.resolvedBotUsername ? { botUsername: secrets.resolvedBotUsername } : {}) }, {
            'Set-Cookie': makeCookie('radar_tg', sessionCookie, { maxAge: SESSION_MAX_AGE, secure: secureCookie })
          });
          return;
        }
        const existing = resolveUserSession();
        if (existing) {
          respond(200, { ok: true, ...existing, ...(secrets.resolvedBotUsername ? { botUsername: secrets.resolvedBotUsername } : {}) });
          return;
        }
        respond(200, { ok: false, linked: false, ...(secrets.resolvedBotUsername ? { botUsername: secrets.resolvedBotUsername } : {}) });
        return;
      }

      if (path === '/api/telegram/logout' && req.method === 'POST') {
        if (!validSameOrigin(req)) { respond(403, { error: 'Origem inválida.' }); return; }
        respond(200, { ok: true }, { 'Set-Cookie': clearCookie('radar_tg', { secure: secureCookie }) });
        return;
      }

      if (path === '/api/user/pending' && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        if (!validSameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Origem ou formato inválido.' }); return; }
        const ip = clientKey(req);
        const now = Date.now();
        pruneRateMaps(now);
        const recentDrafts = (draftAttempts.get(ip) ?? []).filter(ts => now - ts < 10 * 60000);
        if (recentDrafts.length >= 15) { respond(429, { error: 'Muitas tentativas recentes. Aguarde alguns minutos.' }); return; }
        recentDrafts.push(now);
        draftAttempts.set(ip, recentDrafts);
        const rawBody = await readBody(req);
        let input; try { input = JSON.parse(rawBody); } catch { respond(400, { error: 'Configuração inválida.' }); return; }
        try {
          const sanitized = await controller.validateDraftRoute(input?.route);
          const created = await pendingTrips.create(sanitized);
          const telegramUrl = secrets.resolvedBotUsername
            ? `https://t.me/${encodeURIComponent(secrets.resolvedBotUsername)}?start=v_${encodeURIComponent(created.code)}`
            : '';
          respond(201, {
            code: created.code,
            claimSecret: created.claimSecret,
            expiresAt: created.expiresAt,
            telegramUrl,
            ...(secrets.resolvedBotUsername ? { botUsername: secrets.resolvedBotUsername } : {})
          });
        } catch (error) {
          respond(409, { error: error.message });
        }
        return;
      }

      if (path === '/api/user/pending-status' && req.method === 'GET') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        const code = reqUrl.searchParams.get('code') ?? '';
        const secret = reqUrl.searchParams.get('secret') ?? '';
        const status = await pendingTrips.checkAndClaim(code, secret);
        if (!status) { respond(404, { error: 'Rascunho não encontrado ou expirado.' }); return; }
        if ((status.status === 'confirmed' || status.status === 'claimed') && status.user?.chatId && secrets.resolvedBotToken) {
          const tgCookie = signTelegramLink(secrets.resolvedBotToken, { chatId: status.user.chatId, name: status.user.name, ttlSeconds: SESSION_MAX_AGE });
          respond(200, status, {
            'Set-Cookie': makeCookie('radar_tg', tgCookie, { maxAge: SESSION_MAX_AGE, secure: secureCookie })
          });
          return;
        }
        respond(200, status);
        return;
      }

      if (path === '/api/user/state' && req.method === 'GET') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        const session = resolveUserSession();
        if (!session) {
          respond(401, { error: 'Vincule seu Telegram pelo bot para configurar e acompanhar suas viagens.', ...(secrets.resolvedBotUsername ? { botUsername: secrets.resolvedBotUsername } : {}) });
          return;
        }
        const c = await json(new URL('config.json', base), {});
        const lock = await json(new URL('data/monitor.lock', base), null).catch(() => ({}));
        let processPresent = false;
        if (Number.isInteger(lock?.pid) && lock.pid > 0) { try { process.kill(lock.pid, 0); processPresent = true; } catch {} }
        const runtime = await json(new URL('data/runtime.json', base), null);
        const health = monitorStatus(runtime, processPresent);
        const allRoutes = resolveRoutes(c);
        const includeDefault = Boolean(secrets.resolvedAdminChatId && session.chatId === secrets.resolvedAdminChatId);
        const userRoutes = allRoutes
          .filter(r => belongsToChat(r, session.chatId, includeDefault))
          .map(r => ({
            id: r.id,
            name: r.name,
            enabled: r.enabled,
            origin: r.origin,
            origins: r.origins,
            ...(r.originSelection ? { originSelection: r.originSelection } : {}),
            destinations: r.destinations,
            ...(r.destinationSelection ? { destinationSelection: r.destinationSelection } : {}),
            tripType: r.tripType,
            roundTripDays: r.roundTripDays,
            flexDays: r.flexDays ?? 0,
            startDate: r.startDate,
            endDate: r.endDate,
            adults: r.adults,
            maxPrice: r.maxPrice,
            maxStops: r.maxStops,
            maxDurationHours: r.maxDurationHours,
            departureWeekdays: r.departureWeekdays,
            dailyDigestEnabled: r.dailyDigestEnabled,
            weeklySummaryEnabled: r.weeklySummaryEnabled,
            dailyDigestTime: r.dailyDigestTime,
            departureTimeStart: r.departureTimeStart,
            departureTimeEnd: r.departureTimeEnd,
            returnTimeStart: r.returnTimeStart,
            returnTimeEnd: r.returnTimeEnd,
            travelClass: r.travelClass ?? 1,
            airlines: r.airlines
          }));
        const { records: userRecords } = await history(new URL('data/history.jsonl', base), userRoutes, c.timezone, { onlyOwned: true });
        const preferences = await readUserPrefs(base, session.chatId).catch(() => ({ favorites: [], read: {}, updatedAt: null }));
        const searchStatus = controller.getUserSearchStatus ? await controller.getUserSearchStatus(session.chatId, { isAdmin: includeDefault }) : { running: false, nextAvailableAt: null, lastResult: null };
        respond(200, {
          user: { chatId: session.chatId, name: session.name },
          routes: userRoutes,
          records: userRecords,
          preferences,
          economyEnabled: Boolean(c.economyEnabled),
          timezone: c.timezone,
          intervalMinutes: c.intervalMinutes ?? 720,
          monitorActive: processPresent,
          nextRunAt: health.nextRunAt,
          maxRoutes: includeDefault ? Math.min(MAX_ROUTES_PER_ADMIN,MAX_TOTAL_ROUTES-allRoutes.length+userRoutes.length) : MAX_ROUTES_PER_USER,
          searchStatus,
          ...(secrets.resolvedBotUsername ? { botUsername: secrets.resolvedBotUsername } : {})
        });
        return;
      }

      if (path === '/api/user/search' && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        if (!validSameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Origem ou formato inválido.' }); return; }
        const session = resolveUserSession();
        if (!session) { respond(401, { error: 'Sessão do Telegram expirada. Envie /start ao bot para receber um novo link.' }); return; }
        const includeDefault = Boolean(secrets.resolvedAdminChatId && session.chatId === secrets.resolvedAdminChatId);
        try {
          respond(202, await controller.searchUserRoutes(session.chatId, { includeDefault, isAdmin: includeDefault }));
        } catch (error) {
          respond(error.status === 429 ? 429 : 409, { error: error.message });
        }
        return;
      }

      if (path === '/api/user/routes' && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        if (!validSameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Origem ou formato inválido.' }); return; }
        const session = resolveUserSession();
        if (!session) { respond(401, { error: 'Sessão do Telegram expirada. Envie /start ao bot para receber um novo link.' }); return; }
        const rawBody = await readBody(req);
        let input; try { input = JSON.parse(rawBody); } catch { respond(400, { error: 'Configuração inválida.' }); return; }
        const includeDefault = Boolean(secrets.resolvedAdminChatId && session.chatId === secrets.resolvedAdminChatId);
        try {
          const result = await controller.saveUserRoutes(session.chatId, input?.routes, { includeDefault, adminChatId: secrets.resolvedAdminChatId });
          let searchStarted = false;
          let nextAvailableAt = null;
          let searchMessage = null;
          if (input?.autoSearch === true && result.searchChanged && typeof controller.searchUserRoutes === 'function') {
            try {
              const s = await controller.searchUserRoutes(session.chatId, { includeDefault, isAdmin: includeDefault });
              searchStarted = true;
              nextAvailableAt = s.nextAvailableAt ?? null;
            } catch (searchErr) {
              searchMessage = searchErr.message;
            }
          }
          respond(200, { ...result, searchStarted, ...(nextAvailableAt ? { nextAvailableAt } : {}), ...(searchMessage ? { searchMessage } : {}) });
        } catch (error) {
          respond(409, { error: error.message });
        }
        return;
      }

      if (path === '/api/user/preferences' && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        if (!validSameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Origem ou formato inválido.' }); return; }
        const session = resolveUserSession();
        if (!session) { respond(401, { error: 'Sessão do Telegram expirada. Envie /start ao bot para receber um novo link.' }); return; }
        const rawBody = await readBody(req, 65536);
        let input; try { input = JSON.parse(rawBody); } catch { respond(400, { error: 'Preferências inválidas.' }); return; }
        try {
          const preferences = await patchUserPrefs(base, session.chatId, input);
          respond(200, { preferences });
        } catch (error) {
          respond(400, { error: error.message });
        }
        return;
      }

      if (path === '/api/user/telegram/test' && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        if (!validSameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Origem ou formato inválido.' }); return; }
        const session = resolveUserSession();
        if (!session) { respond(401, { error: 'Sessão do Telegram expirada. Envie /start ao bot para receber um novo link.' }); return; }
        try {
          respond(200, await controller.testTelegram({ chatId: session.chatId }));
        } catch (error) {
          respond(409, { error: error.message });
        }
        return;
      }

      // Admin API endpoints
      if (path === '/api/admin/backup' && req.method === 'GET') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        if (splitMode && !isAdmin) { respond(401, { error: 'Acesso restrito ao administrador.' }); return; }
        const backup = await controller.exportBackup();
        const day = new Date().toISOString().slice(0, 10);
        respond(200, backup, { 'Content-Disposition': `attachment; filename="radar-backup-${day}.json"` });
        return;
      }

      if (path === '/api/admin/restore' && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: 'Indisponível neste modo.' }); return; }
        if (splitMode && !isAdmin) { respond(401, { error: 'Acesso restrito ao administrador.' }); return; }
        if (!validSameOrigin(req) || req.headers['x-local-token'] !== token || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Reabra o painel local para autorizar a operação.' }); return; }
        const raw = await readBody(req, 5 * 1024 * 1024);
        let input; try { input = JSON.parse(raw); } catch { respond(400, { error: 'Arquivo de backup inválido.' }); return; }
        try { respond(200, await controller.restoreBackup(input)); }
        catch (error) { respond(409, { error: error.message }); }
        return;
      }

      if (path === '/api/control' && req.method === 'GET') {
        if (splitMode && !isAdmin) { respond(401, { error: 'Acesso restrito ao administrador.' }); return; }
        respond(200, demonstration ? { disabled: true } : readOnly ? { disabled: true, readOnly: true } : { ...await controller.get(), operations:operations?.status(), token, adminMode: splitMode });
        return;
      }

      const writeActions = {
        '/api/config': [200, input => controller.save(input)],
        '/api/search': [202, () => controller.search()],
        '/api/monitor/start': [202, () => controller.startMonitor()],
        '/api/monitor/stop': [200, () => controller.stopMonitor()],
        '/api/usage/reset': [200, () => controller.resetUsage()],
        '/api/history/clear': [200, () => controller.clearHistory()],
        '/api/telegram/test': [200, input => controller.testTelegram(input)],
        '/api/admin/prune-expired': [200, () => controller.pruneExpiredRoutes()]
      };
      if (writeActions[path] && req.method === 'POST') {
        if (demonstration || readOnly) { respond(403, { error: readOnly ? 'Modo público somente leitura: alterações e buscas estão disponíveis apenas no painel administrativo.' : 'A demonstração não altera configurações nem executa buscas.' }); return; }
        if (splitMode && !isAdmin) { respond(401, { error: 'Acesso restrito ao administrador.' }); return; }
        if (!validSameOrigin(req) || req.headers['x-local-token'] !== token || !req.headers['content-type']?.startsWith('application/json')) { respond(403, { error: 'Reabra o painel local para autorizar a operação.' }); return; }
        const body = await readBody(req);
        let input; try { input = JSON.parse(body); } catch { respond(400, { error: 'Configuração inválida.' }); return; }
        const [statusCode, run] = writeActions[path];
        try { respond(statusCode, await run(input)); }
        catch (error) { respond(409, { error: error.message }); }
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }

      if (path === '/api/dashboard') {
        if (splitMode && !isAdmin) { respond(401, { error: 'Acesso restrito ao administrador.' }); return; }
        let data;
        if (demonstration) data = demo();
        else {
          const c = await json(new URL('config.json', base), {});
          const lock = await json(new URL('data/monitor.lock', base), null).catch(() => ({}));
          let processPresent = false;
          if (Number.isInteger(lock?.pid) && lock.pid > 0) { try { process.kill(lock.pid, 0); processPresent = true; } catch {} }
          const savedRuntime = await json(new URL('data/runtime.json', base), null);
          const runtime = (savedRuntime?.provider ?? 'serpapi') === providerSettings(c).id ? savedRuntime : null;
          const backend = reportedProvider(c, runtime);
          const u = await json(new URL(backend.usage, base), { requests: 0 });
          const samples = c.flightProvider === 'auto'
            ? runtime?.recentCycles?.filter(cycle => cycle.provider === backend.id).map(cycle => cycle.requests)
            : runtime?.cycleCosts;
          const health = monitorStatus(runtime, processPresent);
          const origins = resolveOrigins(c);
          const routes = origins.length || Array.isArray(c.routes) ? resolveRoutes(c).map(r => ({ id: r.id, name: r.name, enabled: r.enabled, origin: r.origin, origins: r.origins, destinations: r.destinations, tripType: r.tripType, roundTripDays: r.roundTripDays, flexDays: r.flexDays ?? 0, travelClass: r.travelClass ?? 1, startDate: r.startDate, endDate: r.endDate, adults: r.adults, maxPrice: r.maxPrice, maxStops: r.maxStops, maxDurationHours: r.maxDurationHours, departureWeekdays: r.departureWeekdays, dailyDigestEnabled: r.dailyDigestEnabled, weeklySummaryEnabled: r.weeklySummaryEnabled, dailyDigestTime: r.dailyDigestTime, departureTimeStart: r.departureTimeStart, departureTimeEnd: r.departureTimeEnd, returnTimeStart: r.returnTimeStart, returnTimeEnd: r.returnTimeEnd, airlines: r.airlines })) : [];
          data = { mode: 'live', provider: backend.label, economy: publicEconomy(u, c.economyEnabled), config: { timezone: c.timezone, origin: origins[0] ?? c.origin, origins, destinations: c.destinations, tripType: c.tripType ?? 'one_way', roundTripDays: c.roundTripDays ?? null, startDate: c.startDate, endDate: c.endDate, adults: c.adults ?? 1, intervalMinutes: c.intervalMinutes, maxPrice: c.maxPrice, maxStops: c.maxStops ?? null, departureTimeStart: c.departureTimeStart ?? null, departureTimeEnd: c.departureTimeEnd ?? null, airlines: c.airlines ?? [], routes }, usage: { requests: u.requests, budget: backend.budget, coverage: estimatedCoverage(samples, (backend.budget) - u.requests, c.intervalMinutes) }, monitor: health.label, health, performance: monitorPerformance(runtime?.recentCycles),
            scans:(runtime?.recentCycles ?? []).slice(-7).reverse().map(({startedAt,provider,requests,found,queryFailures,alertFailures,alertsSent,durationMs,routesChecked,deferredCount}) =>
              ({startedAt,provider,requests,found,queryFailures,alertFailures,alertsSent,durationMs,routesChecked,deferredCount})),
            pendingNight:(await json(new URL('data/deferred-alerts.json',base),[])).length,
            lastDeferred:runtime?.lastDeferred ?? null, sentAlerts: await sentAlertsLog(new URL('data/sent-alerts.jsonl', base)), ...await history(new URL('data/history.jsonl', base), routes, c.timezone) };
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(data)); return;
      }

      if (path === '/') {
        await serveWeb(splitMode ? 'user.html' : 'index.html', 'text/html', { publicOrigin: resolvePublicOrigin(secrets.resolvedPublicUrl) });
        return;
      }
      if (path === '/user') {
        await serveWeb('user.html', 'text/html', { publicOrigin: resolvePublicOrigin(secrets.resolvedPublicUrl) });
        return;
      }

      if (path === '/price-insights.js' || path === '/src/quota-forecast.js') {
        const body = await readFile(new URL(path === '/price-insights.js' ? 'src/price-insights.js' : 'src/quota-forecast.js', root));
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': String(body.length) });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }

      const files = {
        '/fare-review.js': ['fare-review.js', 'text/javascript'],
        '/app.js': ['app.js', 'text/javascript'],
        '/consumption.js': ['consumption.js', 'text/javascript'],
        '/control.js': ['control.js', 'text/javascript'],
        '/user.js': ['user.js', 'text/javascript'],
        '/offer-tools.js': ['offer-tools.js', 'text/javascript'],
        '/admin-login.js': ['admin-login.js', 'text/javascript'],
        '/airport-search.js': ['airport-search.js', 'text/javascript'],
        '/airport-groups.js': ['airport-groups.js', 'text/javascript'],
        '/date-range-picker.js': ['date-range-picker.js', 'text/javascript'],
        '/tab-navigation.js': ['tab-navigation.js', 'text/javascript'],
        '/monitor-readiness.js': ['monitor-readiness.js', 'text/javascript'],
        '/theme.js': ['theme.js', 'text/javascript'],
        '/sw.js': ['sw.js', 'text/javascript'],
        '/manifest.json': ['manifest.json', 'application/manifest+json'],
        '/airports.json': ['airports.json', 'application/json'],
        '/bot-avatar.jpg': ['bot-avatar.jpg', 'image/jpeg', 'public, max-age=86400'],
        '/og-image.jpg': ['og-image.jpg', 'image/jpeg', 'public, max-age=86400'],
        '/icon-192.png': ['icon-192.png', 'image/png', 'public, max-age=86400'],
        '/icon-512.png': ['icon-512.png', 'image/png', 'public, max-age=86400'],
        '/favicon.ico': ['icon-192.png', 'image/png', 'public, max-age=86400'],
        '/style.css': ['style.css', 'text/css']
      };
      if (!files[path]) { res.writeHead(404); res.end('Não encontrado'); return; }
      const [file, mime, cacheControl = ''] = files[path];
      await serveWeb(file, mime, { cacheControl });
    } catch (err) {
      if (err?.status === 413) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
      const msg = 'Não foi possível ler os dados locais. Confira os arquivos do projeto.';
      if (req.url?.startsWith('/api/')) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: msg })); }
      else { res.writeHead(500); res.end(msg); }
    }
  });
  server.on('close', () => { if (!readOnly) controller.dispose?.(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.platform !== 'win32') process.umask(0o077);
  const isDemo = process.argv.includes('--demo');
  const envValues = await readEnvValues(root);
  const adminPassword = isDemo ? '' : String(envValues.DASHBOARD_ADMIN_PASSWORD ?? '').trim();
  const botToken = String(envValues.TELEGRAM_BOT_TOKEN ?? '').trim();
  const adminChatId = String(envValues.TELEGRAM_CHAT_ID ?? '').trim();
  const botUsername = String(envValues.TELEGRAM_BOT_USERNAME ?? '').trim().replace(/^@/, '');
  const controller = localControl(root);
  const operations = isDemo ? null : supervisor(root, controller, { notify: channels(envValues).telegram, env: envValues });
  const pendingTrips = createPendingTripStore({ storagePath: new URL('data/pending-trips.json', root) });
  const server = dashboardServer({
    demonstration: isDemo,
    operations,
    controller,
    adminPassword,
    botToken: botToken || null,
    adminChatId,
    botUsername,
    publicUrl: String(envValues.DASHBOARD_PUBLIC_URL ?? '').trim(),
    pendingTrips
  });
  const publicPort = !isDemo && Number(process.env.PUBLIC_READONLY_PORT) > 0 ? Number(process.env.PUBLIC_READONLY_PORT) : 0;
  const publicServer = publicPort ? dashboardServer({ readOnly: true, controller, operations }) : null;
  const botAbort = new AbortController();
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    operations?.stop();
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
    const modeLabel = adminPassword ? 'usuário em / e administrador em /admin' : 'painel local';
    console.log(`Radar de Passagens: http://127.0.0.1:${port} — ${modeLabel} (bind ${host}:${port}); buscas externas somente pelos comandos do painel.`);
    if (!isDemo) {
      controller.resumeMonitorIfWanted?.()
        .then(resumed => { if (resumed) console.log('Monitor contínuo retomado automaticamente após reinício.'); })
        .catch(err => console.error('Não foi possível retomar o monitor automaticamente:', err.message))
        .finally(() => { if (!shuttingDown) operations.start(); });
      if (botToken && envValues.DASHBOARD_PUBLIC_URL) {
        const adminSecret = adminPassword ? `${adminPassword}:${botToken}` : '';
        const botLoop = startTelegramBot({
          token: botToken,
          publicUrl: envValues.DASHBOARD_PUBLIC_URL,
          adminChatId,
          adminSecret,
          base: root,
          controller,
          pendingTrips,
          signal: botAbort.signal
        });
        botLoop?.catch(err => console.error('Bot Telegram: falha ao iniciar:', err.message));
      }
    }
  });
  if (publicServer) {
    publicServer.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Porta pública ${publicPort} ocupada.` : 'Falha ao iniciar painel público.'); process.exitCode = 1; });
    publicServer.listen(publicPort, host, () => console.log(`Radar de Passagens (público somente leitura): bind ${host}:${publicPort}`));
  }
}
