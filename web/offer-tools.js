// O preço pode mudar entre consultas. Links e tokens nunca fazem parte da identidade.
export function flightId(o) {
  return JSON.stringify([o.routeId,o.origin,o.destination,o.departure,o.arrival,o.carrier,o.stops,
    o.returnDate,o.returnLeg?.departure,o.returnLeg?.arrival,o.adults ?? 1,o.travelClass ?? 1]);
}

export function offerTools(account, storage, redraw) {
  const key = 'radar.offers.v1.' + account;
  let saved = {};
  try { saved = JSON.parse(storage()?.getItem(key) || '{}') ?? {}; } catch {}
  const strings = a => Array.isArray(a) ? a.filter(x=>typeof x === 'string') : [];
  const favorites = new Set(strings(saved.favorites));
  const read = new Set(strings(saved.read));
  const selected = new Set();
  let view = '';
  let message = '';
  function persist() {
    try { storage().setItem(key,JSON.stringify({favorites:[...favorites],read:[...read].slice(-500)})); }
    catch { message = 'Armazenamento indisponível. Alterações válidas apenas nesta sessão.'; }
  }
  function toggle(o, mode) {
    const id = flightId(o), set = mode === 'favorites' ? favorites : selected;
    message = '';
    if (set.has(id)) set.delete(id);
    else if (set === selected && set.size === 3) message = 'Remova um voo antes de comparar outro.';
    else set.add(id);
    if (set === favorites) persist();
    else view = selected.size ? 'compare' : '';
  }
  function collect(records, adviceFor, targetFor) {
    const latest = new Map();
    for (const o of records) {
      if (o.current === false || o.comparable === false) continue;
      const id = flightId(o);
      if (!latest.has(id) || latest.get(id).checkedAt < o.checkedAt) latest.set(id,o);
    }
    const all = [...latest.values()].sort((a,b)=>a.price-b.price);
    const alerts = [];
    for (const o of all) {
      if (o.ageBand === 'older') continue;
      const target = targetFor(o);
      const met = target > 0 && o.price <= target;
      const advice = adviceFor(o);
      const reason = advice?.exceptional ? 'Tarifa excepcional' : met ? 'Meta atingida' :
        advice?.score >= 80 ? 'Boa oportunidade' : '';
      if (reason) {
        const id = JSON.stringify([flightId(o),o.price,reason]);
        alerts.push({o,id,reason,unread:!read.has(id)});
      }
    }
    return {favorites:all.filter(o=>favorites.has(flightId(o))),compare:all.filter(o=>selected.has(flightId(o))),
      alerts:alerts.sort((a,b)=>Number(b.unread)-Number(a.unread))};
  }
  function markRead(alerts) {
    for (const a of alerts) read.add(a.id);
    persist();
  }
  const node = (tag,text,cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  function button(label, action, pressed) {
    const b = node('button',label,'plain radar-tool');
    b.type = 'button';
    if (pressed !== undefined) b.setAttribute('aria-pressed',String(pressed));
    b.addEventListener('click',()=>{
      const focus = b.dataset.focus;
      action();
      redraw();
      if (focus?.startsWith('compare-') && (selected.size >= 2 || message)) {
        document.getElementById('u-offer-tools').scrollIntoView({block:'start'});
      }
      if (focus) document.querySelector('[data-focus="'+focus+'"]')?.focus({preventScroll:true});
    });
    return b;
  }
  function controls(o,index) {
    const id = flightId(o), star = favorites.has(id), chosen = selected.has(id);
    const fav = button(star?'★ Favorito':'☆ Favoritar',()=>toggle(o,'favorites'),star);
    const compare = button(chosen?'✓ Comparando':'Comparar',()=>toggle(o,'compare'),chosen);
    fav.dataset.focus = 'fav-'+index;
    compare.dataset.focus = 'compare-'+index;
    return [fav,compare];
  }
  function render(root,records,{adviceFor,targetFor,money,dateTime,link}) {
    const data = collect(records,adviceFor,targetFor);
    const unread = data.alerts.filter(a=>a.unread).length;
    document.getElementById('u-favorites').textContent = '★ Favoritos · '+ data.favorites.length;
    document.getElementById('u-notices').textContent = 'Avisos · '+unread+(unread===1?' novo':' novos');
    const bar = node('div',null,'radar-bar');
    for (const [mode,text] of [['favorites','★ Favoritos · '+data.favorites.length],
      ['compare','Comparar · '+data.compare.length+'/3'],['alerts','Avisos · '+unread+(unread===1?' novo':' novos')]]) {
      const b = button(text,()=>{view=view===mode?'':mode;message='';},view===mode);
      b.dataset.focus = mode;
      bar.append(b);
    }
    root.replaceChildren(bar);
    if (message) root.append(node('p',message,'hint'));
    if (!view) return;
    const items = data[view];
    const guide = view === 'favorites' ? 'Favoritos com cotação atual neste navegador.' :
      view === 'compare' ? 'Selecione até três voos na tabela. Confira as datas e o total de passageiros.' :
      'Metas atingidas e oportunidades recentes. Os avisos são locais e independentes do Telegram.';
    root.append(node('p',guide,'hint'));
    if (view === 'favorites' && favorites.size > items.length) {
      root.append(node('p','Há favoritos fora do filtro ou sem cotação atual.','hint'));
    }
    if (view === 'compare' && selected.size) {
      if (selected.size > items.length) root.append(node('p','Há voos selecionados fora do filtro ou sem cotação atual.','hint'));
      root.append(button('Limpar comparação',()=>{selected.clear();message='';}));
    }
    if (view === 'alerts' && unread) root.append(button('Marcar como lidos',()=>markRead(items)));
    if (!items.length) root.append(node('p','Nenhum item nesta seleção.','hint'));
    const grid = node('div',null,'radar-cards');
    const comparable = view === 'compare' && items.length > 1 && items.every(o =>
      (o.adults??1)===(items[0].adults??1) && Boolean(o.returnDate)===Boolean(items[0].returnDate)
      && (o.travelClass??1)===(items[0].travelClass??1));
    for (const item of items) {
      const o = view==='alerts'?item.o:item;
      const card = node('article');
      if (view==='alerts') card.append(node('small',(item.unread?'Novo · ':'')+item.reason));
      card.append(node('strong',o.origin+(o.returnDate?' ⇄ ':' → ')+o.destination),
        node('b',money(o.price)),node('span',dateTime(o.departure)+(o.returnDate?' · Volta '+dateTime(o.returnLeg?.departure||o.returnDate):'')));
      const duration = o.durationMinutes ? ' · '+Math.floor(o.durationMinutes/60)+'h '+o.durationMinutes%60+'min' : '';
      card.append(node('span',[o.carrier,o.stops===0?'Direto':o.stops!=null?o.stops+(o.stops===1?' parada':' paradas'):''].filter(Boolean).join(' · ')+duration),
        node('small',(o.adults??1)+((o.adults??1)===1?' adulto · ':' adultos · ')+(['','Econômica','Econômica premium','Executiva','Primeira classe'][o.travelClass??1])+' · '+(o.ageLabel||'Cotação salva')));
      if (comparable) card.append(node('strong',o.price===items[0].price?'Menor preço':'+ '+money(o.price-items[0].price)));
      const a = node('a','Ver voos ↗');
      a.href=link(o); a.target='_blank'; a.rel='noopener noreferrer';
      card.append(a);
      if (view!=='alerts') card.append(button('Remover',()=>toggle(o,view)));
      grid.append(card);
    }
    root.append(grid);
  }
  return {toggle,collect,markRead,controls,render,open(mode){view=mode;message='';}};
}
