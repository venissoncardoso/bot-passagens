const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
const filterIds = ['route-filter','origin-filter','destination','departure','max','stops','time-start','time-end'];
let data;
let filteredRecords = [];
let refreshCount = 0;
let chartMode = 'checked';
function sortRecords(records) {
  const mode = $('sort-offers')?.value || 'recent';
  if (mode === 'price') return [...records].sort((a, b) => a.price - b.price || a.departure.localeCompare(b.departure) || b.checkedAt.localeCompare(a.checkedAt));
  if (mode === 'departure') return [...records].sort((a, b) => a.departure.localeCompare(b.departure) || a.price - b.price || b.checkedAt.localeCompare(a.checkedAt));
  return [...records].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
}
function flightSearchUrl(o) {
  const adults = Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : (data?.config?.adults ?? 1);
  const passengers = `${adults} ${adults === 1 ? 'adult' : 'adults'}`;
  const query = o.returnDate
    ? `Round trip flights from ${o.origin} to ${o.destination} on ${o.departure.slice(0,10)} returning ${o.returnDate} for ${passengers}`
    : `One way flights from ${o.origin} to ${o.destination} on ${o.departure.slice(0,10)} for ${passengers}`;
  const url = new URL('https://www.google.com/travel/flights');
  url.searchParams.set('q', query);
  url.searchParams.set('curr', 'BRL');
  url.searchParams.set('hl', 'pt-BR');
  return url.href;
}
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}
function buildCsv(records) {
  const header = ['origem','destino','rota','tipo_viagem','partida','volta','companhia','escalas','adultos','preco_brl','consultado_em','link_google_flights'];
  const rows = sortRecords(records).map(o => [
    o.origin, o.destination, o.routeName ?? o.routeId ?? '', o.returnDate ? 'ida_e_volta' : 'so_de_ida', o.departure.replace('T',' '), o.returnDate ?? '', o.carrier, o.stops ?? '', o.adults ?? 1, o.price.toFixed(2), o.checkedAt, flightSearchUrl(o)
  ].map(csvCell).join(','));
  return '\uFEFF' + [header.join(','), ...rows].join('\r\n') + '\r\n';
}
function inTimeWindow(departure, start, end) {
  if (!start && !end) return true;
  const time = typeof departure === 'string' ? departure.slice(11, 16) : '';
  if (!/^\d{2}:\d{2}$/.test(time)) return false;
  if (start && end) return start <= end ? (time >= start && time <= end) : (time >= start || time <= end);
  return start ? time >= start : time <= end;
}
function describeFilters(c) {
  const parts = [];
  if (Number.isFinite(c.maxPrice) && c.maxPrice > 0) parts.push(`Destaque até ${money(c.maxPrice)}`);
  if (c.maxStops === 0) parts.push('Direto');
  else if (Number.isInteger(c.maxStops) && c.maxStops > 0) parts.push(`Até ${c.maxStops} ${c.maxStops === 1 ? 'escala' : 'escalas'}`);
  if (c.departureTimeStart && c.departureTimeEnd) parts.push(`${c.departureTimeStart}–${c.departureTimeEnd}`);
  else if (c.departureTimeStart) parts.push(`A partir de ${c.departureTimeStart}`);
  else if (c.departureTimeEnd) parts.push(`Até ${c.departureTimeEnd}`);
  return parts.join(' · ');
}
function cell(row, text, label) { const td = document.createElement('td'); td.textContent = text; if (label) td.setAttribute?.('data-label', label); row.append(td); return td; }
function render() {
  const routeFilter = $('route-filter').value;
  const originFilter = $('origin-filter').value;
  const maxStops = $('stops').value;
  const timeStart = $('time-start').value;
  const timeEnd = $('time-end').value;
  const rawTarget = $('max')?.value ?? '';
  const overrideTarget = rawTarget !== '' && Number(rawTarget) > 0 ? Number(rawTarget) : null;
  const routeTargets = new Map();
  for (const r of (Array.isArray(data.config.routes) ? data.config.routes : [])) {
    if (r?.id && Number.isFinite(r.maxPrice) && r.maxPrice > 0) routeTargets.set(r.id, r.maxPrice);
  }
  const fallbackTarget = Number.isFinite(data.config.maxPrice) && data.config.maxPrice > 0 ? data.config.maxPrice : null;
  const targetFor = o => overrideTarget ?? routeTargets.get(o.routeId) ?? fallbackTarget;
  const records = data.records.filter(o =>
    (!routeFilter || o.routeId === routeFilter) &&
    (!originFilter || o.origin === originFilter) &&
    (!$('destination').value || o.destination === $('destination').value) &&
    (!$('departure').value || o.departure.slice(0,10) === $('departure').value) &&
    (maxStops === '' || (Number.isInteger(o.stops) && o.stops <= Number(maxStops))) &&
    inTimeWindow(o.departure, timeStart, timeEnd)
  );
  filteredRecords = records;
  $('export-csv').disabled = !records.length;
  const activeCount = filterIds.filter(id => $(id).value !== '').length;
  const badge = $('active-filters-badge');
  if (badge) {
    badge.hidden = activeCount === 0;
    badge.textContent = activeCount ? `${activeCount} ${activeCount === 1 ? 'ativo' : 'ativos'}` : '';
  }
  $('count').textContent = records.length;
  $('lowest').textContent = records.length ? money(Math.min(...records.map(o => o.price))) : '—';
  const latest = records.reduce((max, o) => o.checkedAt > max ? o.checkedAt : max, '');
  $('latest').textContent = latest ? new Date(latest).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  let inTargetCount = 0, aboveTargetCount = 0;
  const distinctTargets = new Set();
  for (const o of records) {
    const t = targetFor(o);
    if (t !== null) {
      distinctTargets.add(t);
      if (o.price <= t) inTargetCount++;
      else aboveTargetCount++;
    }
  }
  $('rows').replaceChildren();
  for (const o of sortRecords(records).slice(0,100)) {
    const row = document.createElement('tr');
    const target = targetFor(o);
    cell(row, `${o.origin} ${o.returnDate ? '⇄' : '→'} ${o.destination}`, 'Rota'); cell(row, `${o.departure.replace('T',' ')}${o.returnDate ? ' · volta ' + o.returnDate : ''}`, 'Partida'); cell(row, o.carrier, 'Companhia'); cell(row, o.stops ?? '—', 'Escalas');
    const priceTd = cell(row, o.adults > 1 ? `${money(o.price)} (${o.adults} ad.)` : money(o.price), 'Preço');
    if (target !== null) {
      const within = o.price <= target;
      row.className = within ? 'offer-target' : 'offer-above';
      const tag = document.createElement('span');
      tag.className = within ? 'price-badge in-target' : 'price-badge above-target';
      tag.textContent = within ? `★ Até ${money(target)}` : `Acima (+${money(o.price - target)})`;
      priceTd.append(tag);
    }
    const a = document.createElement('a'); a.textContent='Ver voos'; a.target='_blank'; a.rel='noopener noreferrer';
    a.href=flightSearchUrl(o);
    cell(row, '', 'Consulta').append(a); $('rows').append(row);
  }
  $('table-count').textContent = inTargetCount + aboveTargetCount > 0
    ? `${records.length} REGISTROS · ${inTargetCount} EM DESTAQUE · ${aboveTargetCount} ACIMA`
    : `${records.length} REGISTROS`;
  if (!records.length) { const row=document.createElement('tr'); row.className='empty-row'; const td=cell(row,'Nenhuma cotação para estes filtros. Ajuste os filtros ou aguarde o próximo ciclo do bot.'); td.colSpan=6; $('rows').append(row); }
  const chartTarget = overrideTarget ?? (distinctTargets.size === 1 ? [...distinctTargets][0] : null);
  draw(records, chartTarget);
}
function draw(records, chartTarget = null) {
  const byDeparture = chartMode === 'departure';
  if ($('chart-hint')) $('chart-hint').textContent = byDeparture
    ? 'Cada ponto representa o menor preço encontrado para cada data de viagem, entre os filtros selecionados.'
    : 'Cada ponto representa o menor preço observado no dia da consulta, entre os filtros selecionados.';
  if ($('chart-legend-label')) $('chart-legend-label').textContent = byDeparture
    ? '● Menor preço por data da viagem'
    : '● Menor preço por dia da consulta';
  const daily = new Map();
  for (const o of records) {
    const d = byDeparture ? o.departure.slice(0, 10) : new Date(o.checkedAt).toLocaleDateString('sv-SE');
    daily.set(d, Math.min(daily.get(d) ?? Infinity, o.price));
  }
  const entries = [...daily].sort(([a],[b]) => a.localeCompare(b));
  $('chart').replaceChildren();
  if (!entries.length) { $('chart').textContent='O histórico aparecerá aqui após a primeira cotação.'; return; }
  const ns='http://www.w3.org/2000/svg'; const svg=document.createElementNS(ns,'svg'); svg.setAttribute('viewBox','0 0 1000 250'); svg.setAttribute('role','img'); svg.setAttribute('aria-label', byDeparture ? 'Menor preço por data da viagem' : 'Menor preço diário das cotações filtradas');
  function el(tag,attrs,text) {const e=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,v);if(text)e.textContent=text;svg.append(e);return e;}
  const scaleValues = entries.map(e => e[1]);
  if (chartTarget !== null) scaleValues.push(chartTarget);
  const min=Math.min(...scaleValues),max=Math.max(...scaleValues); const spread=Math.max(max-min,100);
  for(let i=0;i<4;i++){const y=25+i*55;el('line',{x1:85,y1:y,x2:970,y2:y,stroke:'#e2ebef'});el('text',{x:0,y:y+5,fill:'#6b8293','font-size':14},money(min+spread-i*spread/3));}
  if (chartTarget !== null) {
    const ty = 190 - (chartTarget - min) * 165 / spread;
    el('line',{x1:85,y1:ty,x2:970,y2:ty,stroke:'#087d73','stroke-width':2,'stroke-dasharray':'7 5'});
    el('text',{x:965,y:Math.max(18,ty-6),fill:'#06665d','text-anchor':'end','font-size':13,'font-weight':'700'},`Valor ideal: ${money(chartTarget)}`);
  }
  const pts=entries.map((e,i)=>[85+(entries.length===1?440:i*885/(entries.length-1)),190-(e[1]-min)*165/spread]);
  el('polyline',{points:pts.map(p=>p.join(',')).join(' '),fill:'none',stroke:'#0c9488','stroke-width':3});
  pts.forEach(([x,y],i)=>{
    const within = chartTarget !== null && entries[i][1] <= chartTarget;
    const above = chartTarget !== null && entries[i][1] > chartTarget;
    const c=el('circle',{cx:x,cy:y,r:within?6.5:(above?4.5:5),fill:within?'#067a6f':(above?'#7a95a6':'#0c9488'),...(within?{stroke:'#ffffff','stroke-width':2}:{})});
    const title=document.createElementNS(ns,'title');
    title.textContent=`${entries[i][0]}: ${money(entries[i][1])}${within?' (até o valor ideal)':(above?' (acima do valor ideal)':'')}`;
    c.append(title);
  });
  for(const i of new Set([0,Math.floor((entries.length-1)/2),entries.length-1]))el('text',{x:pts[i][0],y:235,fill:'#6b8293','text-anchor':'middle','font-size':14},entries[i][0].split('-').reverse().join('/'));
  $('chart').append(svg);
}
async function load() {
  $('refresh').disabled=true;
  $('refresh').textContent='Atualizando…';
  $('refresh-status').textContent='Atualização em andamento…';
  $('notice').textContent='Lendo histórico e status do monitor…';
  try {
    const r=await fetch('/api/dashboard', { cache: 'no-store', signal: AbortSignal.timeout(10000) });if(!r.ok)throw new Error();data=await r.json();
    $('monitor').textContent=data.monitor;
    let health = document.getElementById('cycle-health');
    if (!health) {
      health = document.createElement('p');
      health.id = 'cycle-health';
      health.className = 'cycle-health';
      const host = $('monitor').closest?.('aside') ?? $('monitor').parentElement;
      if (host.append) host.append(health);
      else host.after(health);
    }
    const cycle = data.health?.lastCycle;
    const lastError = data.health?.lastError;
    const when = value => value ? new Date(value).toLocaleString('pt-BR') : 'Sem previsão';
    const resultLabels = { success: 'Concluído', error: 'Com falhas', interrupted: 'Interrompido' };
    const summary = cycle ? `Último ciclo: ${when(cycle.finishedAt)} · ${resultLabels[cycle.result] ?? 'Desconhecido'} · Consultas com erro: ${cycle.queryFailures} · Falhas de alerta: ${cycle.alertFailures} · Alertas concluídos: ${cycle.alertsSent}. Próxima execução: ${when(data.health?.nextRunAt)}. Aceitação pelo Telegram não confirma leitura.` : 'Ainda não há resultado de ciclo registrado nesta versão do monitor.';
    health.textContent = lastError ? `Último erro: ${lastError} · ${summary}` : summary;
    const routesList = Array.isArray(data.config.routes) && data.config.routes.length ? data.config.routes : [];
    const configuredRoutes = routesList.filter(r => r.origins?.length || r.origin || r.destinations?.length);
    const rootOrigins = Array.isArray(data.config.origins) && data.config.origins.length ? data.config.origins : (data.config.origin ? [data.config.origin] : []);
    if (configuredRoutes.length > 1) {
      const active = configuredRoutes.filter(r => r.enabled !== false);
      $('route').textContent = `${active.length} de ${configuredRoutes.length} viagens ativas (${active.map(r => r.name).join(' · ') || 'nenhuma ativa'}) | A cada ${data.config.intervalMinutes/60}h`;
    } else if (!rootOrigins.length && !configuredRoutes.length) {
      $('route').textContent = 'Nenhuma viagem configurada — selecione origem, destinos e datas abaixo.';
    } else {
      const activeFilters = describeFilters(data.config);
      const adults = data.config.adults ?? 1;
      const isRoundTrip = data.config.tripType === 'round_trip';
      const tripLabel = isRoundTrip
        ? (data.config.roundTripDays ? `Ida e volta (${data.config.roundTripDays} ${data.config.roundTripDays === 1 ? 'dia' : 'dias'})` : 'Ida e volta')
        : 'Só de ida';
      const dateSummary = isRoundTrip && !data.config.roundTripDays && data.config.startDate
        ? `Ida ${data.config.startDate} · Volta ${data.config.endDate}`
        : `Até ${data.config.endDate}`;
      $('route').textContent=`${rootOrigins.join(' · ')} ${isRoundTrip ? '⇄' : '→'} ${(data.config.destinations??[]).join(' · ')} | ${tripLabel} | ${adults} ${adults === 1 ? 'adulto' : 'adultos'} | ${dateSummary} | A cada ${data.config.intervalMinutes/60}h${activeFilters ? ' | ' + activeFilters : ''}`;
    }
    $('budget').textContent=`${data.usage.requests} / ${data.usage.budget}`;
    const routeMap = new Map();
    for (const r of routesList) routeMap.set(r.id, r.name + (r.enabled === false ? ' (pausada)' : ''));
    for (const o of data.records) if (o.routeId && !routeMap.has(o.routeId)) routeMap.set(o.routeId, o.routeName || o.routeId);
    const routeFilterWrap = $('route-filter-wrap');
    if (routeFilterWrap) routeFilterWrap.hidden = routeMap.size <= 1;
    const selectedRoute = $('route-filter').value;
    $('route-filter').replaceChildren(new Option('Todas as viagens',''));
    for (const [id, label] of routeMap) $('route-filter').append(new Option(label, id));
    $('route-filter').value = routeMap.size > 1 ? selectedRoute : '';
    const allOrigins = [...new Set([...routesList.flatMap(r => r.origins ?? (r.origin ? [r.origin] : [])), ...rootOrigins, ...data.records.map(o => o.origin)])].filter(Boolean).sort();
    const selectedOrigin = $('origin-filter').value;
    $('origin-filter').replaceChildren(new Option('Todas as origens',''));
    for (const o of allOrigins) $('origin-filter').append(new Option(o, o));
    $('origin-filter').value = selectedOrigin;
    const allDestinations = [...new Set([...routesList.flatMap(r => r.destinations ?? []), ...(data.config.destinations ?? []), ...data.records.map(o => o.destination)])].filter(Boolean).sort();
    const selected=$('destination').value;$('destination').replaceChildren(new Option('Todos os destinos',''));for(const d of allDestinations)$('destination').append(new Option(d,d));$('destination').value=selected;
    render();
    refreshCount++;
    $('refresh-status').textContent=`✓ Atualização ${refreshCount} concluída às ${new Date().toLocaleTimeString('pt-BR')}`;
    $('notice').className = data.mode === 'demo' || data.skipped ? 'notice-warn' : '';
    $('notice').textContent=[`Painel atualizado às ${new Date().toLocaleTimeString('pt-BR')}: ${data.records.length} cotações no histórico. Esta ação apenas relê os dados salvos; não inicia uma busca de passagens.`,data.mode==='demo'?'DEMONSTRAÇÃO: preços fictícios. Nenhuma consulta ou mensagem é realizada.':'',data.skipped?`${data.skipped} registros inválidos foram ignorados.`:'',data.truncated?'Exibindo as últimas 5.000 cotações.':''].filter(Boolean).join(' ');
  } catch {
    $('refresh-status').textContent='Falha na atualização. Tente novamente.';
    $('notice').className = 'notice-warn';
    $('notice').textContent='Não foi possível atualizar o painel. Confira o servidor e os arquivos locais; os últimos dados exibidos podem estar desatualizados.';
  }
  finally {$('refresh').disabled=false;$('refresh').textContent='Atualizar dados';}
}
for(const id of filterIds){$(id).addEventListener('input',()=>{if(data)render();});$(id).addEventListener('change',()=>{if(data)render();});}
$('clear').addEventListener('click',()=>{for(const id of filterIds)$(id).value='';if(data)render();});
function setHistoryView(view, focus = false) {
  const showChart = view === 'chart';
  if ($('tab-table')) $('tab-table').setAttribute('aria-selected', String(!showChart));
  if ($('tab-chart')) $('tab-chart').setAttribute('aria-selected', String(showChart));
  if ($('panel-table')) $('panel-table').hidden = showChart;
  if ($('panel-chart')) $('panel-chart').hidden = !showChart;
  if ($('sort-offers')) $('sort-offers').hidden = showChart;
  if (focus) $(showChart ? 'tab-chart' : 'tab-table')?.focus?.();
}
function setChartMode(mode) {
  chartMode = mode === 'departure' ? 'departure' : 'checked';
  if ($('chart-by-checked')) $('chart-by-checked').setAttribute('aria-pressed', String(chartMode === 'checked'));
  if ($('chart-by-departure')) $('chart-by-departure').setAttribute('aria-pressed', String(chartMode === 'departure'));
  if (data) render();
}
$('sort-offers')?.addEventListener('change', () => { if (data) render(); });
$('chart-by-checked')?.addEventListener('click', () => setChartMode('checked'));
$('chart-by-departure')?.addEventListener('click', () => setChartMode('departure'));
$('tab-table')?.addEventListener('click', () => setHistoryView('table'));
$('tab-chart')?.addEventListener('click', () => setHistoryView('chart'));
for (const [id, otherView] of [['tab-table', 'chart'], ['tab-chart', 'table']]) {
  $(id)?.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setHistoryView(otherView, true); }
    else if (event.key === 'Home') { event.preventDefault(); setHistoryView('table', true); }
    else if (event.key === 'End') { event.preventDefault(); setHistoryView('chart', true); }
  });
}
$('export-csv').addEventListener('click',()=>{
  if(!filteredRecords.length)return;
  const blob=new Blob([buildCsv(filteredRecords)],{type:'text/csv;charset=utf-8'});
  const href=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=href;
  a.download=`radar-passagens-${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
});
$('refresh').addEventListener('click',load);load();
