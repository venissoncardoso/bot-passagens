import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, writeFile, readFile, rm } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function copyTree(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const src = join(from, entry.name), dst = join(to, entry.name);
    if (entry.isDirectory()) await copyTree(src, dst);
    else await writeFile(dst, await readFile(src));
  }
}

const srcRoot = fileURLToPath(new URL('../src/', import.meta.url));

test('--once retorna erro e persiste falha do Telegram sem gravar alerta como enviado', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({ origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day, timezone: 'America/Fortaleza', adults: 1, maxPrice: null, intervalMinutes: 720, requestBudget: 240 }));
    const mock = `globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') return {ok:false,status:503};
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      const data = url.searchParams.get('engine') === 'google_flights_calendar'
        ? {search_metadata:{status:'Success'}, prices:[{outbound_date:'${day}',price:900}]}
        : {search_metadata:{status:'Success'}, best_flights:[{price:900,flights:[{flight_number:'G3 123',airline:'GOL',departure_airport:{id:'AJU',time:'${day} 20:00'},arrival_airport:{id:'GRU',time:'${day} 23:00'}}]}]};
      return {ok:true,json:async()=>data};
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 1, result.stderr);
    const status = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    assert.equal(status.phase, 'stopped');
    assert.equal(status.nextRunAt, null);
    assert.equal(status.lastCycle.queryFailures, 0);
    assert.equal(status.lastCycle.alertFailures, 1);
    assert.equal(status.lastCycle.result, 'error');
    await assert.rejects(readFile(join(dir, 'data', 'alerts.json')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(dir, 'data', 'monitor.lock')), { code: 'ENOENT' });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('log de falha na consulta detalhada usa a origem configurada', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-origin-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({ origin: 'SSA', destinations: ['GRU'], startDate: day, endDate: day, timezone: 'America/Bahia', adults: 1, maxPrice: null, intervalMinutes: 720, requestBudget: 240 }));
    const mock = `globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      if (url.searchParams.get('engine') === 'google_flights_calendar') {
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, prices: [{ outbound_date: '${day}', price: 650 }] }) };
      }
      return { ok: false, status: 500 };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Falha na consulta ${day} SSA → GRU`));
    assert.doesNotMatch(result.stderr, /AJU → GRU/);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('registra todas as cotações no histórico mas só alerta ofertas que passam nos filtros de voo', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-filters-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day,
      timezone: 'America/Fortaleza', adults: 1, maxPrice: null,
      maxStops: 0, departureTimeStart: '08:00', departureTimeEnd: '18:00', airlines: ['GOL'],
      intervalMinutes: 720, requestBudget: 240
    }));
    const mock = `globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const body = JSON.parse(opts.body);
        if (!body.text.includes('GOL') || !body.text.includes('Escalas: 0')) throw Error('Alerta indevido: ' + body.text);
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      const data = url.searchParams.get('engine') === 'google_flights_calendar'
        ? { search_metadata: { status: 'Success' }, prices: [{ outbound_date: '${day}', price: 600 }] }
        : { search_metadata: { status: 'Success' }, best_flights: [
            { price: 600, flights: [
              { flight_number: 'LA 1', airline: 'LATAM', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'BSB', time: '${day} 12:00' } },
              { flight_number: 'LA 2', airline: 'LATAM', departure_airport: { id: 'BSB', time: '${day} 13:00' }, arrival_airport: { id: 'GRU', time: '${day} 15:00' } }
            ] },
            { price: 650, flights: [
              { flight_number: 'G3 9', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 22:00' }, arrival_airport: { id: 'GRU', time: '${day} 23:55' } }
            ] },
            { price: 700, flights: [
              { flight_number: 'G3 10', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 11:00' }, arrival_airport: { id: 'GRU', time: '${day} 13:45' } }
            ] }
          ] };
      return { ok: true, json: async () => data };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const historyLines = (await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim().split('\n');
    assert.equal(historyLines.length, 3);
    const status = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    assert.equal(status.lastCycle.found, 1);
    assert.equal(status.lastCycle.alertsSent, 1);
    assert.equal(status.lastCycle.result, 'success');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('monitor contínuo encerra de forma limpa ao receber stop via IPC e libera a trava', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-ipc-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day,
      timezone: 'America/Fortaleza', adults: 1, maxPrice: null,
      intervalMinutes: 60, requestBudget: 240
    }));
    const mock = `globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, prices: [] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    let stderr = '', exitedEarly = false;
    const child = spawn(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js')], {
      cwd: dir,
      env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const exited = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', code => { exitedEarly = true; resolve(code); });
    });
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && !exitedEarly) {
      try {
        const runtime = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
        if (runtime.phase === 'waiting') break;
      } catch {}
      await new Promise(r => setTimeout(r, 50));
    }
    if (!exitedEarly) child.send('stop');
    const code = await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout encerrando monitor via IPC: ' + stderr)), 8000))]);
    assert.equal(code, 0, stderr);
    const runtime = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    assert.equal(runtime.phase, 'stopped');
    assert.equal(runtime.nextRunAt, null);
    await assert.rejects(readFile(join(dir, 'data', 'monitor.lock')), { code: 'ENOENT' });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('busca e alerta para múltiplos adultos envia adults na SerpApi, grava no histórico e separa chave de alerta', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-adults-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day,
      timezone: 'America/Fortaleza', adults: 2, maxPrice: null,
      intervalMinutes: 720, requestBudget: 240
    }));
    const mock = `globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const body = JSON.parse(opts.body);
        const m = body.text.match(/https:\\/\\/www\\.google\\.com\\/travel\\/flights\\?[^\\s]+/);
        const tfs = m ? new URL(m[0]).searchParams.get('tfs') : '';
        if (!body.text.includes('para 2 adultos') || !tfs || !Buffer.from(tfs, 'base64url').includes(Buffer.from([0x40, 0x01, 0x40, 0x01]))) throw Error('Mensagem inesperada: ' + body.text);
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      if (url.searchParams.get('adults') !== '2') throw Error('adults incorreto: ' + url.searchParams.get('adults'));
      const data = url.searchParams.get('engine') === 'google_flights_calendar'
        ? { search_metadata: { status: 'Success' }, prices: [{ outbound_date: '${day}', price: 1500 }] }
        : { search_metadata: { status: 'Success' }, best_flights: [{ price: 1500, flights: [{ flight_number: 'G3 55', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:45' } }] }] };
      return { ok: true, json: async () => data };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const historyItem = JSON.parse((await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim());
    assert.equal(historyItem.adults, 2);
    const alerts = JSON.parse(await readFile(join(dir, 'data', 'alerts.json'), 'utf8'));
    const keys = Object.keys(alerts);
    assert.equal(keys.length, 1);
    assert.match(keys[0], /^serpapi:link-v1:a2:/);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('ciclo ida e volta exata faz busca direta sem gastar calendário, confirma com return_date e separa alerta', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-rt-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const ret = new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU'], tripType: 'round_trip', roundTripDays: null,
      startDate: day, endDate: ret, timezone: 'America/Fortaleza', adults: 2, maxPrice: null,
      intervalMinutes: 720, requestBudget: 240
    }));
    const mock = `globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const body = JSON.parse(opts.body);
        const expectedRet = '${ret}'.split('-').reverse().join('/');
        if (!body.text.startsWith('Passagem ida e volta: AJU ⇄ GRU') || !body.text.includes('Volta: ' + expectedRet)) throw Error('Mensagem inesperada: ' + body.text);
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      if (url.searchParams.get('engine') === 'google_flights_calendar') throw Error('Não deveria gastar calendário em data única direta');
      if (url.searchParams.get('type') !== '1') throw Error('type incorreto: ' + url.searchParams.get('type'));
      if (url.searchParams.get('return_date') !== '${ret}') throw Error('return_date incorreto: ' + url.searchParams.get('return_date'));
      if (url.searchParams.has('departure_token')) {
        const date = url.searchParams.get('return_date');
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{
          price: 2400, flights: [{ flight_number: 'G3 99', airline: 'GOL',
            departure_airport: { id: 'GRU', time: date + ' 10:00' },
            arrival_airport: { id: 'AJU', time: date + ' 12:45' } }]
        }] }) };
      }
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{ departure_token: 'ida', price: 2400, flights: [{ flight_number: 'G3 77', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:45' } }] }] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const usage = JSON.parse(await readFile(join(dir, 'data', 'usage.json'), 'utf8'));
    assert.equal(usage.requests, 2);
    const historyItem = JSON.parse((await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim());
    assert.equal(historyItem.tripType, 'round_trip');
    assert.equal(historyItem.returnDate, ret);
    const alerts = JSON.parse(await readFile(join(dir, 'data', 'alerts.json'), 'utf8'));
    const keys = Object.keys(alerts);
    assert.equal(keys.length, 1);
    assert.match(keys[0], new RegExp(`^serpapi:link-v1:rt:${ret}:a2:`));
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('ciclo multi-rota consulta apenas rotas ativas, ignora pausadas e isola alertas por rota', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-multi-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const ret = new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      timezone: 'America/Fortaleza', intervalMinutes: 720, maxDetailsPerCycle: 5, requestBudget: 240,
      routes: [
        { id: 'sp-ferias', name: 'Férias SP', enabled: true, origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day, adults: 1, maxPrice: 900 },
        { id: 'rj-feriado', name: 'Feriado RJ', enabled: true, origin: 'SSA', destinations: ['GIG'], tripType: 'round_trip', roundTripDays: 5, startDate: day, endDate: day, adults: 2, maxPrice: 1500 },
        { id: 'bsb-pausada', name: 'Pausada', enabled: false, origin: 'REC', destinations: ['BSB'], startDate: day, endDate: day, adults: 1, maxPrice: null }
      ]
    }));
    const mock = `globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const body = JSON.parse(opts.body);
        if (!body.text.includes('📌 ')) throw Error('Sem identificação da rota: ' + body.text);
        if (body.text.includes('Férias SP') && !body.text.startsWith('🔥 ÓTIMO PREÇO (até R$ 900,00)!')) throw Error('Sem destaque de valor ideal: ' + body.text);
        if (body.text.includes('Feriado RJ') && !body.text.includes('acima do valor ideal de R$ 1.500,00')) throw Error('Oferta acima do valor ideal deveria ser alertada com aviso: ' + body.text);
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      const dep = url.searchParams.get('departure_id');
      const arr = url.searchParams.get('arrival_id');
      if (dep === 'REC' || arr === 'BSB') throw Error('Rota pausada não deve ser consultada');
      if (url.searchParams.get('engine') === 'google_flights_calendar') {
        const prices = dep === 'AJU'
          ? [{ outbound_date: '${day}', price: 700 }]
          : [{ outbound_date: '${day}', return_date: '${ret}', price: 1800 }];
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, prices }) };
      }
      if (url.searchParams.has('departure_token')) {
        const date = url.searchParams.get('return_date');
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{
          price: 1800, flights: [{ flight_number: 'G3 99', airline: 'GOL',
            departure_airport: { id: 'GIG', time: date + ' 10:00' },
            arrival_airport: { id: 'SSA', time: date + ' 12:45' } }]
        }] }) };
      }
      const best = dep === 'AJU'
        ? [{ price: 700, flights: [{ flight_number: 'G3 11', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:45' } }] }]
        : [{ departure_token: 'rio', price: 1800, flights: [{ flight_number: 'LA 22', airline: 'LATAM', departure_airport: { id: 'SSA', time: '${day} 14:00' }, arrival_airport: { id: 'GIG', time: '${day} 16:15' } }] }];
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: best }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const historyItems = (await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    assert.equal(historyItems.length, 2);
    assert.deepEqual(historyItems.map(i => i.routeId).sort(), ['rj-feriado', 'sp-ferias']);
    const alerts = JSON.parse(await readFile(join(dir, 'data', 'alerts.json'), 'utf8'));
    const keys = Object.keys(alerts).sort();
    assert.equal(keys.length, 2);
    assert.match(keys[0], new RegExp(`^serpapi:link-v1:r:rj-feriado:rt:${ret}:a2:`));
    assert.match(keys[1], /^serpapi:link-v1:r:sp-ferias:a1:/);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('ciclo com múltiplas origens consulta cada par origem × destino e confirma o mais barato', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-origins-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'GRU', origins: ['GRU', 'CGH'], originSelection: ['GRU', 'CGH'],
      destinations: ['REC'], startDate: day, endDate: day,
      timezone: 'America/Sao_Paulo', adults: 1, maxPrice: 1000,
      intervalMinutes: 720, maxDetailsPerCycle: 1, requestBudget: 240
    }));
    const mock = `globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const body = JSON.parse(opts.body);
        if (!body.text.includes('CGH → REC')) throw Error('Deveria alertar CGH → REC: ' + body.text);
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      const dep = url.searchParams.get('departure_id');
      if (url.searchParams.get('engine') === 'google_flights_calendar') {
        const price = dep === 'CGH' ? 580 : 890;
        return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, prices: [{ outbound_date: '${day}', price }] }) };
      }
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{ price: 580, flights: [{ flight_number: 'G3 99', airline: 'GOL', departure_airport: { id: dep, time: '${day} 11:00' }, arrival_airport: { id: 'REC', time: '${day} 14:15' } }] }] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const calendarLines = (await readFile(join(dir, 'data', 'calendar.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(calendarLines.map(c => c.origin), ['GRU', 'CGH']);
    const historyItem = JSON.parse((await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim());
    assert.equal(historyItem.origin, 'CGH');
    assert.equal(historyItem.destination, 'REC');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('interrompe novas consultas ao atingir requestBudget no meio do ciclo sem contar erro falso', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-budget-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU', 'CGH'], startDate: day, endDate: day,
      timezone: 'America/Fortaleza', adults: 1, maxPrice: null,
      intervalMinutes: 720, maxDetailsPerCycle: 3, requestBudget: 1
    }));
    const mock = `globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const usage = JSON.parse(await readFile(join(dir, 'data', 'usage.json'), 'utf8'));
    assert.equal(usage.requests, 1);
    const runtime = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    assert.equal(runtime.lastCycle.queryFailures, 0);
    assert.equal(runtime.lastCycle.result, 'success');

    // A busca rápida só pode usar uma das duas consultas, mesmo com dois destinos.
    const configPath = join(dir, 'config.json');
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    await writeFile(configPath, JSON.stringify({ ...config, requestBudget: 240 }));
    const usagePath = join(dir, 'data', 'usage.json');
    await writeFile(usagePath, JSON.stringify({ requests: 203 }));
    const quick = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href,
      join(dir, 'src', 'cli.js'), '--once', '--route-chat=123', '--include-default'], {
      cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' },
      encoding: 'utf8', timeout: 15000
    });
    assert.equal(quick.status, 0, quick.stderr);
    assert.equal(JSON.parse(await readFile(usagePath, 'utf8')).requests, 204);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('horário de silêncio grava histórico normalmente mas adia envio de alertas no Telegram', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-quiet-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const nowHour = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    const pad = h => String((h + 24) % 24).padStart(2, '0') + ':00';
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day,
      timezone: 'America/Fortaleza', adults: 1, maxPrice: 900,
      quietHoursStart: pad(nowHour - 1), quietHoursEnd: pad(nowHour + 2),
      intervalMinutes: 720, requestBudget: 240
    }));
    const mock = `globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') throw Error('Não deveria enviar alerta durante horário de silêncio');
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [{ price: 700, flights: [{ flight_number: 'G3 88', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:45' } }] }] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const historyLines = (await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim().split('\n');
    assert.equal(historyLines.length, 1);
    const runtime = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    assert.equal(runtime.lastCycle.found, 1);
    assert.equal(runtime.lastCycle.alertsSent, 0);
    assert.equal(runtime.lastCycle.result, 'success');
    await assert.rejects(readFile(join(dir, 'data', 'alerts.json')), { code: 'ENOENT' });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('maxAlertsPerCycle prioriza ofertas até o valor ideal e mais baratas sem perder o histórico completo', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-maxalerts-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day,
      timezone: 'America/Fortaleza', adults: 1, maxPrice: 800, maxAlertsPerCycle: 2,
      intervalMinutes: 720, requestBudget: 240
    }));
    const mock = `const sent = [];
    globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const body = JSON.parse(opts.body);
        sent.push(body.text);
        const fs = await import('node:fs/promises');
        await fs.writeFile('sent.json', JSON.stringify(sent));
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: [
        { price: 1200, flights: [{ flight_number: 'G3 1', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 08:00' }, arrival_airport: { id: 'GRU', time: '${day} 10:45' } }] },
        { price: 950, flights: [{ flight_number: 'G3 2', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 09:00' }, arrival_airport: { id: 'GRU', time: '${day} 11:45' } }] },
        { price: 780, flights: [{ flight_number: 'G3 3', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:45' } }] },
        { price: 1100, flights: [{ flight_number: 'G3 4', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 11:00' }, arrival_airport: { id: 'GRU', time: '${day} 13:45' } }] },
        { price: 850, flights: [{ flight_number: 'G3 5', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 12:00' }, arrival_airport: { id: 'GRU', time: '${day} 14:45' } }] }
      ] }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const historyLines = (await readFile(join(dir, 'data', 'history.jsonl'), 'utf8')).trim().split('\n');
    assert.equal(historyLines.length, 5);
    const sent = JSON.parse(await readFile(join(dir, 'sent.json'), 'utf8'));
    assert.equal(sent.length, 2);
    assert.match(sent[0], /ÓTIMO PREÇO.*780,00/s);
    assert.match(sent[1], /850,00/);
    assert.match(sent[1], /\+3 outras ofertas deste ciclo foram salvas no painel local/);
    const runtime = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
    assert.equal(runtime.lastCycle.found, 5);
    assert.equal(runtime.lastCycle.alertsSent, 2);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('cada viagem envia alertas para seu próprio telegramChatId quando configurado', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-chatid-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({
      timezone: 'America/Fortaleza', intervalMinutes: 720, maxDetailsPerCycle: 4, requestBudget: 240,
      routes: [
        { id: 'minha', name: 'Minha viagem', enabled: true, origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day, adults: 1, maxPrice: null, telegramChatId: null },
        { id: 'amiga', name: 'Viagem da amiga', enabled: true, origin: 'SSA', destinations: ['GIG'], startDate: day, endDate: day, adults: 1, maxPrice: null, telegramChatId: '999888777' }
      ]
    }));
    const mock = `const chats = [];
    globalThis.fetch = async (input, opts) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        const body = JSON.parse(opts.body);
        chats.push({ chat_id: body.chat_id, text: body.text });
        const fs = await import('node:fs/promises');
        await fs.writeFile('chats.json', JSON.stringify(chats));
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.hostname !== 'serpapi.com') throw Error('Rede inesperada');
      const dep = url.searchParams.get('departure_id');
      const best = dep === 'AJU'
        ? [{ price: 700, flights: [{ flight_number: 'G3 1', airline: 'GOL', departure_airport: { id: 'AJU', time: '${day} 10:00' }, arrival_airport: { id: 'GRU', time: '${day} 12:45' } }] }]
        : [{ price: 800, flights: [{ flight_number: 'LA 2', airline: 'LATAM', departure_airport: { id: 'SSA', time: '${day} 11:00' }, arrival_airport: { id: 'GIG', time: '${day} 13:15' } }] }];
      return { ok: true, json: async () => ({ search_metadata: { status: 'Success' }, best_flights: best }) };
    };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--once'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: '111222333' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const chats = JSON.parse(await readFile(join(dir, 'chats.json'), 'utf8'));
    assert.equal(chats.length, 2);
    const mine = chats.find(c => c.text.includes('Minha viagem'));
    const friend = chats.find(c => c.text.includes('Viagem da amiga'));
    assert.equal(mine.chat_id, '111222333');
    assert.equal(friend.chat_id, '999888777');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('modo --resume aguarda o restante do intervalo sem gastar consultas após reinício', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-cycle-resume-'));
  try {
    await copyTree(srcRoot, join(dir, 'src'));
    await writeFile(join(dir, 'package.json'), '{"type":"module"}');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await writeFile(join(dir, 'config.json'), JSON.stringify({ origin: 'AJU', destinations: ['GRU'], startDate: day, endDate: day, timezone: 'America/Fortaleza', intervalMinutes: 720, maxDetailsPerCycle: 1, maxPrice: null, requestBudget: 240 }));
    await mkdir(join(dir, 'data'), { recursive: true });
    const recentFinish = new Date(Date.now() - 10 * 60000).toISOString();
    await writeFile(join(dir, 'data', 'runtime.json'), JSON.stringify({
      phase: 'stopped',
      nextRunAt: null,
      lastCycle: { startedAt: recentFinish, finishedAt: recentFinish, found: 3, queryFailures: 0, alertFailures: 0, alertsSent: 0, result: 'success' },
      lastError: null
    }));
    const mock = `globalThis.fetch = async () => { throw Error('Não deveria consultar a SerpApi durante espera de --resume'); };`;
    await writeFile(join(dir, 'mock.mjs'), mock);
    const child = spawn(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'src', 'cli.js'), '--resume'], { cwd: dir, env: { ...process.env, SERPAPI_API_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_CHAT_ID: 'fake' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    const deadline = Date.now() + 8000;
    let waitingState = null;
    while (Date.now() < deadline) {
      try {
        const rt = JSON.parse(await readFile(join(dir, 'data', 'runtime.json'), 'utf8'));
        if (rt.phase === 'waiting' && rt.nextRunAt) { waitingState = rt; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    assert.ok(waitingState, 'Monitor --resume não entrou em fase waiting. stderr: ' + stderr);
    assert.ok(Date.parse(waitingState.nextRunAt) > Date.now() + 600 * 60000, 'nextRunAt deveria respeitar o restante do intervalo de 12h');
    child.send('stop');
    const code = await new Promise(resolve => child.once('exit', resolve));
    assert.equal(code, 0, stderr);
    await assert.rejects(readFile(join(dir, 'data', 'usage.json'), 'utf8'), { code: 'ENOENT' });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
