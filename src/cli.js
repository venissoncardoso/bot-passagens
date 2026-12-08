import { acquireLock } from './lock.js';
import { readFile, mkdir, appendFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { dates, validate, normalize, message } from './core.js';
import { deliverAlert, cycleResult } from './alerts.js';
import { provider, channels } from './services.js';
import { candidates, prioritize, reserveUsage } from './planner.js';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', root), 'utf8'));
validate(config);
const demo = process.argv.includes('--demo');
const testAlert = process.argv.includes('--test-alert');
const priceLimit = testAlert ? Infinity : (config.maxPrice ?? Infinity);
if (demo) {
  console.log('DEMONSTRAÇÃO: dados fictícios, sem consultas ou envio de mensagens.');
  console.log(message({ origin: 'AJU', destination: 'GRU', price: 749.90, departure: '2026-12-01T10:00:00', arrival: '2026-12-01T12:45:00', carrier: 'EXEMPLO', stops: 0 }));
} else {
  await mkdir(new URL('data/', root), { recursive: true });
  const lockPath = new URL('data/monitor.lock', root);
  let release;
  try { release = await acquireLock(lockPath); } catch (error) { console.error(error.message); process.exitCode = 1; }
  if (release) {
  let runtime = { phase: 'starting', nextRunAt: null, lastCycle: null };
  const saveRuntime = async () => {
    const temp = new URL('data/runtime.tmp', root);
    await writeFile(temp, JSON.stringify(runtime, null, 2));
    await rename(temp, new URL('data/runtime.json', root));
  };
  try {
    try { const previous = JSON.parse(await readFile(new URL('data/runtime.json', root), 'utf8')); runtime.lastCycle = previous.lastCycle ?? null; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await saveRuntime();
    const available = channels(process.env);
    if (!available.telegram) throw new Error('Configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID no .env antes de iniciar.');
    const usagePath = new URL('data/usage.json', root);
    let usage;
    try { usage = JSON.parse(await readFile(usagePath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; usage = { requests: 0 }; }
    const search = provider(process.env, () => reserveUsage(usage, config.requestBudget ?? 240, async value => {
      const temp = new URL('data/usage.tmp', root);
      await writeFile(temp, JSON.stringify(value, null, 2));
      await rename(temp, usagePath);
    }));
    const statePath = new URL('data/alerts.json', root);
    let state;
    try { state = JSON.parse(await readFile(statePath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; state = {}; }
    const save = async value => { const temp = new URL('data/alerts.tmp', root); await writeFile(temp, JSON.stringify(value, null, 2)); await rename(temp, statePath); };
    const abort = new AbortController();
    process.once('SIGINT', () => abort.abort());
    process.once('SIGTERM', () => abort.abort());
    console.log(`Monitor SerpApi com calendário: ${config.origin} → ${config.destinations.join(', ')} até ${config.endDate}; ${config.maxPrice === null ? 'qualquer preço' : 'limite R$ ' + config.maxPrice}.`);
    if (testAlert) console.log('TESTE: qualquer preço, no máximo uma mensagem, sem alterar os alertas normais.');
    while (!abort.signal.aborted) {
      const days = dates(config);
      if (!days.length) { console.log('Período encerrado.'); break; }
      if (usage.requests >= (config.requestBudget ?? 240)) { console.log('Limite local de consultas atingido. Monitor encerrado.'); break; }
      const startedAt = new Date().toISOString();
      runtime = { ...runtime, phase: 'running', nextRunAt: null, startedAt };
      await saveRuntime();
      let failures = 0, found = 0, alertFailures = 0, alertsSent = 0;
      let testSent = false;
      const eligible = [];
      for (const destination of config.destinations) {
        if (abort.signal.aborted) break;
        try {
          const prices = await search.calendar(config, destination, days[0], days.at(-1));
          await appendFile(new URL('data/calendar.jsonl', root), JSON.stringify({ checkedAt: new Date().toISOString(), destination, prices }) + '\n');
          eligible.push(...candidates(prices, destination, days, priceLimit));
        } catch { failures++; console.error(`Falha no calendário ${destination}; confira conexão, chave, cota e limite local.`); }
      }
      const selected = prioritize(eligible, testAlert ? 1 : (config.maxDetailsPerCycle ?? 3));
      console.log(`Calendário: ${eligible.length} combinações elegíveis; ${selected.length} selecionadas para confirmação (menores preços).`);
      for (const { day, destination } of selected) {
        if (abort.signal.aborted) break;
        try {
          const offers = await search(config, destination, day);
          for (const raw of offers) {
            const offer = normalize(raw);
            if (!offer || offer.origin !== config.origin || !config.destinations.includes(offer.destination) || offer.departure.slice(0, 10) !== day || new Date(offer.departure + '-03:00') <= new Date()) continue;
            await appendFile(new URL('data/history.jsonl', root), JSON.stringify({ checkedAt: new Date().toISOString(), environment: 'serpapi', ...offer }) + '\n');
            if (offer.price > priceLimit) continue;
            found++;
            if (testAlert) {
              try {
                await available.telegram('[TESTE — QUALQUER PREÇO]\n' + message(offer));
                testSent = true; alertsSent++;
                console.log(`Teste aceito pelo Telegram: R$ ${offer.price.toFixed(2)}. Confira a conversa com o bot.`);
              } catch { alertFailures++; console.error('Falha no envio do teste ao Telegram.'); }
              break;
            }
            const text = message(offer);
            const key = `serpapi:link-v1:${offer.key}`;
            for (const [name, send] of Object.entries(available)) {
              try {
                const sent = await deliverAlert({ state, key, channel: name, price: offer.price, text, send, persist: save });
                if (sent) { alertsSent++; console.log(`Alerta aceito pelo serviço ${name}: R$ ${offer.price}.`); }
              } catch { alertFailures++; console.error(`Falha no envio ou gravação do alerta ${name}; será tentado quando a oferta reaparecer. Pode haver repetição se o envio foi aceito e a gravação falhou.`); }
            }
          }
        } catch { failures++; console.error(`Falha na consulta ${day} AJU → ${destination}; será tentada no próximo ciclo.`); }
        await sleep(250);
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
  } catch (error) { runtime.phase = 'error'; console.error(error.message); process.exitCode = 1; } finally {
    runtime = { ...runtime, phase: runtime.phase === 'error' ? 'error' : 'stopped', nextRunAt: null };
    try { await saveRuntime(); } catch { console.error('Falha ao salvar status do monitor.'); process.exitCode = 1; }
    await release();
  }
  }
}
