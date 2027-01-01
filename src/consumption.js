import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { addDays, diffDays, today } from './core.js';

const routeKey = id => createHash('sha256').update(String(id)).digest('hex').slice(0, 24);
const validCount = value => Number.isSafeInteger(value) && value >= 0;
const fields = ['requests', 'saved', 'offers', 'failures'];

// Cada reserva corresponde a uma tentativa, mesmo se a rede falhar.
// Os beneficiários da volta podem ser conhecidos só depois da primeira resposta.
export function cycleMeter() {
  const reservations = [];
  const offers = new Set();
  let owners = [], saved = 0, cacheHits = 0, shared = 0;
  return {
    assign(group) { owners = group; },
    reserve() { reservations.push(owners); },
    reuse(n = 1) { saved += n; shared += n; },
    cacheHit() { saved++; cacheHits++; },
    offer(key) { offers.add(key); },
    result(failures) {
      const routes = {};
      for (const group of reservations) {
        const keys = new Set(group.map(route => routeKey(route.id)));
        for (const key of keys) routes[key] = (routes[key] ?? 0) + 1 / keys.size;
      }
      return { requests: reservations.length, saved, cacheHits, shared, offers: offers.size, failures, routes };
    }
  };
}

export async function readConsumption(base) {
  let data;
  try { data = JSON.parse(await readFile(new URL('data/consumption.json', base), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  if (!Array.isArray(data) || data.some(row =>
    !['serpapi','flightpowers','searchapi'].includes(row?.provider) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.day) || !Number.isFinite(Date.parse(row.day)) ||
    fields.some(k => !validCount(row[k])) || !row.routes ||
    !validCount(row.cacheHits ?? 0) || !validCount(row.shared ?? 0) ||
    (row.cacheHits ?? 0) + (row.shared ?? 0) > row.saved ||
    Object.entries(row.routes).some(([k,v]) => !/^[a-f0-9]{24}$/.test(k) || !Number.isFinite(v) || v < 0))) {
    throw Error('Histórico de consumo inválido.');
  }
  return data;
}

export function mergeConsumption(history, day, provider, cycle) {
  const rows = history.filter(row => row.day >= addDays(day, -29));
  const index = rows.findIndex(row => row.day === day && row.provider === provider);
  const prev = rows[index];
  const row = { day, provider, routes: { ...prev?.routes } };
  for (const k of fields) row[k] = (prev?.[k] ?? 0) + cycle[k];
  for (const k of ['cacheHits','shared']) row[k] = (prev?.[k] ?? 0) + (cycle[k] ?? 0);
  for (const [key, cost] of Object.entries(cycle.routes)) row.routes[key] = (row.routes[key] ?? 0) + cost;
  if (prev) rows[index] = row;
  else rows.push(row);
  return rows;
}

export function intervalFactor(q) {
  if (!q?.active || q.id === 'searchapi' || q.stale || q.blocked || !q.until || !q.rate || !(q.balance > 0)) return 1;
  const demand = Math.max(0, q.rate - q.todaySpent) + (q.until - 1) * q.rate;
  if (demand <= q.balance + 1e-9) return 1;
  return demand > q.balance * 1.25 ? 1.5 : 1.25;
}

function weeklyStats(rows, day) {
  const start = addDays(day,-7);
  const priorStart = addDays(day,-14);
  // O primeiro dia de coleta pode estar incompleto.
  if (!rows.some(r => r.day < start)) return null;
  function summarize(from,to) {
    const period = rows.filter(r => r.day >= from && r.day < to);
    const totals = Object.fromEntries(fields.map(k => [k, period.reduce((sum,r) => sum + r[k],0)]));
    return { from, to:addDays(to,-1), ...totals };
  }
  const current = summarize(start,day);
  const previous = rows.some(r => r.day < priorStart) ? summarize(priorStart,start) : null;
  return { current, previous };
}

export function consumptionReport(history, quotas, routes, timezone, now = new Date()) {
  const day = today(timezone, now);
  const rows = history.filter(r => r.day >= addDays(day,-29) && r.day <= day);
  const names = new Map(routes.map(route => [routeKey(route.id), route.name]));
  const costs = new Map();
  for (const row of rows) for (const [key, cost] of Object.entries(row.routes)) {
    costs.set(key, (costs.get(key) ?? 0) + cost);
  }
  const trips = [...costs].map(([key, requests]) => ({ name: names.get(key) ?? 'Viagem removida', requests }))
    .sort((a,b) => b.requests - a.requests);
  const providers = quotas.map(q => {
    const list = rows.filter(r => r.provider === q.id);
    const totals = Object.fromEntries([...fields,'cacheHits','shared'].map(k => [k, list.reduce((n,r) => n + (r[k] ?? 0), 0)]));
    // Exclui o primeiro dia parcial e o dia corrente. Dias sem uso também contam.
    const days = Math.min(7, Math.max(0, ...list.map(r => diffDays(r.day, day) - 1)));
    const recent = list.filter(r => r.day < day && r.day >= addDays(day,-days));
    const attempts = recent.reduce((n,r) => n + r.requests, 0);
    const rate = days >= 3 && attempts > 0 ? attempts / days : null;
    const balance = q.configured ? q.operational : null;
    const until = q.renewal && q.renewal > day ? diffDays(day, q.renewal) : null;
    const todayRecorded = list.find(r => r.day === day)?.requests ?? 0;
    // O contador diário inclui tentativas anteriores ao início da série detalhada.
    const todayCounter = q.daily?.date === day ? q.daily.spent : null;
    const todaySpent = Math.max(todayRecorded, todayCounter ?? 0);
    const provider = { ...totals, id:q.id, label:q.label, balance, days, rate, todaySpent, todayRecorded, todayCounter, weekly:weeklyStats(list,day),
      renewal:q.renewal, until, stale:q.stale, disabled:q.budget === 0, blocked:Boolean(q.pilot?.blocked),
      efficiency: totals.requests ? totals.offers / totals.requests : null,
      dailyBudget: until && balance != null ? Math.floor(balance / until) : null };
    provider.intervalFactor = intervalFactor({ ...provider, active:q.active });
    return provider;
  });
  return { providers, trips, weekly:weeklyStats(rows,day), from: rows.map(r=>r.day).sort()[0] ?? null, day };
}
