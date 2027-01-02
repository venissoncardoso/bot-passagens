import test from 'node:test';
import assert from 'node:assert/strict';
import { dates, validate, normalize, shouldAlert, isFutureDeparture, matchesFilters, filterSummary } from '../src/core.js';
const config = { origin: 'AJU', destinations: ['GRU', 'CGH', 'VCP'], startDate: '2026-11-21', endDate: '2026-12-08', timezone: 'America/Fortaleza', adults: 1, maxPrice: 800, intervalMinutes: 360 };
test('inclui as 18 datas e o último dia', () => {
  const result = dates(config, new Date('2026-11-21T15:00:00Z'));
  assert.equal(result.length, 18); assert.equal(result.at(-1), '2026-12-08');
});
test('usa Fortaleza na virada UTC e não pesquisa dias passados', () => {
  assert.equal(dates(config, new Date('2026-11-22T01:00:00Z'))[0], '2026-11-21');
  assert.equal(dates(config, new Date('2026-11-23T12:00:00Z'))[0], '2026-11-23');
  assert.deepEqual(dates(config, new Date('2026-12-09T12:00:00Z')), []);
});
test('valida configuração e rejeita datas inexistentes', () => {
  validate(config);
  assert.throws(() => validate({ ...config, startDate: '2026-02-30' }));
  assert.throws(() => validate({ ...config, intervalMinutes: 0 }));
});
test('CLI rejeita limites de aeroportos inconsistentes com o painel', () => {
  assert.throws(() => validate({ ...config, destinations: Array.from({ length: 11 }, (_, i) => `A${String.fromCharCode(65 + i)}A`) }), /Aeroportos/);
  assert.throws(() => validate({ ...config, origins: ['AJU', 'AJU'] }), /Aeroportos/);
  assert.throws(() => validate({ ...config, destinations: ['AJU'] }), /Aeroportos/);
});
test('normaliza preço, aeroportos e horários SerpApi', () => {
 const offer = { price: 800, flights: [{ flight_number: 'G3 1234', airline: 'GOL', departure_airport: { id: 'AJU', time: '2026-12-01 10:00' }, arrival_airport: { id: 'GRU', time: '2026-12-01 13:00' } }] };
 assert.equal(normalize(offer).price, 800);
 assert.equal(normalize(offer).departure, '2026-12-01T10:00');
 assert.equal(normalize({ ...offer, price: '800' }), null);
 assert.equal(normalize({ ...offer, flights: [{}] }), null);
});
test('alerta novo preço ou queda, sem repetir preço igual ou maior', () => {
  assert.equal(shouldAlert(undefined, 800), true);
  assert.equal(shouldAlert(800, 799), true);
  assert.equal(shouldAlert(800, 800), false);
  assert.equal(shouldAlert(799, 800), false);
  assert.equal(shouldAlert(undefined, 900, 20), true);
  assert.equal(shouldAlert(900, 885, 20), false);
  assert.equal(shouldAlert(900, 880, 20), true);
  validate({ ...config, minPriceDrop: 25, maxAlertsPerCycle: 5 });
  assert.throws(() => validate({ ...config, minPriceDrop: -5 }), /Queda mínima/);
  assert.throws(() => validate({ ...config, maxAlertsPerCycle: 0 }), /1 e 50/);
  validate({ ...config, telegramChatId: '123456789' });
  validate({ ...config, telegramChatId: '-1001234567890' });
  assert.throws(() => validate({ ...config, telegramChatId: 'abc' }), /Chat ID/);
  assert.throws(() => validate({ ...config, maxAlertsPerCycle: 51 }), /1 e 50/);
});

test('permite teto nulo e gera link tfs estruturado sem credenciais para a rota e data', async () => {
 const { flightLink, encodeGoogleFlightsTfs, message } = await import('../src/core.js');
 validate({ ...config, maxPrice: null });
 const o = { origin: 'AJU', destination: 'GRU', departure: '2026-12-01T10:00', arrival: '2026-12-01T13:00', price: 1500, carrier: 'GOL', stops: 0, searchUrl: 'https://serpapi.com/search?api_key=segredo' };
 const url = new URL(flightLink(o));
 assert.equal(url.hostname, 'www.google.com');
 assert.equal(url.pathname, '/travel/flights');
 assert.equal(url.searchParams.has('q'), false);
 assert.equal(url.searchParams.has('api_key'), false);
 const tfs = url.searchParams.get('tfs');
 assert.ok(tfs);
 const decoded = Buffer.from(tfs, 'base64url').toString('latin1');
 assert.ok(decoded.includes('2026-12-01'));
 assert.ok(decoded.includes('AJU'));
 assert.ok(decoded.includes('GRU'));
 assert.equal(
   encodeGoogleFlightsTfs({ origin: 'AJU', destination: 'GRU', departureDate: '2027-04-09', returnDate: '2027-04-11', adults: 1 }),
   'CBwQAhoeEgoyMDI3LTA0LTA5agcIARIDQUpVcgcIARIDR1JVGh4SCjIwMjctMDQtMTFqBwgBEgNHUlVyBwgBEgNBSlVAAUgBcAGYAQE'
 );
 assert.match(message(o), /R\$ 1\.500,00/);
 assert.ok(message(o).includes(url.href));
 const original='https://www.google.com/travel/flights?tfs=example&curr=BRL';
 assert.equal(flightLink({ ...o, searchUrl: original }), original);
});

test('verifica horário futuro de partida no fuso configurado, incluindo meia-noite', () => {
  // 2026-12-01T14:00:00Z = 10:00 em America/Manaus (UTC-4), 11:00 em America/Fortaleza (UTC-3), 14:00 em Europe/Lisbon (UTC+0)
  const ref = new Date('2026-12-01T14:00:00Z');
  assert.equal(isFutureDeparture('2026-12-01T10:01', 'America/Manaus', ref), true);
  assert.equal(isFutureDeparture('2026-12-01T10:00', 'America/Manaus', ref), false);
  assert.equal(isFutureDeparture('2026-12-01T10:30', 'America/Fortaleza', ref), false);
  assert.equal(isFutureDeparture('2026-12-01T14:05', 'Europe/Lisbon', ref), true);
  // Meia-noite exata em America/Fortaleza: 2026-12-02T03:00:00Z = 2026-12-02T00:00:00
  const midnight = new Date('2026-12-02T03:00:00Z');
  assert.equal(isFutureDeparture('2026-12-02T00:01', 'America/Fortaleza', midnight), true);
  assert.equal(isFutureDeparture('2026-12-02T00:00', 'America/Fortaleza', midnight), false);
});

test('valida e aplica filtros de escalas, faixa de horário e companhias', () => {
  validate({ ...config, maxStops: 0, departureTimeStart: '06:00', departureTimeEnd: '18:30', airlines: ['GOL', 'Azul'] });
  assert.throws(() => validate({ ...config, maxStops: -1 }), /escalas/);
  assert.throws(() => validate({ ...config, departureTimeStart: '25:00' }), /horário/);
  assert.throws(() => validate({ ...config, departureTimeEnd: '8:00' }), /horário/);
  assert.throws(() => validate({ ...config, airlines: [''] }), /companhias/);
  assert.throws(() => validate({ ...config, airlines: Array(11).fill('GOL') }), /companhias/);

  const directMorningGol = { stops: 0, departure: '2026-12-01T09:30', carrier: 'GOL' };
  const oneStopNightAzul = { stops: 1, departure: '2026-12-01T23:15', carrier: 'Azul Linhas Aéreas' };
  const twoStopDawnLatam = { stops: 2, departure: '2026-12-01T04:45', carrier: 'LATAM' };

  assert.equal(matchesFilters(directMorningGol, { maxStops: 0 }), true);
  assert.equal(matchesFilters(oneStopNightAzul, { maxStops: 0 }), false);
  assert.equal(matchesFilters(oneStopNightAzul, { maxStops: 1 }), true);

  assert.equal(matchesFilters(directMorningGol, { departureTimeStart: '08:00', departureTimeEnd: '12:00' }), true);
  assert.equal(matchesFilters(oneStopNightAzul, { departureTimeStart: '08:00', departureTimeEnd: '12:00' }), false);
  // Faixa noturna atravessando a meia-noite (22:00–06:00)
  assert.equal(matchesFilters(oneStopNightAzul, { departureTimeStart: '22:00', departureTimeEnd: '06:00' }), true);
  assert.equal(matchesFilters(twoStopDawnLatam, { departureTimeStart: '22:00', departureTimeEnd: '06:00' }), true);
  assert.equal(matchesFilters(directMorningGol, { departureTimeStart: '22:00', departureTimeEnd: '06:00' }), false);
  // Limite único
  assert.equal(matchesFilters(directMorningGol, { departureTimeStart: '10:00' }), false);
  assert.equal(matchesFilters(directMorningGol, { departureTimeEnd: '09:30' }), true);

  assert.equal(matchesFilters(oneStopNightAzul, { airlines: ['azul'] }), true);
  assert.equal(matchesFilters(twoStopDawnLatam, { airlines: ['GOL', 'Azul'] }), false);
  assert.equal(filterSummary({ maxStops: 0, departureTimeStart: '06:00', departureTimeEnd: '18:00', airlines: ['GOL'] }), 'somente voo direto · saída 06:00–18:00 · companhias: GOL');
});

test('suporta de 1 a 9 adultos na validação, link e mensagem', async () => {
  const { flightLink, message } = await import('../src/core.js');
  validate({ ...config, adults: 1 });
  validate({ ...config, adults: 9 });
  assert.throws(() => validate({ ...config, adults: 0 }), /1 e 9 adultos/);
  assert.throws(() => validate({ ...config, adults: 10 }), /1 e 9 adultos/);
  assert.throws(() => validate({ ...config, adults: 2.5 }), /1 e 9 adultos/);
  const o = { origin: 'AJU', destination: 'GRU', departure: '2026-12-01T10:00', arrival: '2026-12-01T13:00', price: 2100, carrier: 'GOL', stops: 0, adults: 3 };
  const url = new URL(flightLink(o));
  const raw = Buffer.from(url.searchParams.get('tfs'), 'base64url');
  assert.ok(raw.includes(Buffer.from([0x40, 0x01, 0x40, 0x01, 0x40, 0x01])));
  const text = message(o);
  assert.match(text, /R\$ 2\.100,00 para 3 adultos \(total cotado; ~R\$ 700,00 por adulto\)/);
  assert.ok(text.includes(url.href));
  const highlighted = message({ ...o, targetPrice: 2100 });
  assert.match(highlighted, /^🔥 ÓTIMO PREÇO \(até R\$ 2\.100,00\)!/);
  const above = message({ ...o, targetPrice: 1800 });
  assert.doesNotMatch(above, /ÓTIMO PREÇO/);
  assert.match(above, /acima do valor ideal de R\$ 1\.800,00/);
});

test('valida ida e volta, calcula retorno e formata link e mensagem', async () => {
  const { addDays, diffDays, flightLink, message } = await import('../src/core.js');
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
  assert.equal(diffDays('2026-12-28', '2027-01-04'), 7);
  validate({ ...config, tripType: 'round_trip', roundTripDays: null, startDate: '2026-12-01', endDate: '2026-12-08' });
  assert.deepEqual(dates({ ...config, tripType: 'round_trip', roundTripDays: null, startDate: '2026-12-01', endDate: '2026-12-08' }, new Date('2026-11-30T12:00:00Z')), ['2026-12-01']);
  assert.deepEqual(dates({ ...config, tripType: 'round_trip', roundTripDays: null, startDate: '2026-12-01', endDate: '2026-12-08' }, new Date('2026-12-02T12:00:00Z')), []);
  validate({ ...config, tripType: 'round_trip', roundTripDays: 7 });
  assert.throws(() => validate({ ...config, tripType: 'multi_city' }), /Tipo de viagem/);
  assert.throws(() => validate({ ...config, tripType: 'round_trip', roundTripDays: null, startDate: '2026-12-08', endDate: '2026-12-08' }), /posterior à data de ida/);
  assert.throws(() => validate({ ...config, tripType: 'round_trip', roundTripDays: null, startDate: '2026-12-01', endDate: '2027-12-01' }), /330 dias/);
  assert.throws(() => validate({ ...config, tripType: 'round_trip', roundTripDays: 0 }), /Duração/);
  assert.throws(() => validate({ ...config, tripType: 'round_trip', roundTripDays: 91 }), /Duração/);
  const o = { origin: 'AJU', destination: 'GRU', departure: '2026-12-01T10:00', arrival: '2026-12-01T12:45', returnDate: '2026-12-08', price: 1450, carrier: 'GOL', stops: 0, adults: 2 };
  const url = new URL(flightLink(o));
  const raw = Buffer.from(url.searchParams.get('tfs'), 'base64url');
  assert.ok(raw.toString('latin1').includes('2026-12-01'));
  assert.ok(raw.toString('latin1').includes('2026-12-08'));
  assert.ok(raw.includes(Buffer.from([0x40, 0x01, 0x40, 0x01])));
  assert.equal(raw.at(-1), 1);
  const text = message(o);
  assert.match(text, /Passagem ida e volta: AJU ⇄ GRU/);
  assert.match(text, /Saída: 01\/12\/2026 10:00/);
  assert.match(text, /Volta: 08\/12\/2026/);
  assert.ok(text.includes(url.href));
});

test('valida múltiplas rotas, rejeita IDs duplicados e inclui nome da rota na mensagem', async () => {
  const { resolveRoutes, message } = await import('../src/core.js');
  const multi = {
    timezone: 'America/Fortaleza', intervalMinutes: 360, maxDetailsPerCycle: 4, requestBudget: 240,
    routes: [
      { id: 'sp-ferias', name: 'Férias SP', enabled: true, origin: 'AJU', destinations: ['GRU', 'CGH'], startDate: '2026-11-21', endDate: '2026-12-08', adults: 1, maxPrice: 800 },
      { id: 'rj-feriado', name: 'Feriado RJ', enabled: false, origin: 'AJU', destinations: ['GIG'], tripType: 'round_trip', roundTripDays: 4, startDate: '2026-11-21', endDate: '2026-12-08', adults: 2, maxPrice: null }
    ]
  };
  validate(multi);
  const resolved = resolveRoutes(multi);
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].timezone, 'America/Fortaleza');
  assert.equal(resolved[1].enabled, false);
  assert.equal(resolveRoutes({ ...multi, routes: [{ ...multi.routes[1], roundTripDays: undefined }] })[0].roundTripDays, null);
  const ten = Array.from({length:10},(_,index)=>({...multi.routes[0],id:'route-'+index}));
  assert.doesNotThrow(()=>validate({...multi,routes:ten}));
  assert.throws(()=>validate({...multi,routes:[...ten,multi.routes[1]]}),/1 e 10 rotas/);
  assert.throws(() => validate({ ...multi, routes: [] }), /1 e 10 rotas/);
  assert.throws(() => validate({ ...multi, routes: [multi.routes[0], { ...multi.routes[1], startDate: '2026-02-30' }] }), /Feriado RJ: Data inválida/);
  assert.throws(() => validate({ ...multi, routes: [multi.routes[0], { ...multi.routes[1], id: 'SP-FERIAS' }] }), /duplicados/);
  const text = message({ origin: 'AJU', destination: 'GRU', departure: '2026-12-01T10:00', arrival: '2026-12-01T12:45', price: 750, carrier: 'GOL', stops: 0, routeName: 'Férias SP' });
  assert.match(text, /^📌 Férias SP\n/);
});

test('valida e avalia horário de silêncio no fuso configurado (incluindo janela noturna)', async () => {
  const { isQuietHours } = await import('../src/core.js');
  validate({ ...config, quietHoursEnabled: true, quietHoursStart: '23:00', quietHoursEnd: '07:00' });
  validate({ ...config, quietHoursEnabled: false, quietHoursStart: '23:00', quietHoursEnd: '07:00' });
  validate({ ...config, quietHoursEnabled: false, quietHoursStart: null, quietHoursEnd: null });
  assert.throws(() => validate({ ...config, quietHoursEnabled: true, quietHoursStart: null, quietHoursEnd: null }), /início e fim/);
  assert.throws(() => validate({ ...config, quietHoursStart: '23:00', quietHoursEnd: null }), /início e fim/);
  assert.throws(() => validate({ ...config, quietHoursStart: '25:00', quietHoursEnd: '07:00' }), /silêncio inválido/);
  const night = { timezone: 'America/Fortaleza', quietHoursEnabled: true, quietHoursStart: '23:00', quietHoursEnd: '07:00' };
  // America/Fortaleza = UTC-3: 02:30Z = 23:30 local (silêncio), 09:59Z = 06:59 local (silêncio), 10:00Z = 07:00 local (fora)
  assert.equal(isQuietHours(night, new Date('2026-12-01T02:30:00Z')), true);
  assert.equal(isQuietHours({ ...night, quietHoursEnabled: false }, new Date('2026-12-01T02:30:00Z')), false);
  assert.equal(isQuietHours(night, new Date('2026-12-01T09:59:00Z')), true);
  assert.equal(isQuietHours(night, new Date('2026-12-01T10:00:00Z')), false);
  assert.equal(isQuietHours(night, new Date('2026-12-01T15:00:00Z')), false);
  const daytime = { timezone: 'America/Fortaleza', quietHoursStart: '12:00', quietHoursEnd: '14:00' };
  assert.equal(isQuietHours(daytime, new Date('2026-12-01T16:30:00Z')), true);
  assert.equal(isQuietHours(daytime, new Date('2026-12-01T17:00:00Z')), false);
  assert.equal(isQuietHours({ timezone: 'America/Fortaleza' }), false);
});
