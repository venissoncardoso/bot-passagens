import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { flightPowersOffer } from '../src/flightpowers-offer.js';
import { confirmedTrip, matchesFilters, message, validate } from '../src/core.js';

const args = ['AJU', 'GRU', '2027-02-26', '2027-03-04'];
const sample = {
  from_airport: 'Aracaju (AJU)', to_airport: 'Sao Paulo (GRU)',
  departure_date: args[2], return_date: args[3], total_price: 'R$1533', total_price_as_number: 1533,
  departure_flight_departure_description: '11:15 AM on Fri, Feb 26',
  departure_flight_arrival_description: '7:55 PM on Fri, Feb 26',
  departure_flight_airline: 'Gol', departure_flight_duration: '8 hr 40 min',
  departure_flight_stops: 1, departure_stops_info: [{ stop_airport: 'GIG', stop_duration_seconds: 17700 }],
  return_flight_departure_description: '9:50 PM on Thu, Mar 4',
  return_flight_arrival_description: '12:25 AM on Fri, Mar 5',
  return_flight_airline: 'Gol', return_flight_duration: '2 hr 35 min',
  return_flight_stops: 0, return_stops_info: []
};
const config = { origin: 'AJU', destinations: ['GRU'], flightProvider: 'flightpowers',
  startDate: '2055-02-26', endDate: '2055-03-04', tripType: 'round_trip', adults: 1,
  timezone: 'America/Sao_Paulo', intervalMinutes: 720, economyEnabled: true };

test('FlightPowers preserva horários locais, conexão e filtros nos dois trechos', () => {
  const offer = flightPowersOffer(sample, args);
  assert.ok(confirmedTrip(offer));
  assert.equal(offer.returnLeg.arrival, '2027-03-05T00:25');
  assert.equal(offer.layovers[0].durationMinutes, 295);
  assert.match(message(offer), /05\/03\/2027 00:25/);
  assert.match(message(offer), /GIG/);
  for (const filter of [{maxStops:0},{maxDurationHours:8},{airlines:['Azul']},{returnTimeEnd:'20:00'}])
    assert.equal(matchesFilters(offer, filter), false);
  assert.equal(matchesFilters(offer,{airlines:['Gol'],maxStops:1}),true);
  for (const changes of [{return_flight_arrival_description:null},{departure_stops_info:[]},
    {currency:'USD'},{return_date:'2027-03-05'},{from_airport:'CGH'}])
    assert.equal(flightPowersOffer({...sample,...changes},args), null);
});

test('FlightPowers aceita ida simples e identifica virada do ano', () => {
  const offer = flightPowersOffer({ from_airport:'AJU', to_airport:'GRU', price:'R$600', price_as_number:600,
    departure_date:'2027-12-31', departure_description:'11:00 PM on Fri, Dec 31',
    arrival_description:'1:30 AM on Sat, Jan 1', duration:'2 hr 30 min', stops:0, airline:'Gol'
  }, ['AJU','GRU','2027-12-31']);
  assert.equal(offer.arrival,'2028-01-01T01:30');
  assert.equal(offer.returnLeg,undefined);
});

test('FlightPowers bloqueia configurações incompatíveis antes da busca', () => {
  validate(config);
  for (const changes of [{adults:2},{travelClass:2},{flexDays:1},{tripType:'one_way'}])
    assert.throws(() => validate({...config,...changes}),/FlightPowers/);
});

test('ciclo FlightPowers usa um crédito e envia somente um alerta para duas execuções iguais', async t => {
  const dir = await mkdtemp(join(tmpdir(),'radar-fp-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  await cp(new URL('../src/',import.meta.url),join(dir,'src'),{recursive:true});
  await writeFile(join(dir,'package.json'),'{"type":"module"}');
  await writeFile(join(dir,'config.json'),JSON.stringify(config));
  const row = {...sample,departure_date:config.startDate,return_date:config.endDate};
  await writeFile(join(dir,'mock.mjs'),`
    import {appendFileSync} from 'node:fs';
    global.fetch = async (url, init) => {
      if (String(url).includes('rapidapi.com/')) return Response.json([${JSON.stringify(row)}]);
      if (!String(url).includes('api.telegram.org/')) throw Error('unexpected');
      appendFileSync('messages.txt',init.body+'\\n');
      return Response.json({ok:true,result:{message_id:1}});
    };`);
  for (let i=1;i<=2;i++) {
    execFileSync(process.execPath,['--import','./mock.mjs','src/cli.js','--once'],{
      cwd:dir, timeout:15000, env:{SystemRoot:process.env.SystemRoot ?? '', FLIGHTPOWERS_API_KEY:'test',
        TELEGRAM_BOT_TOKEN:'mock',TELEGRAM_CHAT_ID:'123'}});
    const usage = JSON.parse(await readFile(join(dir,'data/usage-flightpowers.json')));
    assert.equal(usage.requests,i);
  }
  const rows = (await readFile(join(dir,'data/history.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(rows.length,2);
  assert.equal(rows[0].environment,'flightpowers');
  assert.ok(confirmedTrip(rows[0]));
  assert.equal((await readFile(join(dir,'messages.txt'),'utf8')).trim().split('\n').length,1);
});
