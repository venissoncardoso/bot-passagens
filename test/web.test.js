import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';
import { dashboardServer } from '../src/dashboard.js';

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

test('painel filtra por escalas e horário e destaca ofertas pelo preço-alvo sem ocultar as que passam do valor', async () => {
  const elements = new Map();
  const rows = [];
  const element = tag => {
    const el = { tag, textContent:'', className:'', value:'', disabled:false, children:[], listeners:{}, append(...args){this.children.push(...args);}, after(){}, replaceChildren(){this.children=[];}, setAttribute(){}, addEventListener(event, fn){this.listeners[event]=fn;}, parentElement:{after(){}} };
    if (tag === 'tr') rows.push(el);
    return el;
  };
  const get = id => { if(!elements.has(id))elements.set(id,element(id)); return elements.get(id); };
  const records = [
    { origin:'AJU', destination:'GRU', price:700, ageLabel:'Há 12 min', ageBand:'fresh', departure:'2026-12-01T08:30:00', checkedAt:'2026-11-27T10:00:00Z', carrier:'GOL', stops:0 },
    { origin:'AJU', destination:'CGH', price:820, departure:'2026-12-01T23:15:00', checkedAt:'2026-11-27T10:05:00Z', carrier:'LATAM', stops:1 },
    { origin:'AJU', destination:'VCP', price:640, departure:'2026-12-01T04:20:00', checkedAt:'2026-11-27T10:10:00Z', carrier:'Azul Linhas Aéreas', stops:2 }
  ];
  const context = vm.createContext({
    document:{ getElementById: id => id === 'cycle-health' ? null : get(id), createElement:element, createElementNS:(_,tag)=>element(tag) },
    Intl, Date, URL, AbortSignal, Option:function(){},
    fetch:async()=>({ ok:true, json:async()=>({ monitor:'Parado', records, config:{ origin:'AJU', destinations:['GRU','CGH','VCP'], endDate:'2026-12-08', intervalMinutes:720, maxPrice:700, maxStops:0 }, usage:{ requests:1, budget:240, coverage:{ days:5, cycles:10, average:23.9, samples:7 } } }) })
  });
  vm.runInContext(await readFile(new URL('../web/app.js',import.meta.url),'utf8'), context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(get('count').textContent, 3);
  assert.match(get('coverage').textContent, /5 dias · 10 ciclos/);
  const ages = get('rows').children.flatMap(row => row.children.flatMap(td => td.children)).filter(el => el?.className === 'quote-age quote-age--fresh');
  assert.equal(ages[0].textContent, 'Há 12 min');
  assert.match(get('route').textContent, /Destaque até R\$\s*700,00 · Direto/);
  assert.match(get('table-count').textContent, /3 REGISTROS · 2 EM DESTAQUE · 1 ACIMA/);
  assert.deepEqual(get('rows').children.map(r => r.className), ['offer-target', 'offer-above', 'offer-target']);

  get('max').value = '650';
  get('max').listeners.input();
  assert.equal(get('count').textContent, 3);
  assert.match(get('table-count').textContent, /3 REGISTROS · 1 EM DESTAQUE · 2 ACIMA/);
  assert.deepEqual(get('rows').children.map(r => r.className), ['offer-target', 'offer-above', 'offer-above']);

  get('stops').value = '0';
  get('stops').listeners.input();
  assert.equal(get('count').textContent, 1);

  get('stops').value = '';
  get('time-start').value = '22:00';
  get('time-end').value = '06:00';
  get('time-end').listeners.input();
  assert.equal(get('count').textContent, 2);

  get('clear').listeners.click();
  assert.equal(get('count').textContent, 3);
  assert.equal(get('stops').value, '');
  assert.equal(get('time-start').value, '');
  assert.equal(get('max').value, '');

  get('sort-offers').value = 'price';
  get('sort-offers').listeners.change();
  assert.equal(get('rows').children[0].children[0].textContent, 'AJU → VCP');
  assert.equal(get('rows').children[2].children[0].textContent, 'AJU → CGH');

  get('chart-by-departure').listeners.click();
  assert.match(get('chart-legend-label').textContent, /data da viagem/);

  get('page-size').value = '2';
  get('page-size').listeners.change();
  assert.equal(get('rows').children.length, 2);
  assert.equal(get('page-indicator').textContent, '1 / 2');
  assert.equal(get('page-prev').disabled, true);
  assert.equal(get('page-next').disabled, false);

  get('page-next').listeners.click();
  assert.equal(get('rows').children.length, 1);
  assert.equal(get('page-indicator').textContent, '2 / 2');
  assert.equal(get('page-next').disabled, true);

  get('page-prev').listeners.click();
  assert.equal(get('page-indicator').textContent, '1 / 2');

  records.push({ origin:'AJU', destination:'GRU', price:680, departure:'2026-12-01T08:30:00', checkedAt:'2026-11-27T11:00:00Z', carrier:'GOL', stops:0 });
  get('page-size').value = '15';
  get('dedupe-offers').checked = true;
  get('dedupe-offers').listeners.change();
  assert.equal(get('rows').children.length, 3);
  assert.match(get('table-count').textContent, /3 VOOS ÚNICOS \(4 COTAÇÕES\)/);
});

test('exportação CSV respeita filtros, inclui BOM UTF-8 e neutraliza fórmulas', async () => {
  const elements = new Map();
  let clickedLink = null;
  let exportedBlob = null;
  const element = tag => ({ tag, textContent:'', value:'', disabled:false, listeners:{}, append(){}, after(){}, replaceChildren(){}, setAttribute(){}, click(){ clickedLink = this; }, addEventListener(event, fn){this.listeners[event]=fn;}, parentElement:{after(){}} });
  const get = id => { if(!elements.has(id))elements.set(id,element(id)); return elements.get(id); };
  const records = [
    { origin:'AJU', destination:'GRU', routeId:'sp-ferias', routeName:'Férias SP', price:1400.5, departure:'2026-12-01T08:30:00', returnDate:'2026-12-08', tripType:'round_trip', checkedAt:'2026-11-27T10:00:00Z', carrier:'=SUM(A1), "GOL"', stops:0, adults:2 },
    { origin:'SSA', destination:'GIG', routeId:'rj-feriado', routeName:'Feriado RJ', price:900, departure:'2026-12-01T21:00:00', returnDate:null, tripType:'one_way', checkedAt:'2026-11-27T11:00:00Z', carrier:'LATAM', stops:1, adults:1 }
  ];
  const FakeURL = class extends URL {
    static createObjectURL(blob) { exportedBlob = blob; return 'blob:radar-test'; }
    static revokeObjectURL() {}
  };
  const context = vm.createContext({
    document:{ getElementById: id => id === 'cycle-health' ? null : get(id), createElement:element, createElementNS:(_,tag)=>element(tag) },
    Intl, Date, URL: FakeURL, Blob, AbortSignal, setTimeout: () => {}, Option:function(){},
    fetch:async()=>({ ok:true, json:async()=>({ monitor:'Parado', records, config:{ origin:'AJU', destinations:['GRU','CGH'], tripType:'round_trip', roundTripDays:7, endDate:'2026-12-08', adults:2, intervalMinutes:720, routes:[{id:'sp-ferias',name:'Férias SP',enabled:true,destinations:['GRU']},{id:'rj-feriado',name:'Feriado RJ',enabled:false,destinations:['GIG']}] }, usage:{ requests:1, budget:240 } }) })
  });
  vm.runInContext(await readFile(new URL('../web/app.js',import.meta.url),'utf8'), context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(get('export-csv').disabled, false);
  assert.match(get('route').textContent, /1 de 2 viagens ativas \(Férias SP\)/);

  get('route-filter').value = 'sp-ferias';
  get('route-filter').listeners.input();
  assert.equal(get('count').textContent, 1);

  get('route-filter').value = '';
  get('origin-filter').value = 'SSA';
  get('origin-filter').listeners.input();
  assert.equal(get('count').textContent, 1);

  get('origin-filter').value = '';
  get('route-filter').value = 'sp-ferias';
  get('route-filter').listeners.input();

  get('export-csv').listeners.click();
  assert.ok(clickedLink);
  assert.match(clickedLink.download, /^radar-passagens-\d{4}-\d{2}-\d{2}\.csv$/);
  const bytes = new Uint8Array(await exportedBlob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const text = await exportedBlob.text();
  assert.equal(text.startsWith('origem,destino,rota,tipo_viagem,partida,volta,companhia,escalas,adultos,preco_brl,consultado_em,link_google_flights\r\n'), true);
  assert.match(text, /AJU,GRU,Férias SP,ida_e_volta,2026-12-01 08:30:00,2026-12-08,"'=SUM\(A1\), ""GOL""",0,2,1400\.50/);
  const linkMatch = text.match(/https:\/\/www\.google\.com\/travel\/flights\?[^\r\n,]+/);
  assert.ok(linkMatch);
  const linkUrl = new URL(linkMatch[0]);
  assert.equal(linkUrl.searchParams.has('q'), false);
  const tfsBuf = Buffer.from(linkUrl.searchParams.get('tfs'), 'base64url');
  assert.ok(tfsBuf.toString('latin1').includes('2026-12-01'));
  assert.ok(tfsBuf.toString('latin1').includes('2026-12-08'));
  assert.ok(tfsBuf.includes(Buffer.from([0x40, 0x01, 0x40, 0x01])));
  assert.doesNotMatch(text, /LATAM/);

  get('max').value = '100';
  get('max').listeners.input();
  assert.equal(get('export-csv').disabled, false);

  get('stops').value = '0';
  get('route-filter').value = 'rj-feriado';
  get('route-filter').listeners.input();
  assert.equal(get('export-csv').disabled, true);
});

test('painel exibe estado inicial limpo quando ainda não há aeroportos configurados e alterna abas pelo teclado', async () => {
  const elements = new Map();
  let appendedToAside = false;
  const element = () => ({ textContent:'', value:'', disabled:false, hidden:false, attrs:{}, focused:false, listeners:{}, append(){}, after(){}, replaceChildren(){}, focus(){this.focused=true;}, setAttribute(k,v){this.attrs[k]=v;}, addEventListener(event, fn){this.listeners[event]=fn;}, parentElement:{append(){appendedToAside=true;},after(){}} });
  const get = id => { if(!elements.has(id))elements.set(id,element()); return elements.get(id); };
  const context = vm.createContext({
    document:{ getElementById: id => id === 'cycle-health' ? null : get(id), createElement:element, createElementNS:(_,tag)=>element(tag) },
    Intl, Date, URL, AbortSignal, Option:function(){},
    fetch:async()=>({ ok:true, json:async()=>({ monitor:'Parado', records:[], config:{ origin:'', destinations:[], routes:[], endDate:'', intervalMinutes:720 }, usage:{ requests:0, budget:240 } }) })
  });
  vm.runInContext(await readFile(new URL('../web/app.js',import.meta.url),'utf8'), context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(get('route').textContent, /Nenhuma viagem configurada/);
  assert.equal(appendedToAside, true);
  let prevented = false;
  get('tab-table').listeners.keydown({ key:'ArrowRight', preventDefault(){prevented=true;} });
  assert.equal(prevented, true);
  assert.equal(get('tab-chart').attrs['aria-selected'], 'true');
  assert.equal(get('panel-table').hidden, true);
  assert.equal(get('panel-chart').hidden, false);
  assert.equal(get('tab-chart').focused, true);
  get('tab-chart').listeners.keydown({ key:'ArrowLeft', preventDefault(){} });
  assert.equal(get('tab-table').attrs['aria-selected'], 'true');
  assert.equal(get('panel-table').hidden, false);
  assert.equal(get('tab-table').focused, true);
});

test('editar o nome nos dois painéis preserva filtros avançados e horários personalizados', async () => {
  for (const file of ['control', 'user']) {
    const source = await readFile(new URL('../web/' + file + '.js', import.meta.url), 'utf8');
    const capture = source.slice(source.indexOf('async function captureActiveRoute'), source.indexOf('async function switchRoute'));
    const routesDraft = [{ origin: 'AJU', destinations: ['GRU'], travelClass: 3, maxDurationHours: 6,
      departureWeekdays: [1, 4], airlines: ['GOL'], roundTripDays: 7, departureTimeStart: '07:20', departureTimeEnd: '10:30' }];
    const fields = { routeName: 'Novo nome', tripType: 'round_trip', departureShift: 'manha', adults: '1' };
    const context = vm.createContext({ routesDraft, activeRouteIndex: 0,
      pickerReady: { values: () => ({}) }, field: name => ({ value: fields[name] ?? '', checked: true }),
      windowToShift: start => start ? 'manha' : '', adminWindowToShift: start => start ? 'manha' : '' });
    await vm.runInContext(capture + '\n captureActiveRoute()', context);
    const route = routesDraft[0];
    assert.equal(route.name, 'Novo nome');
    assert.equal(route.travelClass, 3);
    assert.equal(route.maxDurationHours, 6);
    assert.deepEqual(route.departureWeekdays, [1, 4]);
    assert.deepEqual(route.airlines, ['GOL']);
    assert.equal(route.roundTripDays, 7);
    assert.equal(route.departureTimeStart, '07:20');
    assert.equal(route.departureTimeEnd, '10:30');
  }
});

test('todos os scripts referenciados em web/*.html e importados em web/*.js são servidos com HTTP 200', async () => {
  const webDir = new URL('../web/', import.meta.url);
  const files = await readdir(webDir);
  const assetPaths = new Set();
  for (const name of files) {
    if (name.endsWith('.html')) {
      const html = await readFile(new URL(name, webDir), 'utf8');
      for (const match of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
        if (match[1].startsWith('/')) assetPaths.add(match[1]);
      }
    }
    if (name.endsWith('.js')) {
      const js = await readFile(new URL(name, webDir), 'utf8');
      for (const match of js.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const target = match[1];
        if (target.startsWith('./')) assetPaths.add('/' + target.slice(2));
        else if (target.startsWith('../src/')) assetPaths.add('/src/' + target.slice(7));
      }
    }
  }
  assert.ok(assetPaths.has('/tab-navigation.js'));
  assert.ok(assetPaths.has('/monitor-readiness.js'));
  const server = dashboardServer({ demonstration: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    for (const assetPath of assetPaths) {
      const res = await fetch(`http://127.0.0.1:${port}${assetPath}`);
      assert.equal(res.status, 200, `Asset ausente no servidor: ${assetPath}`);
      assert.match(res.headers.get('content-type') || '', /javascript/i, `Content-Type inválido para ${assetPath}`);
    }
  } finally {
    server.close();
  }
});
