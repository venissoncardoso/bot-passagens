import { airportPicker } from './airport-search.js';
import { offerTools } from './offer-tools.js';
import { dateRangePicker, monthMatrix } from './date-range-picker.js';
import { getTabNavigationTarget } from './tab-navigation.js';
import { buildPriceStats, fareAdvice, adviceText, adviceResults, priceInsightFor, bestDayOffer, buildPriceCalendar, marketHighlights, departurePatterns } from './price-insights.js';

const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
const brDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : String(iso ?? ''));
const brDateTime = iso => (typeof iso === 'string' && iso.length >= 16 ? `${brDate(iso)} ${iso.slice(11, 16)}` : brDate(iso));

const form = $('user-trip-form');
const field = name => form.elements.namedItem(name);
const guestWelcome = $('guest-welcome');
const userAppShell = $('user-app-shell');
const welcomeStartBtn = $('welcome-start-btn');
const welcomeExistingLink = $('welcome-existing-link');
const backToWelcomeBtn = $('back-to-welcome');
const guestLanding = $('guest-landing');
const guestAside = $('user-guest-aside');
const asideExistingLink = $('aside-existing-link');
const loggedHero = $('user-logged-hero');
const userWorkspace = $('user-workspace');
const landingExistingLink = $('landing-existing-link');
const notifsCountBadge = $('user-notifs-count');
const existingBar = $('user-existing-bar');
const botLink = $('user-bot-link');
const tgBanner = $('user-tg-banner');
const tgText = $('user-tg-text');
const logoutBtn = $('user-tg-logout');
const routesBar = $('user-routes-bar');
const routeMeta = $('user-route-meta');
const routeTabs = $('user-route-tabs');
const addRouteBtn = $('user-add-route');
const removeRouteBtn = $('user-remove-route');
const saveBtn = $('user-save');
const discardBtn = $('user-discard');
const quickSearchBtn = $('user-quick-search');
const shareRouteBtn = $('user-share-route');
const testTgBtn = $('user-test-tg');
const linkedOffers = $('user-linked-offers');
const pendingBox = $('user-pending-box');
const pendingSummary = $('user-pending-summary');
const pendingLink = $('user-pending-link');
const pendingCancelBtn = $('user-pending-cancel');
const feedbackBox = $('user-feedback');
const notice = $('user-notice');
let formDirty = false;
function setFeedback(text, state = 'info') {
  if (notice) notice.textContent = text;
  if (feedbackBox) feedbackBox.dataset.state = state;
}
function setDirty(next) {
  formDirty = Boolean(next) && Boolean(session?.chatId) && !demoPreview;
  if (discardBtn) discardBtn.hidden = !formDirty;
  if (formDirty) setFeedback('Há alterações não salvas. Clique em "Salvar e buscar ofertas" ou em "Descartar".', 'warn');
}
const scheduleHint = $('user-schedule-hint');
const startDateLabel = $('start-date-label');
const endDateLabel = $('end-date-label');
const EXPLORE_PRESETS = {
  nordeste: { label: 'Nordeste', codes: ['REC', 'SSA', 'FOR', 'NAT', 'MCZ'] },
  sudeste: { label: 'Sudeste', codes: ['GRU', 'CGH', 'GIG', 'CNF'] },
  sul: { label: 'Sul', codes: ['FLN', 'POA', 'CWB'] },
  capitais: { label: 'Capitais BR', codes: ['GRU', 'GIG', 'BSB', 'SSA', 'REC', 'FLN'] }
};

$('user-explore-presets')?.addEventListener('click', async event => {
  const btn = event.target?.closest?.('.explore-chip[data-explore]');
  if (!btn) return;
  const preset = EXPLORE_PRESETS[btn.dataset.explore];
  if (!preset) return;
  const picker = await pickerReady;
  const draft = picker.draftValues();
  const originSet = new Set(draft.origins ?? []);
  const filtered = preset.codes.filter(code => !originSet.has(code));
  if (!filtered.length) {
    setFeedback('Todos os destinos deste grupo já estão selecionados como origem.', 'warn');
    return;
  }
  picker.fill({ ...draft, destinations: filtered, destinationSelection: filtered });
  const current = routesDraft[activeRouteIndex];
  if (current) {
    current.destinations = filtered;
    current.destinationSelection = filtered;
    renderRouteTabs();
  }
  setDirty(true);
  setFeedback(`Explorar ${preset.label}: ${filtered.length} destinos selecionados. Defina um valor ideal em R$ para destacar os mais baratos.`, 'info');
  if (field('maxPrice') && !field('maxPrice').value) field('maxPrice').focus();
});

let session = null;
let toolsOwner, toolsPanel;
let preferenceTimer;
async function saveRemotePreferences(patch) {
  const res = await fetch('/api/user/preferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Falha ao sincronizar preferências.');
  return data.preferences ?? null;
}
function ensureToolsPanel(chatId, { isDemo = false } = {}) {
  if (!toolsPanel || toolsOwner !== chatId) {
    toolsOwner = chatId;
    toolsPanel = offerTools(
      toolsOwner,
      () => window.localStorage,
      () => { if (toolsOwner === session?.chatId && toolsOwner != null) renderOffers(); },
      window.navigator?.locks,
      isDemo ? null : saveRemotePreferences
    );
  }
  return toolsPanel;
}
window.addEventListener('storage',event=>{
  if (!toolsPanel || (event.key !== null && event.key !== toolsPanel.key)) return;
  // Não substituir o botão da outra aba no meio de um clique.
  clearTimeout(preferenceTimer);
  const panel = toolsPanel;
  preferenceTimer = setTimeout(()=>{
    if (panel === toolsPanel) panel.sync(event.key);
  },300);
});
let demoPreview = false;
let guestEnteredSetup = false;
let knownBotUsername = '';
let pendingPollTimer = null;
let routesDraft = [];
let activeRouteIndex = 0;
let maxRoutes = 1;
let offersData = [];
let chartMode = 'checked';
let currentPage = 1;
let busy = false;
let searchStatus = { running: false, nextAvailableAt: null };
let searchPollTimer = null;
let cooldownTimer = null;
let savedDatesByIndex = [];
let selectedDateFilter = '';
let calMonthKey = '';
const CAL_MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const CAL_WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const moneyCompact = n => 'R$ ' + Math.round(n).toLocaleString('pt-BR');

const SHIFT_WINDOWS = {
  madrugada: ['00:00', '05:59'],
  manha: ['06:00', '11:59'],
  tarde: ['12:00', '17:59'],
  noite: ['18:00', '23:59']
};
function shiftToWindow(shift) {
  const pair = SHIFT_WINDOWS[shift];
  return pair ? { start: pair[0], end: pair[1] } : { start: null, end: null };
}
function windowToShift(start, end) {
  if (!start && !end) return '';
  for (const [k, [s, e]] of Object.entries(SHIFT_WINDOWS)) {
    if (start === s && end === e) return k;
  }
  const ref = start || end || '';
  const hour = Number(String(ref).slice(0, 2));
  if (!Number.isFinite(hour)) return '';
  if (hour < 6) return 'madrugada';
  if (hour < 12) return 'manha';
  if (hour < 18) return 'tarde';
  return 'noite';
}

function syncOptionalFiltersBadge() {
  if (notifsCountBadge) {
    let nCount = 0;
    if (field('dailyDigestEnabled')?.checked) nCount++;
    if (field('weeklySummaryEnabled')?.checked) nCount++;
    notifsCountBadge.hidden = nCount === 0;
    notifsCountBadge.textContent = nCount === 1 ? '1 ativo' : `${nCount} ativos`;
  }
}
function syncDigestUi() {
  const on = Boolean(field('dailyDigestEnabled')?.checked);
  const timeInput = field('dailyDigestTime');
  if (timeInput) {
    timeInput.hidden = !on;
    if (on && !timeInput.value) timeInput.value = '19:00';
  }
  syncOptionalFiltersBadge();
}
field('dailyDigestEnabled')?.addEventListener('change', syncDigestUi);
field('weeklySummaryEnabled')?.addEventListener('change', syncOptionalFiltersBadge);

const pickerReady = fetch('/airports.json')
  .then(r => { if (!r.ok) throw Error('Falha ao carregar aeroportos.'); return r.json(); })
  .then(catalog => airportPicker(catalog, form, {
    onChange: ({ origins, originSelection, destinations, destinationSelection }) => {
      const current = routesDraft[activeRouteIndex];
      if (!current) return;
      current.origin = origins[0] ?? '';
      current.origins = origins;
      current.originSelection = originSelection;
      current.destinations = destinations;
      current.destinationSelection = destinationSelection;
      renderRouteTabs();
      setDirty(true);
    }
  }))
  .catch(() => {
    setFeedback('Não foi possível carregar o catálogo de aeroportos. Recarregue a página.', 'error');
    return {
      fill() {},
      draftValues: () => ({ origin: '', origins: [], originSelection: [], destinations: [], destinationSelection: [] }),
      values() { throw Error('Catálogo de aeroportos indisponível. Recarregue a página.'); }
    };
  });

const datePicker = dateRangePicker({
  container: $('trip-dates-wrap'),
  startInput: field('startDate'),
  endInput: field('endDate'),
  startTrigger: $('start-date-trigger'),
  endTrigger: $('end-date-trigger'),
  getLabels: () => ({
    start: startDateLabel?.textContent || 'Partida a partir de',
    end: endDateLabel?.textContent || 'Partida até',
    isRoundTrip: field('tripType')?.value === 'round_trip'
  }),
  onChange: ({ startDate, endDate }) => {
    if (routesDraft[activeRouteIndex]) {
      routesDraft[activeRouteIndex].startDate = startDate;
      routesDraft[activeRouteIndex].endDate = endDate;
      setDirty(true);
    }
  }
});

function setFlexDaysUi(val) {
  const clean = [0, 1, 2, 3].includes(Number(val)) ? Number(val) : 0;
  if (field('flexDays')) field('flexDays').value = String(clean);
  $('user-flex-pills')?.querySelectorAll('.flex-pill').forEach(btn => {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.flex) === clean));
  });
}
$('user-flex-pills')?.addEventListener('click', event => {
  const btn = event.target?.closest?.('.flex-pill[data-flex]');
  if (!btn) return;
  const nextVal = Number(btn.dataset.flex) || 0;
  setFlexDaysUi(nextVal);
  if (routesDraft[activeRouteIndex]) routesDraft[activeRouteIndex].flexDays = nextVal;
  setDirty(true);
});

function syncTripType() {
  const isRoundTrip = field('tripType').value === 'round_trip';
  if (startDateLabel) startDateLabel.textContent = isRoundTrip ? 'Data de ida' : 'Partida a partir de';
  if (endDateLabel) endDateLabel.textContent = isRoundTrip ? 'Data de volta' : 'Partida até';
  const flexWrap = $('user-flex-wrap');
  if (flexWrap) flexWrap.hidden = !isRoundTrip;
  const retShiftWrap = $('user-ret-shift-wrap');
  if (retShiftWrap) retShiftWrap.hidden = !isRoundTrip;
  if (!isRoundTrip) {
    setFlexDaysUi(0);
    if (field('returnShift')) field('returnShift').value = '';
  }
  syncOptionalFiltersBadge();
  datePicker.sync();
}

field('tripType')?.addEventListener('change', () => {
  syncTripType();
  if (routesDraft[activeRouteIndex]) {
    routesDraft[activeRouteIndex].tripType = field('tripType').value;
    routesDraft[activeRouteIndex].roundTripDays = null;
    renderRouteTabs();
  }
});

function compactAirportList(list) {
  if (list.length <= 3) return list.join(', ');
  return `${list.slice(0, 2).join(', ')} +${list.length - 2}`;
}

function autoTripTitle(route, index) {
  const origArr = route.originSelection?.length ? route.originSelection : (route.origins?.length ? route.origins : (route.origin ? [route.origin] : []));
  const destArr = route.destinationSelection?.length ? route.destinationSelection : (route.destinations ?? []);
  const arrow = route.tripType === 'round_trip' ? '⇄' : '→';
  if (origArr.length || destArr.length) {
    const full = `${origArr.join(', ') || '---'} ${arrow} ${destArr.join(', ') || '---'}`;
    if (full.length <= 80) return full;
    return `${compactAirportList(origArr) || '---'} ${arrow} ${compactAirportList(destArr) || '---'}`.slice(0, 80);
  }
  return `Minha viagem ${index + 1}`;
}

function isAutoName(name, route, index) {
  if (!name) return true;
  const clean = name.trim();
  return !clean || /^Minha viagem \d+$/.test(clean) || /^Viagem \d+$/.test(clean) || clean === autoTripTitle(route, index) || /^[A-Z]{3}(?:,\s*[A-Z]{3})*\s*[→⇄]\s*[A-Z]{3}(?:,\s*[A-Z]{3})*$/.test(clean);
}

function blankRoute(defaultName = '') {
  return {
    id: '',
    name: defaultName,
    customName: defaultName,
    enabled: true,
    origin: '',
    origins: [],
    originSelection: [],
    destinations: [],
    destinationSelection: [],
    tripType: 'one_way',
    roundTripDays: null,
    startDate: '',
    endDate: '',
    adults: 1,
    maxPrice: null,
    maxStops: null,
    maxDurationHours: null,
    departureWeekdays: [],
    dailyDigestEnabled: false,
    dailyDigestTime: '19:00',
    departureTimeStart: null,
    departureTimeEnd: null,
    airlines: []
  };
}

function clearCooldownTimer() {
  if (cooldownTimer) { clearTimeout(cooldownTimer); cooldownTimer = null; }
}

function stopSearchPoll() {
  if (searchPollTimer) { clearInterval(searchPollTimer); searchPollTimer = null; }
  clearCooldownTimer();
  searchStatus = { running: false, nextAvailableAt: null };
}

function syncQuickSearchButton() {
  if (!quickSearchBtn) return;
  clearCooldownTimer();
  const hasSavedRoute = routesDraft.some(r => r.id && r.enabled !== false);
  if (searchStatus.running) {
    quickSearchBtn.disabled = true;
    quickSearchBtn.textContent = 'Buscando ofertas…';
    return;
  }
  const nextTs = searchStatus.nextAvailableAt ? Date.parse(searchStatus.nextAvailableAt) : 0;
  if (nextTs > Date.now()) {
    const when = new Date(nextTs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    quickSearchBtn.disabled = true;
    quickSearchBtn.textContent = `Busca disponível às ${when}`;
    const delay = Math.min(nextTs - Date.now() + 300, 2147483000);
    cooldownTimer = setTimeout(() => { cooldownTimer = null; syncQuickSearchButton(); }, delay);
    return;
  }
  quickSearchBtn.disabled = busy || !hasSavedRoute;
  quickSearchBtn.textContent = 'Buscar agora';
}

function setBusy(nextBusy) {
  busy = nextBusy;
  for (const b of [saveBtn, quickSearchBtn, testTgBtn, addRouteBtn, removeRouteBtn]) if (b) b.disabled = busy;
  if (!busy) {
    if (addRouteBtn) addRouteBtn.disabled = routesDraft.length >= maxRoutes;
    if (removeRouteBtn) removeRouteBtn.disabled = routesDraft.length <= 1;
    syncQuickSearchButton();
  }
}

function renderRouteTabs() {
  const multiple = routesDraft.length > 1;
  routesBar.hidden = !multiple;
  routeMeta.hidden = !multiple;
  routeTabs.replaceChildren();
  routesDraft.forEach((route, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'route-tab' + (route.enabled === false ? ' paused' : '');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(index === activeRouteIndex));
    btn.tabIndex = index === activeRouteIndex ? 0 : -1;
    const title = document.createElement('strong');
    title.textContent = (route.enabled === false ? '○ ' : '● ') + (route.customName?.trim() || autoTripTitle(route, index));
    const meta = document.createElement('small');
    const origs = (route.originSelection?.length ? route.originSelection : (route.origins ?? [])).join(', ') || 'Sem origem';
    const dests = (route.destinationSelection?.length ? route.destinationSelection : (route.destinations ?? [])).join(', ') || 'Sem destino';
    meta.textContent = `${origs} ${route.tripType === 'round_trip' ? '⇄' : '→'} ${dests} · ${route.adults ?? 1} ad.${route.enabled === false ? ' · Pausada' : ''}`;
    btn.append(title, meta);
    btn.addEventListener('click', () => switchRoute(index));
    btn.addEventListener('keydown', event => {
      const targetIndex = getTabNavigationTarget(event.key, index, routesDraft.length);
      if (targetIndex === null) return;
      event.preventDefault();
      switchRoute(targetIndex)
        .then(() => routeTabs.querySelector('[role="tab"][aria-selected="true"]')?.focus())
        .catch(error => {
          setFeedback(error.message, 'error');
          routeTabs.querySelector('[role="tab"][aria-selected="true"]')?.focus();
        });
    });
    routeTabs.append(btn);
  });
  if (!busy) {
    addRouteBtn.disabled = routesDraft.length >= maxRoutes;
    removeRouteBtn.disabled = routesDraft.length <= 1;
  }
}

async function loadRouteIntoForm(route) {
  (await pickerReady).fill(route);
  field('routeName').value = route.customName ?? '';
  field('routeEnabled').checked = route.enabled !== false;
  field('tripType').value = route.tripType ?? 'one_way';
  setFlexDaysUi(route.tripType === 'round_trip' && Number.isInteger(route.flexDays) && route.flexDays > 0 ? route.flexDays : 0);
  field('startDate').value = route.startDate ?? '';
  field('endDate').value = route.endDate ?? '';
  field('adults').value = route.adults ?? 1;
  field('maxPrice').value = route.maxPrice ?? '';
  if (field('maxStops')) field('maxStops').value = route.maxStops ?? '';
  if (field('dailyDigestEnabled')) field('dailyDigestEnabled').checked = Boolean(route.dailyDigestEnabled);
  if (field('weeklySummaryEnabled')) field('weeklySummaryEnabled').checked = Boolean(route.weeklySummaryEnabled);
  if (field('dailyDigestTime')) field('dailyDigestTime').value = route.dailyDigestTime || '19:00';
  syncDigestUi();
  if (field('departureShift')) field('departureShift').value = windowToShift(route.departureTimeStart, route.departureTimeEnd);
  if (field('returnShift')) field('returnShift').value = windowToShift(route.returnTimeStart, route.returnTimeEnd);
  syncTripType();
  datePicker.sync();
  syncOptionalFiltersBadge();
  renderRouteTabs();
}

async function captureActiveRoute(strict = true) {
  const current = routesDraft[activeRouteIndex];
  if (!current) return;
  let airportValues = {
    origin: current.origin ?? '',
    origins: current.origins ?? [],
    ...(current.originSelection ? { originSelection: current.originSelection } : {}),
    destinations: current.destinations ?? [],
    ...(current.destinationSelection ? { destinationSelection: current.destinationSelection } : {})
  };
  try {
    const picker = await pickerReady;
    airportValues = strict ? picker.values() : picker.draftValues();
  } catch (err) { if (strict) throw err; }
  const customName = field('routeName').value.trim();
  // Preserve janelas personalizadas quando o turno não foi alterado.
  const readWindow = (name, start, end) => {
    const shift = field(name)?.value || '';
    return shift === windowToShift(start, end) ? { start: start ?? null, end: end ?? null } : shiftToWindow(shift);
  };
  const outWin = readWindow('departureShift', current.departureTimeStart, current.departureTimeEnd);
  const retWin = field('tripType').value === 'round_trip'
    ? readWindow('returnShift', current.returnTimeStart, current.returnTimeEnd)
    : { start: null, end: null };
  const next = {
    ...current,
    ...airportValues,
    customName,
    enabled: field('routeEnabled').checked,
    tripType: field('tripType').value,
    flexDays: field('tripType').value === 'round_trip' ? (Number(field('flexDays')?.value) || 0) : 0,
    startDate: field('startDate').value,
    endDate: field('endDate').value,
    adults: Number(field('adults').value) || 1,
    maxPrice: field('maxPrice').value === '' ? null : Number(field('maxPrice').value),
    maxStops: field('maxStops')?.value === '' || !field('maxStops') ? null : Number(field('maxStops').value),
    dailyDigestEnabled: Boolean(field('dailyDigestEnabled')?.checked),
    weeklySummaryEnabled: Boolean(field('weeklySummaryEnabled')?.checked),
    dailyDigestTime: field('dailyDigestTime')?.value || '19:00',
    departureTimeStart: outWin.start,
    departureTimeEnd: outWin.end,
    returnTimeStart: retWin.start,
    returnTimeEnd: retWin.end,
  };
  next.name = customName || autoTripTitle(next, activeRouteIndex);
  routesDraft[activeRouteIndex] = next;
}

async function switchRoute(index) {
  if (index === activeRouteIndex || index < 0 || index >= routesDraft.length) return;
  datePicker.close();
  await captureActiveRoute(false);
  activeRouteIndex = index;
  await loadRouteIntoForm(routesDraft[activeRouteIndex]);
}

form.addEventListener('input', event => {
  if (event.target?.id === 'origin-search' || event.target?.id === 'destination-search') return;
  setDirty(true);
});
form.addEventListener('change', event => {
  if (event.target?.id === 'origin-search' || event.target?.id === 'destination-search') return;
  setDirty(true);
});
discardBtn?.addEventListener('click', async () => {
  setDirty(false);
  await loadUserState(true);
  setFeedback('Alterações descartadas. Viagens restauradas.', 'info');
});
addRouteBtn.addEventListener('click', async () => {
  if (routesDraft.length >= maxRoutes) return;
  await captureActiveRoute(false);
  const next = blankRoute();
  routesDraft.push(next);
  activeRouteIndex = routesDraft.length - 1;
  await loadRouteIntoForm(next);
  $('origin-search')?.focus();
  setDirty(true);
  setFeedback('Nova viagem criada. Escolha origem, destino e datas e clique em "Salvar e buscar ofertas".', 'warn');
});

removeRouteBtn.addEventListener('click', async () => {
  if (routesDraft.length <= 1) return;
  const target = routesDraft[activeRouteIndex];
  const label = target.customName || autoTripTitle(target, activeRouteIndex);
  if (!confirm(`Remover a viagem "${label}"? Clique em "Salvar e buscar ofertas" para confirmar.`)) return;
  routesDraft.splice(activeRouteIndex, 1);
  if (activeRouteIndex >= routesDraft.length) activeRouteIndex = routesDraft.length - 1;
  await loadRouteIntoForm(routesDraft[activeRouteIndex]);
  setDirty(true);
  setFeedback('Viagem removida do rascunho. Clique em "Salvar e buscar ofertas" ou em "Descartar".', 'warn');
});

field('routeName')?.addEventListener('input', () => {
  if (!routesDraft[activeRouteIndex]) return;
  const custom = field('routeName').value.trim();
  routesDraft[activeRouteIndex].customName = custom;
  routesDraft[activeRouteIndex].name = custom || autoTripTitle(routesDraft[activeRouteIndex], activeRouteIndex);
  renderRouteTabs();
});

field('routeEnabled')?.addEventListener('change', () => {
  if (!routesDraft[activeRouteIndex]) return;
  routesDraft[activeRouteIndex].enabled = field('routeEnabled').checked;
  renderRouteTabs();
});

// Offers rendering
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

function sortRecords(records, adviceFor) {
  const mode = $('u-sort')?.value || 'price';
  if (mode === 'score') return [...records].sort((a,b) => (adviceFor(b)?.score ?? -1) - (adviceFor(a)?.score ?? -1) || a.price - b.price);
  if (mode === 'price') return [...records].sort((a, b) => a.price - b.price || (a.stops ?? 99) - (b.stops ?? 99) || a.departure.localeCompare(b.departure));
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
  const adults = Number.isInteger(o.adults) && o.adults >= 1 ? o.adults : 1;
  const tfs = encodeGoogleFlightsTfs(o.origin, o.destination, o.departure, o.returnDate, adults, o.travelClass ?? 1);
  const url = new URL('https://www.google.com/travel/flights');
  url.searchParams.set('hl', 'pt-BR');
  url.searchParams.set('gl', 'BR');
  url.searchParams.set('curr', 'BRL');
  if (tfs) url.searchParams.set('tfs', tfs);
  return url.href;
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

function cell(row, text, label) {
  const td = document.createElement('td');
  td.textContent = text;
  if (label) td.setAttribute('data-label', label);
  row.append(td);
  return td;
}

function syncUserRouteFilter() {
  const selects = [$('u-route-filter'), $('u-summary-route-filter')].filter(Boolean);
  if (!selects.length) return;
  const map = new Map();
  for (const r of routesDraft) if (r.id) map.set(r.id, r.customName?.trim() || r.name || autoTripTitle(r, 0));
  for (const o of offersData) if (o.routeId && !map.has(o.routeId)) map.set(o.routeId, o.routeName || o.routeId);
  const prev = selects[0].value;
  const nextVal = map.has(prev) ? prev : '';
  for (const select of selects) {
    select.replaceChildren(new Option('Todas as viagens', ''));
    for (const [id, label] of map) select.append(new Option(label, id));
    select.hidden = map.size <= 1;
    select.value = nextVal;
  }
}

function renderPriceCalendar(records, targetPrice = null) {
  const host = $('u-price-calendar');
  if (!host) return;
  host.replaceChildren();
  const cal = buildPriceCalendar(records, targetPrice);
  if (!cal.months.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'O calendário de preços aparecerá aqui assim que houver cotações para suas viagens.';
    host.append(empty);
    return;
  }
  if (!calMonthKey || !cal.months.includes(calMonthKey)) {
    calMonthKey = cal.bestDay ? cal.bestDay.slice(0, 7) : cal.months[0];
  }
  const monthIdx = cal.months.indexOf(calMonthKey);
  const [y, m] = calMonthKey.split('-').map(Number);

  const nav = document.createElement('div');
  nav.className = 'pcal-nav';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button'; prevBtn.className = 'plain pcal-nav-btn'; prevBtn.textContent = '‹';
  prevBtn.disabled = monthIdx <= 0;
  prevBtn.addEventListener('click', () => { calMonthKey = cal.months[monthIdx - 1]; renderPriceCalendar(records, targetPrice); });
  const title = document.createElement('strong');
  title.className = 'pcal-title';
  title.textContent = `${CAL_MONTHS[m - 1]} de ${y}`;
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button'; nextBtn.className = 'plain pcal-nav-btn'; nextBtn.textContent = '›';
  nextBtn.disabled = monthIdx >= cal.months.length - 1;
  nextBtn.addEventListener('click', () => { calMonthKey = cal.months[monthIdx + 1]; renderPriceCalendar(records, targetPrice); });
  nav.append(prevBtn, title, nextBtn);
  prevBtn.setAttribute('aria-label','Mês anterior com preços');
  nextBtn.setAttribute('aria-label','Próximo mês com preços');
  const monthly = [...cal.days.values()].filter(d=>d.day.startsWith(calMonthKey)).sort((a,b)=>a.minPrice-b.minPrice || a.day.localeCompare(b.day));
  const summary = document.createElement('div');
  summary.className = 'month-summary';
  summary.textContent = `Menor preço em ${brDate(monthly[0].day)} · ${money(monthly[0].minPrice)} · ${monthly.length} ${monthly.length===1?'data disponível':'datas disponíveis'}`;
  host.append(summary);

  const wdRow = document.createElement('div');
  wdRow.className = 'pcal-weekdays';
  for (const wd of CAL_WEEKDAYS) { const s = document.createElement('span'); s.textContent = wd; wdRow.append(s); }

  const grid = document.createElement('div');
  grid.className = 'pcal-grid';
  for (const iso of monthMatrix(y, m - 1)) {
    if (!iso) { const b = document.createElement('span'); b.className = 'pcal-blank'; grid.append(b); continue; }
    const info = cal.days.get(iso);
    if (!info) {
      const cellEl = document.createElement('div');
      cellEl.className = 'pcal-day is-empty';
      const num = document.createElement('span'); num.className = 'pcal-num'; num.textContent = String(Number(iso.slice(-2)));
      cellEl.append(num);
      grid.append(cellEl);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pcal-day tier-${info.tier}${info.isBest ? ' is-best' : ''}${selectedDateFilter === iso ? ' is-selected' : ''}`;
    btn.title = `${iso.split('-').reverse().join('/')}: ${money(info.minPrice)} (${info.count} ${info.count === 1 ? 'cotação' : 'cotações'}) — clique para ver os voos`;
    const num = document.createElement('span');
    num.className = 'pcal-num';
    num.textContent = `${Number(iso.slice(-2))}${info.isBest ? ' ★' : ''}`;
    const price = document.createElement('strong');
    price.className = 'pcal-price';
    price.textContent = moneyCompact(info.minPrice);
    btn.setAttribute('aria-label',btn.title);
    btn.append(num, price);
    btn.addEventListener('click', () => {
      selectedDateFilter = iso;
      currentPage = 1;
      setHistoryView('table');
      renderOffers();
    });
    grid.append(btn);
  }

  const leg = document.createElement('div');
  leg.className = 'pcal-legend';
  for (const [cls, txt] of [['tier-low', 'Mais barato'], ['tier-mid', 'Intermediário'], ['tier-high', 'Mais caro']]) {
    const sp = document.createElement('span');
    sp.className = `pcal-dot ${cls}`;
    sp.textContent = `● ${txt}`;
    leg.append(sp);
  }
  const tip = document.createElement('span');
  tip.className = 'hint';
  tip.textContent = 'Toque em um dia para filtrar os voos.';
  leg.append(tip);

  host.append(nav, wdRow, grid, leg);
}

function renderAdviceResults(records, zone) {
  const root = $('u-advice-results');
  if (!root) return;
  const results = adviceResults(records,zone);
  root.replaceChildren();
  if (!results.length) root.textContent = 'Ainda não há sugestões de compra ou espera registradas para esta seleção.';
  for (const r of results) {
    const card = document.createElement('article');
    const title = document.createElement('strong');
    title.textContent = r.action + ' · ' + r.hours + ' h';
    const changes = r.favorable + r.unfavorable;
    const rate = document.createElement('span');
    rate.textContent = changes ? `${r.favorable} de ${changes} variações favoráveis (${Math.round(100*r.favorable/changes)}%)` : 'Sem variações avaliáveis';
    const detail = document.createElement('small');
    detail.textContent = `${r.unchanged} sem mudança · ${r.pending} em análise · ${r.missing} sem nova cotação`;
    card.append(title,rate,detail);
    root.append(card);
  }
}

function renderMarket(records, adviceFor, stats) {
  const rank = $('u-ranking'), airports = $('u-alternatives'), patterns = $('u-patterns');
  if (!rank || !airports || !patterns) return;
  const {ranking,alternatives} = marketHighlights(records,adviceFor);
  const trip = o => o.origin + (o.returnDate ? ' ⇄ ' : ' → ') + o.destination;
  const dates = o => [o.routeName,brDate(o.departure) + (o.returnDate ? ' a ' + brDate(o.returnDate) : ''),
    o.adults > 1 ? o.adults + ' adultos' : '1 adulto', o.ageLabel].filter(Boolean).join(' · ');
  function entry(parent, title, offer) {
    const item = document.createElement('article');
    item.className = 'market-entry';
    const label = document.createElement(offer ? 'a' : 'strong');
    label.textContent = title;
    if (offer) {
      label.href = flightSearchUrl(offer);
      label.target = '_blank';
      label.rel = 'noopener noreferrer';
    }
    item.append(label);
    parent.append(item);
    return item;
  }
  function line(parent,text) {
    const el = document.createElement('small');
    el.textContent = text;
    parent.append(el);
  }
  rank.replaceChildren();
  airports.replaceChildren();
  patterns.replaceChildren();
  $('u-market-title').textContent = ranking.length
    ? `Melhor nota da seleção · ${ranking[0].advice.score}/100 · ${trip(ranking[0].offer)}`
    : 'Oportunidades e aeroportos alternativos';
  if (!ranking.length) line(rank,'Sem cotações recentes com nota de 65 ou mais nesta seleção.');
  for (const [i,{offer:o,advice:a}] of ranking.entries()) {
    const item = entry(rank,`${i+1}. ${trip(o)} · ${money(o.price)} · ${a.score}/100`,o);
    line(item,dates(o) + ' · ' + (a.exceptional ? 'Tarifa excepcional · ' : '') + a.action);
    line(item,`${money(a.saving)} abaixo da mediana · confiança ${a.confidence}`);
  }
  if (!alternatives.length) line(airports,'Sem diferença entre aeroportos comparáveis nas mesmas datas ou sem cotações próximas no tempo.');
  for (const {best,other,difference} of alternatives) {
    const item = entry(airports,`${trip(best)} · ${money(best.price)}`,best);
    line(item,dates(best));
    line(item,`${money(difference)} a menos que ${trip(other)} (${money(other.price)})`);
  }
  const groups = departurePatterns(stats);
  if (!groups.length) line(patterns,'Ainda faltam partidas para comparar ao menos dois dias da semana ou três meses.');
  const weekdays = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
  const month = new Intl.DateTimeFormat('pt-BR',{month:'short',year:'numeric',timeZone:'UTC'});
  for (const {offer:o,stay,week,months} of groups) {
    const item = entry(patterns,[o.routeName,trip(o),o.returnDate ? stay + ' noites' : 'só ida'].filter(Boolean).join(' · '));
    for (const [periods,format,empty] of [
      [week,k=>weekdays[k],'Dias da semana ainda sem base suficiente.'],
      [months,k=>month.format(new Date(k+'-01T00:00Z')),'Meses ainda sem base suficiente.']
    ]) {
      line(item,periods ? periods.map(p=>`${format(p.key)} · ${money(p.price)} (${p.dates} datas)`).join('  /  ') : empty);
    }
  }
}

function renderOffers() {
  const routeFilter = $('u-route-filter')?.value || '';
  const historyRecords = routeFilter ? offersData.filter(o => o.routeId === routeFilter) : offersData;
  const routeScoped = historyRecords.filter(o => o.current !== false);
  const records = selectedDateFilter ? routeScoped.filter(o => o.departure.slice(0, 10) === selectedDateFilter) : routeScoped;
  const chip = $('u-date-chip');
  if (chip) {
    chip.hidden = !selectedDateFilter;
    if (selectedDateFilter) chip.textContent = `Data: ${selectedDateFilter.split('-').reverse().join('/')} ×`;
  }
  const routeTargets = new Map();
  for (const r of routesDraft) {
    if (r?.id && Number.isFinite(r.maxPrice) && r.maxPrice > 0) routeTargets.set(r.id, r.maxPrice);
  }
  const targetFor = o => routeTargets.get(o.routeId) ?? null;

  $('u-count').textContent = String(records.length);
  $('u-lowest').textContent = records.length ? money(Math.min(...records.map(o => o.price))) : '—';
  const latest = records.reduce((max, o) => o.checkedAt > max ? o.checkedAt : max, '');
  $('u-latest').textContent = latest ? new Date(latest).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

  const deduped = Boolean($('u-dedupe')?.checked);
  const zone = session?.timezone ?? 'America/Sao_Paulo';
  const dateStats = buildPriceStats(offersData, { timeZone: zone, byDate: true });
  renderAdviceResults(selectedDateFilter ? historyRecords.filter(o => o.departure.slice(0,10) === selectedDateFilter) : historyRecords,zone);
  const adviceCache = new Map();
  const adviceFor = o => {
    if (!o.current || o.ageBand === 'older') return null;
    if (!adviceCache.has(o)) adviceCache.set(o, fareAdvice(o,dateStats,targetFor(o),zone));
    return adviceCache.get(o);
  };
  renderMarket(records,adviceFor,routeFilter ? buildPriceStats(historyRecords,{timeZone:zone,byDate:true}) : dateStats);
  ensureToolsPanel(session?.chatId, { isDemo: demoPreview });
  toolsPanel.render($('u-offer-tools'),records,{adviceFor,targetFor,money,dateTime:brDateTime,link:flightSearchUrl,
    history:selectedDateFilter ? historyRecords.filter(o=>o.departure.slice(0,10)===selectedDateFilter) : historyRecords});
  const allStats = buildPriceStats(offersData, { timeZone: zone });
  const bestBanner = $('u-best-day-banner');
  if (bestBanner) {
    const distinctDepDays = new Set(records.map(o => typeof o.departure === 'string' ? o.departure.slice(0, 10) : '').filter(Boolean));
    const best = distinctDepDays.size >= 2 ? bestDayOffer(records) : null;
    if (best) {
      const depDate = best.departure.slice(0, 10).split('-').reverse().join('/');
      const retPart = best.returnDate ? ` (volta ${best.returnDate.split('-').reverse().join('/')})` : '';
      bestBanner.textContent = `Melhor dia encontrado: ${depDate}${retPart} · ${best.origin} ${best.returnDate ? '⇄' : '→'} ${best.destination} por ${money(best.price)}${best.carrier ? ' (' + best.carrier + ')' : ''}`;
      bestBanner.hidden = false;
    } else {
      bestBanner.hidden = true;
    }
  }
  const tableList = sortRecords(deduped ? dedupeRecords(records) : records, adviceFor);
  let inTarget = 0, aboveTarget = 0;
  const distinctTargets = new Set();
  for (const o of tableList) {
    const t = targetFor(o);
    distinctTargets.add(t);
    if (t !== null) { if (o.price <= t) inTarget++; else aboveTarget++; }
  }

  const pageSize = Math.max(1, Number($('u-page-size')?.value) || 5);
  const totalPages = Math.max(1, Math.ceil(tableList.length / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;
  const startIndex = (currentPage - 1) * pageSize;
  const pageItems = tableList.slice(startIndex, startIndex + pageSize);

  const tbody = $('u-rows');
  tbody.replaceChildren();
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
    const ins = priceInsightFor(o, allStats);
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
    if (o.current && o.ageBand !== 'older') {
      const advice = adviceFor(o);
      if (advice) {
        const note = document.createElement('small');
        note.style.display = 'block';
        note.style.whiteSpace = 'normal';
        note.textContent = adviceText(advice, money);
        priceTd.append(note);
      }
    }
    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'offer-actions-cell';
    const a = document.createElement('a');
    a.className = 'offer-open-link';
    a.textContent = 'Ver voos ↗';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.href = flightSearchUrl(o);
    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'plain offer-share-btn';
    shareBtn.textContent = 'Compartilhar';
    shareBtn.title = 'Copiar resumo desta oferta para enviar no WhatsApp ou Telegram';
    shareBtn.addEventListener('click', () => shareOfferText(o, shareBtn));
    actionsWrap.append(a, shareBtn,...toolsPanel.controls(o,startIndex+tbody.children.length));
    cell(row, '', 'Consulta').append(actionsWrap);
    tbody.append(row);
  }

  if (!tableList.length) {
    const row = document.createElement('tr');
    row.className = 'empty-row';
    const emptyText = searchStatus.running
      ? 'Buscando ofertas para as datas configuradas… aguarde alguns segundos.'
      : 'Ainda não há cotações salvas para as datas atuais desta viagem. Clique em "Buscar agora" ou aguarde o próximo ciclo automático.';
    const td = cell(row, emptyText);
    td.colSpan = 6;
    tbody.append(row);
  }

  const countLabel = `${tableList.length} ${tableList.length === 1 ? 'oferta' : 'ofertas'}`;
  $('u-table-count').textContent = inTarget > 0
    ? `${countLabel} · ${inTarget} em destaque`
    : countLabel;

  $('u-pagination-bar').hidden = tableList.length === 0;
  $('u-page-summary').textContent = tableList.length ? `Exibindo ${startIndex + 1}–${startIndex + pageItems.length} de ${tableList.length}` : '';
  $('u-page-indicator').textContent = `${currentPage} / ${totalPages}`;
  $('u-page-prev').disabled = currentPage <= 1;
  $('u-page-next').disabled = currentPage >= totalPages;

  const chartTarget = distinctTargets.size === 1 && !distinctTargets.has(null) ? [...distinctTargets][0] : null;
  const calTargets = new Set(routeScoped.map(targetFor));
  const calTarget = calTargets.size === 1 && !calTargets.has(null) ? [...calTargets][0] : null;
  renderUserSummaryCard(records, allStats, targetFor);
  globalThis.RadarReview?.render(records, historyRecords);
  drawChart(selectedDateFilter ? historyRecords.filter(o => o.departure.slice(0, 10) === selectedDateFilter) : historyRecords, chartTarget);
  renderPriceCalendar(routeScoped, calTarget);
}

function renderUserSummaryCard(records, allStats, targetFor) {
  const bestBox = $('u-summary-best');
  const sparkBox = $('u-summary-sparkline');
  const topBox = $('u-summary-top-list');
  if (!bestBox || !sparkBox || !topBox) return;
  bestBox.replaceChildren();
  sparkBox.replaceChildren();
  topBox.replaceChildren();
  const uniqueByPrice = dedupeRecords(records).sort((a, b) => a.price - b.price || (a.stops ?? 99) - (b.stops ?? 99) || a.departure.localeCompare(b.departure));
  if (!uniqueByPrice.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = searchStatus.running
      ? 'Buscando ofertas para as datas configuradas… aguarde alguns segundos.'
      : 'Sem cotações atuais. Aguarde o próximo ciclo ou use a busca rápida.';
    bestBox.append(empty);
    sparkBox.hidden = true;
    topBox.hidden = true;
    return;
  }
  const best = uniqueByPrice[0];
  const target = targetFor(best);
  const ins = priceInsightFor(best, allStats);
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
  for (const o of records) {
    const day = new Date(o.checkedAt).toLocaleDateString('sv-SE');
    daily.set(day, Math.min(daily.get(day) ?? Infinity, o.price));
  }
  const pts = [...daily].sort(([a], [b]) => a.localeCompare(b));
  if (pts.length >= 2) {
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

function drawChart(records, chartTarget = null) {
  const byDeparture = chartMode === 'departure';
  const daily = new Map();
  for (const o of records) {
    const d = byDeparture ? o.departure.slice(0, 10) : new Date(o.checkedAt).toLocaleDateString('sv-SE');
    daily.set(d, Math.min(daily.get(d) ?? Infinity, o.price));
  }
  let intraday = false;
  let singleDayLabel = '';
  let entries = [...daily].sort(([a], [b]) => a.localeCompare(b));
  if (!byDeparture && entries.length === 1) {
    const byCycle = new Map();
    for (const o of records) {
      const dt = new Date(o.checkedAt);
      const key = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      byCycle.set(key, Math.min(byCycle.get(key) ?? Infinity, o.price));
    }
    if (byCycle.size > 1) {
      intraday = true;
      singleDayLabel = entries[0][0].split('-').reverse().join('/');
      entries = [...byCycle].sort(([a], [b]) => a.localeCompare(b));
    }
  }
  $('u-chart-hint').textContent = byDeparture
    ? 'Cada ponto representa o menor preço encontrado para cada data de viagem.'
    : intraday
      ? `Todas as cotações são de ${singleDayLabel}: exibindo o menor preço de cada consulta ao longo do dia.`
      : 'Cada ponto representa o menor preço observado no dia da consulta.';
  $('u-chart-legend-label').textContent = byDeparture
    ? '● Menor preço por data da viagem'
    : intraday
      ? `● Menor preço por consulta (${singleDayLabel})`
      : '● Menor preço por dia da consulta';

  const container = $('u-chart');
  container.replaceChildren();
  if (!entries.length) { container.textContent = 'O gráfico aparecerá aqui após a primeira consulta da sua viagem.'; return; }

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 1000 260');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', byDeparture ? 'Menor preço por data da viagem' : 'Menor preço por dia da consulta');
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    svg.append(e);
    return e;
  };
  const scaleValues = entries.map(e => e[1]);
  if (chartTarget !== null) scaleValues.push(chartTarget);
  const rawMin = Math.min(...scaleValues), rawMax = Math.max(...scaleValues);
  const min = Math.max(0, Math.floor(rawMin / 10) * 10);
  const step = Math.max(10, Math.ceil(Math.max(rawMax - min, 60) / 3 / 10) * 10);
  const spread = step * 3;
  for (let i = 0; i < 4; i++) {
    const y = 35 + i * 55;
    el('line', { x1: 95, y1: y, x2: 965, y2: y, stroke: '#e2e8f0' });
    el('text', { x: 0, y: y + 5, fill: '#64748b', 'font-size': 13 }, money(min + spread - i * step));
  }
  if (chartTarget !== null) {
    const ty = 200 - (chartTarget - min) * 165 / spread;
    el('line', { x1: 95, y1: ty, x2: 965, y2: ty, stroke: '#15803d', 'stroke-width': 2, 'stroke-dasharray': '7 5' });
    el('text', { x: 960, y: Math.max(18, ty - 6), fill: '#166534', 'text-anchor': 'end', 'font-size': 13, 'font-weight': '700' }, `Valor ideal: ${money(chartTarget)}`);
  }
  const pts = entries.map((e, i) => [95 + (entries.length === 1 ? 435 : i * 870 / (entries.length - 1)), 200 - (e[1] - min) * 165 / spread]);
  if (pts.length > 1) {
    el('polygon', { points: `${pts[0][0]},200 ${pts.map(p => p.join(',')).join(' ')} ${pts.at(-1)[0]},200`, fill: '#0f4c5c18' });
    el('polyline', { points: pts.map(p => p.join(',')).join(' '), fill: 'none', stroke: '#0f4c5c', 'stroke-width': 3 });
  }
  const minVal = Math.min(...entries.map(e => e[1]));
  const minIdx = entries.findIndex(e => e[1] === minVal);
  const labelIndices = entries.length <= 7 ? new Set(entries.map((_, i) => i)) : new Set([minIdx, entries.length - 1]);
  pts.forEach(([x, y], i) => {
    const within = chartTarget !== null && entries[i][1] <= chartTarget;
    const above = chartTarget !== null && entries[i][1] > chartTarget;
    const c = el('circle', { cx: x, cy: y, r: within ? 6.5 : (above ? 4.5 : 5.5), fill: within ? '#15803d' : (above ? '#64748b' : '#0f4c5c'), stroke: '#ffffff', 'stroke-width': 2 });
    const labelText = intraday ? entries[i][0] : entries[i][0].split('-').reverse().join('/');
    const tip = document.createElementNS(ns, 'title');
    tip.textContent = `${labelText}: ${money(entries[i][1])}${within ? ' (até o valor ideal)' : (above ? ' (acima do valor ideal)' : '')}`;
    c.append(tip);
    if (labelIndices.has(i)) {
      const anchor = i === 0 && entries.length > 1 ? 'start' : (i === entries.length - 1 && entries.length > 1 ? 'end' : 'middle');
      el('text', { x, y: Math.max(18, y - 12), fill: '#0f172a', 'text-anchor': anchor, 'font-size': 12, 'font-weight': '700' }, money(entries[i][1]));
    }
  });
  const xIndices = entries.length <= 6 ? entries.map((_, i) => i) : [...new Set([0, Math.floor((entries.length - 1) / 2), entries.length - 1])];
  for (const i of xIndices) {
    const label = intraday ? entries[i][0] : entries[i][0].split('-').reverse().join('/');
    el('text', { x: pts[i][0], y: 242, fill: '#64748b', 'text-anchor': 'middle', 'font-size': 13 }, label);
  }
  container.append(svg);
}

function setHistoryView(view) {
  const showTable = view === 'table';
  const showChart = view === 'chart';
  const showCal = view === 'calendar';
  $('u-tab-table').setAttribute('aria-selected', String(showTable));
  $('u-tab-chart').setAttribute('aria-selected', String(showChart));
  $('u-tab-calendar')?.setAttribute('aria-selected', String(showCal));
  $('u-panel-table').hidden = !showTable;
  $('u-panel-chart').hidden = !showChart;
  if ($('u-panel-calendar')) $('u-panel-calendar').hidden = !showCal;
  const body = $('u-history-modal')?.querySelector?.('.modal-body');
  if (body) body.scrollTop = 0;
}

$('u-tab-table').addEventListener('click', () => setHistoryView('table'));
$('u-tab-chart').addEventListener('click', () => setHistoryView('chart'));
$('u-tab-calendar')?.addEventListener('click', () => setHistoryView('calendar'));
const uHistoryViews = ['table', 'chart', 'calendar'];
for (const [idx, id] of ['u-tab-table', 'u-tab-chart', 'u-tab-calendar'].entries()) {
  $(id)?.addEventListener('keydown', event => {
    const focusTab = v => { setHistoryView(v); $(v === 'table' ? 'u-tab-table' : (v === 'chart' ? 'u-tab-chart' : 'u-tab-calendar'))?.focus?.(); };
    if (event.key === 'ArrowRight') { event.preventDefault(); focusTab(uHistoryViews[(idx + 1) % uHistoryViews.length]); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); focusTab(uHistoryViews[(idx + uHistoryViews.length - 1) % uHistoryViews.length]); }
    else if (event.key === 'Home') { event.preventDefault(); focusTab('table'); }
    else if (event.key === 'End') { event.preventDefault(); focusTab('calendar'); }
  });
}
function applyUserRouteFilter(val) {
  if ($('u-route-filter')) $('u-route-filter').value = val;
  if ($('u-summary-route-filter')) $('u-summary-route-filter').value = val;
  currentPage = 1;
  selectedDateFilter = '';
  calMonthKey = '';
  renderOffers();
}
$('u-route-filter')?.addEventListener('change', e => applyUserRouteFilter(e.target.value));
$('u-summary-route-filter')?.addEventListener('change', e => applyUserRouteFilter(e.target.value));
$('u-date-chip')?.addEventListener('click', () => { selectedDateFilter = ''; currentPage = 1; renderOffers(); });
$('u-chart-by-checked').addEventListener('click', () => { chartMode = 'checked'; $('u-chart-by-checked').setAttribute('aria-pressed', 'true'); $('u-chart-by-departure').setAttribute('aria-pressed', 'false'); renderOffers(); });
$('u-chart-by-departure').addEventListener('click', () => { chartMode = 'departure'; $('u-chart-by-checked').setAttribute('aria-pressed', 'false'); $('u-chart-by-departure').setAttribute('aria-pressed', 'true'); renderOffers(); });
$('u-sort').addEventListener('change', () => { currentPage = 1; renderOffers(); });
$('u-dedupe').addEventListener('change', () => { currentPage = 1; renderOffers(); });
$('u-page-size').addEventListener('change', () => { currentPage = 1; renderOffers(); });
$('u-page-prev').addEventListener('click', () => { if (currentPage > 1) { currentPage--; renderOffers(); const b = $('u-history-modal')?.querySelector?.('.modal-body'); if (b) b.scrollTop = 0; } });
$('u-page-next').addEventListener('click', () => { currentPage++; renderOffers(); const b = $('u-history-modal')?.querySelector?.('.modal-body'); if (b) b.scrollTop = 0; });

function stopPendingPoll() {
  if (pendingPollTimer) {
    clearInterval(pendingPollTimer);
    pendingPollTimer = null;
  }
  if (pendingBox) pendingBox.hidden = true;
}

let lastUserModalTrigger = null;
function openUserHistoryModal(view = 'table', trigger = null) {
  lastUserModalTrigger = trigger || $('u-open-full-history');
  setHistoryView(view);
  const modal = $('u-history-modal');
  if (!modal) return;
  modal.hidden = false;
  document.body?.classList?.add('modal-open');
  $('u-close-full-history')?.focus?.();
}
function closeUserHistoryModal() {
  const modal = $('u-history-modal');
  if (!modal) return;
  modal.hidden = true;
  document.body?.classList?.remove('modal-open');
  (lastUserModalTrigger || $('u-open-full-history'))?.focus?.();
}
$('u-open-full-history')?.addEventListener('click', e => openUserHistoryModal('table', e.currentTarget));
for (const [id,mode] of [['u-favorites','favorites'],['u-notices','alerts']]) {
  $(id)?.addEventListener('click',e=>{
    toolsPanel?.open(mode);
    selectedDateFilter = '';
    renderOffers();
    openUserHistoryModal('table',e.currentTarget);
    $('u-offer-tools').scrollIntoView({block:'nearest'});
  });
}
$('u-open-full-chart')?.addEventListener('click', e => openUserHistoryModal('chart', e.currentTarget));
$('u-open-full-calendar')?.addEventListener('click', e => openUserHistoryModal('calendar', e.currentTarget));
$('u-summary-sparkline')?.addEventListener('click', e => openUserHistoryModal('chart', e.currentTarget));
$('u-close-full-history')?.addEventListener('click', closeUserHistoryModal);
$('u-history-modal-backdrop')?.addEventListener('click', closeUserHistoryModal);
$('u-summary-refresh')?.addEventListener('click', () => $('u-refresh')?.click());
document.addEventListener('keydown', event => {
  const modal = $('u-history-modal');
  if (!modal || modal.hidden) return;
  if (event.key === 'Escape') { closeUserHistoryModal(); return; }
  if (event.key === 'Tab') {
    const focusables = [...modal.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.offsetParent !== null && !el.closest('[hidden]'));
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

function syncModeUi() {
  const linked = Boolean(session?.chatId);
  const showWelcome = !linked && !guestEnteredSetup;
  if (guestWelcome) guestWelcome.hidden = !showWelcome;
  if (userAppShell) userAppShell.hidden = showWelcome;
  if (guestLanding) guestLanding.hidden = linked;
  if (guestAside) guestAside.hidden = linked;
  if (loggedHero) loggedHero.hidden = !linked;
  if (tgBanner) tgBanner.hidden = !linked;
  if (existingBar) existingBar.hidden = linked || !knownBotUsername;
  const tgStartUrl = knownBotUsername ? `https://t.me/${encodeURIComponent(knownBotUsername)}?start=radar` : '';
  if (botLink && tgStartUrl) botLink.href = tgStartUrl;
  for (const el of [landingExistingLink, asideExistingLink, welcomeExistingLink]) {
    if (!el) continue;
    el.hidden = linked || !tgStartUrl;
    if (tgStartUrl) el.href = tgStartUrl;
  }
  if (addRouteBtn) addRouteBtn.hidden = !linked || maxRoutes <= 1;
  if (quickSearchBtn) quickSearchBtn.hidden = !linked;
  if (testTgBtn) testTgBtn.hidden = !linked;
  if (linkedOffers) linkedOffers.hidden = !linked;
  if (saveBtn) saveBtn.textContent = linked ? 'Salvar e buscar ofertas' : 'Ativar alertas no Telegram';
  if (demoPreview) {
    for (const b of [saveBtn, quickSearchBtn, testTgBtn, addRouteBtn, removeRouteBtn, logoutBtn]) if (b) b.disabled = true;
  }
  if (!linked) {
    closeUserHistoryModal();
    routesBar.hidden = true;
    routeMeta.hidden = true;
    scheduleHint.textContent = '';
  }
}

function enterGuestSetup() {
  guestEnteredSetup = true;
  syncModeUi();
  window.scrollTo?.({ top: 0, behavior: 'smooth' });
  setTimeout(() => $('origin-search')?.focus?.({ preventScroll: true }), 180);
}
welcomeStartBtn?.addEventListener('click', enterGuestSetup);
backToWelcomeBtn?.addEventListener('click', () => {
  guestEnteredSetup = false;
  syncModeUi();
  window.scrollTo?.({ top: 0, behavior: 'smooth' });
});

async function showGuestForm(botUsername = '', message = '', { enterSetup = false } = {}) {
  stopPendingPoll();
  stopSearchPoll();
  if (botUsername) knownBotUsername = botUsername;
  session = null;
  toolsPanel = null;
  toolsOwner = null;
  $('u-offer-tools')?.replaceChildren();
  if (enterSetup) guestEnteredSetup = true;
  offersData = [];
  $('u-advice-results')?.replaceChildren();
  for (const id of ['u-ranking','u-alternatives','u-patterns','u-market-title']) $(id)?.replaceChildren();
  selectedDateFilter = '';
  calMonthKey = '';
  currentPage = 1;
  savedDatesByIndex = [];
  if (!routesDraft.length) routesDraft = [blankRoute()];
  activeRouteIndex = 0;
  syncModeUi();
  await loadRouteIntoForm(routesDraft[0]);
  $('user-subtitle').textContent = 'Monte seu roteiro abaixo e ative os alertas gratuitos no Telegram em 1 toque.';
  setFeedback(message || 'Escolha origem, destino e datas acima e clique em "Ativar alertas no Telegram".', 'info');
}

async function loadUserState(fillForm = true) {
  const btn = $('u-refresh');
  const sumBtn = $('u-summary-refresh');
  btn.disabled = true;
  if (sumBtn) { sumBtn.disabled = true; sumBtn.textContent = 'Atualizando…'; }
  $('u-refresh-status').textContent = 'Atualizando…';
  try {
    const res = await fetch('/api/user/state', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 401) {
        await showGuestForm(data.botUsername || knownBotUsername || '', data.error);
        return;
      }
      throw Error(data.error || 'Não foi possível carregar suas viagens.');
    }
    stopPendingPoll();
    if (data.botUsername) knownBotUsername = data.botUsername;
    session = { ...data.user, timezone: data.timezone, botUsername: knownBotUsername };
    maxRoutes = data.maxRoutes ?? 1;
    offersData = Array.isArray(data.records) ? data.records : [];
    if (data.preferences) {
      ensureToolsPanel(session.chatId, { isDemo: false }).hydrate(data.preferences);
    }
    const prevRunning = searchStatus.running;
    searchStatus = data.searchStatus ?? { running: false, nextAvailableAt: null };
    if (searchStatus.running && !searchPollTimer) {
      searchPollTimer = setInterval(() => loadUserState(false), 3000);
    } else if (!searchStatus.running && searchPollTimer) {
      clearInterval(searchPollTimer);
      searchPollTimer = null;
      if (prevRunning) {
        if (searchStatus.lastResult === 'quota') {
          setFeedback('Sem saldo disponível para esta consulta. A busca não consumiu seu intervalo de espera.', 'warn');
        } else if (searchStatus.lastResult === 'error') {
          setFeedback('Não foi possível consultar os preços agora (instabilidade temporária do Google Voos). Tente novamente em 1 minuto.', 'error');
        } else if (!offersData.some(o => o.current !== false)) {
          setFeedback('Busca concluída sem ofertas atuais que atendam aos filtros. Tente outras datas ou um grupo (ex.: SAO).', 'warn');
        } else {
          setFeedback('Busca concluída. Confira as ofertas atualizadas no resumo ao lado e no seu Telegram.', 'success');
        }
      }
    }
    syncModeUi();
    const who = session.name || `Chat ${session.chatId}`;
    tgText.textContent = `✓ Telegram vinculado (${who}) — seus alertas chegam direto no seu chat.`;

    if (fillForm) {
      const existing = Array.isArray(data.routes) ? data.routes : [];
      if (existing.length) {
        routesDraft = existing.map((r, index) => {
          const norm = {
            ...r,
            origins: [...(r.origins ?? (r.origin ? [r.origin] : []))],
            ...(r.originSelection ? { originSelection: [...r.originSelection] } : {}),
            destinations: [...(r.destinations ?? [])],
            ...(r.destinationSelection ? { destinationSelection: [...r.destinationSelection] } : {}),
            airlines: [...(r.airlines ?? [])]
          };
          norm.customName = isAutoName(norm.name, norm, index) ? '' : norm.name.trim();
          return norm;
        });
      } else {
        const firstName = session.name ? session.name.split(' ')[0] : '';
        routesDraft = [blankRoute(firstName ? `Viagem de ${firstName}` : '')];
      }
      if (activeRouteIndex >= routesDraft.length) activeRouteIndex = 0;
      savedDatesByIndex = routesDraft.map(r => ({ startDate: r.startDate ?? '', endDate: r.endDate ?? '' }));
      syncModeUi();
      await loadRouteIntoForm(routesDraft[activeRouteIndex]);
      setDirty(false);
      setFeedback(
        existing.length
          ? 'Viagens carregadas. Ao alterar datas ou aeroportos, salve para atualizar as ofertas.'
          : 'Escolha origem, destino e datas acima e salve para começar a receber alertas.',
        'info'
      );
    }

    const activeCount = routesDraft.filter(r => r.enabled !== false && (r.origins?.length || r.origin) && r.destinations?.length).length;
    $('user-subtitle').textContent = activeCount > 0
      ? `Você está acompanhando ${activeCount} ${activeCount === 1 ? 'viagem ativa' : 'viagens ativas'} com alertas automáticos no seu Telegram.`
      : 'Escolha origem, destino e datas para receber alertas no Telegram quando surgir uma boa tarifa.';

    const hours = data.intervalMinutes ? (data.intervalMinutes >= 60 ? `${(data.intervalMinutes / 60).toFixed(data.intervalMinutes % 60 === 0 ? 0 : 1)}h` : `${data.intervalMinutes} min`) : '';
    scheduleHint.textContent = data.monitorActive && data.economyEnabled
      ? 'Modo econômico ativo. As buscas variam de 6 a 72 horas conforme a proximidade da viagem e o saldo disponível.'
      : data.monitorActive
      ? (data.nextRunAt
        ? `Monitoramento automático ativo (consultas a cada ${hours}). Próxima verificação prevista para ${new Date(data.nextRunAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`
        : `Monitoramento automático ativo (consultas a cada ${hours}).`)
      : 'As buscas automáticas acontecem assim que o radar estiver ativo no servidor.';

    syncUserRouteFilter();
    syncQuickSearchButton();
    renderOffers();
    $('u-refresh-status').textContent = `✓ Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`;
  } catch (err) {
    setFeedback(err.message, 'error');
    $('u-refresh-status').textContent = 'Falha ao atualizar.';
  } finally {
    btn.disabled = false;
    if (sumBtn) { sumBtn.disabled = false; sumBtn.textContent = 'Atualizar'; }
  }
}

$('u-refresh').addEventListener('click', () => {
  if (demoPreview) { renderOffers(); $('u-refresh-status').textContent = `✓ Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`; return; }
  const saved = savedDatesByIndex[activeRouteIndex];
  const editedDates = saved && (field('startDate').value !== saved.startDate || field('endDate').value !== saved.endDate);
  if (editedDates) {
    setFeedback('Você alterou as datas acima — clique em "Salvar e buscar ofertas" para salvar e consultar os voos das novas datas.', 'warn');
  }
  loadUserState(false);
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await captureActiveRoute(true);
  } catch (err) {
    setFeedback(err.message, 'error');
    return;
  }
  if (!field('startDate').value) {
    datePicker.open('start');
    setFeedback(`Escolha ${(startDateLabel?.textContent || 'a data inicial').toLowerCase()} antes de continuar.`, 'error');
    return;
  }
  if (!field('endDate').value) {
    datePicker.open('end');
    setFeedback(`Escolha ${(endDateLabel?.textContent || 'a data final').toLowerCase()} antes de continuar.`, 'error');
    return;
  }
  datePicker.close();
  setBusy(true);
  try {
    if (!session?.chatId) {
      const { customName, ...clean } = routesDraft[0];
      const draft = { ...clean, name: customName?.trim() || autoTripTitle(routesDraft[0], 0) };
      const res = await fetch('/api/user/pending', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: draft })
      });
      const created = await res.json();
      if (!res.ok) throw Error(created.error || 'Confira origem, destino e datas antes de continuar.');
      if (created.botUsername) knownBotUsername = created.botUsername;
      const origs = (draft.originSelection?.length ? draft.originSelection : draft.origins ?? []).join(', ');
      const dests = (draft.destinationSelection?.length ? draft.destinationSelection : draft.destinations ?? []).join(', ');
      const arrow = draft.tripType === 'round_trip' ? '⇄' : '→';
      const datesLabel = draft.startDate === draft.endDate ? brDate(draft.startDate) : `${brDate(draft.startDate)} até ${brDate(draft.endDate)}`;
      pendingSummary.textContent = `${origs} ${arrow} ${dests} · ${datesLabel}${draft.maxPrice ? ` · Valor ideal ${money(draft.maxPrice)}` : ''}`;
      if (created.telegramUrl) {
        pendingLink.href = created.telegramUrl;
        pendingLink.hidden = false;
      } else {
        pendingLink.hidden = true;
      }
      stopPendingPoll();
      pendingBox.hidden = false;
      pendingBox.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      setFeedback('Toque em "Abrir Telegram e ativar" acima, clique em Iniciar e confirme no botão do bot — sua viagem será salva automaticamente.', 'info');
      pendingPollTimer = setInterval(async () => {
        try {
          const stRes = await fetch(`/api/user/pending-status?code=${encodeURIComponent(created.code)}&secret=${encodeURIComponent(created.claimSecret)}`, { cache: 'no-store' });
          if (stRes.status === 404) { stopPendingPoll(); return; }
          const st = await stRes.json();
          if (st.status === 'confirmed' || st.status === 'claimed') {
            stopPendingPoll();
            await loadUserState(true);
            setFeedback('Viagem ativada e Telegram vinculado automaticamente. Você já pode clicar em "Buscar agora" ou aguardar o próximo ciclo.', 'success');
          }
        } catch {}
      }, 2000);
      return;
    }
    const routes = routesDraft.map((r, index) => {
      const { customName, ...clean } = r;
      return { ...clean, name: customName?.trim() || autoTripTitle(r, index) };
    });
    const res = await fetch('/api/user/routes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ routes, autoSearch: true })
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.error || 'Não foi possível salvar sua viagem.');
    if (result.searchStarted) {
      searchStatus = { running: true, nextAvailableAt: result.nextAvailableAt ?? null };
      if (!searchPollTimer) searchPollTimer = setInterval(() => loadUserState(false), 3000);
    }
    await loadUserState(true);
    if (result.searchStarted && searchStatus.running) {
      setFeedback('Viagem salva. Buscando ofertas para as novas datas… isso leva alguns segundos.', 'loading');
    } else if (result.searchChanged && result.searchMessage) {
      setFeedback(`Viagem salva. ${result.searchMessage}`, 'success');
    } else if (!result.searchStarted) {
      setFeedback('Alterações salvas. O radar continuará acompanhando seus alertas no Telegram.', 'success');
    }
  } catch (err) {
    setFeedback(err.message, 'error');
  } finally {
    setBusy(false);
  }
});

pendingCancelBtn?.addEventListener('click', () => {
  stopPendingPoll();
  setFeedback('Você pode ajustar sua viagem e clicar novamente em "Ativar alertas no Telegram".', 'info');
});

quickSearchBtn?.addEventListener('click', async () => {
  setBusy(true);
  setFeedback('Iniciando busca rápida das suas viagens salvas…', 'loading');
  try {
    const res = await fetch('/api/user/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.error || 'Não foi possível iniciar a busca rápida.');
    searchStatus = { running: true, nextAvailableAt: result.nextAvailableAt ?? null };
    setFeedback('Buscando ofertas para sua viagem… isso leva alguns segundos.', 'loading');
    if (!searchPollTimer) searchPollTimer = setInterval(() => loadUserState(false), 3000);
  } catch (err) {
    setFeedback(err.message, 'error');
  } finally {
    setBusy(false);
    syncQuickSearchButton();
  }
});

testTgBtn.addEventListener('click', async () => {
  setBusy(true);
  setFeedback('Enviando mensagem de teste para o seu Telegram…', 'loading');
  try {
    const res = await fetch('/api/user/telegram/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.error || 'Não foi possível enviar o teste.');
    setFeedback('Mensagem de teste enviada. Confira a conversa com o bot no seu Telegram.', 'success');
  } catch (err) {
    setFeedback(err.message, 'error');
  } finally {
    setBusy(false);
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch('/api/telegram/logout', { method: 'POST' });
  } catch {}
  routesDraft = [blankRoute()];
  guestEnteredSetup = false;
  await showGuestForm(knownBotUsername, 'Sessão encerrada neste navegador. Monte uma nova viagem abaixo ou clique em "Já tenho viagens · Entrar" no topo.');
});

async function shareTextOrCopy(title, text, buttonEl, copiedLabel = '✓ Copiado!') {
  const prev = buttonEl?.textContent || '';
  try {
    if (navigator.share) {
      await navigator.share({ title, text });
      return true;
    }
  } catch (err) {
    if (err?.name === 'AbortError') return false;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (buttonEl) {
      buttonEl.textContent = copiedLabel;
      setTimeout(() => { buttonEl.textContent = prev; }, 2200);
    }
    return true;
  } catch {
    return false;
  }
}

function shareOfferText(o, btn) {
  const arrow = o.returnDate ? '⇄' : '→';
  const adultsTag = o.adults > 1 ? ` (${o.adults} adultos)` : '';
  const outStops = formatLegHead(o.stops, o.layovers, o.durationMinutes);
  const outLay = Array.isArray(o.layovers) && o.layovers.length ? ` · ${o.layovers.map(formatLayoverEntry).join(', ')}` : '';
  const lines = [
    `✈️ ${o.origin} ${arrow} ${o.destination} · ${money(o.price)}${adultsTag}`,
    `📅 Ida: ${brDateTime(o.departure)} (${outStops}${outLay})`
  ];
  if (o.returnDate) {
    const rl = o.returnLeg;
    const retStops = rl && Number.isInteger(rl.stops) ? ` (${formatLegHead(rl.stops, rl.layovers, rl.durationMinutes)}${Array.isArray(rl.layovers) && rl.layovers.length ? ` · ${rl.layovers.map(formatLayoverEntry).join(', ')}` : ''})` : '';
    lines.push(`🔄 Volta: ${rl?.departure ? brDateTime(rl.departure) : brDate(o.returnDate)}${retStops}`);
  }
  if (o.carrier) lines.push(`🏷️ Companhia: ${o.carrier}`);
  lines.push(`🔗 Ver voo: ${flightSearchUrl(o)}`);
  lines.push('', `Monitorado pelo Radar de Passagens: ${location.origin}/`);
  shareTextOrCopy(`Oferta ${o.origin} ${arrow} ${o.destination}`, lines.join('\n'), btn);
}

function parsePrefillParams(params) {
  const parseCodes = key => String(params.get(key) ?? '')
    .toUpperCase()
    .split(/[\s,;]+/)
    .map(s => s.trim())
    .filter(s => /^[A-Z]{3}$/.test(s))
    .slice(0, 6);
  const origs = parseCodes('origem').length ? parseCodes('origem') : parseCodes('orig');
  const dests = parseCodes('destino').length ? parseCodes('destino') : parseCodes('dest');
  if (!origs.length && !dests.length) return null;
  const rawType = String(params.get('tipo') ?? params.get('type') ?? '').toLowerCase();
  const tripType = rawType === 'ida_volta' || rawType === 'round_trip' ? 'round_trip' : 'one_way';
  const flexRaw = Number(params.get('flex'));
  const flexDays = tripType === 'round_trip' && Number.isInteger(flexRaw) && flexRaw >= 1 && flexRaw <= 3 ? flexRaw : 0;
  const isoOrEmpty = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : '');
  const startDate = isoOrEmpty(params.get('ida') ?? params.get('start'));
  const endDate = isoOrEmpty(params.get('volta') ?? params.get('end'));
  const adultsRaw = Number(params.get('adultos') ?? params.get('adults'));
  const adults = Number.isInteger(adultsRaw) && adultsRaw >= 1 && adultsRaw <= 9 ? adultsRaw : 1;
  const maxRaw = Number(params.get('teto') ?? params.get('max'));
  const maxPrice = Number.isFinite(maxRaw) && maxRaw > 0 ? Math.round(maxRaw) : null;
  const rawCias = String(params.get('cias') ?? params.get('airlines') ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 5);
  return {
    ...blankRoute(),
    origin: origs[0] ?? '',
    origins: origs,
    originSelection: origs,
    destinations: dests,
    destinationSelection: dests,
    tripType,
    flexDays,
    startDate,
    endDate,
    adults,
    maxPrice,
    airlines: rawCias
  };
}

shareRouteBtn?.addEventListener('click', async () => {
  await captureActiveRoute(false);
  const cur = routesDraft[activeRouteIndex];
  const origs = cur?.originSelection?.length ? cur.originSelection : (cur?.origins ?? []);
  const dests = cur?.destinationSelection?.length ? cur.destinationSelection : (cur?.destinations ?? []);
  if (!origs.length && !dests.length) {
    setFeedback('Selecione origem e destino acima antes de gerar o link compartilhável da rota.', 'warn');
    return;
  }
  const q = new URLSearchParams();
  if (origs.length) q.set('origem', origs.join(','));
  if (dests.length) q.set('destino', dests.join(','));
  if (cur.tripType === 'round_trip') q.set('tipo', 'ida_volta');
  if (cur.tripType === 'round_trip' && Number.isInteger(cur.flexDays) && cur.flexDays > 0) q.set('flex', String(cur.flexDays));
  if (cur.startDate) q.set('ida', cur.startDate);
  if (cur.endDate) q.set('volta', cur.endDate);
  if ((cur.adults ?? 1) > 1) q.set('adultos', String(cur.adults));
  if (Number.isFinite(cur.maxPrice) && cur.maxPrice > 0) q.set('teto', String(cur.maxPrice));
  if (Array.isArray(cur.airlines) && cur.airlines.length) q.set('cias', cur.airlines.join(','));
  const shareUrl = `${location.origin}/?${q.toString()}`;
  const arrow = cur.tripType === 'round_trip' ? '⇄' : '→';
  const label = `${origs.join(', ') || '---'} ${arrow} ${dests.join(', ') || '---'}`;
  const ok = await shareTextOrCopy(`Radar de Passagens · ${label}`, `Monitore ${label} grátis no Radar de Passagens:\n${shareUrl}`, shareRouteBtn, '✓ Link copiado!');
  if (ok) setFeedback(`Link da rota ${label} copiado. Quem abrir já encontra o trecho pré-preenchido.`, 'success');
});

async function bootstrap() {
  const params = new URLSearchParams(location.search);
  const tgToken = params.get('tg');
  const prefill = parsePrefillParams(params);
  let sessionUrl = '/api/telegram/session';
  if (tgToken) sessionUrl += '?tg=' + encodeURIComponent(tgToken);
  const res = await fetch(sessionUrl, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (data.botUsername) knownBotUsername = data.botUsername;
  if (tgToken || prefill) {
    try { history.replaceState(null, '', location.pathname); } catch {}
  }
  if (!res.ok) {
    if (res.status === 403 && !params.has('guest')) {
      try {
        const dRes = await fetch('/api/dashboard', { cache: 'no-store' });
        const d = await dRes.json();
        if (dRes.ok && d.mode === 'demo') {
          demoPreview = true;
          session = { chatId: 'demo', name: 'Visitante Demo' };
          offersData = Array.isArray(d.records) ? d.records : [];
          routesDraft = (d.config?.routes ?? []).map((r, index) => ({
            ...r,
            origins: [...(r.origins ?? (r.origin ? [r.origin] : []))],
            destinations: [...(r.destinations ?? [])],
            airlines: [...(r.airlines ?? [])],
            customName: isAutoName(r.name, r, index) ? '' : r.name.trim()
          }));
          if (!routesDraft.length) routesDraft = [blankRoute()];
          activeRouteIndex = 0;
          syncModeUi();
          tgText.textContent = 'Modo demonstração — visualização do painel de usuário vinculado ao Telegram.';
          $('user-subtitle').textContent = `Você está acompanhando ${routesDraft.length} ${routesDraft.length === 1 ? 'viagem ativa' : 'viagens ativas'} com alertas automáticos no Telegram (dados fictícios).`;
          await loadRouteIntoForm(routesDraft[0]);
          syncUserRouteFilter();
          renderOffers();
          setFeedback('Modo demonstração ativo: explore o card lateral, o painel completo, o gráfico e o calendário. Para ver a tela inicial de visitante, abra /user?guest=1.', 'info');
          scheduleHint.textContent = 'Nenhuma consulta real ou envio ao Telegram é feito neste modo.';
          $('u-refresh-status').textContent = 'Modo demonstração';
          return;
        }
      } catch {}
    }
    if (prefill) routesDraft = [prefill];
    await showGuestForm(knownBotUsername, data.error || 'Link do Telegram inválido. Monte sua viagem abaixo para gerar um novo link.', { enterSetup: Boolean(prefill || tgToken) });
    return;
  }
  if (!data.ok || !data.chatId) {
    if (prefill) {
      routesDraft = [prefill];
      await showGuestForm(knownBotUsername, 'Rota pré-preenchida pronta. Confira as datas e clique em "Ativar alertas no Telegram".', { enterSetup: true });
      return;
    }
    await showGuestForm(knownBotUsername);
    return;
  }
  session = data;
  await loadUserState(true);
  if (prefill) {
    if (routesDraft.length < maxRoutes) {
      routesDraft.push(prefill);
      activeRouteIndex = routesDraft.length - 1;
      await loadRouteIntoForm(prefill);
      setFeedback('Nova rota pré-preenchida adicionada. Confira as datas e clique em "Salvar e buscar ofertas".', 'info');
    } else {
      setFeedback(maxRoutes === 1
        ? 'Você já tem 1 viagem monitorada. Edite sua viagem atual para trocá-la.'
        : `Você já está no limite de ${maxRoutes} viagens. Remova uma viagem para adicionar a rota do link.`, 'warn');
    }
  }
}

bootstrap().catch(() => showGuestForm('', 'Não foi possível conectar ao servidor. Recarregue a página.'));

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
let deferredInstallPrompt = null;
const installBtn = $('pwa-install');
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  if (installBtn) installBtn.hidden = false;
});
installBtn?.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice.catch(() => {});
  deferredInstallPrompt = null;
  installBtn.hidden = true;
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  if (installBtn) installBtn.hidden = true;
});
