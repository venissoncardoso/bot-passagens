import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('atualização mostra carregamento, confirma leitura e restaura botão após erro', async () => {
  const elements = new Map();
  const element = () => ({ textContent:'', value:'', disabled:false, listeners:{}, append(){}, after(){}, replaceChildren(){}, addEventListener(event, fn){this.listeners[event]=fn;}, parentElement:{after(){}} });
  const get = id => { if(!elements.has(id))elements.set(id,element()); return elements.get(id); };
  let resolveFetch;
  const context = vm.createContext({ document:{getElementById:get, createElement:element}, Intl, Date, URL, AbortSignal, Option:function(){}, fetch:()=>new Promise(resolve=>{resolveFetch=resolve;}) });
  vm.runInContext(await readFile(new URL('../web/app.js',import.meta.url),'utf8'), context);
  assert.equal(get('refresh').disabled,true);
  assert.match(get('refresh').textContent,/Atualizando/);
  resolveFetch({ok:true,json:async()=>({monitor:'Parado',records:[],config:{origin:'AJU',destinations:[],endDate:'2026-12-08',intervalMinutes:720},usage:{requests:0,budget:240}})});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(get('notice').textContent,/Painel atualizado/);
  assert.match(get('notice').textContent,/0 cotações/);
  assert.equal(get('refresh').disabled,false);
  assert.match(get('refresh-status').textContent,/1 conclu/);
  context.fetch=async()=>{throw Error('offline');};
  await get('refresh').listeners.click();
  assert.match(get('notice').textContent,/Não foi possível/);
  assert.equal(get('refresh').disabled,false);
  assert.equal(get('refresh').textContent,'Atualizar dados');
});
