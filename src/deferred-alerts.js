import { currentOffers, flightLink, isQuietHours, shouldAlert } from './core.js';
import { scheduleKey } from './economy.js';
import { itineraryKey } from './provider-routing.js';
import { significantDrop } from './alerts.js';

export function deliverySignature(route, fallback = process.env.TELEGRAM_CHAT_ID) {
  return scheduleKey({...route,recipient:route.telegramChatId || fallback});
}

export function alertPriority(a,b) {
  const distance = item => item.quoted.targetPrice > 0
    ? (item.price - item.quoted.targetPrice) / item.quoted.targetPrice : Infinity;
  return Number(b.inTarget) - Number(a.inTarget) || Number(b.isFlashDrop) - Number(a.isFlashDrop)
    || (b.quoted.drop?.percent ?? 0) - (a.quoted.drop?.percent ?? 0)
    || distance(a) - distance(b) || a.price - b.price || a.departure.localeCompare(b.departure);
}

// Somente referências. O destinatário e a tarifa vêm da configuração e do histórico atuais.
export function enqueue(queue, items, now = new Date()) {
  const entries = new Map();
  for (const item of [...queue, ...items]) {
    const {key,routeId,signature,checkedAt,price,flight,provider} = item;
    const age = now.getTime() - Date.parse(checkedAt);
    if (!(age >= 0 && age < 86400000)) continue;
    if (!entries.has(key) || entries.get(key).checkedAt <= checkedAt) {
      entries.set(key,{key,routeId,signature,checkedAt,price,flight,provider,
        attempts:item.attempts ?? 0,retryAt:item.retryAt ?? 0});
    }
  }
  return [...entries.values()];
}

export function revalidate(queue, records, routes, config, state, now = new Date()) {
  const active = routes.filter(r=>r.enabled);
  const byId = new Map(active.map(r=>[r.id,r]));
  const latest = new Map();
  const wanted = new Set(queue.map(item=>item.flight));
  const historyPairs = new Map();
  for (const o of records) {
    const route = byId.get(o.routeId);
    if (!route) continue;
    const flight = itineraryKey(o,route);
    if (!wanted.has(flight)) continue;
    const pair = historyPairs.get(flight) ?? [];
    pair.push(o);
    if (pair.length > 2) pair.shift();
    historyPairs.set(flight,pair);
  }
  for (const o of currentOffers(records,active,config.timezone,now)) {
    const flight = itineraryKey(o,byId.get(o.routeId));
    if (!latest.has(flight) || latest.get(flight).checkedAt <= o.checkedAt) latest.set(flight,o);
  }
  const ready = [];
  for (const ref of enqueue(queue,[],now)) {
    const route = byId.get(ref.routeId);
    if (!route || deliverySignature(route) !== ref.signature || (config.flightProvider ?? 'serpapi') !== ref.provider) continue;
    const o = latest.get(ref.flight);
    if (!o || o.checkedAt < ref.checkedAt || o.price > ref.price) continue;
    const previous = state[ref.key]?.telegram;
    if (!shouldAlert(previous,o.price,config.minPriceDrop ?? 0)) continue;
    const drop = significantDrop(previous,o.price);
    const prior = historyPairs.get(ref.flight)?.[0];
    const observedDrop = prior?.checkedAt < o.checkedAt ? significantDrop(prior.price,o.price) : null;
    const quoted = {...o,routeName:route.name,targetPrice:route.maxPrice,drop,observedDrop};
    ready.push({...ref,price:o.price,checkedAt:o.checkedAt,departure:o.departure,quoted,
      inTarget:route.maxPrice > 0 && o.price <= route.maxPrice,isFlashDrop:Boolean(drop || observedDrop),
      chatId:route.telegramChatId ?? null,searchUrl:flightLink(quoted),deferred:true});
  }
  return ready.sort(alertPriority);
}

// O relógio da fila é independente do agendamento e das cotas de busca.
export async function waitWithAlerts(ms,{signal,sleep,flush,now=Date.now}) {
  const end = now()+ms;
  while (!signal.aborted && now()<end) {
    await flush();
    const remaining = end-now();
    if (remaining <= 0 || signal.aborted) break;
    const step = 60000-now()%60000;
    await sleep(Math.min(step,remaining),undefined,{signal});
  }
}

export async function flushDeferred({queue,config,routes,records,state,send,save,now=new Date()}) {
  if (!queue.length || isQuietHours(config,now)) return;
  const valid = revalidate(queue,records,routes,config,state,now);
  const ready = valid.filter(item=>item.retryAt<=now.getTime());
  const waiting = valid.filter(item=>item.retryAt>now.getTime());
  if (!ready.length) {
    if (waiting.length !== queue.length) await save(enqueue([],waiting,now));
    return;
  }
  const retry = await send(ready);
  for (const item of retry) {
    if (item.attempts >= 2) continue;
    const delay = item.attempts ? 15 : 5;
    waiting.push({...item,attempts:item.attempts+1,retryAt:now.getTime()+delay*60000});
  }
  await save(enqueue([],waiting,now));
}
