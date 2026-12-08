import test from 'node:test';
import assert from 'node:assert/strict';
import { airportGroups, expandDestinations, addDestination } from '../web/airport-groups.js';
import { airportMatches, airportShortLabel, resolveAirport } from '../web/airport-search.js';
import { cleanConfig } from '../src/local-control.js';
test('grupo SAO aparece primeiro e expande aeroportos sem duplicação',()=>{
 assert.equal(airportMatches(airportGroups,'sao paulo')[0].code,'SAO');
 assert.deepEqual(expandDestinations(['SAO','GRU']),['GRU','CGH','VCP']);
 assert.equal(resolveAirport(airportGroups,airportShortLabel(airportGroups[0])).code,'SAO');
 assert.deepEqual(addDestination(['GRU','CGH'],'SAO'),['SAO']);
 assert.deepEqual(addDestination(['SAO'],'VCP'),['SAO']);
});
test('servidor preserva grupo selecionado mas salva somente aeroportos concretos para busca',()=>{
 const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
 const c={origin:'AJU',destinations:['GRU','CGH','VCP'],destinationSelection:['SAO'],startDate:day,endDate:day,timezone:'America/Fortaleza',adults:1,maxPrice:null,intervalMinutes:720};
 const saved=cleanConfig(c);assert.deepEqual(saved.destinationSelection,['SAO']);assert.deepEqual(saved.destinations,['GRU','CGH','VCP']);
 assert.throws(()=>cleanConfig({...c,destinations:['GRU']}),/inconsistente/);
});
