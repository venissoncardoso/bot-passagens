import { airportGroups, expandDestinations, addDestination } from './airport-groups.js';
export const fold = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const airportLabel = airport => `${airport.city || airport.name} — ${airport.name} (${airport.code}) · ${airport.country}`;
export const airportShortLabel = airport => `${airport.city || airport.name}${airport.members ? ' — Todos os aeroportos' : ''} (${airport.code})`;
export function airportMatches(catalog, query) {
  const q = fold(query);
  if (!q) return [];
  return catalog.filter(a => fold(`${a.code} ${a.city} ${a.name} ${a.country} ${a.code === 'VCP' ? 'São Paulo' : ''}`).includes(q))
    .sort((a,b) => Number(fold(b.code) === q) - Number(fold(a.code) === q) || Number(Boolean(b.members)) - Number(Boolean(a.members)) || Number(b.country === 'BR') - Number(a.country === 'BR') || a.code.localeCompare(b.code)).slice(0, 15);
}
export function resolveAirport(catalog, text) {
  const q = fold(text);
  const exact = catalog.find(a => fold(a.code) === q || fold(airportLabel(a)) === q || fold(airportShortLabel(a)) === q);
  if (exact) return exact;
  const city = catalog.filter(a => fold(a.city) === q);
  return city.length === 1 ? city[0] : null;
}

export function airportPicker(catalog, form, { onChange } = {}) {
  const fullCatalog = [...airportGroups, ...catalog];
  const labelFor = code => { const found = fullCatalog.find(a=>a.code===code); return found ? airportShortLabel(found) : code; };
  function attachSuggestions(input, id, onSelect) {
    input.removeAttribute('list');
    const list=document.createElement('div'); list.id=id+'-popup'; list.className='airport-suggestions'; list.hidden=true;
    list.setAttribute('role','listbox'); list.setAttribute('aria-label','Aeroportos encontrados'); input.parentElement.append(list);
    input.parentElement.classList.add('airport-input-wrap');
    input.setAttribute('role','combobox'); input.setAttribute('aria-autocomplete','list'); input.setAttribute('aria-controls',list.id); input.setAttribute('aria-expanded','false');
    let matches=[], active=-1;
    const close=()=>{list.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');active=-1;};
    const select=airport=>{input.value=airportShortLabel(airport);input.setCustomValidity('');close();onSelect?.();};
    const highlight=()=>{Array.from(list.children).forEach((el,i)=>el.setAttribute('aria-selected',String(i===active)));if(active>=0){input.setAttribute('aria-activedescendant',list.children[active].id);list.children[active].scrollIntoView({block:'nearest'});}};
    const render=()=>{
      input.setCustomValidity('');matches=airportMatches(fullCatalog,input.value);active=-1;list.replaceChildren();
      if(!input.value.trim()){close();return;}
      for(const [i,airport] of matches.entries()){
        const option=document.createElement('button');option.type='button';option.tabIndex=-1;option.id=list.id+'-'+i;option.setAttribute('role','option');option.setAttribute('aria-selected','false');
        const title=document.createElement('strong');title.textContent=airportShortLabel(airport);
        const subtitle=document.createElement('small');subtitle.textContent=airport.name+' · '+airport.country;
        option.append(title,subtitle);option.addEventListener('mousedown',event=>event.preventDefault());option.addEventListener('click',()=>select(airport));list.append(option);
      }
      if(!matches.length){const empty=document.createElement('p');empty.textContent='Nenhum aeroporto encontrado. Tente a cidade ou a sigla.';list.append(empty);}
      list.hidden=false;input.setAttribute('aria-expanded','true');
    };
    input.addEventListener('input',render);
    input.addEventListener('focus',()=>{if(input.value.trim()&&!resolveAirport(fullCatalog,input.value))render();});
    input.addEventListener('blur',close);
    input.addEventListener('keydown',event=>{
      if(event.key==='Escape'){close();return;}
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if(list.hidden)render();if(matches.length){active=(active+(event.key==='ArrowDown'?1:-1)+matches.length)%matches.length;highlight();}return;}
      if(event.key==='Enter'&&!list.hidden&&active>=0){event.preventDefault();event.stopImmediatePropagation();select(matches[active]);}
    });
    return close;
  }
  function createSide({ inputId, listId, addButtonId, chipsId, summaryId, hiddenName, emptyText, removeTitle }) {
    const input = document.getElementById(inputId);
    const chips = document.getElementById(chipsId);
    const summary = document.getElementById(summaryId);
    const hidden = form.elements.namedItem(hiddenName);
    let selected = [];
    function notify() {
      onChange?.({
        origins: expandDestinations(originSide.selection()),
        originSelection: originSide.selection(),
        destinations: expandDestinations(destinationSide.selection()),
        destinationSelection: destinationSide.selection()
      });
    }
    function paint(silent = false) {
      chips.replaceChildren();
      const expanded = expandDestinations(selected);
      if (hidden) hidden.value = expanded.join(',');
      if (summary) summary.textContent = `${expanded.length} ${expanded.length === 1 ? 'aeroporto incluído' : 'aeroportos incluídos'}`;
      if (!selected.length) {
        const empty=document.createElement('p');empty.className='selection-empty';empty.textContent=emptyText;chips.append(empty);
      }
      for (const code of selected) {
        const airport = fullCatalog.find(a=>a.code===code);
        const card=document.createElement('div');card.className='selected-airport-card'+(airport?.members?' selected-airport-card--group':'');
        const heading=document.createElement('div');heading.className='selected-airport-heading';
        const title=document.createElement('strong');title.textContent=airport?.city || code;
        const badge=document.createElement('span');badge.className='selected-airport-code';badge.textContent=code;
        const remove=document.createElement('button');remove.type='button';remove.className='remove-airport';remove.textContent='×';remove.title=removeTitle;remove.setAttribute('aria-label',removeTitle+' '+labelFor(code));
        remove.addEventListener('click',()=>{selected=selected.filter(c=>c!==code);paint();input.focus();});
        heading.append(title,badge,remove);card.append(heading);
        const description=document.createElement('p');description.className='selected-airport-description';description.textContent=airport?.members ? `Todos os aeroportos · ${airport.members.length} incluídos` : airport?.name || 'Aeroporto selecionado';card.append(description);
        if(airport?.members){
          const members=document.createElement('div');members.className='selected-airport-members';
          for(const member of airport.members){const tag=document.createElement('span');const found=catalog.find(a=>a.code===member);tag.textContent=member+' · '+({GRU:'Guarulhos',CGH:'Congonhas',VCP:'Viracopos',GIG:'Galeão',SDU:'Santos Dumont'}[member]||found?.city||member);members.append(tag);}
          card.append(members);
          if(code==='SAO'){const note=document.createElement('p');note.className='selected-airport-note';note.textContent='Viracopos fica em Campinas. Considere o deslocamento até São Paulo.';card.append(note);}
        } else {
          const meta=document.createElement('div');meta.className='selected-airport-members selected-airport-meta';
          const kind=document.createElement('span');kind.textContent='Aeroporto individual';
          meta.append(kind);
          if(airport?.country){const country=document.createElement('span');country.textContent='País: '+airport.country;meta.append(country);}
          card.append(meta);
        }
        chips.append(card);
      }
      if (!silent) notify();
    }
    function add() {
      const airport=resolveAirport(fullCatalog,input.value);
      if (!airport) { input.setCustomValidity('Escolha um aeroporto ou grupo nas sugestões ou informe um código cadastrado.'); input.reportValidity(); return; }
      const next = addDestination(selected, airport.code);
      if (expandDestinations(next).length>10) {input.setCustomValidity('Selecione no máximo 10 aeroportos.');input.reportValidity();return;}
      selected = next;
      input.value='';input.setCustomValidity('');paint();
    }
    const close = attachSuggestions(input, listId, add);
    input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();add();}});
    document.getElementById(addButtonId).addEventListener('click',()=>{add();if(!input.value)close();});
    return {
      fill(codes) { input.value=''; input.setCustomValidity(''); selected=[...(codes ?? []).filter(Boolean)]; paint(true); },
      confirmPending(label) { if(input.value.trim()) { add(); if(input.value.trim()) throw Error(`Confirme ${label} digitado antes de salvar.`); } },
      selection: () => [...selected],
      expanded: () => expandDestinations(selected)
    };
  }
  const originSide = createSide({
    inputId: 'origin-search', listId: 'origin-options', addButtonId: 'add-origin',
    chipsId: 'selected-origins', summaryId: 'origin-summary', hiddenName: 'origins',
    emptyText: 'Nenhuma origem selecionada. Busque uma cidade, aeroporto ou grupo (SAO, RIO) acima.',
    removeTitle: 'Remover origem'
  });
  const destinationSide = createSide({
    inputId: 'destination-search', listId: 'destination-options', addButtonId: 'add-destination',
    chipsId: 'selected-destinations', summaryId: 'selection-summary', hiddenName: 'destinations',
    emptyText: 'Nenhum destino selecionado. Busque uma cidade, aeroporto ou grupo (SAO, RIO) acima.',
    removeTitle: 'Remover destino'
  });
  return {
    fill(config) {
      const initialOrigins = config.originSelection ?? (Array.isArray(config.origins) && config.origins.length ? config.origins : (config.origin ? [config.origin] : []));
      const initialDestinations = config.destinationSelection ?? config.destinations ?? [];
      originSide.fill(initialOrigins);
      destinationSide.fill(initialDestinations);
    },
    draftValues() {
      const origins = originSide.expanded();
      const destinations = destinationSide.expanded();
      return {
        origin: origins[0] ?? '',
        origins,
        originSelection: originSide.selection(),
        destinations,
        destinationSelection: destinationSide.selection()
      };
    },
    values() {
      originSide.confirmPending('a origem');
      destinationSide.confirmPending('o destino');
      const origins = originSide.expanded();
      const destinations = destinationSide.expanded();
      if(!origins.length) throw Error('Adicione pelo menos um aeroporto de origem.');
      if(!destinations.length) throw Error('Adicione pelo menos um aeroporto de destino.');
      if(origins.some(o => destinations.includes(o))) throw Error('Um mesmo aeroporto não pode estar na origem e no destino.');
      return {
        origin: origins[0],
        origins,
        originSelection: originSide.selection(),
        destinations,
        destinationSelection: destinationSide.selection()
      };
    }
  };
}
