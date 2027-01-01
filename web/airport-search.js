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
  const board = form.querySelector('.trip-selected-board');
  const boardNote = board?.querySelector('.board-note');

  function syncBoardVisibility() {
    if (!board || !originSide || !destinationSide) return;
    const origs = originSide.selection();
    const dests = destinationSide.selection();
    const hasAny = origs.length > 0 || dests.length > 0;
    board.hidden = !hasAny;
    if (boardNote) {
      const hasSao = origs.includes('SAO') || dests.includes('SAO');
      const hasGroup = hasSao || origs.includes('RIO') || dests.includes('RIO');
      boardNote.hidden = !hasGroup;
      if (hasSao) {
        boardNote.textContent = 'SAO inclui GRU, CGH e VCP (Viracopos fica em Campinas).';
      } else if (hasGroup) {
        boardNote.textContent = 'RIO inclui GIG (Galeão) e SDU (Santos Dumont).';
      }
    }
  }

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
      if (summary) summary.textContent = expanded.length ? `${expanded.length} ${expanded.length === 1 ? 'aeroporto' : 'aeroportos'}` : '';
      if (!selected.length) {
        const empty=document.createElement('p');empty.className='selection-empty';empty.textContent=emptyText;chips.append(empty);
      }
      for (const code of selected) {
        const airport = fullCatalog.find(a=>a.code===code);
        const chip=document.createElement('span');
        chip.className='airport-chip'+(airport?.members?' airport-chip--group':'');
        const codeEl=document.createElement('strong');
        codeEl.className='airport-chip-code';
        codeEl.textContent=code;
        const nameEl=document.createElement('span');
        nameEl.className='airport-chip-name';
        nameEl.textContent=airport?.members
          ? `${airport.city || code} (${airport.members.join(', ')})`
          : (airport?.city || airport?.name || code);
        const remove=document.createElement('button');
        remove.type='button';
        remove.className='airport-chip-remove';
        remove.textContent='×';
        remove.title=removeTitle;
        remove.setAttribute('aria-label',removeTitle+' '+labelFor(code));
        remove.addEventListener('click',()=>{selected=selected.filter(c=>c!==code);paint();input.focus();});
        chip.append(codeEl,nameEl,remove);
        chips.append(chip);
      }
      syncBoardVisibility();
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
    document.getElementById(addButtonId)?.addEventListener('click',()=>{add();if(!input.value)close();});
    return {
      fill(codes) { input.value=''; input.setCustomValidity(''); selected=[...(codes ?? []).filter(Boolean)]; paint(true); },
      setSelection(codes) { input.value=''; input.setCustomValidity(''); selected=[...(codes ?? []).filter(Boolean)]; paint(false); },
      confirmPending(label) { if(input.value.trim()) { add(); if(input.value.trim()) throw Error(`Confirme ${label} digitado antes de salvar.`); } },
      focus: () => input.focus(),
      selection: () => [...selected],
      expanded: () => expandDestinations(selected)
    };
  }

  let originSide = null;
  let destinationSide = null;
  originSide = createSide({
    inputId: 'origin-search', listId: 'origin-options', addButtonId: 'add-origin',
    chipsId: 'selected-origins', summaryId: 'origin-summary', hiddenName: 'origins',
    emptyText: 'Nenhuma origem ainda.',
    removeTitle: 'Remover origem'
  });
  destinationSide = createSide({
    inputId: 'destination-search', listId: 'destination-options', addButtonId: 'add-destination',
    chipsId: 'selected-destinations', summaryId: 'selection-summary', hiddenName: 'destinations',
    emptyText: 'Nenhum destino ainda.',
    removeTitle: 'Remover destino'
  });

  const swapBtn = form.querySelector('#swap-airports') || document.getElementById('swap-airports');
  swapBtn?.addEventListener('click', () => {
    const prevOrigins = originSide.selection();
    const prevDestinations = destinationSide.selection();
    if (!prevOrigins.length && !prevDestinations.length) return;
    originSide.fill(prevDestinations);
    destinationSide.setSelection(prevOrigins);
  });

  syncBoardVisibility();

  return {
    fill(config) {
      const initialOrigins = config.originSelection ?? (Array.isArray(config.origins) && config.origins.length ? config.origins : (config.origin ? [config.origin] : []));
      const initialDestinations = config.destinationSelection ?? config.destinations ?? [];
      originSide.fill(initialOrigins);
      destinationSide.fill(initialDestinations);
      syncBoardVisibility();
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
      const origins = originSide.expanded();
      if(!origins.length) { originSide.focus(); throw Error('Adicione pelo menos um aeroporto de origem.'); }

      destinationSide.confirmPending('o destino');
      const destinations = destinationSide.expanded();
      if(!destinations.length) { destinationSide.focus(); throw Error('Adicione pelo menos um aeroporto de destino.'); }
      if(origins.some(o => destinations.includes(o))) {
        destinationSide.focus();
        throw Error('Um mesmo aeroporto não pode estar na origem e no destino.');
      }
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
