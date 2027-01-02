const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : String(iso ?? ''));
const brDateTime = iso => (typeof iso === 'string' && iso.length >= 16 ? `${brDate(iso)} ${iso.slice(11, 16)}` : brDate(iso));
const filterIds = ['route-filter','origin-filter','destination','departure','max','stops','time-start','time-end'];
let data;
let filteredRecords = [];
let refreshCount = 0;
let chartMode = 'checked';
let currentPage = 1;
let calMonthKey = '';
const CAL_MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const CAL_WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const moneyCompact = n => 'R$ ' + Math.round(n).toLocaleString('pt-BR');
function dedupeRecords(records) {
  const unique = new Map();
  const detailScore = o => (o.returnLeg ? 2 : 0) + (Array.isArray(o.layovers) && o.layovers.length ? 1 : 0);
  for (const o of records) {
    const key = `${o.routeId ?? ''}|${o.origin}|${o.destination}|${o.departure}|${o.returnDate ?? ''}|${o.carrier}|${o.stops ?? ''}|${o.adults ?? 1}`;
    const prev = unique.get(key);
    if (!prev || o.checkedAt > prev.checkedAt || (o.checkedAt === prev.checkedAt && detailScore(o) > detailScore(prev))) unique.set(key, o);
  }
  return [...unique.values()];
}
function sortRecords(records) {
  const mode = $('sort-offers')?.value || 'recent';
  if (mode === 'price') return [...records].sort((a, b) => a.price - b.price || a.departure.localeCompare(b.departure) || b.checkedAt.localeCompare(a.checkedAt));
  if (mode === 'departure') return [...records].sort((a, b) => a.departure.localeCompare(b.departure) || a.price - b.price || b.checkedAt.localeCompare(a.checkedAt));
  return [...records].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
}
const TFS_B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const CABIN_LABELS = { 2: 'Econômica Premium', 3: 'Executiva', 4: 'Primeira' };
function encodeGoogleFlightsTfs(origin, destination, departureDate, returnDate, adults, travelClass = 1) {
  const from = String(origin ?? '').trim().toUpperCase();
  const to = String(destination ?? '').trim().toUpperCase();
  const dep = typeof departureDate === 'string' ? departureDate.slice(0, 10) : '';
  const ret = typeof returnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(returnDate.slice(0, 10)) ? returnDate.slice(0, 10) : null;
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || !/^\d{4}-\d{2}-\d{2}$/.test(dep)) return null;
  const count = Number.isInteger(adults) && adults >= 1 && adults <= 9 ? adults : 1;
  const cabin = Number.isInteger(travelClass) && travelClass >= 1 && travelClass <= 4 ? travelClass : 1;
  const vi = n => { const r = []; while (n > 0x7f) { r.push((n & 0x7f) | 0x80); n >>= 7; } r.push(n & 0x7f); return r; };
  const asc = s => { const r = []; for (let i = 0; i < s.length; i++) r.push(s.charCodeAt(i) & 0x7f); return r; };
  const vf = (f, v) => [...vi((f << 3) | 0), ...vi(v)];
  const bf = (f, p) => [...vi((f << 3) | 2), ...vi(p.length), ...p];
  const place = iata => [...vf(1, 1), ...bf(2, asc(iata))];
  const leg = (date, o, d) => [...bf(2, asc(date)), ...bf(13, place(o)), ...bf(14, place(d))];
  const pax = [];
  for (let i = 0; i < count; i++) pax.push(...vf(8, 1));
  const bytes = [...vf(1, 28), ...vf(2, 2), ...bf(3, leg(dep, from, to)), ...(ret ? bf(3, leg(ret, to, from)) : []), ...pax, ...vf(9, cabin), ...vf(14, 1), ...vf(19, ret ? 1 : 2)];
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += TFS_B64[(n >> 18) & 63] + TFS_B64[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += TFS_B64[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += TFS_B64[n & 63];
  }
  return out;
}
function flightSearchUrl(o) {
  if (typeof o?.searchUrl === 'string' && o.searchUrl) {
    try {
      const saved = new URL(o.searchUrl);
      if (saved.protocol === 'https:' && saved.hostname === 'www.google.com' && saved.pathname === '/travel/flights' && saved.searchParams.has('tfs') && !saved.searchParams.has('api_key')) return saved.href;
    } catch {}
  }
  const adults = Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : (data?.config?.adults ?? 1);
  const tfs = encodeGoogleFlightsTfs(o.origin, o.destination, o.departure, o.returnDate, adults, o.travelClass ?? 1);
  const url = new URL('https://www.google.com/travel/flights');
  url.searchParams.set('hl', 'pt-BR');
  url.searchParams.set('gl', 'BR');
  url.searchParams.set('curr', 'BRL');
  if (tfs) url.searchParams.set('tfs', tfs);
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
function insightKey(o) {
  const trip = o?.returnDate || o?.tripType === 'round_trip' ? 'rt' : 'ow';
  const adults = Number.isInteger(o?.adults) && o.adults >= 1 ? o.adults : 1;
  const base = `${o?.origin || ''}|${o?.destination || ''}|${trip}|a${adults}|c${o.travelClass ?? 1}`;
  return o?.routeId ? `r:${o.routeId}|${base}` : base;
}
function localCheckedDay(iso, formatter) {
  if (typeof iso !== 'string' || !iso) return null;
  const ms = Date.parse(iso);
  if (Number.isFinite(ms)) {
    try { return formatter.format(ms); } catch {}
  }
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null;
}
function buildStats(records) {
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: data.config.timezone || 'America/Sao_Paulo' });
  const map = new Map();
  for (const o of records) {
    if (!o || o.comparable === false || !Number.isFinite(o.price) || o.price <= 0) continue;
    const day = localCheckedDay(o.checkedAt, formatter);
    if (!day) continue;
    const k = insightKey(o);
    let g = map.get(k);
    if (!g) { g = new Map(); map.set(k, g); }
    const prev = g.get(day);
    if (prev === undefined || o.price < prev) g.set(day, o.price);
  }
  const out = new Map();
  for (const [k, dailyMin] of map) {
    const lows = [...dailyMin.values()];
    if (!lows.length) continue;
    out.set(k, {
      minPrice: Math.min(...lows),
      maxDailyLow: Math.max(...lows),
      avgPrice: lows.reduce((s, v) => s + v, 0) / lows.length,
      days: lows.length
    });
  }
  return out;
}
function insightFor(o, stats) {
  const g = stats.get(insightKey(o));
  if (!g || g.days < 2) return null;
  const isHistoricalLow = g.maxDailyLow > g.minPrice + 1e-9 && o.price <= g.minPrice + 1e-9;
  const pct = g.avgPrice > 0 ? Math.round(((g.avgPrice - o.price) / g.avgPrice) * 100) : 0;
  const discountPct = (g.days >= 3 && pct >= 5) || pct >= 20 ? pct : 0;
  const isFlashDrop = discountPct >= 20;
  return isHistoricalLow || discountPct ? { isHistoricalLow, isFlashDrop, discountPct, days: g.days } : null;
}
function formatDuration(mins) {
  if (!Number.isInteger(mins) || mins <= 0) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
}
function formatLayoverEntry(l) {
  const place = l.toAirport ? `${l.airport}→${l.toAirport}` : l.airport;
  const dur = formatDuration(l.durationMinutes);
  const label = l.kind === 'escala' ? 'Escala' : 'Conexão';
  const base = dur ? `${label} ${place} (${dur})` : `${label} ${place}`;
  return l.overnight ? `${base} · pernoite` : base;
}
function formatLegHead(stops, layovers, durationMinutes, prefix = '') {
  const dur = formatDuration(durationMinutes);
  if (stops === 0) return `${prefix}${dur ? `Direto · ${dur}` : 'Direto'}`;
  if (Number.isInteger(stops) && stops > 0) {
    const list = Array.isArray(layovers) ? layovers : [];
    const allEscala = list.length > 0 && list.every(l => l.kind === 'escala');
    const allConexao = list.length > 0 && list.every(l => l.kind === 'conexao');
    const word = allEscala
      ? (stops === 1 ? 'escala' : 'escalas')
      : allConexao
        ? (stops === 1 ? 'conexão' : 'conexões')
        : (stops === 1 ? 'escala' : 'escalas');
    return `${prefix}${stops} ${word}${dur ? ` · ${dur}` : ''}`;
  }
  return `${prefix}${dur || '—'}`;
}
function renderStopsCell(td, o) {
  const hasReturn = Boolean(o.returnLeg && Number.isInteger(o.returnLeg.stops));
  const outHead = document.createElement('span');
  outHead.className = o.stops === 0 ? 'cell-leg-head cell-direct' : 'cell-leg-head';
  outHead.textContent = formatLegHead(o.stops, o.layovers, o.durationMinutes, hasReturn ? 'Ida: ' : '');
  td.append(outHead);
  if (Array.isArray(o.layovers) && o.layovers.length) {
    const outSub = document.createElement('small');
    outSub.className = 'cell-layover';
    outSub.textContent = o.layovers.map(formatLayoverEntry).join(' · ');
    td.append(outSub);
  }
  if (hasReturn) {
    const rl = o.returnLeg;
    const retWrap = document.createElement('div');
    retWrap.className = 'cell-return-leg';
    const retHead = document.createElement('span');
    retHead.className = rl.stops === 0 ? 'cell-leg-head cell-direct' : 'cell-leg-head';
    retHead.textContent = formatLegHead(rl.stops, rl.layovers, rl.durationMinutes, 'Volta: ');
    retWrap.append(retHead);
    if (Array.isArray(rl.layovers) && rl.layovers.length) {
      const retSub = document.createElement('small');
      retSub.className = 'cell-layover';
      retSub.textContent = rl.layovers.map(formatLayoverEntry).join(' · ');
      retWrap.append(retSub);
    }
    td.append(retWrap);
  }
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
    if (r?.id) routeTargets.set(r.id, Number.isFinite(r.maxPrice) && r.maxPrice > 0 ? r.maxPrice : null);
  }
  const fallbackTarget = Number.isFinite(data.config.maxPrice) && data.config.maxPrice > 0 ? data.config.maxPrice : null;
  const targetFor = o => overrideTarget ?? (routeTargets.has(o.routeId) ? routeTargets.get(o.routeId) : fallbackTarget);
  const historyRecords = data.records.filter(o =>
    (!routeFilter || o.routeId === routeFilter) &&
    (!originFilter || o.origin === originFilter) &&
    (!$('destination').value || o.destination === $('destination').value) &&
    (maxStops === '' || (Number.isInteger(o.stops) && o.stops <= Number(maxStops))) &&
    inTimeWindow(o.departure, timeStart, timeEnd)
  );
  const calendarRecords = historyRecords.filter(o => o.current !== false);
  const depFilter = $('departure').value;
  const dateChip = $('admin-date-chip');
  if (dateChip) {
    dateChip.hidden = !depFilter;
    if (depFilter) dateChip.textContent = `Data: ${brDate(depFilter)} ×`;
  }
  const records = depFilter ? calendarRecords.filter(o => o.departure.slice(0, 10) === depFilter) : calendarRecords;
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
  const deduped = Boolean($('dedupe-offers')?.checked);
  const allStats = buildStats(data.records);
  const bestBanner = $('best-day-banner');
  if (bestBanner) {
    const distinctDepDays = new Set(records.map(o => typeof o.departure === 'string' ? o.departure.slice(0, 10) : '').filter(Boolean));
    let best = null;
    if (distinctDepDays.size >= 2) {
      for (const o of records) if (!best || o.price < best.price || (o.price === best.price && o.departure < best.departure)) best = o;
    }
    if (best) {
      const depDate = best.departure.slice(0, 10).split('-').reverse().join('/');
      const retPart = best.returnDate ? ` (volta ${best.returnDate.split('-').reverse().join('/')})` : '';
      bestBanner.textContent = `Melhor dia encontrado: ${depDate}${retPart} · ${best.origin} ${best.returnDate ? '⇄' : '→'} ${best.destination} por ${money(best.price)}${best.carrier ? ' (' + best.carrier + ')' : ''}`;
      bestBanner.hidden = false;
    } else {
      bestBanner.hidden = true;
    }
  }
  const tableList = sortRecords(deduped ? dedupeRecords(records) : records);
  for (const o of tableList) {
    const t = targetFor(o);
    distinctTargets.add(t);
    if (t !== null) {
      if (o.price <= t) inTargetCount++;
      else aboveTargetCount++;
    }
  }
  const pageSize = Math.max(1, Number($('page-size')?.value) || 5);
  const totalPages = Math.max(1, Math.ceil(tableList.length / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;
  const startIndex = (currentPage - 1) * pageSize;
  const pageItems = tableList.slice(startIndex, startIndex + pageSize);
  $('rows').replaceChildren();
  for (const o of pageItems) {
    const row = document.createElement('tr');
    const target = targetFor(o);
    cell(row, `${o.origin} ${o.returnDate ? '⇄' : '→'} ${o.destination}`, 'Rota');
    const depTd = cell(row, '', 'Partida');
    const depMain = document.createElement('span');
    depMain.className = 'cell-primary';
    depMain.textContent = brDateTime(o.departure);
    depTd.append(depMain);
    if (o.returnDate) {
      const depSub = document.createElement('small');
      depSub.className = 'cell-sub';
      depSub.textContent = o.returnLeg?.departure ? `Volta ${brDateTime(o.returnLeg.departure)}` : `Volta ${brDate(o.returnDate)}`;
      depTd.append(depSub);
    }
    const carrierTd = cell(row, '', 'Companhia');
    const carrierMain = document.createElement('span');
    carrierMain.className = 'cell-primary';
    carrierMain.textContent = o.carrier || '—';
    carrierTd.append(carrierMain);
    const carrierNotes = [CABIN_LABELS[o.travelClass], o.baggageNote].filter(Boolean);
    if (carrierNotes.length) {
      const carrierSub = document.createElement('small');
      carrierSub.className = 'cell-sub';
      carrierSub.textContent = carrierNotes.join(' · ');
      carrierTd.append(carrierSub);
    }
    const stopsTd = cell(row, '', 'Escalas / Conexões');
    renderStopsCell(stopsTd, o);
    const priceTd = cell(row, '', 'Preço');
    const priceMain = document.createElement('span');
    priceMain.className = 'cell-price-main';
    priceMain.textContent = o.adults > 1 ? `${money(o.price)} (${o.adults} ad.)` : money(o.price);
    priceTd.append(priceMain);
    if (o.ageLabel) {
      const age = document.createElement('small');
      age.className = 'quote-age quote-age--' + o.ageBand;
      age.textContent = o.ageLabel;
      age.title = 'Cotação em ' + new Date(o.checkedAt).toLocaleString('pt-BR');
      priceTd.append(age);
    }
    const ins = insightFor(o, allStats);
    if (target !== null) {
      const within = o.price <= target;
      row.className = within ? 'offer-target' : 'offer-above';
      const tag = document.createElement('span');
      tag.className = within ? 'price-badge in-target' : 'price-badge above-target';
      tag.textContent = within
        ? (ins?.isFlashDrop ? `★ Ideal · Queda -${ins.discountPct}%` : (ins?.isHistoricalLow ? `★ Ideal · Menor em ${ins.days}d` : `★ Até ${money(target)}`))
        : `+${money(o.price - target)}`;
      priceTd.append(tag);
    } else if (ins?.isFlashDrop) {
      row.className = 'offer-target';
      const flashTag = document.createElement('span');
      flashTag.className = 'price-badge flash-drop';
      flashTag.textContent = `Queda -${ins.discountPct}%`;
      priceTd.append(flashTag);
    } else if (ins?.isHistoricalLow) {
      row.className = 'offer-target';
      const lowTag = document.createElement('span');
      lowTag.className = 'price-badge record-low';
      lowTag.textContent = ins.discountPct >= 5 ? `Menor em ${ins.days}d · -${ins.discountPct}%` : `Menor em ${ins.days} dias`;
      priceTd.append(lowTag);
    } else if (ins?.discountPct >= 5) {
      const avgTag = document.createElement('span');
      avgTag.className = 'price-badge below-avg';
      avgTag.textContent = `-${ins.discountPct}% da média`;
      priceTd.append(avgTag);
    }
    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'offer-actions-cell';
    const a = document.createElement('a');
    a.className = 'offer-open-link';
    a.textContent = 'Ver voos ↗';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.href = flightSearchUrl(o);
    actionsWrap.append(a);
    if (typeof navigator !== 'undefined' && (navigator.share || navigator.clipboard?.writeText)) {
      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'plain offer-share-btn';
      shareBtn.textContent = 'Compartilhar';
      shareBtn.addEventListener('click', async () => {
        const arrow = o.returnDate ? '⇄' : '→';
        const outStops = formatLegHead(o.stops, o.layovers, o.durationMinutes);
        const lines = [
          `✈️ ${o.origin} ${arrow} ${o.destination} · ${money(o.price)}${o.adults > 1 ? ` (${o.adults} adultos)` : ''}`,
          `📅 Ida: ${brDateTime(o.departure)} (${outStops})`,
          ...(o.returnDate ? [`🔄 Volta: ${o.returnLeg?.departure ? brDateTime(o.returnLeg.departure) : brDate(o.returnDate)}`] : []),
          ...(o.carrier ? [`🏷️ Companhia: ${o.carrier}`] : []),
          `🔗 Ver voo: ${flightSearchUrl(o)}`
        ];
        const text = lines.join('\n');
        try {
          if (navigator.share) { await navigator.share({ title: `Oferta ${o.origin} ${arrow} ${o.destination}`, text }); return; }
        } catch (err) { if (err?.name === 'AbortError') return; }
        try {
          await navigator.clipboard.writeText(text);
          shareBtn.textContent = '✓ Copiado!';
          setTimeout(() => { shareBtn.textContent = 'Compartilhar'; }, 2200);
        } catch {}
      });
      actionsWrap.append(shareBtn);
    }
    cell(row, '', 'Consulta').append(actionsWrap);
    $('rows').append(row);
  }
  const countPrefix = deduped && tableList.length < records.length
    ? `${tableList.length} VOOS ÚNICOS (${records.length} COTAÇÕES)`
    : `${tableList.length} REGISTROS`;
  $('overview-goal').textContent = inTargetCount + aboveTargetCount ? String(inTargetCount) : 'Sem meta';
  $('overview-direct').textContent = String(tableList.filter(o=>o.stops===0).length);
  $('overview-dates').textContent = String(new Set(records.map(o=>o.departure.slice(0,10))).size);
  $('overview-destinations').textContent = String(new Set(records.map(o=>o.destination)).size);
  $('table-count').textContent = inTargetCount + aboveTargetCount > 0
    ? `${countPrefix} · ${inTargetCount} EM DESTAQUE · ${aboveTargetCount} ACIMA`
    : countPrefix;
  if ($('pagination-bar')) {
    $('pagination-bar').hidden = tableList.length === 0;
    if ($('page-summary')) $('page-summary').textContent = tableList.length
      ? `Exibindo ${startIndex + 1}–${startIndex + pageItems.length} de ${tableList.length}`
      : '';
    if ($('page-indicator')) $('page-indicator').textContent = `${currentPage} / ${totalPages}`;
    if ($('page-prev')) $('page-prev').disabled = currentPage <= 1;
    if ($('page-next')) $('page-next').disabled = currentPage >= totalPages;
  }
  if (!tableList.length) { const row=document.createElement('tr'); row.className='empty-row'; const td=cell(row,'Nenhuma cotação para estes filtros. Ajuste os filtros ou aguarde o próximo ciclo do bot.'); td.colSpan=6; $('rows').append(row); }
  const chartTarget = overrideTarget ?? (distinctTargets.size === 1 && !distinctTargets.has(null) ? [...distinctTargets][0] : null);
  const calTargets = new Set(calendarRecords.map(targetFor));
  const calTarget = overrideTarget ?? (calTargets.size === 1 && !calTargets.has(null) ? [...calTargets][0] : null);
  renderSummaryCard(records, allStats, targetFor);
  globalThis.RadarReview?.render(records, historyRecords);
  draw(depFilter ? historyRecords.filter(o => o.departure.slice(0, 10) === depFilter) : historyRecords, chartTarget);
  renderAdminPriceCalendar(calendarRecords, calTarget);
}
function renderSummaryCard(records, allStats, targetFor) {
  const bestBox = $('summary-best');
  const sparkBox = $('summary-sparkline');
  const topBox = $('summary-top-list');
  if (!bestBox || !sparkBox || !topBox) return;
  bestBox.replaceChildren();
  sparkBox.replaceChildren();
  topBox.replaceChildren();
  const uniqueByPrice = dedupeRecords(records).sort((a, b) => a.price - b.price || (a.stops ?? 99) - (b.stops ?? 99) || a.departure.localeCompare(b.departure));
  if (!uniqueByPrice.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'Nenhuma cotação atual para os filtros selecionados.';
    bestBox.append(empty);
    sparkBox.hidden = true;
    topBox.hidden = true;
    return;
  }
  const best = uniqueByPrice[0];
  const target = targetFor(best);
  const ins = insightFor(best, allStats);
  const badge = document.createElement('span');
  if (target !== null && best.price <= target) {
    badge.className = 'price-badge in-target';
    badge.textContent = `Dentro do valor ideal (${money(target)})`;
  } else if (ins?.isFlashDrop) {
    badge.className = 'price-badge flash-drop';
    badge.textContent = `Queda relâmpago (-${ins.discountPct}%)`;
  } else if (ins?.isHistoricalLow) {
    badge.className = 'price-badge record-low';
    badge.textContent = `Menor em ${ins.days} dias`;
  } else {
    badge.className = 'price-badge below-avg';
    badge.textContent = 'Menor preço atual';
  }
  const topRow = document.createElement('div');
  topRow.className = 'summary-best-top';
  const priceEl = document.createElement('strong');
  priceEl.className = 'summary-best-price';
  priceEl.textContent = best.adults > 1 ? `${money(best.price)} (${best.adults} ad.)` : money(best.price);
  const routeEl = document.createElement('span');
  routeEl.className = 'summary-best-route';
  routeEl.textContent = `${best.origin} ${best.returnDate ? '⇄' : '→'} ${best.destination}`;
  topRow.append(priceEl, routeEl);
  const metaEl = document.createElement('p');
  metaEl.className = 'summary-best-meta';
  const retText = best.returnDate ? ` · Volta ${brDate(best.returnDate)}` : '';
  const stopsText = formatLegHead(best.stops, best.layovers, best.durationMinutes);
  metaEl.textContent = `${brDateTime(best.departure)}${retText}${best.carrier ? ' · ' + best.carrier : ''}${stopsText && stopsText !== '—' ? ' · ' + stopsText : ''}`;
  const linkEl = document.createElement('a');
  linkEl.className = 'offer-open-link';
  linkEl.href = flightSearchUrl(best);
  linkEl.target = '_blank';
  linkEl.rel = 'noopener noreferrer';
  linkEl.textContent = 'Ver melhor voo no Google Voos ↗';
  bestBox.append(badge, topRow, metaEl, linkEl);

  const daily = new Map();
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: data.config.timezone || 'America/Sao_Paulo' });
  for (const o of records) {
    const day = localCheckedDay(o.checkedAt, formatter);
    if (!day) continue;
    daily.set(day, Math.min(daily.get(day) ?? Infinity, o.price));
  }
  const pts = [...daily].sort(([a], [b]) => a.localeCompare(b));
  if (pts.length >= 2 && document.createElementNS) {
    const values = pts.map(([, v]) => v);
    const min = Math.min(...values), max = Math.max(...values);
    const span = max - min || 1;
    const w = 280, h = 58, pad = 6;
    const coords = pts.map(([, v], i) => [
      pad + (i / (pts.length - 1)) * (w - pad * 2),
      h - pad - ((v - min) / span) * (h - pad * 2)
    ]);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('aria-hidden', 'true');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', 'currentColor');
    poly.setAttribute('stroke-width', '2.5');
    poly.setAttribute('stroke-linecap', 'round');
    poly.setAttribute('stroke-linejoin', 'round');
    poly.setAttribute('points', coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
    svg.append(poly);
    const last = coords.at(-1);
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', last[0].toFixed(1));
    dot.setAttribute('cy', last[1].toFixed(1));
    dot.setAttribute('r', '3.5');
    dot.setAttribute('fill', 'currentColor');
    svg.append(dot);
    const head = document.createElement('div');
    head.className = 'summary-spark-head';
    const lbl = document.createElement('span');
    lbl.textContent = `Histórico (${pts.length}d) · gráfico →`;
    const range = document.createElement('strong');
    range.textContent = `${moneyCompact(min)} – ${moneyCompact(max)}`;
    head.append(lbl, range);
    sparkBox.append(head, svg);
    sparkBox.hidden = false;
  } else {
    sparkBox.hidden = true;
  }

  const nextItems = uniqueByPrice.slice(1, 3);
  if (!nextItems.length) {
    topBox.hidden = true;
    return;
  }
  const listHead = document.createElement('span');
  listHead.className = 'field-caption';
  listHead.textContent = uniqueByPrice.length > 3 ? `Outras opções (${uniqueByPrice.length} no total)` : 'Outras opções';
  topBox.append(listHead);
  for (const o of nextItems) {
    const item = document.createElement('a');
    item.className = 'summary-offer-row';
    item.href = flightSearchUrl(o);
    item.target = '_blank';
    item.rel = 'noopener noreferrer';
    const left = document.createElement('div');
    left.className = 'summary-offer-info';
    const rMain = document.createElement('strong');
    rMain.textContent = `${o.origin} ${o.returnDate ? '⇄' : '→'} ${o.destination}`;
    const rSub = document.createElement('small');
    rSub.textContent = `${brDate(o.departure)}${o.carrier ? ' · ' + o.carrier : ''}${Number.isInteger(o.stops) ? (o.stops === 0 ? ' · Direto' : ` · ${o.stops} esc.`) : ''}`;
    left.append(rMain, rSub);
    const rPrice = document.createElement('span');
    rPrice.className = 'summary-offer-price';
    rPrice.textContent = money(o.price);
    item.append(left, rPrice);
    topBox.append(item);
  }
  topBox.hidden = false;
}
function renderAdminPriceCalendar(records, targetPrice = null) {
  const host = $('price-calendar');
  if (!host || !host.replaceChildren) return;
  host.replaceChildren();
  const byDay = new Map();
  for (const o of records) {
    const day = typeof o.departure === 'string' ? o.departure.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const prev = byDay.get(day);
    if (!prev) byDay.set(day, { day, minPrice: o.price, count: 1 });
    else { prev.count++; if (o.price < prev.minPrice) prev.minPrice = o.price; }
  }
  if (!byDay.size) {
    const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'O calendário de preços aparecerá aqui após a primeira cotação filtrada.'; host.append(p); return;
  }
  const vals = [...byDay.values()].map(d => d.minPrice);
  const minP = Math.min(...vals), maxP = Math.max(...vals), spread = maxP - minP;
  const lowCut = Number.isFinite(targetPrice) && targetPrice > 0 ? targetPrice : (spread > 0 ? minP + spread * 0.35 : minP);
  const midCut = spread > 0 ? minP + spread * 0.72 : maxP;
  const months = [...new Set([...byDay.keys()].map(d => d.slice(0, 7)))].sort();
  let bestDay = null;
  for (const [d, item] of byDay) if (item.minPrice <= minP + 1e-9 && (!bestDay || d < bestDay)) bestDay = d;
  if (!calMonthKey || !months.includes(calMonthKey)) calMonthKey = bestDay ? bestDay.slice(0, 7) : months[0];
  const mIdx = months.indexOf(calMonthKey);
  const [y, m] = calMonthKey.split('-').map(Number);

  const nav = document.createElement('div'); nav.className = 'pcal-nav';
  const prevBtn = document.createElement('button'); prevBtn.type = 'button'; prevBtn.className = 'plain pcal-nav-btn'; prevBtn.textContent = '‹'; prevBtn.disabled = mIdx <= 0;
  prevBtn.addEventListener('click', () => { calMonthKey = months[mIdx - 1]; renderAdminPriceCalendar(records, targetPrice); });
  const title = document.createElement('strong'); title.className = 'pcal-title'; title.textContent = `${CAL_MONTHS[m - 1]} de ${y}`;
  const nextBtn = document.createElement('button'); nextBtn.type = 'button'; nextBtn.className = 'plain pcal-nav-btn'; nextBtn.textContent = '›'; nextBtn.disabled = mIdx >= months.length - 1;
  nextBtn.addEventListener('click', () => { calMonthKey = months[mIdx + 1]; renderAdminPriceCalendar(records, targetPrice); });
  nav.append(prevBtn, title, nextBtn);
  prevBtn.setAttribute('aria-label','Mês anterior com preços');
  nextBtn.setAttribute('aria-label','Próximo mês com preços');
  const monthly = [...byDay.values()].filter(d=>d.day.startsWith(calMonthKey)).sort((a,b)=>a.minPrice-b.minPrice || a.day.localeCompare(b.day));
  const summary = document.createElement('div');
  summary.className = 'month-summary';
  summary.textContent = `Menor preço em ${brDate(monthly[0].day)} · ${money(monthly[0].minPrice)} · ${monthly.length} ${monthly.length===1?'data disponível':'datas disponíveis'}`;
  host.append(summary);

  const wdRow = document.createElement('div'); wdRow.className = 'pcal-weekdays';
  for (const wd of CAL_WEEKDAYS) { const s = document.createElement('span'); s.textContent = wd; wdRow.append(s); }

  const grid = document.createElement('div'); grid.className = 'pcal-grid';
  const firstDow = new Date(y, m - 1, 1).getDay();
  const totalDays = new Date(y, m, 0).getDate();
  for (let i = 0; i < firstDow; i++) { const b = document.createElement('span'); b.className = 'pcal-blank'; grid.append(b); }
  for (let dayNum = 1; dayNum <= totalDays; dayNum++) {
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    const info = byDay.get(iso);
    if (!info) {
      const cellEl = document.createElement('div'); cellEl.className = 'pcal-day is-empty';
      const n = document.createElement('span'); n.className = 'pcal-num'; n.textContent = String(dayNum);
      cellEl.append(n); grid.append(cellEl); continue;
    }
    const isBest = info.minPrice <= minP + 1e-9;
    const tier = info.minPrice <= lowCut + 1e-9 ? 'low' : (info.minPrice <= midCut + 1e-9 ? 'mid' : 'high');
    const btn = document.createElement('button'); btn.type = 'button';
    btn.className = `pcal-day tier-${tier}${isBest ? ' is-best' : ''}${$('departure')?.value === iso ? ' is-selected' : ''}`;
    btn.title = `${brDate(iso)}: ${money(info.minPrice)} (${info.count} ${info.count === 1 ? 'cotação' : 'cotações'}) — clique para ver os voos`;
    const num = document.createElement('span'); num.className = 'pcal-num'; num.textContent = `${dayNum}${isBest ? ' ★' : ''}`;
    const price = document.createElement('strong'); price.className = 'pcal-price'; price.textContent = moneyCompact(info.minPrice);
    btn.setAttribute('aria-label',btn.title);
    btn.append(num, price);
    btn.addEventListener('click', () => {
      if ($('departure')) $('departure').value = iso;
      currentPage = 1;
      setHistoryView('table');
      render();
    });
    grid.append(btn);
  }
  const leg = document.createElement('div'); leg.className = 'pcal-legend';
  for (const [cls, txt] of [['tier-low', 'Mais barato'], ['tier-mid', 'Intermediário'], ['tier-high', 'Mais caro']]) {
    const sp = document.createElement('span'); sp.className = `pcal-dot ${cls}`; sp.textContent = `● ${txt}`; leg.append(sp);
  }
  const tip = document.createElement('span'); tip.className = 'hint'; tip.textContent = 'Clique em um dia para filtrar os voos na tabela.'; leg.append(tip);
  host.append(nav, wdRow, grid, leg);
}
function renderSentAlerts(list) {
  const panel = $('sent-alerts-panel');
  const box = $('sent-alerts-list');
  const count = $('sent-alerts-count');
  if (!panel || !box || !box.replaceChildren) return;
  const items = Array.isArray(list) ? list : [];
  panel.hidden = items.length === 0;
  if (count) count.textContent = String(items.length);
  box.replaceChildren();
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'sent-alert-row';
    const left = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${item.kind === 'digest' ? 'Resumo' : 'Oferta'} · ${item.routeName || `${item.origin} → ${item.destination}`}`;
    const meta = document.createElement('span');
    meta.className = 'admin-user-meta';
    const when = item.sentAt ? new Date(item.sentAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
    const dep = item.departure ? item.departure.slice(0, 10).split('-').reverse().join('/') : '';
    meta.textContent = `${when} · ${item.recipient || 'Admin'}${dep ? ' · saída ' + dep : ''}`;
    left.append(title, meta);
    const price = document.createElement('span');
    price.className = 'sent-alert-price';
    price.textContent = Number.isFinite(item.price) ? money(item.price) : '—';
    row.append(left, price);
    box.append(row);
  }
}
function draw(records, chartTarget = null) {
  const byDeparture = chartMode === 'departure';
  const daily = new Map();
  for (const o of records) {
    const d = byDeparture ? o.departure.slice(0, 10) : new Date(o.checkedAt).toLocaleDateString('sv-SE');
    daily.set(d, Math.min(daily.get(d) ?? Infinity, o.price));
  }
  let intraday = false;
  let singleDayLabel = '';
  let entries = [...daily].sort(([a],[b]) => a.localeCompare(b));
  if (!byDeparture && entries.length === 1) {
    const byCycle = new Map();
    for (const o of records) {
      const dt = new Date(o.checkedAt);
      const key = `${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`;
      byCycle.set(key, Math.min(byCycle.get(key) ?? Infinity, o.price));
    }
    if (byCycle.size > 1) {
      intraday = true;
      singleDayLabel = entries[0][0].split('-').reverse().join('/');
      entries = [...byCycle].sort(([a],[b]) => a.localeCompare(b));
    }
  }
  if ($('chart-hint')) $('chart-hint').textContent = byDeparture
    ? 'Cada ponto representa o menor preço encontrado para cada data de viagem, entre os filtros selecionados.'
    : intraday
      ? `Todas as cotações são de ${singleDayLabel}: exibindo o menor preço de cada consulta ao longo do dia.`
      : 'Cada ponto representa o menor preço observado no dia da consulta, entre os filtros selecionados.';
  if ($('chart-legend-label')) $('chart-legend-label').textContent = byDeparture
    ? '● Menor preço por data da viagem'
    : intraday
      ? `● Menor preço por consulta (${singleDayLabel})`
      : '● Menor preço por dia da consulta';
  $('chart').replaceChildren();
  if (!entries.length) { $('chart').textContent='O histórico aparecerá aqui após a primeira cotação.'; return; }
  const ns='http://www.w3.org/2000/svg'; const svg=document.createElementNS(ns,'svg'); svg.setAttribute('viewBox','0 0 1000 260'); svg.setAttribute('role','img'); svg.setAttribute('aria-label', byDeparture ? 'Menor preço por data da viagem' : 'Menor preço das cotações filtradas');
  function el(tag,attrs,text) {const e=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,v);if(text)e.textContent=text;svg.append(e);return e;}
  const scaleValues = entries.map(e => e[1]);
  if (chartTarget !== null) scaleValues.push(chartTarget);
  const rawMin = Math.min(...scaleValues), rawMax = Math.max(...scaleValues);
  const min = Math.max(0, Math.floor(rawMin / 10) * 10);
  const step = Math.max(10, Math.ceil(Math.max(rawMax - min, 60) / 3 / 10) * 10);
  const spread = step * 3;
  for(let i=0;i<4;i++){const y=35+i*55;el('line',{x1:95,y1:y,x2:965,y2:y,stroke:'#e2e8f0'});el('text',{x:0,y:y+5,fill:'#64748b','font-size':13},money(min+spread-i*step));}
  if (chartTarget !== null) {
    const ty = 200 - (chartTarget - min) * 165 / spread;
    el('line',{x1:95,y1:ty,x2:965,y2:ty,stroke:'#15803d','stroke-width':2,'stroke-dasharray':'7 5'});
    el('text',{x:960,y:Math.max(18,ty-6),fill:'#166534','text-anchor':'end','font-size':13,'font-weight':'700'},`Valor ideal: ${money(chartTarget)}`);
  }
  const pts=entries.map((e,i)=>[95+(entries.length===1?435:i*870/(entries.length-1)),200-(e[1]-min)*165/spread]);
  if (pts.length > 1) {
    el('polygon',{points:`${pts[0][0]},200 ${pts.map(p=>p.join(',')).join(' ')} ${pts.at(-1)[0]},200`,fill:'#0f4c5c18'});
    el('polyline',{points:pts.map(p=>p.join(',')).join(' '),fill:'none',stroke:'#0f4c5c','stroke-width':3});
  }
  const minVal = Math.min(...entries.map(e => e[1]));
  const minIdx = entries.findIndex(e => e[1] === minVal);
  const labelIndices = entries.length <= 7 ? new Set(entries.map((_, i) => i)) : new Set([minIdx, entries.length - 1]);
  pts.forEach(([x,y],i)=>{
    const within = chartTarget !== null && entries[i][1] <= chartTarget;
    const above = chartTarget !== null && entries[i][1] > chartTarget;
    const c=el('circle',{cx:x,cy:y,r:within?6.5:(above?4.5:5.5),fill:within?'#15803d':(above?'#64748b':'#0f4c5c'),stroke:'#ffffff','stroke-width':2});
    const labelText = intraday ? entries[i][0] : entries[i][0].split('-').reverse().join('/');
    const title=document.createElementNS(ns,'title');
    title.textContent=`${labelText}: ${money(entries[i][1])}${within?' (até o valor ideal)':(above?' (acima do valor ideal)':'')}`;
    c.append(title);
    if (labelIndices.has(i)) {
      const anchor = i === 0 && entries.length > 1 ? 'start' : (i === entries.length - 1 && entries.length > 1 ? 'end' : 'middle');
      el('text',{x,y:Math.max(18,y-12),fill:'#0f172a','text-anchor':anchor,'font-size':12,'font-weight':'700'},money(entries[i][1]));
    }
  });
  const xIndices = entries.length <= 6 ? entries.map((_, i) => i) : [...new Set([0, Math.floor((entries.length - 1) / 2), entries.length - 1])];
  for (const i of xIndices) {
    const label = intraday ? entries[i][0] : entries[i][0].split('-').reverse().join('/');
    el('text',{x:pts[i][0],y:242,fill:'#64748b','text-anchor':'middle','font-size':13},label);
  }
  $('chart').append(svg);
}
async function load() {
  $('refresh').disabled=true;
  $('refresh').textContent='Atualizando…';
  if ($('summary-refresh')) { $('summary-refresh').disabled = true; $('summary-refresh').textContent = 'Atualizando…'; }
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
    const fmtInterval = mins => {
      if (!Number.isFinite(mins) || mins <= 0) return '—';
      return mins >= 60 ? `${(mins / 60).toFixed(mins % 60 === 0 ? 0 : 1)}h` : `${mins} min`;
    };
    const routesList = Array.isArray(data.config.routes) && data.config.routes.length ? data.config.routes : [];
    const configuredRoutes = routesList.filter(r => r.origins?.length || r.origin || r.destinations?.length);
    const rootOrigins = Array.isArray(data.config.origins) && data.config.origins.length ? data.config.origins : (data.config.origin ? [data.config.origin] : []);
    if (configuredRoutes.length > 1) {
      const active = configuredRoutes.filter(r => r.enabled !== false);
      $('route').textContent = `${active.length} de ${configuredRoutes.length} viagens ativas (${active.map(r => r.name).join(' · ') || 'nenhuma ativa'}) | ${data.economy ? 'Frequência adaptativa de 6 a 72 h' : 'A cada ' + fmtInterval(data.config.intervalMinutes)}`;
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
        ? `Ida ${brDate(data.config.startDate)} · Volta ${brDate(data.config.endDate)}`
        : `Até ${brDate(data.config.endDate)}`;
      $('route').textContent=`${rootOrigins.join(' · ')} ${isRoundTrip ? '⇄' : '→'} ${(data.config.destinations??[]).join(' · ')} | ${tripLabel} | ${adults} ${adults === 1 ? 'adulto' : 'adultos'} | ${dateSummary} | ${data.economy ? 'Frequência adaptativa de 6 a 72 h' : 'A cada ' + fmtInterval(data.config.intervalMinutes)}${activeFilters ? ' | ' + activeFilters : ''}`;
    }
    if ($('active-provider')) $('active-provider').textContent = 'Uso · ' + (data.provider ?? 'SerpAPI');
    $('budget').textContent=`${data.usage.requests} / ${data.usage.budget}`;
    globalThis.RadarReview?.performance(data.performance,data.scans,data.pendingNight,data.lastDeferred,data.config?.timezone);
    globalThis.RadarReview?.economy(data.economy, data.provider, data.usage);
    const coverage = data.usage.coverage;
    const hint = $('coverage');
    if (hint) {
      const days = coverage?.days.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
      hint.textContent = data.usage.requests >= data.usage.budget ? 'Cota local esgotada'
        : data.economy ? 'Frequência adaptativa' : !coverage ? 'Estimativa após o primeiro ciclo'
        : coverage.cycles === 0 ? 'Saldo abaixo de um ciclo médio'
        : `${coverage.days < 0.1 ? '< 0,1' : '≈ ' + days} ${days === '1' ? 'dia' : 'dias'} · ${coverage.cycles} ciclo${coverage.cycles === 1 ? '' : 's'}`;
      hint.title = coverage && !data.economy ? `Média de ${coverage.average.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} consultas nos últimos ${coverage.samples} ciclos gerais. Buscas rápidas reduzem o saldo.` : '';
    }
    const routeMap = new Map();
    for (const r of routesList) routeMap.set(r.id, r.name + (r.enabled === false ? ' (pausada)' : ''));
    for (const o of data.records) if (o.routeId && !routeMap.has(o.routeId)) routeMap.set(o.routeId, o.routeName || o.routeId);
    const routeFilterWrap = $('route-filter-wrap');
    if (routeFilterWrap) routeFilterWrap.hidden = routeMap.size <= 1;
    const selectedRoute = $('route-filter').value;
    $('route-filter').replaceChildren(new Option('Todas as viagens',''));
    for (const [id, label] of routeMap) $('route-filter').append(new Option(label, id));
    $('route-filter').value = routeMap.size > 1 && routeMap.has(selectedRoute) ? selectedRoute : '';
    const allOrigins = [...new Set([...routesList.flatMap(r => r.origins ?? (r.origin ? [r.origin] : [])), ...rootOrigins, ...data.records.map(o => o.origin)])].filter(Boolean).sort();
    const selectedOrigin = $('origin-filter').value;
    $('origin-filter').replaceChildren(new Option('Todas as origens',''));
    for (const o of allOrigins) $('origin-filter').append(new Option(o, o));
    $('origin-filter').value = allOrigins.includes(selectedOrigin) ? selectedOrigin : '';
    const allDestinations = [...new Set([...routesList.flatMap(r => r.destinations ?? []), ...(data.config.destinations ?? []), ...data.records.map(o => o.destination)])].filter(Boolean).sort();
    const selected=$('destination').value;$('destination').replaceChildren(new Option('Todos os destinos',''));for(const d of allDestinations)$('destination').append(new Option(d,d));$('destination').value=allDestinations.includes(selected)?selected:'';
    render();
    renderSentAlerts(data.sentAlerts);
    refreshCount++;
    $('refresh-status').textContent=`✓ Atualização ${refreshCount} concluída às ${new Date().toLocaleTimeString('pt-BR')}`;
    $('notice').className = data.mode === 'demo' || data.skipped ? 'notice-warn' : '';
    $('notice').textContent=[`Painel atualizado às ${new Date().toLocaleTimeString('pt-BR')}: ${data.records.length} cotações no histórico. Esta ação apenas relê os dados salvos; não inicia uma busca de passagens.`,data.mode==='demo'?'DEMONSTRAÇÃO: preços fictícios. Nenhuma consulta ou mensagem é realizada.':'',data.skipped?`${data.skipped} registros inválidos foram ignorados.`:'',data.truncated?'Exibindo as últimas 5.000 cotações.':''].filter(Boolean).join(' ');
  } catch {
    $('refresh-status').textContent='Falha na atualização. Tente novamente.';
    $('notice').className = 'notice-warn';
    $('notice').textContent='Não foi possível atualizar o painel. Confira o servidor e os arquivos locais; os últimos dados exibidos podem estar desatualizados.';
  }
  finally {
    $('refresh').disabled=false;$('refresh').textContent='Atualizar dados';
    if ($('summary-refresh')) { $('summary-refresh').disabled = false; $('summary-refresh').textContent = 'Atualizar'; }
  }
}
for(const id of filterIds){$(id).addEventListener('input',()=>{currentPage=1;if(data)render();});$(id).addEventListener('change',()=>{currentPage=1;if(data)render();});}
$('clear').addEventListener('click',()=>{currentPage=1;for(const id of filterIds)$(id).value='';if(data)render();});
$('admin-date-chip')?.addEventListener('click',()=>{if($('departure'))$('departure').value='';currentPage=1;if(data)render();});
function setHistoryView(view, focus = false) {
  const showTable = view === 'table';
  const showChart = view === 'chart';
  const showCal = view === 'calendar';
  if ($('tab-table')) $('tab-table').setAttribute('aria-selected', String(showTable));
  if ($('tab-chart')) $('tab-chart').setAttribute('aria-selected', String(showChart));
  if ($('tab-calendar')) $('tab-calendar').setAttribute('aria-selected', String(showCal));
  if ($('panel-table')) $('panel-table').hidden = !showTable;
  if ($('panel-chart')) $('panel-chart').hidden = !showChart;
  if ($('panel-calendar')) $('panel-calendar').hidden = !showCal;
  const body = $('history-modal')?.querySelector?.('.modal-body');
  if (body) body.scrollTop = 0;
  if (focus) $(showTable ? 'tab-table' : (showChart ? 'tab-chart' : 'tab-calendar'))?.focus?.();
}
function setChartMode(mode) {
  chartMode = mode === 'departure' ? 'departure' : 'checked';
  if ($('chart-by-checked')) $('chart-by-checked').setAttribute('aria-pressed', String(chartMode === 'checked'));
  if ($('chart-by-departure')) $('chart-by-departure').setAttribute('aria-pressed', String(chartMode === 'departure'));
  if (data) render();
}
$('sort-offers')?.addEventListener('change', () => { currentPage = 1; if (data) render(); });
$('dedupe-offers')?.addEventListener('change', () => { currentPage = 1; if (data) render(); });
$('page-size')?.addEventListener('change', () => { currentPage = 1; if (data) render(); });
$('page-prev')?.addEventListener('click', () => { if (currentPage > 1 && data) { currentPage--; render(); const b = $('history-modal')?.querySelector?.('.modal-body'); if (b) b.scrollTop = 0; } });
$('page-next')?.addEventListener('click', () => { if (data) { currentPage++; render(); const b = $('history-modal')?.querySelector?.('.modal-body'); if (b) b.scrollTop = 0; } });
$('chart-by-checked')?.addEventListener('click', () => setChartMode('checked'));
$('chart-by-departure')?.addEventListener('click', () => setChartMode('departure'));
$('tab-table')?.addEventListener('click', () => setHistoryView('table'));
$('tab-chart')?.addEventListener('click', () => setHistoryView('chart'));
$('tab-calendar')?.addEventListener('click', () => setHistoryView('calendar'));
const historyViews = ['table', 'chart', 'calendar'];
for (const [idx, id] of ['tab-table', 'tab-chart', 'tab-calendar'].entries()) {
  $(id)?.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight') { event.preventDefault(); setHistoryView(historyViews[(idx + 1) % historyViews.length], true); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); setHistoryView(historyViews[(idx + historyViews.length - 1) % historyViews.length], true); }
    else if (event.key === 'Home') { event.preventDefault(); setHistoryView('table', true); }
    else if (event.key === 'End') { event.preventDefault(); setHistoryView('calendar', true); }
  });
}
$('export-csv').addEventListener('click',()=>{
  if(!filteredRecords.length)return;
  const blob=new Blob([buildCsv(filteredRecords)],{type:'text/csv;charset=utf-8'});
  const href=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=href;
  const localDay = (() => { try { return new Date().toLocaleDateString('sv-SE'); } catch { return new Date().toISOString().slice(0,10); } })();
  a.download=`radar-passagens-${localDay}.csv`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
});
let lastModalTrigger = null;
function openHistoryModal(view = 'table', trigger = null) {
  lastModalTrigger = trigger || $('open-full-history');
  setHistoryView(view);
  const modal = $('history-modal');
  if (!modal) return;
  modal.hidden = false;
  document.body?.classList?.add('modal-open');
  $('close-full-history')?.focus?.();
}
function closeHistoryModal() {
  const modal = $('history-modal');
  if (!modal || modal.classList?.contains('is-inline')) return;
  modal.hidden = true;
  document.body?.classList?.remove('modal-open');
  (lastModalTrigger || $('open-full-history'))?.focus?.();
}
$('open-full-history')?.addEventListener('click', e => openHistoryModal('table', e.currentTarget));
$('open-full-chart')?.addEventListener('click', e => openHistoryModal('chart', e.currentTarget));
$('open-full-calendar')?.addEventListener('click', e => openHistoryModal('calendar', e.currentTarget));
$('summary-sparkline')?.addEventListener('click', e => openHistoryModal('chart', e.currentTarget));
$('close-full-history')?.addEventListener('click', closeHistoryModal);
$('history-modal-backdrop')?.addEventListener('click', closeHistoryModal);
$('summary-refresh')?.addEventListener('click', load);
function trapModalTab(modal, event) {
  if (event.key !== 'Tab' || !modal?.querySelectorAll) return;
  const focusables = [...modal.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])')]
    .filter(el => el.offsetParent !== null && !el.closest('[hidden]'));
  if (!focusables.length) return;
  const first = focusables[0], last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}
document.addEventListener?.('keydown', event => {
  const modal = $('history-modal');
  if (!modal || modal.hidden || modal.classList?.contains('is-inline')) return;
  if (event.key === 'Escape') { closeHistoryModal(); return; }
  trapModalTab(modal, event);
});
$('refresh').addEventListener('click',load);load();
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) { navigator.serviceWorker.register('/sw.js').catch(() => {}); }
