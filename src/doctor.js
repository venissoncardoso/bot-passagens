import { quotaOverview } from './quotas.js';
import { providerSettings } from './provider-settings.js';
import { readFile } from 'node:fs/promises';
import { validate, dates, resolveRoutes } from './core.js';
const root = new URL('../', import.meta.url);
try {
  const config = JSON.parse(await readFile(new URL('config.json', root), 'utf8'));
  const routes = resolveRoutes(config);
  const backend = providerSettings(config);
  console.log(config.flightProvider === 'auto' ? 'Automático · prioridade SerpAPI → FlightPowers → SearchApi' : `Provedor ativo: ${backend.label}`);
  if (routes.length) validate(config);
  else console.error('Nenhuma viagem configurada. Cadastre uma viagem no painel antes de iniciar o monitor.');
  let activeWithDays = 0;
  for (const route of routes) {
    const days = dates(route);
    const arrow = route.tripType === 'round_trip' ? '⇄' : '→';
    const trip = route.tripType === 'round_trip' ? (route.roundTripDays ? `ida e volta ${route.roundTripDays}d` : `ida ${route.startDate} · volta ${route.endDate}`) : 'só ida';
    const status = route.enabled ? 'ativa' : 'pausada';
    if (route.enabled && days.length) activeWithDays++;
    console.log(`Rota [${route.name}] (${status}, ${trip}, ${route.adults} ad.): ${route.origins.join(', ')} ${arrow} ${route.destinations.join(', ')} — ${days.length} dias${days.length ? ` (${days[0]} a ${days.at(-1)})` : ' — atualize config.json'}`);
  }
  let missing = false;
  for (const key of [backend.key, 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']) {
    const ok = Boolean(process.env[key]?.trim());
    console.log(`${key}: ${ok ? 'configurado' : 'ausente'}`);
    missing ||= !ok;
  }
  const quotas = await quotaOverview(config, process.env, async candidate => {
    const path = providerSettings(candidate, { overview: true }).usage;
    try { return JSON.parse(await readFile(new URL(path, root), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return { requests: 0 }; throw error; }
  });
  for (const q of quotas) {
    const status = !q.budget ? 'desativado' : q.remaining === null ? 'contador inválido' :
      q.remaining + ' de ' + q.budget + ' tentativas locais restantes';
    console.log(q.label, status, q.configured ? '· chave configurada' : '· chave ausente');
    if (q.pilot) console.log('FlightPowers disponível pela cota:', q.pilot.available,
      '· saldo remoto estimado:', q.pilot.provider ?? 'indisponível');
    if (q.active && (q.remaining === null || (!q.remaining && config.flightProvider !== 'auto'))) process.exitCode = 1;
  }
  if (config.flightProvider === 'auto' && !quotas.some(q => q.configured && (q.pilot?.available ?? q.remaining) > 0)) {
    console.error('Nenhuma cota local disponível. Confira a renovação da SerpAPI.');
    process.exitCode = 1;
  }
  console.log('Diagnóstico local: nenhuma chamada externa ou mensagem enviada.');
  if (missing || !activeWithDays) process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
