import { createHash } from 'node:crypto';
import { diffDays, today } from './core.js';
import { requestLimit } from './planner.js';

const validCount = value => Number.isSafeInteger(value) && value >= 0;
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

// Nunca persistir a resposta completa: pode conter dados da conta e a chave.
export function accountSnapshot(raw, now = new Date()) {
  if (!raw || raw.error || !validCount(raw.this_month_usage) || !validCount(raw.plan_searches_left) ||
      !validCount(raw.searches_per_month) || !raw.searches_per_month ||
      raw.plan_searches_left > raw.searches_per_month ||
      (raw.plan_renewal_date != null && !validDate(raw.plan_renewal_date))) {
    throw new Error('Dados de cota indisponíveis.');
  }
  const hourly = raw.account_rate_limit_per_hour;
  return {
    used: raw.this_month_usage, remaining: raw.plan_searches_left, monthly: raw.searches_per_month,
    renewal: raw.plan_renewal_date ?? null, checkedAt: now.toISOString(),
    hourLeft: validCount(hourly) && hourly && validCount(raw.this_hour_searches)
      ? Math.max(0, hourly - raw.this_hour_searches) : null
  };
}

export async function syncAccount(usage, readAccount, now = new Date()) {
  try {
    const account = accountSnapshot(await readAccount(), now);
    const previous = usage.account;
    if (previous?.renewal && account.renewal && account.renewal < previous.renewal) {
      throw new Error('Saldo de período anterior.');
    }
    const renewed = previous?.renewal && account.renewal > previous.renewal &&
      previous.renewal <= now.toISOString().slice(0, 10);
    if (renewed) {
      usage.saved = 0;
      delete usage.daily;
    }
    usage.account = account;
    usage.requests = account.used;
    usage.syncFailed = false;
    return true;
  } catch {
    usage.syncFailed = true;
    return false;
  }
}

export function cycleLimit(usage, config, { quick = false, manual = false, now = new Date() } = {}) {
  const budget = requestLimit(config.requestBudget, quick);
  if (!config.economyEnabled || !usage.account) return budget;
  const account = usage.account;
  const monthly = Math.min(budget, account.used + account.remaining);
  const sameHour = account.checkedAt?.slice(0, 13) === now.toISOString().slice(0, 13);
  const hourly = sameHour && validCount(account.hourLeft) ? account.used + account.hourLeft : Infinity;
  const hard = Math.min(monthly, hourly);
  const date = today(config.timezone, now);
  const days = account.renewal ? diffDays(date, account.renewal) : 0;
  if (days <= 0) { delete usage.daily; return hard; }
  if (usage.daily?.date !== date) {
    const available = Math.max(0, Math.min(config.requestBudget ?? 240, account.used + account.remaining) - usage.requests);
    // Acumula frações quando a cota é menor que o custo de uma confirmação.
    const carry = Math.max(0, (usage.daily?.allowance ?? 0) - (usage.daily?.spent ?? 0));
    usage.daily = { date, spent: 0, allowance: Math.min(available, carry + Math.ceil(Math.max(0, available - carry) / days)) };
  }
  if (manual && !quick) return hard;
  return Math.min(hard, usage.requests + Math.max(0, usage.daily.allowance - usage.daily.spent));
}

export function intervalHours(daysAway) {
  return daysAway > 120 ? 72 : daysAway > 60 ? 48 : daysAway > 30 ? 24 : daysAway > 15 ? 12 : 6;
}

export function scheduleKey(route) {
  return createHash('sha256').update(JSON.stringify(route)).digest('hex');
}

function scheduledRoutes(active, schedule, now) {
  return active.map(item => {
    const { route, days } = item;
    const lead = diffDays(today(route.timezone, now), days[0]);
    const factor = lead > 30 ? item.intervalFactor ?? 1 : 1;
    const hours = Math.min(96, intervalHours(lead) * factor);
    const last = schedule[scheduleKey(route)];
    const due = last ? Date.parse(last) + hours * 3600000 : 0;
    return { ...item, due, hours };
  });
}

export function nextWait(active, schedule, maximum, now = new Date()) {
  const waits = scheduledRoutes(active, schedule, now).map(item => item.due - now.getTime());
  return Math.min(maximum, ...waits.filter(ms => ms > 0));
}

export function dueRoutes(active, schedule, now = new Date()) {
  return scheduledRoutes(active, schedule, now).filter(item => !item.due || item.due <= now.getTime())
    .sort((a, b) => a.due - b.due || a.hours - b.hours);
}

// Agrupar somente parâmetros de pesquisa. Filtros, preços-alvo e destinos de mensagens
// são aplicados individualmente depois da consulta.
export function groupRoutes(active) {
  const groups = new Map();
  for (const { route, days } of active) {
    for (const origin of route.origins) for (const destination of route.destinations) {
      if (origin === destination) continue;
      const key = JSON.stringify([origin, destination, days, route.tripType, route.roundTripDays,
        route.tripType === 'round_trip' ? diffDays(route.startDate, route.endDate) : null,
        route.adults, route.travelClass ?? 1]);
      if (!groups.has(key)) groups.set(key, { route: { ...route, origins: [origin], destinations: [destination] }, days, members: [] });
      groups.get(key).members.push(route);
    }
  }
  return [...groups.values()];
}

export function publicEconomy(usage, enabled) {
  if (!enabled) return null;
  const a = usage.account;
  return { saved: usage.saved ?? 0, syncFailed: Boolean(usage.syncFailed),
    checkedAt: a?.checkedAt ?? null, renewal: a?.renewal ?? null,
    remaining: a ? Math.max(0, a.remaining - Math.max(0, usage.requests - a.used)) : null,
    daily: usage.daily ? { date: usage.daily.date, allowance: usage.daily.allowance, spent: usage.daily.spent } : null };
}
