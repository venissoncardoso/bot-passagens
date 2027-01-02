import { alertPriority, deliverySignature, enqueue, flushDeferred, waitWithAlerts } from './deferred-alerts.js';
import { flightPowersBalance } from './flightpowers-quota.js';
import { cycleMeter, mergeConsumption, readConsumption, consumptionReport } from './consumption.js';
import { quotaOverview } from './quotas.js';
import { chooseProvider, failureDelay, itineraryKey } from './provider-routing.js';
import { providerSettings } from './provider-settings.js';
import { syncAccount, cycleLimit, dueRoutes, groupRoutes, scheduleKey, nextWait } from './economy.js';
import { confirmReturns } from './return-search.js';
import { readHistoryRecords, appendQuote } from './history.js';
import { acquireLock, waitForCycle } from './lock.js';
import { readFile, mkdir, appendFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { dates, today, addDays, diffDays, validate, normalize, message, flightLink, shouldAlert, isFutureDeparture, isQuietHours, matchesFilters, confirmedTrip, offerMatchesRoute, filterSummary, resolveRoutes, belongsToChat } from './core.js';
import { deliverAlert, cycleResult, significantDrop } from './alerts.js';
import { provider, channels } from './services.js';
import { candidates, prioritize, reserveUsage, confirmationCost, fitConfirmations } from './planner.js';
import { evaluateAdminHealthAlerts, notifyQuotaRisk } from './health-alerts.js';
import { buildPriceStats, priceInsightFor, fareAdvice } from './price-insights.js';
import { evaluateDailyDigests } from './daily-digest.js';
import { rotateDataLogs } from './log-rotation.js';

const root = new URL('../', import.meta.url);
if (process.platform !== 'win32') process.umask(0o077);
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
  const initialProvider = config.flightProvider ?? 'serpapi';
  const automatic = initialProvider === 'auto' && !testAlert;
  let backend = providerSettings(config);
  await mkdir(new URL('data/', root), { recursive: true });
  const lockPath = new URL('data/monitor.lock', root);
  let release, releaseCycle;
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
  let runtime = { provider: backend.id, phase: 'starting', nextRunAt: null, lastCycle: null, lastError: null };
  let progress = Date.now();
  const heartbeat = setInterval(() => {
    if (process.connected) process.send?.({ type:'heartbeat', phase:runtime.phase, nextRunAt:runtime.nextRunAt, progress }, () => {});
  }, 20000);
  heartbeat.unref();
  const saveRuntime = async () => {
    progress = Date.now();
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
      try {
        previousRuntime = JSON.parse(await readFile(new URL('data/runtime.json', root), 'utf8'));
        if ((previousRuntime?.provider ?? 'serpapi') !== backend.id) previousRuntime = {};
        if (automatic) runtime.selectedProvider = previousRuntime.selectedProvider;
        runtime.lastDeferred = previousRuntime.lastDeferred;
        runtime.lastCycle = previousRuntime.lastCycle ?? null;
        if (Array.isArray(previousRuntime.recentCycles)) runtime.recentCycles = previousRuntime.recentCycles.slice(-7);
        if (Array.isArray(previousRuntime.cycleCosts)) runtime.cycleCosts = previousRuntime.cycleCosts.slice(-7);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      await saveRuntime();
    }
    const available = channels(process.env);
    if (!available.telegram) throw new Error('Configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID no .env antes de iniciar.');
    let usagePath = new URL(backend.usage, root);
    const readJsonFile = async (path, fallback) => {
      try { return JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; return fallback; }
    };
    let usage;
    const once = testAlert || process.argv.includes('--once');
    if (initialProvider === 'searchapi' && (!once || scopedQuickSearch || testAlert)) throw Error('SearchApi é uma reserva sem renovação. Use o modo automático ou uma consulta manual única.');
    const tickMinutes = () => config.economyEnabled ? Math.min(config.intervalMinutes, 360) : config.intervalMinutes;
    let ceiling;
    const limit = () => ceiling;
    const saveUsage = value => writeJsonAtomic(new URL(`data/usage.${pidTag}.tmp`, root), usagePath, value);
    let meter;
    const saved = (count = 1) => { meter.reuse(count); usage.saved = (usage.saved ?? 0) + count; };
    let reserved = 0;
    const remaining = () => limit() - usage.requests;
    let bundled = backend.id === 'flightpowers';
    const adapters = new Map();
    const adapter = () => {
      if (!adapters.has(backend.id)) adapters.set(backend.id, makeAdapter());
      return adapters.get(backend.id);
    };
    const makeAdapter = () => provider(process.env, () => reserveUsage(usage, limit(), async value => {
      if (automatic && backend.id === 'searchapi') value.lastEmergencyAt = new Date().toISOString();
      if (config.economyEnabled && usage.daily) usage.daily.spent++;
      progress = Date.now();
      await saveUsage(value);
      meter.reserve();
    }), {
      getLimit: limit, onUsage: (state, reservedNow) => {
        progress = Date.now();
        if (reservedNow) meter.reserve();
        usage = state;
        ceiling = Math.min(ceiling, state.requests + flightPowersBalance(state).available);
      },
      providerName: backend.id, signal: abort.signal, canRetry: () => remaining() > reserved,
      cacheEnabled: () => config.economyEnabled && !testAlert,
      onHit: () => { meter.cacheHit(); usage.saved = (usage.saved ?? 0) + 1; }
    });
    let search = adapter();
    const routingPath = new URL('data/provider-routing.json', root);
    const saveRouting = value => writeJsonAtomic(new URL(`data/routing.${pidTag}.tmp`, root), routingPath, value);
    const statePath = new URL('data/alerts.json', root);
    let state;
    const save = value => writeJsonAtomic(new URL(`data/alerts.${pidTag}.tmp`, root), statePath, value);
    const adminPath = () => new URL(backend.id === 'serpapi' ? 'data/admin-alerts.json' : 'data/admin-alerts-' + backend.id + '.json', root);
    let adminAlertsPath = adminPath(), adminAlertState;
    const saveAdminAlertState = value => writeJsonAtomic(new URL(`data/admin-alerts.${pidTag}.tmp`, root), adminAlertsPath, value);
    const digestStatePath = new URL('data/digest-state.json', root);
    let digestState;
    const saveDigestState = value => writeJsonAtomic(new URL(`data/digest-state.${pidTag}.tmp`, root), digestStatePath, value);
    const loadHistoryStats = async (routesList, tz) => {
      const records = await readHistoryRecords(root);
      const routeById = new Map(routesList.map(r => [r.id, r]));
      const filtered = records.filter(o => {
        const route = o.routeId ? routeById.get(o.routeId) : null;
        if (!route || !confirmedTrip(o)) return false;
        return offerMatchesRoute(o, route) && matchesFilters(o, route);
      });
      const previousPrices = new Map();
      const lastChecks = new Map();
      for (const o of filtered) {
        previousPrices.set(itineraryKey(o,routeById.get(o.routeId)),o.price);
        lastChecks.set(JSON.stringify([o.routeId,o.origin,o.destination]),Date.parse(o.checkedAt));
      }
      return { lastChecks, previousPrices, priorPriceStats: buildPriceStats(filtered, { timeZone: tz }), dateStats: buildPriceStats(filtered, { timeZone: tz, byDate: true }) };
    };
    const sendAdminHealthAlerts = async ({ queryFailures = 0, found = 0, routesList = [] }) => {
      if (testAlert || scopedQuickSearch) return;
      const evaluated = evaluateAdminHealthAlerts({
        usageRequests: usage.requests ?? 0,
        requestBudget: backend.budget,
        queryFailures,
        found,
        routes: routesList.map(r => ({ id: r.id, name: r.name, enabled: r.enabled, endDate: r.endDate, isExpired: dates(r).length === 0 })),
        prevState: adminAlertState
      });
      let allSent = true;
      for (const alertText of evaluated.alerts) {
        try { await available.telegram(automatic ? backend.label + ' · ' + alertText : alertText, null); }
        catch (error) {
          allSent = false;
          console.error('Falha ao enviar alerta administrativo ao Telegram:', error.message);
        }
      }
      if (!evaluated.alerts.length || allSent) {
        try {
          await saveAdminAlertState(evaluated.nextState);
          adminAlertState = evaluated.nextState;
        } catch (error) {
          console.error('Falha ao salvar estado dos alertas administrativos:', error.message);
        }
      }
    };
    const sendForecast = async history => {
      if (once || scopedQuickSearch || abort.signal.aborted || isQuietHours(config) || backend.id === 'searchapi') return;
      try {
        const quotas = await quotaOverview(config, process.env, async () => usage, [backend.id]);
        const report = consumptionReport(history ?? await readConsumption(root), quotas, [], config.timezone);
        const next = await notifyQuotaRisk(report, adminAlertState, text => available.telegram(text, null));
        if (next !== adminAlertState) {
          adminAlertState = next;
          await saveAdminAlertState(next);
        }
      } catch { console.warn('Não foi possível concluir o aviso preventivo de cota.'); }
    };
    const sendDigests = async () => {
      if (!testAlert && !routeChatArg && !isQuietHours(config)) {
        const currentRecords = await readHistoryRecords(root);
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
            } catch (error) { console.error('Falha ao registrar resumo diário enviado:', error.message); }
          } catch { console.error('Falha ao enviar resumo diário ao Telegram.'); }
        }
        if (digestSentAny) {
          try {
            await saveDigestState(deliveredDigestState);
            digestState = deliveredDigestState;
          } catch (error) {
            console.error('Falha ao salvar estado dos resumos diários:', error.message);
          }
        }
      }
    };
    let configuredRoutes = resolveRoutes(config);
    let hasCustomRoutes = Array.isArray(config.routes) && config.routes.length > 0;
    let showRouteHeader = configuredRoutes.length > 1;
    let cycleCount = 0;
    let switches = 0;
    for (const route of configuredRoutes) {
      const filters = filterSummary(route);
      const isRoundTrip = route.tripType === 'round_trip';
      const tripDays = isRoundTrip ? (route.roundTripDays ?? diffDays(route.startDate, route.endDate)) : null;
      const tripLabel = isRoundTrip ? `ida e volta (${route.roundTripDays ? `${tripDays} ${tripDays === 1 ? 'dia' : 'dias'}` : `${route.startDate} → ${route.endDate}`})` : 'só de ida';
      const passengers = `${route.adults} ${route.adults === 1 ? 'adulto' : 'adultos'}`;
      const prefix = hasCustomRoutes ? `[${route.name}${route.enabled ? '' : ' · pausada'}] ` : '';
      console.log(`Monitor ${backend.label} com calendário ${prefix}(${tripLabel}): ${route.origins.join(', ')} ${isRoundTrip ? '⇄' : '→'} ${route.destinations.join(', ')} até ${route.endDate} (${passengers}); ${route.maxPrice === null ? 'sem valor ideal' : 'valor ideal R$ ' + route.maxPrice}${filters ? '; filtros: ' + filters : ''}.`);
    }
    if (testAlert) console.log('TESTE: qualquer preço, no máximo uma mensagem, sem alterar os alertas normais.');
    const queuePath = new URL('data/deferred-alerts.json',root);
    const readQueue = () => readJsonFile(queuePath,[]);
    const saveQueue = entries => writeJsonAtomic(new URL('data/deferred-alerts.'+pidTag+'.tmp',root),queuePath,entries);
    async function sendOffers(pendingAlerts,config,state) {
      let alertsSent = 0, alertFailures = 0;
      const retry = [];
      const minDrop = config.minPriceDrop ?? 0;
      const maxAlerts = config.maxAlertsPerCycle ?? 5;
      const uniquePending = new Map();
      for (const item of pendingAlerts) {
        if (!uniquePending.has(item.key) || item.price < uniquePending.get(item.key).price) uniquePending.set(item.key, item);
      }
      const actionable = [...uniquePending.values()]
        .filter(item => Object.keys(available).some(ch => shouldAlert(state[item.key]?.[ch], item.price, minDrop)))
        .sort(alertPriority);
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
          const notice = item.deferred
            ? '🌙 Oferta observada durante o silêncio em ' + new Date(item.checkedAt).toLocaleString('pt-BR',{timeZone:config.timezone}) + '. Preço sujeito a confirmação.\n\n'
            : '';
          const text = notice + message(item.quoted) + suffix;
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
                    kind: 'offer', deferred: Boolean(item.deferred),
                    routeName: item.quoted.routeName || `${item.quoted.origin} ${item.quoted.returnDate ? '⇄' : '→'} ${item.quoted.destination}`,
                    origin: item.quoted.origin,
                    destination: item.quoted.destination,
                    departure: item.quoted.departure,
                    returnDate: item.quoted.returnDate ?? null,
                    price: item.price,
                    recipient: item.chatId ? `Usuário …${String(item.chatId).slice(-4)}` : 'Admin'
                  }) + '\n');
                } catch (error) { console.error('Falha ao registrar alerta enviado:', error.message); }
              }
            } catch { retry.push(item); alertFailures++; console.error(`Falha no envio ou gravação do alerta ${name}; será tentado quando a oferta reaparecer. Pode haver repetição se o envio foi aceito e a gravação falhou.`); }
          }
        }
      }
      if (totalOmitted > 0) console.log(`Limite de alertas por ciclo (${maxAlerts}): ${totalOmitted} ofertas adicionais mantidas apenas no painel.`);
      return {alertsSent,alertFailures,retry};
    }
    async function inspectQueue(locked = false) {
      let unlock;
      try {
        if (once || scopedQuickSearch || !(await readQueue()).length) return false;
        if (!locked) {
          unlock = await waitForCycle(new URL('data/cycle.lock',root),abort.signal);
          if (!unlock) return false;
        }
        const latest = JSON.parse(await readFile(new URL('config.json',root),'utf8'));
        validate(latest);
        if (isQuietHours(latest)) return true;
        const currentState = await readJsonFile(statePath,{});
        await flushDeferred({
          queue:await readQueue(),config:latest,routes:resolveRoutes(latest),
          records:await readHistoryRecords(root),state:currentState,save:items=>abort.signal.aborted ? undefined : saveQueue(items),
          send:async items=>{
            const result = await sendOffers(items,latest,currentState);
            runtime.lastDeferred = {at:new Date().toISOString(),sent:result.alertsSent,failed:result.alertFailures};
            await saveRuntime();
            return result.retry;
          }
        });
        return (await readQueue()).length > 0;
      } catch {
        console.error('Falha ao conferir alertas noturnos. Fila preservada para nova tentativa.');
        return true;
      } finally { await unlock?.(); }
    }
    const waitMonitor = ms => waitWithAlerts(ms,{signal:abort.signal,sleep,flush:inspectQueue});
    let resumedAfterWait = false;
    if (resumeMode && !testAlert && !process.argv.includes('--once') && !scopedQuickSearch && previousRuntime) {
      const intervalMs = tickMinutes() * 60000;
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
        try { await waitMonitor(waitMs); } catch (error) { if (error.name !== 'AbortError') throw error; }
        resumedAfterWait = true;
      }
    }
    while (!abort.signal.aborted) {
      releaseCycle = await waitForCycle(new URL('data/cycle.lock', root), abort.signal);
      if (!releaseCycle) break;
      if (cycleCount > 0 || resumedAfterWait) {
        resumedAfterWait = false;
        try {
          const latest = JSON.parse(await readFile(new URL('config.json', root), 'utf8'));
          validate(latest);
          if ((latest.flightProvider ?? 'serpapi') !== initialProvider) {
            console.error('Provedor alterado. Reinicie o monitor para usar a nova configuração.');
            break;
          }
          config = latest;
          configuredRoutes = resolveRoutes(config);
          hasCustomRoutes = Array.isArray(config.routes) && config.routes.length > 0;
          showRouteHeader = configuredRoutes.length > 1;
        } catch (reloadErr) {
          console.error('Aviso: mantendo configuração anterior neste ciclo:', reloadErr.message);
        }
      }
      await inspectQueue(true);
      // Toda leitura compartilhada precisa refletir o último ciclo concluído.
      backend = providerSettings(config);
      usagePath = new URL(backend.usage, root);
      adminAlertsPath = adminPath();
      bundled = backend.id === 'flightpowers';
      search = adapter();
      const routing = automatic ? await readJsonFile(routingPath, { until: {} }) : null;
      let retryDelay = 0;
      const noteFailure = error => {
        if (!automatic || abort.signal.aborted) return;
        retryDelay = Math.max(retryDelay, failureDelay(error));
        if (retryDelay) ceiling = usage.requests;
      };
      usage = await readJsonFile(usagePath, { requests: 0 });
      state = await readJsonFile(statePath, {});
      adminAlertState = await readJsonFile(adminAlertsPath, {});
      digestState = await readJsonFile(digestStatePath, {});
      reserved = 0;
      cycleCount++;
      const scopedRoutes = routeChatArg
        ? configuredRoutes.filter(r => belongsToChat(r, routeChatArg, includeDefaultRoute))
        : configuredRoutes;
      const active = scopedRoutes.filter(r => r.enabled).map(route => ({ route, days: dates(route) })).filter(item => item.days.length > 0);
      if (!active.length) {
        await sendAdminHealthAlerts({ queryFailures: 0, found: 0, routesList: configuredRoutes });
        console.log('Período encerrado.');
        break;
      }
      const economy = config.economyEnabled && !testAlert;
      const schedulePath = new URL('data/schedule.json', root);
      const schedule = economy ? await readJsonFile(schedulePath, {}) : {};
      if (economy && !once) {
        try {
          const quotas = await quotaOverview(config, process.env, async () => usage, [backend.id]);
          const report = consumptionReport(await readConsumption(root), quotas, [], config.timezone);
          for (const item of active) item.intervalFactor = report.providers[0].intervalFactor;
        } catch {
          console.warn('Projeção indisponível. Mantendo os intervalos normais.');
        }
      }
      let due = economy && !once ? dueRoutes(active, schedule) : active;
      if (config.economyEnabled && search.account && due.length && !(routing?.until?.serpapi > Date.now())) {
        if (!await syncAccount(usage, search.account)) console.warn('Saldo remoto indisponível. Mantendo o contador local.');
      }
      ceiling = cycleLimit(usage, { ...config, requestBudget: backend.budget }, { quick: scopedQuickSearch, manual: once });
      if (bundled) {
        const balance = flightPowersBalance(usage);
        ceiling = balance.verify && !scopedQuickSearch ? usage.requests + 1 : Math.min(ceiling, usage.requests + balance.available);
      }
      if (config.economyEnabled && !bundled) await saveUsage(usage);
      if (automatic && due.length) {
        const choice = await chooseProvider({ config, due, primary: usage, ceiling, routing,
          env: process.env, quick: scopedQuickSearch || testAlert,
          readUsage: candidate => readJsonFile(new URL(candidate.usage, root), { requests: 0 }) });
        if (choice.backend) {
          if (choice.emergency) due = [choice.emergency];
          backend = choice.backend;
          usagePath = new URL(backend.usage, root);
          adminAlertsPath = adminPath();
          adminAlertState = await readJsonFile(adminAlertsPath, {});
          usage = choice.usage;
          ceiling = choice.limit;
          bundled = backend.id === 'flightpowers';
          search = adapter();
        }
        if (!choice.id || choice.paused) ceiling = usage.requests;
        if (!choice.paused && !scopedQuickSearch) {
          const current = choice.id ?? 'waiting';
          runtime.selectedProvider = current;
          if ((routing.last ?? 'serpapi') !== current) {
            const label = choice.id ? backend.label : 'buscas em espera';
            try {
              await available.telegram(`Radar automático · ${label} — ${choice.reason ?? 'SerpAPI disponível novamente'}.`, null);
              routing.last = current;
              await saveRouting(routing);
            } catch { console.error('Falha ao registrar a troca de provedor.'); }
          }
        }
      }
      const baseline = usage.requests;
      const savedBefore = usage.saved ?? 0;
      if (automatic && due.length && !scopedQuickSearch && remaining() <= 0) runtime.selectedProvider = 'waiting';
      if (config.economyEnabled && (!due.length || (search.account && remaining() <= 0)) && !once) {
        if (remaining() <= 0) await sendAdminHealthAlerts({ queryFailures: 0, found: 0, routesList: configuredRoutes });
        await sendForecast();
        await sendDigests();
        switches = 0;
        const wait = nextWait(active, schedule, Math.min(tickMinutes(), remaining() <= 0 ? 60 : 360) * 60000);
        runtime.phase = 'waiting';
        runtime.nextRunAt = new Date(Date.now() + wait).toISOString();
        await saveRuntime();
        await releaseCycle();
        releaseCycle = null;
        try { await waitMonitor(wait); }
        catch (error) { if (error.name !== 'AbortError') throw error; }
        continue;
      }
      const activeRoutes = economy ? groupRoutes(due) : due;
      if (automatic && backend.id === 'searchapi') activeRoutes.splice(1);
      if (usage.requests >= limit()) {
        await sendAdminHealthAlerts({ queryFailures: 0, found: 0, routesList: configuredRoutes });
        if (scopedQuickSearch) process.exitCode = config.economyEnabled ? 2 : 1;
        else if (config.economyEnabled && once) process.exitCode = 1;
        console.log('Limite local de consultas atingido. Monitor encerrado.');
        break;
      }
      const { lastChecks, previousPrices, priorPriceStats, dateStats } = await loadHistoryStats(configuredRoutes, config.timezone);
      meter = cycleMeter();
      const startedAt = new Date().toISOString();
      runtime = { ...runtime, phase: 'running', nextRunAt: null, startedAt, lastError: null };
      await saveRuntime();
      let failures = 0, found = 0, alertFailures = 0, alertsSent = 0;
      let deferredCount = testAlert ? 0 : (await readQueue()).length;
      let testSent = false;
      const pendingAlerts = [];
      const eligible = [];
      const detailsLimit = testAlert ? 1 : (config.maxDetailsPerCycle ?? 3);
      const totalPairs = activeRoutes.reduce((sum, { route }) => sum + route.origins.reduce((acc, o) => acc + route.destinations.filter(d => d !== o).length, 0), 0);
      const skipCalendar = bundled || !testAlert && activeRoutes.every(({ days }) => days.length === 1) && (economy || totalPairs <= detailsLimit);
      const orderPath = new URL('data/route-order.json', root);
      const rotate = !testAlert && !scopedQuickSearch && activeRoutes.length > 1;
      const order = rotate ? await readJsonFile(orderPath, []) : [];
      if (rotate) {
        const rank = new Map(order.map((id,index)=>[id,index]));
        activeRoutes.sort((a,b)=>(rank.get(a.route.id) ?? -1)-(rank.get(b.route.id) ?? -1));
      }
      const attempted = new Set();
      const emptyCalendars = new Set();
      const pricedCalendars = new Set();
      let selected;
      if (skipCalendar) {
        selected = [];
        for (const { route, days, members } of activeRoutes) {
          const isRoundTrip = route.tripType === 'round_trip';
          const returnDate = isRoundTrip ? addDays(days[0], route.roundTripDays ?? diffDays(route.startDate, route.endDate)) : undefined;
          for (const origin of route.origins) {
            for (const destination of route.destinations) {
              if (origin === destination) continue;
              selected.push({ route, members, routeId: route.id, origin, destination, day: days[0], ...(returnDate ? { returnDate } : {}) });
            }
          }
        }
        if ((economy || bundled) && (rotate || selected.length > detailsLimit)) {
          selected = prioritize(selected.map(item => ({ ...item, price: 0,
            lastChecked:lastChecks.get(JSON.stringify([item.routeId,item.origin,item.destination])) ?? 0 })), detailsLimit, order);
        }
        console.log(`Busca direta (data única): ${selected.length} combinações previstas sem consulta prévia de calendário.`);
      } else {
        for (const { route, days, members } of activeRoutes) {
          if (abort.signal.aborted) break;
          const isRoundTrip = route.tripType === 'round_trip';
          const effectiveRoundTripDays = isRoundTrip ? (route.roundTripDays ?? diffDays(route.startDate, route.endDate)) : null;
          for (const origin of route.origins) {
            if (abort.signal.aborted || usage.requests >= limit()) break;
            for (const destination of route.destinations) {
              if (abort.signal.aborted || usage.requests >= limit()) break;
              if (origin === destination) continue;
              try {
                // Guardar saldo para confirmar as melhores datas já encontradas.
                if (!testAlert && remaining() <= 2 * detailsLimit + 2) {
                  const ranked = prioritize(eligible, detailsLimit, order);
                  reserved = fitConfirmations(ranked, remaining()).reduce((sum, item) => sum + confirmationCost(item), 0);
                  reserved = Math.max(reserved, isRoundTrip ? 2 : 1);
                  if (remaining() <= reserved) break;
                }
                meter.assign(members ?? [route]);
                const prices = await search.calendar(route, destination, days[0], days.at(-1), origin);
                if (members?.length > 1) saved(members.length - 1);
                for (const owner of members ?? [route]) await appendFile(new URL('data/calendar.jsonl', root), JSON.stringify({ checkedAt: new Date().toISOString(), routeId: owner.id, routeName: owner.name, origin, destination, tripType: route.tripType, ...(isRoundTrip ? { roundTripDays: effectiveRoundTripDays } : {}), prices }) + '\n');
                const options = candidates(prices, destination, days, Infinity, effectiveRoundTripDays, origin);
                for (const owner of members ?? [route]) (options.length ? pricedCalendars : emptyCalendars).add(owner.id);
                eligible.push(...options.map(item => ({ ...item, routeId: route.id, route, members })));
              } catch (error) { noteFailure(error); failures++; console.error(`Falha no calendário ${showRouteHeader ? `[${route.name}] ` : ''}${origin} → ${destination}; confira conexão, chave, cota e limite local.`); }
            }
          }
        }
        selected = prioritize(eligible.filter(item => testAlert || confirmationCost(item) <= remaining()), detailsLimit, order);
        console.log(`Calendário: ${eligible.length} combinações elegíveis; ${selected.length} candidatas à confirmação.`);
      }
      if (!testAlert) selected = bundled ? selected.slice(0, remaining()) : fitConfirmations(selected, remaining());
      reserved = testAlert ? 0 : bundled ? selected.length : selected.reduce((sum, item) => sum + confirmationCost(item), 0);
      for (const { route, members, origin, day, destination, returnDate } of selected) {
        if (!testAlert) reserved--;
        if (abort.signal.aborted || usage.requests >= limit()) break;
        const searchOrigin = origin ?? route.origin;
        try {
          let offers;
          try {
            meter.assign(members ?? [route]);
            offers = await search(route, destination, day, returnDate ?? null, searchOrigin);
          } finally {
            if (returnDate && !testAlert && !bundled) reserved--;
          }
          const sharedReturns = new Map();
          if (members?.length > 1) saved(members.length - 1);
          const recipients = members ?? [route];
          for (const route of recipients) {
            const validOffers = [];
            for (const raw of offers) {
              const offer = bundled ? raw : normalize(raw);
              if (!offer || offer.origin !== searchOrigin || offer.destination !== destination || offer.departure.slice(0, 10) !== day || !isFutureDeparture(offer.departure, route.timezone)) continue;
              validOffers.push({ raw, offer });
            }
            if (returnDate && !testAlert && typeof search.returnFlights === 'function' && validOffers.length) {
              await confirmReturns(validOffers, { route, origin: searchOrigin, destination, returnDate }, {
                lookup: async token => {
                  if (sharedReturns.has(token)) {
                    const shared = sharedReturns.get(token);
                    shared.owners.push(route);
                    saved();
                    return shared.result;
                  }
                  const owners = [route];
                  meter.assign(owners);
                  const result = await search.returnFlights(route, destination, day, returnDate, token, searchOrigin);
                  sharedReturns.set(token, { result, owners });
                  return result;
                },
                canSearch: token => !abort.signal.aborted && (sharedReturns.has(token) || remaining() > reserved),
                onError: error => {
                  noteFailure(error);
                  failures++;
                  console.error(`Falha ao consultar volta ${destination} → ${searchOrigin} em ${returnDate}.`);
                }
              });
            }
            if (!retryDelay || validOffers.some(item => item.offer.returnLeg)) attempted.add(route.id);
            for (const { offer } of validOffers) {
              if (returnDate && !testAlert && !offer.returnLeg) continue;
              const checkedAt = new Date().toISOString();
              const tcField = (route.travelClass ?? 1) > 1 ? { travelClass: route.travelClass } : {};
              const eligibleOffer = testAlert || matchesFilters(offer, route);
              const sample = { ...offer, checkedAt, adults: route.adults, ...tcField, routeId: route.id, tripType: route.tripType, ...(returnDate ? { returnDate } : {}) };
              const advice = eligibleOffer ? fareAdvice(sample, dateStats, route.maxPrice, config.timezone) : null;
              if (!testAlert) await appendQuote(root, { ...sample, environment: backend.id, routeName: route.name,
                ...(advice ? { decision: advice.action, opportunityScore: advice.score } : {}) });
              if (!eligibleOffer) continue;
              meter.offer(JSON.stringify([offer.key, offer.returnLeg?.departure, route.adults, route.travelClass]));
              found++;
              const priceInsight = priceInsightFor(sample, priorPriceStats, { strictLowerThanHistory: true, currentDay: today(route.timezone), timeZone: route.timezone });
              const quoted = { ...offer, ...(advice ? { advice } : {}), adults: route.adults, ...tcField, ...(returnDate ? { returnDate } : {}), ...(showRouteHeader ? { routeName: route.name } : {}), ...(Number.isFinite(route.maxPrice) ? { targetPrice: route.maxPrice } : {}), ...(priceInsight ? { priceInsight } : {}) };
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
              // Migra o preço já enviado quando a chave histórica ainda estiver disponível.
              const legacyKey = returnDate
                ? `serpapi:link-v1:${routePrefix}${chatSuffix}${classSuffix}rt:${returnDate}:a${route.adults}:${offer.key}`
                : route.adults === 1 && !routePrefix && !chatSuffix && !classSuffix ? `serpapi:link-v1:${offer.key}` : `serpapi:link-v1:${routePrefix}${chatSuffix}${classSuffix}a${route.adults}:${offer.key}`;
              const key = automatic ? itineraryKey(offer, route) : legacyKey;
              if (!state[key] && state[legacyKey]) state[key] = state[legacyKey];
              const inTarget = Number.isFinite(route.maxPrice) && offer.price <= route.maxPrice;
              const drop = significantDrop(state[key]?.telegram, offer.price);
              const previous = previousPrices.get(itineraryKey(sample,route));
              quoted.observedDrop = significantDrop(previous,offer.price);
              if (drop) quoted.drop = drop;
              const isFlashDrop = Boolean(priceInsight?.isFlashDrop || drop || quoted.observedDrop);
              pendingAlerts.push({ key, checkedAt, signature:deliverySignature(route), flight:itineraryKey(sample,route),
                provider:initialProvider, price: offer.price, departure: offer.departure, inTarget, isFlashDrop, quoted, chatId: route.telegramChatId ?? null, routeId: route.id, searchUrl: flightLink(quoted) });
            }
          }
        } catch (error) { noteFailure(error); failures++; console.error(`Falha na consulta ${showRouteHeader ? `[${route.name}] ` : ''}${day}${returnDate ? ' (volta ' + returnDate + ')' : ''} ${searchOrigin} ${returnDate ? '⇄' : '→'} ${destination}; será tentada no próximo ciclo.`); }
        await sleep(250);
      }
      if (rotate && attempted.size) {
        const active = new Set(configuredRoutes.map(route => route.id));
        const waiting = order.filter(id => active.has(id) && !attempted.has(id));
        await writeJsonAtomic(new URL(`data/route-order.${pidTag}.tmp`, root), orderPath, [...waiting, ...attempted]);
      }
      if (!testAlert && pendingAlerts.length) {
        if (isQuietHours(config)) {
          const queue = enqueue(await readQueue(),pendingAlerts);
          await saveQueue(queue);
          deferredCount = queue.length;
          console.log(`Horário de silêncio ativo. ${queue.length} ofertas aguardam revalidação.`);
        } else {
          const delivered = await sendOffers(pendingAlerts,config,state);
          alertsSent += delivered.alertsSent;
          alertFailures += delivered.alertFailures;
        }
      }
      await sendDigests();
      if (!routeChatArg) await sendAdminHealthAlerts({ queryFailures: failures, found, routesList: configuredRoutes });
      if (!testAlert && !routeChatArg) {
        try {
          const rotation = await rotateDataLogs(root);
          for (const [name, result] of Object.entries(rotation)) {
            if (result.error) console.error(`Falha ao compactar o log ${name}.`);
          }
        } catch (error) {
          console.error('Falha ao compactar os logs de dados:', error.message);
        }
      }
      if (retryDelay) {
        routing.until = { ...routing.until, [backend.id]: Date.now() + retryDelay };
        await saveRouting(routing);
      }
      const sample = meter.result(failures);
      const spent = bundled ? sample.requests : usage.requests - baseline;
      if (!testAlert && (sample.requests || sample.saved)) {
        try {
          const history = await readConsumption(root);
          const updated = mergeConsumption(history, today(config.timezone, new Date(startedAt)), backend.id, sample);
          await writeJsonAtomic(new URL(`data/consumption.${pidTag}.tmp`, root), new URL('data/consumption.json', root), updated);
          await sendForecast(updated);
        } catch { console.warn('Falha ao registrar o consumo do ciclo. Os contadores de cota continuam independentes.'); }
      }
      if (economy) {
        if (!bundled) await saveUsage(usage);
        if (!once && !abort.signal.aborted) {
          const next = {};
          for (const route of configuredRoutes) {
            const key = scheduleKey(route);
            if (attempted.has(route.id) || (emptyCalendars.has(route.id) && !pricedCalendars.has(route.id))) next[key] = new Date().toISOString();
            else if (schedule[key]) next[key] = schedule[key];
          }
          await writeJsonAtomic(new URL(`data/schedule.${pidTag}.tmp`, root), schedulePath, next);
          Object.assign(schedule, next);
        }
        console.log(`Economia no ciclo: ${(usage.saved ?? 0) - savedBefore} consultas reutilizadas.`);
      }
      if (scopedQuickSearch && economy && !spent && (usage.saved ?? 0) === savedBefore) process.exitCode = 2;
      runtime.lastCycle = cycleResult({ startedAt, found, queryFailures: failures, alertFailures, alertsSent, interrupted: abort.signal.aborted });
      if (!testAlert && !scopedQuickSearch && !abort.signal.aborted && spent > 0) {
        const durationMs = Date.parse(runtime.lastCycle.finishedAt) - Date.parse(startedAt);
        runtime.recentCycles = [...(runtime.recentCycles ?? []), { ...runtime.lastCycle, provider: backend.id, requests: spent, durationMs, deferredCount, routesChecked:attempted.size }].slice(-7);
        runtime.cycleCosts = [...(runtime.cycleCosts ?? []), spent].slice(-7);
      }
      runtime.phase = once || abort.signal.aborted ? 'stopped' : 'waiting';
      const pause = economy ? nextWait(active, schedule, tickMinutes() * 60000) : tickMinutes() * 60000;
      runtime.nextRunAt = runtime.phase === 'waiting' ? new Date(Date.now() + pause).toISOString() : null;
      await saveRuntime();
      console.log(`${new Date().toISOString()}: ${found} ofertas confirmadas; ${failures} consultas com erro; ${alertFailures} alertas com falha; ${alertsSent} alertas concluídos; ${usage.requests}/${backend.budget} tentativas usadas neste projeto.`);
      if (retryDelay && switches < 2 && !attempted.size && !emptyCalendars.size && !abort.signal.aborted) {
        switches++;
        await releaseCycle();
        releaseCycle = null;
        continue;
      }
      switches = 0;
      if (testAlert) { if (!testSent) { console.error('Nenhuma mensagem de teste enviada; não foi possível obter e enviar uma oferta válida.'); process.exitCode = 1; } break; }
      if (process.argv.includes('--once')) { if (failures || alertFailures || abort.signal.aborted) process.exitCode = 1; break; }
      await releaseCycle();
      releaseCycle = null;
      try { await waitMonitor(pause); } catch (error) { if (error.name !== 'AbortError') throw error; }
    }
  } catch (error) { runtime.phase = 'error'; runtime.lastError = error.message; console.error(error.message); process.exitCode = 1; } finally {
    runtime = { ...runtime, phase: runtime.phase === 'error' ? 'error' : 'stopped', nextRunAt: null };
    try { await saveRuntime(); } catch { console.error('Falha ao salvar status do monitor.'); process.exitCode = 1; }
    try { await releaseCycle?.(); } finally { await release(); }
    clearInterval(heartbeat);
    if (process.connected) process.disconnect();
  }
  }
}
