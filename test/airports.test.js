import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { airportMatches, resolveAirport, airportLabel } from '../web/airport-search.js';
const catalog = JSON.parse(await readFile(new URL('../web/airports.json',import.meta.url),'utf8'));
test('busca por cidade sem acentos e sugere aeroportos de São Paulo',()=>{
 const codes=airportMatches(catalog,'sao paulo').map(a=>a.code);
 assert.ok(codes.includes('GRU'));assert.ok(codes.includes('CGH'));assert.ok(codes.includes('VCP'));
});
test('resolve código, cidade única e rótulo da sugestão',()=>{
 assert.equal(resolveAirport(catalog,'aju').code,'AJU');
 assert.equal(resolveAirport(catalog,'Aracaju').code,'AJU');
 assert.equal(resolveAirport(catalog,'Aracaju (AJU)').code,'AJU');
 const gru=catalog.find(a=>a.code==='GRU');
 assert.equal(resolveAirport(catalog,airportLabel(gru)).code,'GRU');
 assert.equal(airportMatches(catalog,'gru')[0].code,'GRU');
});
test('cidade ambígua e texto desconhecido não são convertidos em código',()=>{
 assert.equal(resolveAirport(catalog,'São Paulo'),null);
 assert.equal(resolveAirport(catalog,'cidade inexistente'),null);
 assert.deepEqual(airportMatches(catalog,''),[]);
});
