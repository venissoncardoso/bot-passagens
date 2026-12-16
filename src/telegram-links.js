import { createHmac, timingSafeEqual } from 'node:crypto';

const chatIdPattern = /^-?\d{5,20}$/;

function hmacTag(secret, payload) {
  return createHmac('sha256', String(secret)).update(payload).digest('base64url').slice(0, 22);
}

function verifyTag(secret, payload, provided) {
  const expected = hmacTag(secret, payload);
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signTelegramLink(secret, { chatId, name = '', ttlSeconds = null, now = Date.now() }) {
  const cleanId = String(chatId ?? '').trim();
  if (!secret || !chatIdPattern.test(cleanId)) throw new Error('Dados inválidos para gerar link do Telegram.');
  const cleanName = String(name ?? '').trim().slice(0, 40);
  const exp = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.floor(now / 1000) + Math.max(60, Math.floor(ttlSeconds)) : null;
  const payload = Buffer.from(JSON.stringify({
    c: cleanId,
    ...(cleanName ? { n: cleanName } : {}),
    ...(exp ? { e: exp } : {})
  }), 'utf8').toString('base64url');
  return `${payload}.${hmacTag(secret, payload)}`;
}

export function verifyTelegramLink(secret, token, { now = Date.now() } = {}) {
  if (!secret || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, provided] = parts;
  if (!verifyTag(secret, payload, provided)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const chatId = String(parsed?.c ?? '').trim();
    if (!chatIdPattern.test(chatId)) return null;
    if (parsed?.e !== undefined) {
      if (!Number.isInteger(parsed.e) || parsed.e <= Math.floor(now / 1000)) return null;
    }
    const name = typeof parsed?.n === 'string' ? parsed.n.trim().slice(0, 40) : '';
    return { chatId, name };
  } catch {
    return null;
  }
}

export function buildSetupUrl(publicUrl, secret, { chatId, name = '', ttlSeconds = 7 * 86400, now = Date.now() }) {
  const base = String(publicUrl ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/.test(base)) throw new Error('URL pública inválida para gerar link do Telegram.');
  const token = signTelegramLink(secret, { chatId, name, ttlSeconds, now });
  return `${base}/?tg=${encodeURIComponent(token)}`;
}

export function signAdminToken(secret, { ttlSeconds = 86400, now = Date.now() } = {}) {
  const cleanSecret = String(secret ?? '').trim();
  if (!cleanSecret) throw new Error('Segredo inválido para gerar token de administrador.');
  const exp = Math.floor(now / 1000) + Math.max(60, Math.floor(ttlSeconds));
  const payload = Buffer.from(JSON.stringify({ r: 'admin', exp }), 'utf8').toString('base64url');
  return `${payload}.${hmacTag(`admin:${cleanSecret}`, payload)}`;
}

export function verifyAdminToken(secret, token, { now = Date.now() } = {}) {
  const cleanSecret = String(secret ?? '').trim();
  if (!cleanSecret || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, provided] = parts;
  if (!verifyTag(`admin:${cleanSecret}`, payload, provided)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (parsed?.r !== 'admin' || !Number.isInteger(parsed?.exp)) return null;
    if (parsed.exp <= Math.floor(now / 1000)) return null;
    return { role: 'admin', exp: parsed.exp };
  } catch {
    return null;
  }
}

export function buildAdminUrl(publicUrl, secret, options = {}) {
  const base = String(publicUrl ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/.test(base)) throw new Error('URL pública inválida para gerar link do administrador.');
  const token = signAdminToken(secret, options);
  return `${base}/admin?token=${encodeURIComponent(token)}`;
}

export function parseCookies(cookieHeader) {
  const cookies = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const raw = part.slice(idx + 1).trim();
    if (!key) continue;
    try { cookies[key] = decodeURIComponent(raw); } catch { cookies[key] = raw; }
  }
  return cookies;
}
