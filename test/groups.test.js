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
test('servidor preserva grupo na origem (SAO/RIO), expande origens e impede sobreposição com destino',()=>{
 const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
 const c={origins:['GRU','CGH','VCP'],originSelection:['SAO'],destinations:['GIG','SDU'],destinationSelection:['RIO'],startDate:day,endDate:day,timezone:'America/Sao_Paulo',adults:1,maxPrice:null,intervalMinutes:720};
 const saved=cleanConfig(c);
 assert.equal(saved.origin,'GRU');
 assert.deepEqual(saved.origins,['GRU','CGH','VCP']);
 assert.deepEqual(saved.originSelection,['SAO']);
 assert.throws(()=>cleanConfig({...c,origins:['GRU']}),/origens inconsistente/);
 assert.throws(()=>cleanConfig({...c,destinations:['VCP'],destinationSelection:['VCP']}),/diferentes da origem/);
});
