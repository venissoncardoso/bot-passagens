const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
let data;
let refreshCount = 0;
function cell(row, text) { const td = document.createElement('td'); td.textContent = text; row.append(td); return td; }
function render() {
  const records = data.records.filter(o => (!$('destination').value || o.destination === $('destination').value) && (!$('departure').value || o.departure.slice(0,10) === $('departure').value) && (!$('max').value || o.price <= Number($('max').value)));
  $('count').textContent = records.length;
  $('lowest').textContent = records.length ? money(Math.min(...records.map(o => o.price))) : '—';
  const latest = records.reduce((max, o) => o.checkedAt > max ? o.checkedAt : max, '');
  $('latest').textContent = latest ? new Date(latest).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  $('rows').replaceChildren();
  for (const o of [...records].sort((a,b) => b.checkedAt.localeCompare(a.checkedAt)).slice(0,100)) {
    const row = document.createElement('tr');
    cell(row, `${o.origin} → ${o.destination}`); cell(row, o.departure.replace('T',' ')); cell(row,o.carrier); cell(row,o.stops ?? '—'); cell(row,money(o.price));
    const a = document.createElement('a'); a.textContent='Ver voos'; a.target='_blank'; a.rel='noopener noreferrer';
    const url = new URL('https://www.google.com/travel/flights'); url.searchParams.set('q',`One way flights from ${o.origin} to ${o.destination} on ${o.departure.slice(0,10)} for 1 adult`); url.searchParams.set('curr','BRL'); url.searchParams.set('hl','pt-BR'); a.href=url.href;
    cell(row,'').append(a); $('rows').append(row);
  }
  $('table-count').textContent = `${records.length} REGISTROS`;
  if (!records.length) { const row=document.createElement('tr'); const td=cell(row,'Nenhuma cotação para estes filtros. Ajuste os filtros ou aguarde o próximo ciclo do bot.'); td.colSpan=6; $('rows').append(row); }
  draw(records);
}
function draw(records) {
  const daily = new Map();
  for (const o of records) { const d = new Date(o.checkedAt).toLocaleDateString('sv-SE'); daily.set(d, Math.min(daily.get(d) ?? Infinity, o.price)); }
  const entries = [...daily].sort(([a],[b]) => a.localeCompare(b));
  $('chart').replaceChildren();
  if (!entries.length) { $('chart').textContent='O histórico aparecerá aqui após a primeira cotação.'; return; }
  const ns='http://www.w3.org/2000/svg'; const svg=document.createElementNS(ns,'svg'); svg.setAttribute('viewBox','0 0 1000 250'); svg.setAttribute('role','img'); svg.setAttribute('aria-label','Menor preço diário das cotações filtradas');
  function el(tag,attrs,text) {const e=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,v);if(text)e.textContent=text;svg.append(e);return e;}
  const min=Math.min(...entries.map(e=>e[1])),max=Math.max(...entries.map(e=>e[1])); const spread=Math.max(max-min,100);
  for(let i=0;i<4;i++){const y=25+i*55;el('line',{x1:85,y1:y,x2:970,y2:y,stroke:'#e2ebef'});el('text',{x:0,y:y+5,fill:'#6b8293','font-size':14},money(min+spread-i*spread/3));}
  const pts=entries.map((e,i)=>[85+(entries.length===1?440:i*885/(entries.length-1)),190-(e[1]-min)*165/spread]);
  el('polyline',{points:pts.map(p=>p.join(',')).join(' '),fill:'none',stroke:'#0c9488','stroke-width':3});
  pts.forEach(([x,y],i)=>{const c=el('circle',{cx:x,cy:y,r:5,fill:'#0c9488'});const title=document.createElementNS(ns,'title');title.textContent=`${entries[i][0]}: ${money(entries[i][1])}`;c.append(title);});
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
    if (!health) { health = document.createElement('p'); health.id = 'cycle-health'; health.className = 'hint'; $('monitor').parentElement.after(health); }
    const cycle = data.health?.lastCycle;
    const when = value => value ? new Date(value).toLocaleString('pt-BR') : 'Sem previsão';
    const resultLabels = { success: 'Concluído', error: 'Com falhas', interrupted: 'Interrompido' };
    health.textContent = cycle ? `Último ciclo: ${when(cycle.finishedAt)} · ${resultLabels[cycle.result] ?? 'Desconhecido'} · Consultas com erro: ${cycle.queryFailures} · Falhas de alerta: ${cycle.alertFailures} · Alertas concluídos: ${cycle.alertsSent}. Próxima execução: ${when(data.health?.nextRunAt)}. Aceitação pelo Telegram não confirma leitura.` : 'Ainda não há resultado de ciclo registrado nesta versão do monitor.';
    $('route').textContent=`${data.config.origin} → ${(data.config.destinations??[]).join(' · ')} | Até ${data.config.endDate} | A cada ${data.config.intervalMinutes/60}h`;
    $('budget').textContent=`${data.usage.requests} / ${data.usage.budget}`;
    const selected=$('destination').value;$('destination').replaceChildren(new Option('Todos os destinos',''));for(const d of data.config.destinations??[])$('destination').append(new Option(d,d));$('destination').value=selected;
    render();
    refreshCount++;
    $('refresh-status').textContent=`✓ Atualização ${refreshCount} concluída às ${new Date().toLocaleTimeString('pt-BR')}`;
    $('notice').textContent=[`Painel atualizado às ${new Date().toLocaleTimeString('pt-BR')}: ${data.records.length} cotações no histórico. Esta ação apenas relê os dados salvos; não inicia uma busca de passagens.`,data.mode==='demo'?'DEMONSTRAÇÃO: preços fictícios. Nenhuma consulta ou mensagem é realizada.':'',data.skipped?`${data.skipped} registros inválidos foram ignorados.`:'',data.truncated?'Exibindo as últimas 5.000 cotações.':''].filter(Boolean).join(' ');
  } catch {
    $('refresh-status').textContent='Falha na atualização. Tente novamente.';
    $('notice').textContent='Não foi possível atualizar o painel. Confira o servidor e os arquivos locais; os últimos dados exibidos podem estar desatualizados.';
  }
  finally {$('refresh').disabled=false;$('refresh').textContent='Atualizar dados';}
}
for(const id of ['destination','departure','max'])$(id).addEventListener('input',()=>{if(data)render();});
$('clear').addEventListener('click',()=>{for(const id of ['destination','departure','max'])$(id).value='';if(data)render();});
$('refresh').addEventListener('click',load);load();
