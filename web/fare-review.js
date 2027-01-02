// Componente comum aos dois painéis. Usa os dados já carregados, sem chamar a API.
globalThis.RadarReview = (() => {
  const formatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const money = n => formatter.format(n);
  const day = iso => iso.slice(0, 10);
  const date = iso => day(iso).split('-').reverse().join('/');
  const observed = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const pair = o => o.origin + ' → ' + o.destination;
  const itinerary = o => JSON.stringify([o.routeId, day(o.departure), o.returnDate ?? null, o.adults ?? 1, o.travelClass ?? 1]);

  function compare(records, best) {
    const key = itinerary(best);
    const cheapest = new Map();
    for (const o of records) {
      if (o.current === false || itinerary(o) !== key) continue;
      const id = pair(o);
      if (!cheapest.has(id) || cheapest.get(id).price > o.price) cheapest.set(id, o);
    }
    return [...cheapest.values()].sort((a, b) => a.price - b.price);
  }

  function trend(history, offer) {
    const key = itinerary(offer);
    const daily = new Map();
    const latest = Date.parse(offer.checkedAt);
    const today = observed.format(latest);
    for (const o of history) {
      if (o.comparable === false || pair(o) !== pair(offer) || itinerary(o) !== key) continue;
      const checked = Date.parse(o.checkedAt);
      if (!Number.isFinite(checked) || checked > latest) continue;
      const d = observed.format(checked);
      if (d < today) daily.set(d, Math.min(o.price, daily.get(d) ?? Infinity));
    }
    const points = [...daily].sort(([a], [b]) => a.localeCompare(b)).slice(-14);
    const mean = points.length >= 3 ? points.reduce((sum, [, p]) => sum + p, 0) / points.length : null;
    const discount = mean ? (1 - offer.price / mean) * 100 : null;
    return { points, mean, discount };
  }

  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }

  function draw(container, history, offer) {
    const { points, mean, discount } = trend(history, offer);
    const good = discount !== null && discount >= 10 - 1e-9;
    const heading = mean == null ? 'Histórico em formação' : good ? 'Boa oportunidade' :
      discount <= -10 ? 'Acima da média' : 'Perto da média';
    const note = mean == null ? 'São necessários 3 dias anteriores de cotações para comparar.' :
      'Média dos menores preços de ' + points.length + ' dias anteriores: ' + money(mean) + '. ' +
      (Math.abs(discount) < 0.5 ? 'Preço na média.' : Math.round(Math.abs(discount)) + '% ' + (discount > 0 ? 'abaixo' : 'acima') + ' da média.');
    container.replaceChildren(el('strong', heading, good ? 'fare-good' : ''), el('p', note));
    if (!points.length) return;
    const series = [...points, [day(offer.checkedAt), offer.price]];
    const prices = series.map(p => p[1]);
    const high = Math.max(...prices), low = Math.min(...prices);
    const svg = (tag, attrs) => {
      const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) n.setAttribute(key, String(value));
      return n;
    };
    const plot = svg('svg', { viewBox: '0 0 320 78', role: 'img',
      'aria-label': series.map(([d, p], i) => (i === points.length ? 'Atual' : date(d)) + ' ' + money(p)).join(', ') });
    const coords = prices.map((p, i) => [8 + 304 * i / (prices.length - 1), high === low ? 39 : 68 - 58 * (p - low) / (high - low)]);
    plot.append(svg('polyline', { points: coords.join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
    const readout = el('p', pair(offer) + ' · Atual ' + money(offer.price));
    coords.forEach(([x, y], i) => {
      const dot = svg('circle', { cx: x, cy: y, r: i === points.length ? 5 : 3, fill: 'currentColor' });
      plot.append(dot);
    });
    const range = el('input');
    range.type = 'range';
    range.min = '0';
    range.max = String(points.length);
    range.value = range.max;
    range.setAttribute('aria-label', 'Explorar as cotações por data');
    range.addEventListener('input', () => {
      const index = Number(range.value);
      const [d, p] = series[index];
      readout.textContent = pair(offer) + ' · ' + (index === points.length ? 'Atual' : date(d)) + ' · ' + money(p);
      range.setAttribute('aria-valuetext', readout.textContent);
      [...plot.querySelectorAll('circle')].forEach((dot, i) => dot.setAttribute('r', i === index ? '5' : '3'));
    });
    range.setAttribute('aria-valuetext', readout.textContent);
    container.append(plot, range, readout);
  }

  function render(records, history) {
    const box = document.getElementById('fare-review');
    if (!box) return;
    box.replaceChildren();
    box.hidden = !records.length;
    if (!records.length) {
      const last = history.filter(o => o.comparable !== false && Date.parse(o.checkedAt) < Date.now() - 86400000 &&
        day(o.departure) >= observed.format(new Date())).sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt))[0];
      if (last) {
        box.hidden = false;
        box.append(el('strong', 'Última observação · preço desatualizado'),
          el('p', pair(last) + ' · ' + money(last.price) + ' em ' + new Date(last.checkedAt).toLocaleString('pt-BR')),
          el('p', 'Sem tarifa confirmada nas últimas 24 horas. Consulte o histórico ou aguarde uma nova busca.'));
      }
      return;
    }
    const itineraries = new Map();
    for (const o of records) {
      const key = itinerary(o);
      if (!itineraries.has(key) || itineraries.get(key).price > o.price) itineraries.set(key, o);
    }
    const choices = [...itineraries.values()].sort((a, b) => a.price - b.price);
    if (choices.length > 1) {
      const select = el('select', null, 'fare-choice');
      select.setAttribute('aria-label', 'Viagem e datas para comparar tarifas');
      choices.forEach((o, i) => {
        const dates = date(o.departure) + (o.returnDate ? ' – ' + date(o.returnDate) : '');
        const option = el('option', (o.routeName || pair(o)) + ' · ' + dates + ' · ' + money(o.price));
        option.value = String(i);
        select.append(option);
      });
      box.append(select);
      select.addEventListener('change', () => renderTrip(body, choices[Number(select.value)], records, history));
    }
    const body = el('div');
    box.append(body);
    renderTrip(body, choices[0], records, history);
  }

  function renderTrip(box, best, records, history) {
    box.replaceChildren();
    const options = compare(records, best);
    const chart = el('div', null, 'fare-trend');
    chart.setAttribute('aria-live', 'polite');
    const dates = date(best.departure) + (best.returnDate ? ' – ' + date(best.returnDate) : '');
    box.append(el('strong', options.length > 1 ? 'Compare aeroportos' : 'Evolução da tarifa'), el('p', dates + ' · ' + (best.adults ?? 1) + (best.adults > 1 ? ' adultos' : ' adulto')));
    const list = el('div', null, 'fare-pairs');
    const buttons = options.map(o => {
      const btn = el('button');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(o === options[0]));
      btn.append(el('span', pair(o)), el('b', money(o.price)), el('small', o.price === best.price ? 'Menor valor' : '+' + money(o.price - best.price)));
      btn.addEventListener('click', () => {
        buttons.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        draw(chart, history, o);
      });
      list.append(btn);
      return btn;
    });
    box.append(list, chart);
    draw(chart, history, options[0]);
  }

  function performance(stats, scans = [], pending = 0, last, timeZone) {
    const box = document.getElementById('monitor-performance');
    if (!box) return;
    box.hidden = !stats;
    if (!stats) return;
    box.replaceChildren(el('strong', 'Desempenho do monitor'));
    const grid = el('div', null, 'monitor-grid');
    for (const [label, value] of [['Ciclos sem erros', stats.successful + '/' + stats.cycles],
      ['Consultas', stats.requests], ['Ofertas', stats.offers], ['Alertas enviados', stats.alerts],
      ['Falhas', stats.failures], ['Duração média', stats.averageSeconds + ' s']]) {
      const cell = el('div');
      cell.append(el('small', label), el('b', value));
      grid.append(cell);
    }
    box.append(grid);
    const stamp = value => new Date(value).toLocaleString('pt-BR',{timeZone});
    if (pending || last) {
      box.append(el('p','Fila noturna · ' + pending + ' pendentes' +
        (last ? ' · Último processamento em ' + stamp(last.at) + ' · ' + last.sent + ' enviados · ' + last.failed + ' falhas' : ''),'hint'));
    }
    if (!scans.length) return;
    const details = el('details');
    details.append(el('summary','Últimas varreduras · ' + scans.length));
    const list = el('div',null,'radar-cards');
    for (const scan of scans) {
      const card = el('article');
      card.append(el('strong',stamp(scan.startedAt)),
        el('span',(scan.provider || 'Provedor não registrado') + ' · ' + Math.round(scan.durationMs/1000) + ' s'),
        el('span',scan.requests + ' consultas · ' + scan.found + ' ofertas'),
        el('span',scan.alertsSent + ' alertas enviados no ciclo'),
        el('small','Falhas de consulta · ' + scan.queryFailures + ' · de envio · ' + scan.alertFailures));
      if (scan.routesChecked != null) card.append(el('small',scan.routesChecked + ' viagens consultadas · fila ao final · ' + scan.deferredCount));
      list.append(card);
    }
    details.append(list);
    box.append(details);
  }

  function economy(info, provider = 'SerpAPI', usage) {
    const box = document.getElementById('economy-summary');
    if (!box) return;
    box.hidden = !info;
    if (!info) return;
    const grid = el('div', null, 'monitor-grid');
    if (provider === 'SearchApi') {
      box.replaceChildren(el('strong', 'Modo econômico · SearchApi'),
        el('p', 'Saldo local de ' + Math.max(0, usage.budget - usage.requests) + ' consultas · ' +
          info.saved + ' chamadas evitadas. Confira o saldo real no painel da SearchApi.', 'hint'));
      return;
    }
    const daily = info.daily;
    const labels = [
      ['Saldo estimado do plano', info.remaining ?? '—'],
      ['Renovação', info.renewal ? date(info.renewal) : '—'],
      ['Chamadas evitadas', info.saved],
      ['Orçamento diário', daily ? daily.spent + ' / ' + daily.allowance : '—']
    ];
    for (const [label, value] of labels) {
      const cell = el('div');
      cell.append(el('small', label), el('b', value));
      grid.append(cell);
    }
    const status = info.syncFailed ? 'Falha na sincronização. Usando o contador local.' :
      info.checkedAt ? 'Última sincronização em ' + new Date(info.checkedAt).toLocaleString('pt-BR') : 'Aguardando a primeira busca.';
    box.replaceChildren(el('strong', 'Modo econômico · SerpAPI'), grid,
      el('p', status + (daily ? ' Orçamento de ' + date(daily.date) + '.' : '') + ' Chamadas evitadas indicam reutilização de consultas, não créditos garantidos.', 'hint'));
  }

  return { compare, trend, render, performance, economy };
})();
