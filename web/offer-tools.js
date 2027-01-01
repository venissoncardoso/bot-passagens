// O preço pode mudar entre consultas. Links e tokens nunca fazem parte da identidade.
export function flightId(o) {
  return JSON.stringify([o.routeId,o.origin,o.destination,o.departure,o.arrival,o.carrier,o.stops,
    o.returnDate,o.returnLeg?.departure,o.returnLeg?.arrival,o.adults ?? 1,o.travelClass ?? 1]);
}

export function offerTools(account, storage, redraw, locks, remote) {
  const key = 'radar.offers.v1.' + account;
  const favorites = new Set(), read = new Map(), selected = new Set();
  const retention = 30 * 86400000;
  let view = '', message = '', pending = 0, remotePending = 0, memoryOnly = false, synced = false;
  let remoteChain = Promise.resolve();
  function load() {
    const saved = JSON.parse(storage().getItem(key) || '{}') ?? {};
    const now = Date.now();
    favorites.clear();
    read.clear();
    synced = saved.synced === true;
    if (Array.isArray(saved.favorites)) {
      for (const id of saved.favorites) if (typeof id === 'string') favorites.add(id);
    }
    if (Array.isArray(saved.read)) {
      for (const [index,id] of saved.read.entries()) {
        if (typeof id !== 'string') continue;
        const at = saved.readAt?.[index] ?? now;
        if (Number.isFinite(at) && at > now - retention) read.set(id,at);
      }
    }
  }
  function saveSnapshot(markSynced = synced) {
    storage().setItem(key,JSON.stringify({
      favorites:[...favorites],read:[...read.keys()],readAt:[...read.values()],
      ...(markSynced ? { synced: true } : {})
    }));
  }
  function fallback() {
    memoryOnly = true;
    message = 'Armazenamento indisponível. Alterações válidas apenas nesta sessão.';
  }
  try { load(); } catch { fallback(); }

  function sync(changedKey) {
    if (memoryOnly || pending || (changedKey !== key && changedKey !== null)) return;
    try { load(); } catch { fallback(); }
    redraw?.();
  }
  function applyServer(prefs, { shouldRedraw = true } = {}) {
    if (!prefs || typeof prefs !== 'object') return;
    const now = Date.now();
    const apply = () => {
      favorites.clear();
      read.clear();
      if (Array.isArray(prefs.favorites)) {
        for (const id of prefs.favorites) if (typeof id === 'string') favorites.add(id);
      }
      if (prefs.read && typeof prefs.read === 'object' && !Array.isArray(prefs.read)) {
        for (const [id,at] of Object.entries(prefs.read)) {
          const ts = Number(at);
          if (typeof id === 'string' && Number.isFinite(ts) && ts > now - retention) read.set(id,ts);
        }
      }
      synced = true;
    };
    apply();
    if (!memoryOnly) {
      const write = () => {
        try { apply(); saveSnapshot(true); }
        catch { fallback(); }
      };
      if (!locks) write();
      else {
        pending++;
        locks.request(key,write).catch(write).finally(()=>{ pending--; });
      }
    }
    if (shouldRedraw) redraw?.();
  }
  function pushRemote(patch) {
    if (!remote) return Promise.resolve(null);
    remotePending++;
    const task = remoteChain.then(() => remote(patch)).then(prefs => {
      if (remotePending === 1 && prefs) {
        if (message.startsWith('Salvo neste navegador.')) message = '';
        applyServer(prefs, { shouldRedraw: true });
      }
      return prefs;
    }).catch(() => {
      message = 'Salvo neste navegador. A sincronização com outros dispositivos falhou.';
      redraw?.();
      return null;
    }).finally(() => {
      remotePending--;
    });
    remoteChain = task.then(() => {}, () => {});
    return task;
  }
  function hydrate(serverPrefs) {
    if (!serverPrefs || typeof serverPrefs !== 'object' || remotePending > 0) return Promise.resolve(null);
    const hasLocal = favorites.size > 0 || read.size > 0;
    if (remote && !synced && hasLocal) {
      const localMerge = { favorites: [...favorites], read: Object.fromEntries(read) };
      const now = Date.now();
      if (Array.isArray(serverPrefs.favorites)) {
        for (const id of serverPrefs.favorites) if (typeof id === 'string') favorites.add(id);
      }
      if (serverPrefs.read && typeof serverPrefs.read === 'object' && !Array.isArray(serverPrefs.read)) {
        for (const [id,at] of Object.entries(serverPrefs.read)) {
          const ts = Number(at);
          if (typeof id === 'string' && Number.isFinite(ts) && ts > now - retention && ts > (read.get(id) ?? 0)) {
            read.set(id,ts);
          }
        }
      }
      return pushRemote({ merge: localMerge });
    }
    applyServer(serverPrefs, { shouldRedraw: false });
    return Promise.resolve(serverPrefs);
  }
  function persist(change) {
    // Reaplica só a ação desta aba sobre a versão mais recente, sob o bloqueio da conta.
    change();
    if (memoryOnly) return fallback();
    function commit() {
      try {
        load();
        change();
        saveSnapshot(synced);
      } catch { change(); fallback(); }
    }
    if (!locks) return commit();
    pending++;
    return locks.request(key,commit).catch(commit).finally(()=>{
      pending--;
      if (!pending) {
        if (memoryOnly) redraw?.();
        else sync(key);
      }
    });
  }
  function toggle(o, mode) {
    const id = flightId(o), set = mode === 'favorites' ? favorites : selected;
    message = '';
    if (set === favorites) {
      const add = !favorites.has(id);
      const localDone = persist(()=>add ? favorites.add(id) : favorites.delete(id));
      if (remote) {
        const remoteDone = pushRemote(add ? { addFavorites: [id] } : { removeFavorites: [id] });
        return Promise.all([localDone, remoteDone]);
      }
      return localDone;
    }
    if (set.has(id)) set.delete(id);
    else if (set === selected && set.size === 3) message = 'Remova um voo antes de comparar outro.';
    else set.add(id);
    view = selected.size ? 'compare' : '';
  }
  function collect(records, adviceFor, targetFor, history = records) {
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
    const expired = new Map();
    for (const o of history) {
      if (o.current !== false || o.comparable === false) continue;
      const id = flightId(o);
      if (!favorites.has(id) || latest.has(id)) continue;
      if (!expired.has(id) || expired.get(id).checkedAt < o.checkedAt) expired.set(id,o);
    }
    return {expired:[...expired.values()],favorites:all.filter(o=>favorites.has(flightId(o))),compare:all.filter(o=>selected.has(flightId(o))),
      alerts:alerts.sort((a,b)=>Number(b.unread)-Number(a.unread))};
  }
  function markRead(alerts) {
    const at = Date.now();
    const localDone = persist(()=>{ for (const a of alerts) read.set(a.id,at); });
    if (remote && alerts.length) {
      const payload = {};
      for (const a of alerts) payload[a.id] = at;
      return Promise.all([localDone, pushRemote({ markRead: payload })]);
    }
    return localDone;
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
  function render(root,records,{adviceFor,targetFor,money,dateTime,link,history}) {
    const data = collect(records,adviceFor,targetFor,history);
    const count = data.favorites.length + data.expired.length;
    const unread = data.alerts.filter(a=>a.unread).length;
    document.getElementById('u-favorites').textContent = '★ Favoritos · '+ count;
    document.getElementById('u-notices').textContent = 'Avisos · '+unread+(unread===1?' novo':' novos');
    const bar = node('div',null,'radar-bar');
    for (const [mode,text] of [['favorites','★ Favoritos · '+count],
      ['compare','Comparar · '+data.compare.length+'/3'],['alerts','Avisos · '+unread+(unread===1?' novo':' novos')]]) {
      const b = button(text,()=>{view=view===mode?'':mode;message='';},view===mode);
      b.dataset.focus = mode;
      bar.append(b);
    }
    root.replaceChildren(bar);
    if (message) root.append(node('p',message,'hint'));
    if (!view) return;
    const items = view === 'favorites' ? [...data.favorites,...data.expired] : data[view];
    const guide = view === 'favorites'
      ? (remote ? 'Favoritos sincronizados com sua conta e disponíveis em /favoritos no Telegram. Cotações atuais aparecem primeiro.' : 'Neste navegador, as cotações atuais aparecem primeiro.')
      : view === 'compare' ? 'Selecione até três voos na tabela. Confira as datas e o total de passageiros.' :
      'Metas atingidas e oportunidades recentes. Os avisos são sincronizados na sua conta e independentes do Telegram.';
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
      if (o.current === false) {
        card.className = 'expired-favorite';
        card.append(node('strong','Cotação vencida'),node('b',o.origin+(o.returnDate?' ⇄ ':' → ')+o.destination),
          node('span',dateTime(o.departure)+' · '+o.carrier),
          node('span','Último preço observado em '+new Date(o.checkedAt).toLocaleString('pt-BR')+' · '+money(o.price)),
          node('small','Disponibilidade não confirmada. Aguarde nova consulta.'),
          button('Remover',()=>toggle(o,'favorites')));
        grid.append(card);
        continue;
      }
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
  return {key,sync,hydrate,toggle,collect,markRead,controls,render,open(mode){view=mode;message='';}};
}
