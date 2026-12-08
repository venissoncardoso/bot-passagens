import { readFile } from 'node:fs/promises';
import { validate, dates } from './core.js';
const root = new URL('../', import.meta.url);
try {
  const config = JSON.parse(await readFile(new URL('config.json', root), 'utf8'));
  validate(config);
  console.log(`Rota: ${config.origin} → ${config.destinations.join(', ')}`);
  const days = dates(config);
  console.log(`Período restante: ${days.length} dias${days.length ? ` (${days[0]} a ${days.at(-1)})` : ' — atualize config.json'}`);
  let missing = false;
  for (const key of ['SERPAPI_API_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']) {
    const ok = Boolean(process.env[key]?.trim());
    console.log(`${key}: ${ok ? 'configurado' : 'ausente'}`);
    missing ||= !ok;
  }
  let usage = { requests: 0 };
  try { usage = JSON.parse(await readFile(new URL('data/usage.json', root), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  console.log(`Tentativas locais: ${usage.requests}/${config.requestBudget ?? 240}`);
  console.log('Diagnóstico local: nenhuma chamada externa ou mensagem enviada.');
  if (missing || !days.length) process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
