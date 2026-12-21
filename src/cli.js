import { acquireLock } from './lock.js';
import { readFile, mkdir, appendFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { dates, today, addDays, diffDays, validate, normalize, normalizeReturnLeg, message, flightLink, shouldAlert, isFutureDeparture, isQuietHours, matchesFilters, matchesLegFilters, inClockWindow, offerMatchesRoute, filterSummary, resolveRoutes } from './core.js';
import { deliverAlert, cycleResult } from './alerts.js';
import { provider, channels } from './services.js';
import { candidates, prioritize, reserveUsage } from './planner.js';
import { evaluateAdminHealthAlerts } from './health-alerts.js';
import { buildPriceStats, priceInsightFor } from './price-insights.js';
import { evaluateDailyDigests } from './daily-digest.js';
import { rotateDataLogs } from './log-rotation.js';

const root = new URL('../', import.meta.url);
const demo = process.argv.includes('--demo');
const testAlert = process.argv.includes('--test-alert');
const noLock = process.argv.includes('--no-lock');
const resumeMode = process.argv.includes('--resume');
const includeDefaultRoute = process.argv.includes('--include-default');
const routeChatArg = process.argv.find(a => a.startsWith('--route-chat='))?.slice('--route-chat='.length) || '';
if (demo) {
  console.log('DEMONSTRAÇÃO: dados fictícios, sem consultas ou envio de mensagens.');
  console.log(message({ origin: 'AJU', destination: 'GRU', price: 749.90, departure: '2026-12-01T10:00:00', arrival: '2026-12-01T12:45:00', carrier: 'EXEMPLO', stops: 0 }));
} else {
  let config = JSON.parse(await readFile(new URL('config.json', root), 'utf8'));
  validate(config);
  await mkdir(new URL('data/', root), { recursive: true });
  const lockPath = new URL('data/monitor.lock', root);
  let release;
  if (noLock) {
    release = async () => {};
  } else {
    try { release = await acquireLock(lockPath); } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
  if (release) {
  const writeJsonAtomic = async (temp, target, value) => {
    const body = JSON.stringify(value, null, 2);
    for (let attempt = 0; attempt < 6; attempt++) {
      await writeFile(temp, body);
      try { await rename(temp, target); return; }
      catch (error) {
        if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 5) {
          await sleep(25 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
  };
  const pidTag = process.pid;
  const scopedQuickSearch = Boolean(routeChatArg);
  let runtime = { phase: 'starting', nextRunAt: null, lastCycle: null, lastError: null };
  const saveRuntime = async () => {
    if (scopedQuickSearch) return;
    await writeJsonAtomic(new URL(`data/runtime.${pidTag}.tmp`, root), new URL('data/runtime.json', root), runtime);
  };
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  process.once('SIGTERM', () => abort.abort());
  process.on('message', msg => { if (msg === 'stop') abort.abort(); });
  try {
    let previousRuntime = null;
    if (!scopedQuickSearch) {
      try { previousRuntime = JSON.parse(await readFile(new URL('data/runtime.json', root), 'utf8')); runtime.lastCycle = previousRuntime.lastCycle ?? null; } catch (error) { if (error.code !== 'ENOENT') throw error; }
      await saveRuntime();
    }
    const available = channels(process.env);
    if (!available.telegram) throw new Error('Configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID no .env antes de iniciar.');
    const usagePath = new URL('data/usage.json', root);
    const readJsonFile = async (path, fallback) => {
      try { return JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; return fallback; }
    };
    let usage = await readJsonFile(usagePath, { requests: 0 });
    const search = provider(process.env, () => reserveUsage(usage, config.requestBudget ?? 240, value => writeJsonAtomic(new URL(`data/usage.${pidTag}.tmp`, root), usagePath, value)), { signal: abort.signal });
    const statePath = new URL('data/alerts.json', root);
    let state = await readJsonFile(statePath, {});
    const save = value => writeJsonAtomic(new URL(`data/alerts.${pidTag}.tmp`, root), statePath, value);
    const adminAlertsPath = new URL('data/admin-alerts.json', root);
    let adminAlertState = await readJsonFile(adminAlertsPath, {});
    const saveAdminAlertState = value => writeJsonAtomic(new URL(`data/admin-alerts.${pidTag}.tmp`, root), adminAlertsPath, value);
    const digestStatePath = new URL('data/digest-state.json', root);
    let digestState = await readJsonFile(digestStatePath, {});
    const saveDigestState = value => writeJsonAtomic(new URL(`data/digest-state.${pidTag}.tmp`, root), digestStatePath, value);
    const loadHistoryRecords = async () => {
      try {
        const raw = await readFile(new URL('data/history.jsonl', root), 'utf8');
        const records = [];
        for (const line of raw.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try { const o = JSON.parse(line); if (o && Number.isFinite(o.price) && o.price > 0) records.push(o); } catch {}
        }
        return records;
      } catch {
        return [];
      }
    };
    const loadHistoryStats = async (routesList, tz) => {
      const records = await loadHistoryRecords();
      const routeById = new Map(routesList.map(r => [r.id, r]));
      const filtered = records.filter(o => {
        const route = o.routeId ? routeById.get(o.routeId) : null;
        if (!route) return true;
        return offerMatchesRoute(o, route) && matchesFilters(o, route);
      });
      return buildPriceStats(filtered, { timeZone: tz });
    };
    const sendAdminHealthAlerts = async ({ queryFailures = 0, found = 0, routesList = [] }) => {
      if (testAlert || scopedQuickSearch) return;
      const evaluated = evaluateAdminHealthAlerts({
        usageRequests: usage.requests ?? 0,
        requestBudget: config.requestBudget ?? 240,
        queryFailures,
        found,
        routes: routesList.map(r => ({ id: r.id, name: r.name, enabled: r.enabled, endDate: r.endDate, isExpired: dates(r).length === 0 })),
        prevState: adminAlertState
      });
      let anySent = false;
      for (const alertText of evaluated.alerts) {
        try { await available.telegram(alertText, null); anySent = true; } catch { console.error('Falha ao enviar alerta administrativo ao Telegram.'); }
      }
      if (!evaluated.alerts.length || anySent) {
        adminAlertState = evaluated.nextState;
        try { await saveAdminAlertState(adminAlertState); } catch {}
      }
    };
    let configuredRoutes = resolveRoutes(config);
    let hasCustomRoutes = Array.isArray(config.routes) && config.routes.length > 0;
    let showRouteHeader = configuredRoutes.length > 1;
    let cycleCount = 0;
    for (const route of configuredRoutes) {
      const filters = filterSummary(route);
      const isRoundTrip = route.tripType === 'round_trip';
      const tripDays = isRoundTrip ? (route.roundTripDays ?? diffDays(route.startDate, route.endDate)) : null;
      const tripLabel = isRoundTrip ? `ida e volta (${route.roundTripDays ? `${tripDays} ${tripDays === 1 ? 'dia' : 'dias'}` : `${route.startDate} → ${route.endDate}`})` : 'só de ida';
      const passengers = `${route.adults} ${route.adults === 1 ? 'adulto' : 'adultos'}`;
      const prefix = hasCustomRoutes ? `[${route.name}${route.enabled ? '' : ' · pausada'}] ` : '';
      console.log(`Monitor SerpApi com calendário ${prefix}(${tripLabel}): ${route.origins.join(', ')} ${isRoundTrip ? '⇄' : '→'} ${route.destinations.join(', ')} até ${route.endDate} (${passengers}); ${route.maxPrice === null ? 'sem valor ideal' : 'valor ideal R$ ' + route.maxPrice}${filters ? '; filtros: ' + filters : ''}.`);
    }
    if (testAlert) console.log('TESTE: qualquer preço, no máximo uma mensagem, sem alterar os alertas normais.');
    let resumedAfterWait = false;
    if (resumeMode && !testAlert && !process.argv.includes('--once') && !scopedQuickSearch && previousRuntime) {
      const intervalMs = config.intervalMinutes * 60000;
      const nowMs = Date.now();
      const prevNextMs = typeof previousRuntime.nextRunAt === 'string' ? Date.parse(previousRuntime.nextRunAt) : NaN;
      const prevFinishedMs = previousRuntime.lastCycle?.result === 'success' && typeof previousRuntime.lastCycle?.finishedAt === 'string'
        ? Date.parse(previousRuntime.lastCycle.finishedAt)
        : NaN;
      let targetMs = NaN;
      if (Number.isFinite(prevNextMs) && prevNextMs > nowMs) targetMs = prevNextMs;
      else if (Number.isFinite(prevFinishedMs)) targetMs = prevFinishedMs + intervalMs;
      const waitMs = Number.isFinite(targetMs) ? Math.min(targetMs - nowMs, intervalMs) : 0;
      if (waitMs > 5000) {
        runtime.phase = 'waiting';
        runtime.nextRunAt = new Date(nowMs + waitMs).toISOString();
        runtime.lastError = null;
        await saveRuntime();
        console.log(`Monitor retomado em espera; próxima consulta agendada para ${runtime.nextRunAt}.`);
        try { await sleep(waitMs, undefined, { signal: abort.signal }); } catch (error) { if (error.name !== 'AbortError') throw error; }
        resumedAfterWait = true;
      }
    }
    while (!abort.signal.aborted) {
      if (cycleCount > 0 || resumedAfterWait) {
        resumedAfterWait = false;
        try {
          const latest = JSON.parse(await readFile(new URL('config.json', root), 'utf8'));
          validate(latest);
          config = latest;
          configuredRoutes = resolveRoutes(config);
          hasCustomRoutes = Array.isArray(config.routes) && config.routes.length > 0;
          showRouteHeader = configuredRoutes.length > 1;
        } catch (reloadErr) {
          console.error('Aviso: mantendo configuração anterior neste ciclo:', reloadErr.message);
        }
        try {
          const freshUsage = await readJsonFile(usagePath, { requests: 0 });
          if (Number.isInteger(freshUsage?.requests) && freshUsage.requests >= (usage.requests ?? 0)) usage.requests = freshUsage.requests;
          state = await readJsonFile(statePath, state);
          adminAlertState = await readJsonFile(adminAlertsPath, adminAlertState);
          digestState = await readJsonFile(digestStatePath, digestState);
        } catch {}
      }
      cycleCount++;
      const scopedRoutes = routeChatArg
        ? configuredRoutes.filter(r => {
            const rc = String(r.telegramChatId ?? '').trim();
            return rc === routeChatArg || (includeDefaultRoute && !rc);
          })
        : configuredRoutes;
      const activeRoutes = scopedRoutes.filter(r => r.enabled).map(route => ({ route, days: dates(route) })).filter(item => item.days.length > 0);
      if (!activeRoutes.length) {
        await sendAdminHealthAlerts({ queryFailures: 0, found: 0, routesList: configuredRoutes });
        console.log('Período encerrado.');
        break;
      }
      if (usage.requests >= (config.requestBudget ?? 240)) {
        await sendAdminHealthAlerts({ queryFailures: 0, found: 0, routesList: configuredRoutes });
        console.log('Limite local de consultas atingido. Monitor encerrado.');
        break;
      }
      const priorPriceStats = await loadHistoryStats(configuredRoutes, config.timezone);
      const startedAt = new Date().toISOString();
      runtime = { ...runtime, phase: 'running', nextRunAt: null, startedAt, lastError: null };
      await saveRuntime();
      let failures = 0, found = 0, alertFailures = 0, alertsSent = 0;
      let testSent = false;
      const pendingAlerts = [];
      const eligible = [];
      const detailsLimit = testAlert ? 1 : (config.maxDetailsPerCycle ?? 3);
      const totalPairs = activeRoutes.reduce((sum, { route }) => sum + route.origins.reduce((acc, o) => acc + route.destinations.filter(d => d !== o).length, 0), 0);
      const skipCalendar = !testAlert && activeRoutes.every(({ days }) => days.length === 1) && totalPairs <= detailsLimit;
      let selected;
      if (skipCalendar) {
        selected = [];
        for (const { route, days } of activeRoutes) {
          const isRoundTrip = route.tripType === 'round_trip';
          const returnDate = isRoundTrip ? (Number.isInteger(route.roundTripDays) ? addDays(days[0], route.roundTripDays) : route.endDate) : undefined;
          for (const origin of route.origins) {
            for (const destination of route.destinations) {
              if (origin === destination) continue;
              selected.push({ route, routeId: route.id, origin, destination, day: days[0], ...(returnDate ? { returnDate } : {}) });
            }
          }
        }
        console.log(`Busca direta (data única): ${selected.length} combinações enviadas sem consulta prévia de calendário.`);
      } else {
        for (const { route, days } of activeRoutes) {
          if (abort.signal.aborted) break;
          const isRoundTrip = route.tripType === 'round_trip';
          const effectiveRoundTripDays = isRoundTrip ? (route.roundTripDays ?? diffDays(route.startDate, route.endDate)) : null;
          for (const origin of route.origins) {
            if (abort.signal.aborted || usage.requests >= (config.requestBudget ?? 240)) break;
            for (const destination of route.destinations) {
              if (abort.signal.aborted || usage.requests >= (config.requestBudget ?? 240)) break;
              if (origin === destination) continue;
              try {
                const prices = await search.calendar(route, destination, days[0], days.at(-1), origin);
                await appendFile(new URL('data/calendar.jsonl', root), JSON.stringify({ checkedAt: new Date().toISOString(), routeId: route.id, routeName: route.name, origin, destination, tripType: route.tripType, ...(isRoundTrip ? { roundTripDays: effectiveRoundTripDays } : {}), prices }) + '\n');
                eligible.push(...candidates(prices, destination, days, Infinity, effectiveRoundTripDays, origin).map(item => ({ ...item, routeId: route.id, route })));
              } catch { failures++; console.error(`Falha no calendário ${showRouteHeader ? `[${route.name}] ` : ''}${origin} → ${destination}; confira conexão, chave, cota e limite local.`); }
            }
          }
        }
        selected = prioritize(eligible, detailsLimit);
        console.log(`Calendário: ${eligible.length} combinações elegíveis; ${selected.length} selecionadas para confirmação (menores preços).`);
      }
      for (const { route, origin, day, destination, returnDate } of selected) {
        if (abort.signal.aborted || usage.requests >= (config.requestBudget ?? 240)) break;
        const searchOrigin = origin ?? route.origin;
        try {
          const offers = await search(route, destination, day, returnDate ?? null, searchOrigin);
          const validOffers = [];
          for (const raw of offers) {
            const offer = normalize(raw);
            if (!offer || offer.origin !== searchOrigin || offer.destination !== destination || offer.departure.slice(0, 10) !== day || !isFutureDeparture(offer.departure, route.timezone)) continue;
            validOffers.push({ raw, offer });
          }
          if (returnDate && !testAlert && typeof search.returnFlights === 'function' && validOffers.length) {
            const matching = validOffers.filter(item => matchesFilters(item.offer, route));
            const pool = matching
              .filter(item => typeof item.raw?.departure_token === 'string' && item.raw.departure_token.trim())
              .sort((a, b) => a.offer.price - b.offer.price || a.offer.stops - b.offer.stops);
            const seenTokens = new Set();
            const topForReturn = [];
            for (const item of pool) {
              if (topForReturn.length >= 2) break;
              if (seenTokens.has(item.raw.departure_token)) continue;
              seenTokens.add(item.raw.departure_token);
              topForReturn.push(item);
            }
            for (const item of topForReturn) {
              if (abort.signal.aborted || usage.requests >= (config.requestBudget ?? 240)) break;
              try {
                const retRawList = await search.returnFlights(route, destination, day, returnDate, item.raw.departure_token, searchOrigin);
                const parsedReturns = [];
                for (const retRaw of retRawList) {
                  const leg = normalizeReturnLeg(retRaw);
                  if (!leg) continue;
                  const retPrice = Number.isFinite(retRaw?.price) && retRaw.price > 0 ? retRaw.price : Infinity;
                  const fits = matchesLegFilters(leg, route) && inClockWindow(leg.departure, route.returnTimeStart ?? null, route.returnTimeEnd ?? null);
                  parsedReturns.push({ price: retPrice, leg, fits });
                }
                const matchingReturns = parsedReturns.filter(r => r.fits);
                const candidatesRet = matchingReturns.length ? matchingReturns : parsedReturns;
                let bestRet = null;
                for (const cand of candidatesRet) {
                  if (!bestRet || cand.price < bestRet.price || (cand.price === bestRet.price && cand.leg.stops < bestRet.leg.stops) || (cand.price === bestRet.price && cand.leg.stops === bestRet.leg.stops && (cand.leg.durationMinutes ?? Infinity) < (bestRet.leg.durationMinutes ?? Infinity))) {
                    bestRet = cand;
                  }
                }
                if (bestRet) item.offer.returnLeg = bestRet.leg;
              } catch {}
            }
          }
          for (const { offer } of validOffers) {
            const checkedAt = new Date().toISOString();
            const tcField = (route.travelClass ?? 1) > 1 ? { travelClass: route.travelClass } : {};
            await appendFile(new URL('data/history.jsonl', root), JSON.stringify({ checkedAt, environment: 'serpapi', routeId: route.id, routeName: route.name, tripType: route.tripType, ...(returnDate ? { returnDate } : {}), ...tcField, adults: route.adults, ...offer }) + '\n');
            if (!testAlert && !matchesFilters(offer, route)) continue;
            found++;
            const priceInsight = priceInsightFor({ ...offer, checkedAt, adults: route.adults, ...tcField, routeId: route.id, tripType: route.tripType, ...(returnDate ? { returnDate } : {}) }, priorPriceStats, { strictLowerThanHistory: true, currentDay: today(route.timezone), timeZone: route.timezone });
            const quoted = { ...offer, adults: route.adults, ...tcField, ...(returnDate ? { returnDate } : {}), ...(showRouteHeader ? { routeName: route.name } : {}), ...(Number.isFinite(route.maxPrice) ? { targetPrice: route.maxPrice } : {}), ...(priceInsight ? { priceInsight } : {}) };
            if (testAlert) {
              try {
                await available.telegram('[TESTE — QUALQUER PREÇO]\n' + message(quoted), route.telegramChatId ?? null);
                testSent = true; alertsSent++;
                console.log(`Teste aceito pelo Telegram: R$ ${offer.price.toFixed(2)}. Confira a conversa com o bot.`);
              } catch { alertFailures++; console.error('Falha no envio do teste ao Telegram.'); }
              break;
            }
            const routePrefix = hasCustomRoutes ? `r:${route.id}:` : '';
            const chatSuffix = route.telegramChatId ? `c${route.telegramChatId}:` : '';
            const classSuffix = (route.travelClass ?? 1) > 1 ? `tc${route.travelClass}:` : '';
            const key = returnDate
              ? `serpapi:link-v1:${routePrefix}${chatSuffix}${classSuffix}rt:${returnDate}:a${route.adults}:${offer.key}`
              : route.adults === 1 && !routePrefix && !chatSuffix && !classSuffix ? `serpapi:link-v1:${offer.key}` : `serpapi:link-v1:${routePrefix}${chatSuffix}${classSuffix}a${route.adults}:${offer.key}`;
            const inTarget = Number.isFinite(route.maxPrice) && offer.price <= route.maxPrice;
            const isFlashDrop = Boolean(priceInsight?.isFlashDrop);
            pendingAlerts.push({ key, price: offer.price, departure: offer.departure, inTarget, isFlashDrop, quoted, chatId: route.telegramChatId ?? null, routeId: route.id, searchUrl: flightLink(quoted) });
          }
        } catch { failures++; console.error(`Falha na consulta ${showRouteHeader ? `[${route.name}] ` : ''}${day}${returnDate ? ' (volta ' + returnDate + ')' : ''} ${searchOrigin} ${returnDate ? '⇄' : '→'} ${destination}; será tentada no próximo ciclo.`); }
        await sleep(250);
      }
      if (!testAlert && pendingAlerts.length) {
        if (isQuietHours(config)) {
          console.log(`Horário de silêncio ativo (${config.quietHoursStart}–${config.quietHoursEnd}): ${pendingAlerts.length} alertas no Telegram adiados.`);
        } else {
          const minDrop = config.minPriceDrop ?? 0;
          const maxAlerts = config.maxAlertsPerCycle ?? 5;
          const uniquePending = new Map();
          for (const item of pendingAlerts) {
            if (!uniquePending.has(item.key) || item.price < uniquePending.get(item.key).price) uniquePending.set(item.key, item);
          }
          const actionable = [...uniquePending.values()]
            .filter(item => Object.keys(available).some(ch => shouldAlert(state[item.key]?.[ch], item.price, minDrop)))
            .sort((a, b) => Number(b.inTarget) - Number(a.inTarget) || Number(b.isFlashDrop) - Number(a.isFlashDrop) || a.price - b.price || a.departure.localeCompare(b.departure));
          const byRecipient = new Map();
          for (const item of actionable) {
            const rk = item.chatId ?? '__default__';
            if (!byRecipient.has(rk)) byRecipient.set(rk, []);
            byRecipient.get(rk).push(item);
          }
          let totalOmitted = 0;
          for (const [recipientKey, items] of byRecipient) {
            if (abort.signal.aborted) break;
            const toSend = items.slice(0, maxAlerts);
            const omitted = items.length - toSend.length;
            totalOmitted += omitted;
            for (const [index, item] of toSend.entries()) {
              if (abort.signal.aborted) break;
              const panelWord = recipientKey === '__default__' ? 'no painel local' : 'no seu painel';
              const suffix = omitted > 0 && index === toSend.length - 1
                ? `\n\nℹ️ +${omitted} ${omitted === 1 ? 'outra oferta deste ciclo foi salva' : 'outras ofertas deste ciclo foram salvas'} ${panelWord}.`
                : '';
              const text = message(item.quoted) + suffix;
              const inlineRows = [];
              if (item.searchUrl && item.searchUrl.startsWith('https://')) {
                inlineRows.push([{ text: '✈️ Ver voos no Google Voos', url: item.searchUrl }]);
              }
              if (item.routeId && item.routeId.length <= 44) {
                inlineRows.push([
                  { text: '🔕 Pausar viagem', callback_data: `alert:pause:${item.routeId}` },
                  { text: '💰 Baixar alvo (-10%)', callback_data: `alert:drop10:${item.routeId}` }
                ]);
                inlineRows.push([
                  { text: '🗓️ Melhores ofertas desta viagem', callback_data: `alert:best:${item.routeId}` }
                ]);
              }
              const replyMarkup = inlineRows.length ? { inline_keyboard: inlineRows } : null;
              for (const [name, send] of Object.entries(available)) {
                try {
                  const sent = await deliverAlert({ state, key: item.key, channel: name, price: item.price, text, send: msg => send(msg, item.chatId, replyMarkup ? { replyMarkup } : null), persist: save, minPriceDrop: minDrop });
                  if (sent) {
                    alertsSent++;
                    console.log(`Alerta aceito pelo serviço ${name}: R$ ${item.price}.`);
                    try {
                      await appendFile(new URL('data/sent-alerts.jsonl', root), JSON.stringify({
                        sentAt: new Date().toISOString(),
                        kind: 'offer',
                        routeName: item.quoted.routeName || `${item.quoted.origin} ${item.quoted.returnDate ? '⇄' : '→'} ${item.quoted.destination}`,
                        origin: item.quoted.origin,
                        destination: item.quoted.destination,
                        departure: item.quoted.departure,
                        returnDate: item.quoted.returnDate ?? null,
                        price: item.price,
                        recipient: item.chatId ? `Usuário …${String(item.chatId).slice(-4)}` : 'Admin'
                      }) + '\n');
                    } catch {}
                  }
                } catch { alertFailures++; console.error(`Falha no envio ou gravação do alerta ${name}; será tentado quando a oferta reaparecer. Pode haver repetição se o envio foi aceito e a gravação falhou.`); }
              }
            }
          }
          if (totalOmitted > 0) console.log(`Limite de alertas por ciclo (${maxAlerts}): ${totalOmitted} ofertas adicionais mantidas apenas no painel.`);
        }
      }
      if (!testAlert && !routeChatArg && !isQuietHours(config)) {
        const currentRecords = await loadHistoryRecords();
        const evaluatedDigest = evaluateDailyDigests({
          routes: configuredRoutes,
          records: currentRecords,
          timezone: config.timezone,
          prevState: digestState
        });
        let digestSentAny = false;
        const deliveredDigestState = { ...digestState };
        for (const item of evaluatedDigest.digests) {
          try {
            await available.telegram(item.text, item.chatId);
            digestSentAny = true;
            if (evaluatedDigest.nextState[item.routeId]) deliveredDigestState[item.routeId] = evaluatedDigest.nextState[item.routeId];
            try {
              await appendFile(new URL('data/sent-alerts.jsonl', root), JSON.stringify({
                sentAt: new Date().toISOString(),
                kind: 'digest',
                routeName: item.routeName || item.routeId,
                origin: item.origin || '',
                destination: item.destination || '',
                departure: item.departure || '',
                returnDate: item.returnDate ?? null,
                price: item.price ?? null,
                recipient: item.chatId ? `Usuário …${String(item.chatId).slice(-4)}` : 'Admin'
              }) + '\n');
            } catch {}
          } catch { console.error('Falha ao enviar resumo diário ao Telegram.'); }
        }
        if (digestSentAny) {
          digestState = deliveredDigestState;
          try { await saveDigestState(digestState); } catch {}
        }
      }
      if (!routeChatArg) await sendAdminHealthAlerts({ queryFailures: failures, found, routesList: configuredRoutes });
      if (!testAlert && !routeChatArg) {
        try { await rotateDataLogs(root); } catch {}
      }
      const once = testAlert || process.argv.includes('--once');
      runtime.lastCycle = cycleResult({ startedAt, found, queryFailures: failures, alertFailures, alertsSent, interrupted: abort.signal.aborted });
      runtime.phase = once || abort.signal.aborted ? 'stopped' : 'waiting';
      runtime.nextRunAt = runtime.phase === 'waiting' ? new Date(Date.now() + config.intervalMinutes * 60000).toISOString() : null;
      await saveRuntime();
      console.log(`${new Date().toISOString()}: ${found} ofertas confirmadas; ${failures} consultas com erro; ${alertFailures} alertas com falha; ${alertsSent} alertas concluídos; ${usage.requests}/${config.requestBudget ?? 240} tentativas usadas neste projeto.`);
      if (testAlert) { if (!testSent) { console.error('Nenhuma mensagem de teste enviada; não foi possível obter e enviar uma oferta válida.'); process.exitCode = 1; } break; }
      if (process.argv.includes('--once')) { if (failures || alertFailures || abort.signal.aborted) process.exitCode = 1; break; }
      try { await sleep(config.intervalMinutes * 60000, undefined, { signal: abort.signal }); } catch (error) { if (error.name !== 'AbortError') throw error; }
    }
  } catch (error) { runtime.phase = 'error'; runtime.lastError = error.message; console.error(error.message); process.exitCode = 1; } finally {
    runtime = { ...runtime, phase: runtime.phase === 'error' ? 'error' : 'stopped', nextRunAt: null };
    try { await saveRuntime(); } catch { console.error('Falha ao salvar status do monitor.'); process.exitCode = 1; }
    await release();
    if (process.connected) process.disconnect();
  }
  }
}
