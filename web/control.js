import { airportPicker } from './airport-search.js';
import { dateRangePicker } from './date-range-picker.js';
const controlForm = document.getElementById('search-config');
const controlNotice = document.getElementById('control-notice');
const saveButton = document.getElementById('save-config');
const searchButton = document.getElementById('run-search');
const startMonitorButton = document.getElementById('start-monitor');
const stopMonitorButton = document.getElementById('stop-monitor');
const resetUsageButton = document.getElementById('reset-usage');
const clearHistoryButton = document.getElementById('clear-history');
const testTelegramButton = document.getElementById('test-telegram');
const pruneExpiredButton = document.getElementById('prune-expired');
const downloadBackupButton = document.getElementById('download-backup');
const restoreBackupButton = document.getElementById('restore-backup-btn');
const restoreBackupFile = document.getElementById('restore-backup-file');
const adminUsersList = document.getElementById('admin-users-list');
const adminWeekdaysBox = document.getElementById('admin-weekdays');
const routesBar = document.getElementById('routes-bar');
const routeMeta = document.getElementById('route-meta');
const routeTabs = document.getElementById('route-tabs');
const addRouteButton = document.getElementById('add-route');
const removeRouteButton = document.getElementById('remove-route');
const telegramBanner = document.getElementById('telegram-link-banner');
const telegramBannerText = document.getElementById('telegram-link-text');
const telegramClearButton = document.getElementById('telegram-link-clear');
const telegramChatWrap = document.getElementById('telegram-chat-wrap');
const telegramChatHint = document.getElementById('telegram-chat-hint');
let localToken, lastConfig, polling, lastMonitorState, observedRunningJob = false, linkedTelegram = null;
let routesDraft = [], activeRouteIndex = 0, controlsLocked = false, demoDisabled = false, appliedLinkedOnce = false;
function syncLinkedTelegramUi() {
  const active = Boolean(linkedTelegram?.chatId);
  if (telegramBanner) telegramBanner.hidden = !active;
  if (telegramBannerText && active) {
    const who = linkedTelegram.name ? `${linkedTelegram.name}` : `Chat ${linkedTelegram.chatId}`;
    telegramBannerText.textContent = `✓ Telegram vinculado automaticamente (${who}) — os alertas desta viagem vão direto para o seu Telegram.`;
  }
  if (telegramChatWrap) telegramChatWrap.hidden = active;
  if (telegramChatHint) telegramChatHint.hidden = active;
}
async function resolveLinkedTelegram() {
  const params = new URLSearchParams(location.search);
  const tgToken = params.get('tg');
  if (tgToken) {
    try {
      const response = await fetch('/api/telegram/session?tg=' + encodeURIComponent(tgToken), { cache: 'no-store' });
      const result = await response.json();
      if (response.ok && result.chatId) {
        linkedTelegram = { chatId: result.chatId, name: result.name || '' };
        try { sessionStorage.setItem('radar_tg_session', JSON.stringify(linkedTelegram)); } catch {}
      } else {
        controlNotice.textContent = result.error || 'Link do Telegram inválido. Envie /start ao bot para receber um novo link.';
      }
    } catch {}
    try { history.replaceState(null, '', location.pathname); } catch {}
  } else {
    try {
      const saved = JSON.parse(sessionStorage.getItem('radar_tg_session') || 'null');
      if (saved?.chatId) linkedTelegram = saved;
    } catch {}
  }
  syncLinkedTelegramUi();
}
telegramClearButton?.addEventListener('click', () => {
  linkedTelegram = null;
  try { sessionStorage.removeItem('radar_tg_session'); } catch {}
  syncLinkedTelegramUi();
  controlNotice.textContent = 'Vínculo automático removido desta sessão. Você pode informar outro Chat ID manualmente se quiser.';
});
const pickerReady = fetch('/airports.json').then(response => {if(!response.ok)throw Error('Não foi possível carregar os aeroportos. Recarregue o painel.');return response.json();}).then(catalog=>airportPicker(catalog,controlForm,{
  onChange: ({ origins, originSelection, destinations, destinationSelection }) => {
    const current = routesDraft[activeRouteIndex];
    if (!current) return;
    current.origin = origins[0] ?? '';
    current.origins = origins;
    current.originSelection = originSelection;
    current.destinations = destinations;
    current.destinationSelection = destinationSelection;
    renderRouteTabs();
  }
}));
pickerReady.catch(() => { controlNotice.textContent='Falha ao carregar o catálogo de aeroportos. Recarregue a página.'; disableAll(); });
const routeFields = ['tripType','startDate','endDate','adults','maxPrice','maxStops','maxDurationHours','departureTimeStart','departureTimeEnd','telegramChatId'];
const globalFields = ['intervalMinutes','maxDetailsPerCycle','requestBudget','maxAlertsPerCycle','minPriceDrop','quietHoursStart','quietHoursEnd'];
const field = name => controlForm.elements.namedItem(name);
const startDateLabel = document.getElementById('start-date-label');
const endDateLabel = document.getElementById('end-date-label');
const quietHoursFields = document.getElementById('quiet-hours-fields');
function readAdminWeekdays() {
  if (!adminWeekdaysBox) return [];
  return [...adminWeekdaysBox.querySelectorAll('input[type="checkbox"]:checked')].map(el => Number(el.value)).sort((a, b) => a - b);
}
function fillAdminWeekdays(list = []) {
  if (!adminWeekdaysBox) return;
  const set = new Set((Array.isArray(list) ? list : []).map(Number));
  adminWeekdaysBox.querySelectorAll('.weekday-pill').forEach(pill => {
    const cb = pill.querySelector('input');
    const checked = set.has(Number(cb.value));
    cb.checked = checked;
    pill.classList.toggle('is-checked', checked);
  });
}
adminWeekdaysBox?.addEventListener('change', event => {
  const pill = event.target?.closest?.('.weekday-pill');
  if (pill) pill.classList.toggle('is-checked', Boolean(event.target.checked));
});
function syncAdminDigestUi() {
  const on = Boolean(field('dailyDigestEnabled')?.checked);
  const timeInput = field('dailyDigestTime');
  if (timeInput) {
    timeInput.hidden = !on;
    if (on && !timeInput.value) timeInput.value = '19:00';
  }
}
field('dailyDigestEnabled')?.addEventListener('change', syncAdminDigestUi);
const datePicker = dateRangePicker({
  container: document.getElementById('trip-dates-wrap'),
  startInput: field('startDate'),
  endInput: field('endDate'),
  startTrigger: document.getElementById('start-date-trigger'),
  endTrigger: document.getElementById('end-date-trigger'),
  getLabels: () => ({
    start: startDateLabel?.textContent || 'Partida a partir de',
    end: endDateLabel?.textContent || 'Partida até',
    isRoundTrip: field('tripType')?.value === 'round_trip'
  }),
  onChange: ({ startDate, endDate }) => {
    if (routesDraft[activeRouteIndex]) {
      routesDraft[activeRouteIndex].startDate = startDate;
      routesDraft[activeRouteIndex].endDate = endDate;
      updateCostEstimate();
    }
  }
});
function syncQuietHours() {
  const enabled = Boolean(field('quietHoursEnabled')?.checked);
  if (quietHoursFields) quietHoursFields.hidden = !enabled;
  if (field('quietHoursStart')) field('quietHoursStart').disabled = !enabled;
  if (field('quietHoursEnd')) field('quietHoursEnd').disabled = !enabled;
  if (enabled && field('quietHoursStart') && !field('quietHoursStart').value && field('quietHoursEnd') && !field('quietHoursEnd').value) {
    field('quietHoursStart').value = '23:00';
    field('quietHoursEnd').value = '07:00';
  }
}
field('quietHoursEnabled')?.addEventListener('change', syncQuietHours);
function syncTripType() {
  const isRoundTrip = field('tripType').value === 'round_trip';
  if (startDateLabel) startDateLabel.textContent = isRoundTrip ? 'Data de ida' : 'Partida a partir de';
  if (endDateLabel) endDateLabel.textContent = isRoundTrip ? 'Data de volta' : 'Partida até';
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
function disableAll() {
  controlsLocked = true;
  for (const button of [saveButton, searchButton, startMonitorButton, stopMonitorButton, resetUsageButton, clearHistoryButton, testTelegramButton, pruneExpiredButton, restoreBackupButton, addRouteButton, removeRouteButton]) if (button) button.disabled = true;
}
function routePairs(r) {
  return (r.origins?.length || (r.origin ? 1 : 0)) * (r.destinations?.length ?? 0);
}
function isRouteSingleDay(r) {
  return Boolean((r.tripType === 'round_trip' && !r.roundTripDays) || (r.startDate && r.startDate === r.endDate));
}
function estimateRouteCost(route, activeRoutes, details) {
  const todayStr = new Date().toLocaleDateString('sv-SE');
  const pairs = routePairs(route);
  if (route.enabled === false || pairs === 0 || (route.endDate && route.endDate < todayStr)) return 0;
  const singleDay = isRouteSingleDay(route);
  const activeCount = Math.max(1, activeRoutes.length);
  const confirmShare = singleDay ? pairs : Math.max(1, Math.ceil(details / activeCount));
  const baseCalls = singleDay ? pairs : (pairs + confirmShare);
  const returnLookups = route.tripType === 'round_trip' ? Math.min(2, confirmShare) : 0;
  return baseCalls + returnLookups;
}
function updateCostEstimate() {
  const todayStr = new Date().toLocaleDateString('sv-SE');
  const active = routesDraft.filter(r => r.enabled !== false && (!r.endDate || r.endDate >= todayStr));
  const pairs = active.reduce((sum, r) => sum + routePairs(r), 0);
  if (pairs === 0) {
    document.getElementById('search-cost').textContent = 'Selecione origem e destino para estimar as consultas por ciclo.';
    return;
  }
  const details = Number(field('maxDetailsPerCycle')?.value) || lastConfig?.maxDetailsPerCycle || 3;
  const allSingleDay = active.length > 0 && active.every(isRouteSingleDay);
  const hasRoundTrip = active.some(r => r.tripType === 'round_trip');
  const returnExtra = hasRoundTrip ? ' (+ até 2 voltas)' : '';
  if (allSingleDay && pairs <= details) {
    document.getElementById('search-cost').textContent = `Até ${pairs} ${pairs === 1 ? 'tentativa' : 'tentativas'} por ciclo${returnExtra} (busca direta de data única, sem consulta de calendário). Pode enviar alertas pelo Telegram. A cota real deve ser conferida no provedor.`;
  } else {
    document.getElementById('search-cost').textContent = `Até ${pairs + details} tentativas por ciclo${returnExtra} (${pairs} calendários de origens × destinos ativos + até ${details} confirmações). Pode enviar alertas pelo Telegram. A cota real deve ser conferida no provedor.`;
  }
}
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
  return `Viagem ${index + 1}`;
}
function isAutoGeneratedName(name, route, index) {
  if (!name) return true;
  const clean = name.trim();
  return !clean || clean === 'Nova rota' || /^Nova rota \d+$/.test(clean) || /^Viagem \d+$/.test(clean) || clean === autoTripTitle(route, index) || /^[A-Z]{3}(?:,\s*[A-Z]{3})*\s*[→⇄]\s*[A-Z]{3}(?:,\s*[A-Z]{3})*$/.test(clean);
}
function renderRouteTabs() {
  const multiple = routesDraft.length > 1;
  if (routesBar) routesBar.hidden = !multiple;
  if (routeMeta) routeMeta.hidden = !multiple;
  if (!routeTabs) return;
  routeTabs.replaceChildren();
  const todayStr = new Date().toLocaleDateString('sv-SE');
  const activeRoutes = routesDraft.filter(r => r.enabled !== false && routePairs(r) > 0 && (!r.endDate || r.endDate >= todayStr));
  const details = Number(field('maxDetailsPerCycle')?.value) || lastConfig?.maxDetailsPerCycle || 3;
  routesDraft.forEach((route, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'route-tab' + (route.enabled === false ? ' paused' : '');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(index === activeRouteIndex));
    const displayName = route.customName?.trim() || autoTripTitle(route, index);
    const title = document.createElement('strong');
    title.textContent = (route.enabled === false ? '○ ' : '● ') + displayName;
    const meta = document.createElement('small');
    const origs = (route.originSelection?.length ? route.originSelection : (route.origins?.length ? route.origins : (route.origin ? [route.origin] : []))).join(', ') || 'Sem origem';
    const dests = (route.destinationSelection?.length ? route.destinationSelection : (route.destinations ?? [])).join(', ') || 'Sem destinos';
    const arrow = route.tripType === 'round_trip' ? '⇄' : '→';
    const est = estimateRouteCost(route, activeRoutes, details);
    const costLabel = est > 0 ? ` · ~${est} req/ciclo` : '';
    const suffix = route.enabled === false ? ' · Pausada' : costLabel;
    meta.textContent = `${origs} ${arrow} ${dests} · ${route.adults ?? 1} ad.${suffix}`;
    btn.append(title, meta);
    btn.addEventListener('click', () => switchRoute(index));
    routeTabs.append(btn);
  });
  if (addRouteButton) addRouteButton.disabled = demoDisabled || controlsLocked || routesDraft.length >= 10;
  if (removeRouteButton) removeRouteButton.disabled = demoDisabled || controlsLocked || routesDraft.length <= 1;
  renderAdminUsersOverview();
  updateCostEstimate();
}
function renderAdminUsersOverview() {
  if (!adminUsersList) return;
  adminUsersList.replaceChildren();
  const todayStr = new Date().toLocaleDateString('sv-SE');
  const activeRoutes = routesDraft.filter(r => r.enabled !== false && routePairs(r) > 0 && (!r.endDate || r.endDate >= todayStr));
  const details = Number(field('maxDetailsPerCycle')?.value) || lastConfig?.maxDetailsPerCycle || 3;
  routesDraft.forEach((r, index) => {
    const row = document.createElement('div');
    row.className = 'admin-user-row';
    const left = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = r.customName?.trim() || autoTripTitle(r, index);
    const owner = document.createElement('span');
    owner.className = 'admin-user-meta';
    const who = r.telegramChatId ? `Usuário …${String(r.telegramChatId).slice(-4)}` : 'Admin (padrão)';
    const pairs = routePairs(r);
    const est = estimateRouteCost(r, activeRoutes, details);
    const costPart = est > 0 ? ` · ~${est} req/ciclo` : ' · 0 req/ciclo';
    owner.textContent = `${who} · ${pairs} ${pairs === 1 ? 'par' : 'pares'}${costPart}${r.endDate ? ' · até ' + r.endDate.split('-').reverse().join('/') : ''}`;
    left.append(title, owner);
    const chip = document.createElement('span');
    const isExpired = Boolean(r.endDate && r.endDate < todayStr);
    chip.className = 'status-chip ' + (isExpired ? 'expired' : (r.enabled === false ? 'paused' : 'active'));
    chip.textContent = isExpired ? 'Expirada' : (r.enabled === false ? 'Pausada' : 'Ativa');
    row.append(left, chip);
    adminUsersList.append(row);
  });
}
async function loadRouteIntoForm(route) {
  (await pickerReady).fill(route);
  if (route.maxStops !== undefined && route.maxStops !== null) {
    const select = field('maxStops');
    if (![...select.options].some(o => o.value === String(route.maxStops))) select.append(new Option(`Até ${route.maxStops} escalas`, String(route.maxStops)));
  }
  field('routeName').value = route.customName ?? '';
  field('routeEnabled').checked = route.enabled !== false;
  for (const name of routeFields) if (field(name)) field(name).value = route[name] ?? '';
  fillAdminWeekdays(route.departureWeekdays ?? []);
  if (field('dailyDigestEnabled')) field('dailyDigestEnabled').checked = Boolean(route.dailyDigestEnabled);
  if (field('dailyDigestTime')) field('dailyDigestTime').value = route.dailyDigestTime || '19:00';
  syncAdminDigestUi();
  field('tripType').value = route.tripType ?? 'one_way';
  syncTripType();
  field('adults').value = route.adults ?? 1;
  datePicker.sync();
  renderRouteTabs();
}
async function captureActiveRoute(strict = true) {
  const current = routesDraft[activeRouteIndex];
  if (!current) return;
  let airportValues = {
    origin: current.origin ?? '',
    origins: current.origins ?? (current.origin ? [current.origin] : []),
    ...(current.originSelection ? { originSelection: current.originSelection } : {}),
    destinations: current.destinations ?? [],
    ...(current.destinationSelection ? { destinationSelection: current.destinationSelection } : {})
  };
  try {
    const picker = await pickerReady;
    airportValues = strict ? picker.values() : picker.draftValues();
  } catch (error) {
    if (strict) throw error;
  }
  const tripType = field('tripType').value;
  const customName = field('routeName').value.trim();
  const next = {
    ...current,
    ...airportValues,
    customName,
    enabled: field('routeEnabled').checked,
    tripType,
    roundTripDays: null,
    startDate: field('startDate').value,
    endDate: field('endDate').value,
    adults: Number(field('adults').value) || 1,
    maxPrice: field('maxPrice').value === '' ? null : Number(field('maxPrice').value),
    maxStops: field('maxStops').value === '' ? null : Number(field('maxStops').value),
    maxDurationHours: field('maxDurationHours')?.value === '' || !field('maxDurationHours') ? null : Number(field('maxDurationHours').value),
    departureWeekdays: readAdminWeekdays(),
    dailyDigestEnabled: Boolean(field('dailyDigestEnabled')?.checked),
    dailyDigestTime: field('dailyDigestTime')?.value || '19:00',
    departureTimeStart: field('departureTimeStart').value || null,
    departureTimeEnd: field('departureTimeEnd').value || null,
    airlines: Array.isArray(current.airlines) ? [...current.airlines] : [],
    telegramChatId: field('telegramChatId')?.value?.trim() || null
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
function nextRouteId() {
  const used = new Set(routesDraft.map(r => String(r.id ?? '').toLowerCase()));
  for (let n = 1; n <= 99; n++) {
    const candidate = `rota-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `rota-${Date.now()}`;
}
function syncControls(result) {
  const jobRunning = result.job?.state === 'running';
  const monitor = result.monitor ?? {};
  const monitorManaged = Boolean(monitor.managed);
  const monitorActive = Boolean(monitor.active);
  controlsLocked = jobRunning || monitorActive;
  saveButton.disabled = controlsLocked;
  searchButton.disabled = controlsLocked;
  if (resetUsageButton) resetUsageButton.disabled = controlsLocked;
  if (clearHistoryButton) clearHistoryButton.disabled = controlsLocked;
  if (pruneExpiredButton) pruneExpiredButton.disabled = controlsLocked;
  if (restoreBackupButton) restoreBackupButton.disabled = controlsLocked;
  if (testTelegramButton) testTelegramButton.disabled = demoDisabled || jobRunning;
  if (addRouteButton) addRouteButton.disabled = controlsLocked || routesDraft.length >= 10;
  if (removeRouteButton) removeRouteButton.disabled = controlsLocked || routesDraft.length <= 1;
  if (startMonitorButton && stopMonitorButton) {
    startMonitorButton.hidden = monitorManaged;
    stopMonitorButton.hidden = !monitorManaged;
    startMonitorButton.disabled = controlsLocked;
    stopMonitorButton.disabled = !monitorManaged || monitor.state === 'stopping';
  }
  const prevMonitorState = lastMonitorState;
  if (prevMonitorState && prevMonitorState !== monitor.state) document.getElementById('refresh').click();
  lastMonitorState = monitor.state;
  const monitorStateChanged = prevMonitorState !== monitor.state;
  if (monitorManaged) {
    if (monitorStateChanged || !polling) {
      controlNotice.textContent = monitor.state === 'stopping' ? 'Encerrando monitor contínuo…' : 'Monitor contínuo em execução pelo painel. Pare o monitor antes de editar a configuração.';
    }
    watch();
  } else if (monitor.external) {
    if (monitorStateChanged || !polling) {
      controlNotice.textContent = `Monitor ativo fora do painel (PID ${monitor.pid}). Encerre-o no terminal com Ctrl+C para editar ou iniciar pelo painel.`;
    }
    watch();
  } else if (!jobRunning && polling && !observedRunningJob) {
    clearInterval(polling); polling = null;
  }
}
function showJob(job) {
  if (!job) return;
  if (job.state === 'running') controlNotice.textContent = 'Busca em andamento. Pode levar alguns minutos; não feche o terminal do painel.';
  else {
    controlNotice.textContent = job.state === 'success' ? 'Busca concluída. O histórico foi atualizado; alertas elegíveis foram processados pelo bot.' : 'A busca terminou com falha. Confira o resultado do ciclo no painel e as credenciais com npm run doctor.';
    document.getElementById('refresh').click();
    clearInterval(polling); polling = null;
  }
}
async function getControl(fill = false) {
  const response = await fetch('/api/control', { cache: 'no-store' });
  if (!response.ok) throw Error('Não foi possível carregar a configuração.');
  const result = await response.json();
  if (result.disabled) {
    demoDisabled = true;
    disableAll();
    if (result.readOnly) {
      const configWorkspace = document.getElementById('config-workspace');
      if (configWorkspace) configWorkspace.hidden = true;
      const headerTag = document.getElementById('header-tag');
      if (headerTag) headerTag.textContent = 'PAINEL PÚBLICO';
      if (startMonitorButton) startMonitorButton.hidden = true;
      if (stopMonitorButton) stopMonitorButton.hidden = true;
    } else {
      controlNotice.textContent = 'Modo demonstração: edição, controle do monitor e buscas reais desativados.';
      if (stopMonitorButton) stopMonitorButton.hidden = true;
    }
    return;
  }
  localToken = result.token; lastConfig = result.config;
  if (result.adminMode) {
    const tag = document.getElementById('header-tag');
    if (tag) tag.textContent = 'PAINEL ADMIN';
    const userLink = document.getElementById('switch-user-link');
    if (userLink) userLink.hidden = false;
    const logoutBtn = document.getElementById('admin-logout');
    if (logoutBtn) logoutBtn.hidden = false;
  }
  if (fill) {
    routesDraft = (result.routes ?? []).map((r, index) => {
      const normalized = {
        ...r,
        origins: [...(r.origins ?? (r.origin ? [r.origin] : []))],
        ...(r.originSelection ? { originSelection: [...r.originSelection] } : {}),
        destinations: [...(r.destinations ?? [])],
        ...(r.destinationSelection ? { destinationSelection: [...r.destinationSelection] } : {}),
        airlines: [...(r.airlines ?? [])]
      };
      normalized.customName = isAutoGeneratedName(normalized.name, normalized, index) ? '' : normalized.name.trim();
      return normalized;
    });
    if (linkedTelegram?.chatId && !appliedLinkedOnce) {
      appliedLinkedOnce = true;
      const existingIndex = routesDraft.findIndex(r => r.telegramChatId === linkedTelegram.chatId);
      if (existingIndex >= 0) {
        activeRouteIndex = existingIndex;
      } else {
        const onlyEmpty = routesDraft.length === 1 && !(routesDraft[0].origins?.length || routesDraft[0].origin) && !(routesDraft[0].destinations?.length);
        if (onlyEmpty) {
          routesDraft[0].telegramChatId = linkedTelegram.chatId;
          if (linkedTelegram.name) routesDraft[0].customName = `Viagem de ${linkedTelegram.name.split(' ')[0]}`;
          activeRouteIndex = 0;
        } else if (routesDraft.length < 10) {
          const id = nextRouteId();
          const firstName = linkedTelegram.name ? linkedTelegram.name.split(' ')[0] : '';
          routesDraft.push({
            id,
            name: firstName ? `Viagem de ${firstName}` : '',
            customName: firstName ? `Viagem de ${firstName}` : '',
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
            departureTimeStart: null,
            departureTimeEnd: null,
            airlines: Array.isArray(current.airlines) ? [...current.airlines] : [],
            telegramChatId: linkedTelegram.chatId
          });
          activeRouteIndex = routesDraft.length - 1;
        }
      }
    }
    if (activeRouteIndex >= routesDraft.length) activeRouteIndex = 0;
    for (const name of globalFields) field(name).value = lastConfig[name] ?? '';
    if (field('maxAlertsPerCycle') && !field('maxAlertsPerCycle').value) field('maxAlertsPerCycle').value = '5';
    if (field('quietHoursEnabled')) {
      field('quietHoursEnabled').checked = lastConfig.quietHoursEnabled !== undefined
        ? Boolean(lastConfig.quietHoursEnabled)
        : Boolean(lastConfig.quietHoursStart && lastConfig.quietHoursEnd);
    }
    syncQuietHours();
    await loadRouteIntoForm(routesDraft[activeRouteIndex]);
    const hasConfigured = routesDraft.some(r => (r.origins?.length || r.origin) && r.destinations?.length);
    controlNotice.textContent = linkedTelegram?.chatId
      ? `Telegram de ${linkedTelegram.name || linkedTelegram.chatId} vinculado! Escolha origem, destino e datas e clique em Salvar configuração.`
      : hasConfigured
        ? 'Configuração carregada. Edite os campos e salve antes de buscar ou iniciar o monitor.'
        : 'Nenhuma viagem configurada ainda. Escolha origem, destinos e datas e clique em Salvar configuração.';
  } else {
    updateCostEstimate();
  }
  syncControls(result);
  if (result.job?.state === 'running') { observedRunningJob = true; showJob(result.job); watch(); }
  else if (observedRunningJob && !result.monitor?.active) { observedRunningJob = false; showJob(result.job); }
}
function watch() {
  if (!polling) polling = setInterval(() => getControl().catch(() => { controlNotice.textContent = 'Conexão com o painel interrompida. Recarregue a página para conferir o estado antes de tentar outra ação.'; clearInterval(polling); polling = null; }), 2000);
}
async function mutate(path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Token': localToken }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok) throw Error(result.error ?? `Falha na operação (HTTP ${response.status}).`);
  return result;
}
addRouteButton?.addEventListener('click', async () => {
  if (routesDraft.length >= 10) return;
  await captureActiveRoute(false);
  const id = nextRouteId();
  const route = {
    id,
    name: '',
    customName: '',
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
    airlines: Array.isArray(current.airlines) ? [...current.airlines] : [],
    telegramChatId: linkedTelegram?.chatId ?? null
  };
  routesDraft.push(route);
  activeRouteIndex = routesDraft.length - 1;
  await loadRouteIntoForm(route);
  document.getElementById('origin-search')?.focus();
  controlNotice.textContent = 'Nova viagem adicionada. Escolha origem, destino e datas e clique em Salvar configuração.';
});
removeRouteButton?.addEventListener('click', async () => {
  if (routesDraft.length <= 1) return;
  const target = routesDraft[activeRouteIndex];
  const label = target.customName || autoTripTitle(target, activeRouteIndex);
  if (!confirm(`Remover a viagem "${label}"? A alteração só será gravada ao clicar em Salvar configuração.`)) return;
  routesDraft.splice(activeRouteIndex, 1);
  if (activeRouteIndex >= routesDraft.length) activeRouteIndex = routesDraft.length - 1;
  await loadRouteIntoForm(routesDraft[activeRouteIndex]);
  controlNotice.textContent = 'Viagem removida do rascunho. Clique em Salvar configuração para confirmar.';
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
field('maxDetailsPerCycle')?.addEventListener('input', updateCostEstimate);
controlForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!field('startDate').value) {
    datePicker.open('start');
    controlNotice.textContent = `Escolha ${(startDateLabel?.textContent || 'a data inicial').toLowerCase()} antes de salvar.`;
    return;
  }
  if (!field('endDate').value) {
    datePicker.open('end');
    controlNotice.textContent = `Escolha ${(endDateLabel?.textContent || 'a data final').toLowerCase()} antes de salvar.`;
    return;
  }
  datePicker.close();
  disableAll();
  try {
    await captureActiveRoute(true);
    const routes = routesDraft.map((r, index) => {
      const { customName, ...clean } = r;
      return { ...clean, name: customName?.trim() || autoTripTitle(r, index) };
    });
    const config = {
      timezone: lastConfig.timezone,
      intervalMinutes: Number(field('intervalMinutes').value),
      maxDetailsPerCycle: Number(field('maxDetailsPerCycle').value),
      requestBudget: Number(field('requestBudget').value),
      maxAlertsPerCycle: Number(field('maxAlertsPerCycle')?.value) || 5,
      minPriceDrop: field('minPriceDrop')?.value === '' ? null : Number(field('minPriceDrop').value),
      quietHoursEnabled: Boolean(field('quietHoursEnabled')?.checked),
      quietHoursStart: field('quietHoursStart')?.value || null,
      quietHoursEnd: field('quietHoursEnd')?.value || null,
      routes
    };
    await mutate('/api/config', config);
    await getControl(true); document.getElementById('refresh').click();
    controlNotice.textContent = routes.length > 1
      ? 'Configuração salva. A busca manual e o monitor acompanharão todas as viagens ativas.'
      : 'Configuração salva. A busca manual e o monitor usarão estes valores.';
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
searchButton.addEventListener('click', async () => {
  if (!confirm('Executar um ciclo com a configuração SALVA? Isso usa a cota da API e pode enviar alertas no Telegram.')) return;
  disableAll();
  try { await mutate('/api/search', {}); observedRunningJob = true; controlNotice.textContent = 'Busca iniciada. Aguardando o resultado…'; watch(); }
  catch (error) { controlNotice.textContent = error.message; await getControl().catch(() => {}); }
});
startMonitorButton?.addEventListener('click', async () => {
  if (!confirm('Iniciar o monitor contínuo com a configuração SALVA? Ele executará ciclos periódicos, consumirá cota da API e poderá enviar alertas no Telegram.')) return;
  disableAll();
  try {
    await mutate('/api/monitor/start', {});
    controlNotice.textContent = 'Monitor contínuo iniciado pelo painel. Mantenha o terminal do painel aberto.';
    await getControl();
    document.getElementById('refresh').click();
    watch();
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
stopMonitorButton?.addEventListener('click', async () => {
  disableAll();
  controlNotice.textContent = 'Solicitando parada limpa do monitor…';
  try {
    await mutate('/api/monitor/stop', {});
    if (polling) { clearInterval(polling); polling = null; }
    await getControl();
    document.getElementById('refresh').click();
    controlNotice.textContent = 'Monitor contínuo encerrado.';
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
testTelegramButton?.addEventListener('click', async () => {
  disableAll();
  const chatId = field('telegramChatId')?.value?.trim() || null;
  controlNotice.textContent = chatId ? `Enviando mensagem de teste para o Chat ID ${chatId}…` : 'Enviando mensagem de teste para o Telegram…';
  try {
    await mutate('/api/telegram/test', chatId ? { chatId } : {});
    await getControl();
    controlNotice.textContent = chatId
      ? `Mensagem de teste aceita pelo Telegram (Chat ID ${chatId}). Confira a conversa com o bot (0 consultas de voos usadas).`
      : 'Mensagem de teste aceita pelo Telegram. Confira a conversa com o seu bot (0 consultas de voos usadas).';
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
clearHistoryButton?.addEventListener('click', async () => {
  if (!confirm('Limpar o histórico de cotações exibido no painel? Suas configurações e o contador local de consultas serão mantidos.')) return;
  disableAll();
  try {
    await mutate('/api/history/clear', {});
    await getControl();
    document.getElementById('refresh').click();
    controlNotice.textContent = 'Histórico de cotações limpo. Suas configurações e o contador local foram mantidos.';
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
pruneExpiredButton?.addEventListener('click', async () => {
  if (!confirm('Remover todas as viagens cuja data final já passou?')) return;
  disableAll();
  try {
    const res = await mutate('/api/admin/prune-expired', {});
    await getControl(true);
    document.getElementById('refresh').click();
    controlNotice.textContent = res.removed > 0
      ? `✓ ${res.removed} ${res.removed === 1 ? 'viagem expirada removida' : 'viagens expiradas removidas'}.`
      : 'Nenhuma viagem expirada encontrada.';
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
downloadBackupButton?.addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = '/api/admin/backup';
  const localDay = (() => { try { return new Date().toLocaleDateString('sv-SE'); } catch { return new Date().toISOString().slice(0, 10); } })();
  a.download = `radar-backup-${localDay}.json`;
  a.click();
});
restoreBackupButton?.addEventListener('click', () => restoreBackupFile?.click());
restoreBackupFile?.addEventListener('change', async () => {
  const file = restoreBackupFile.files?.[0];
  restoreBackupFile.value = '';
  if (!file) return;
  if (!confirm(`Restaurar o backup "${file.name}"? Isso substituirá as viagens e o histórico atuais.`)) return;
  disableAll();
  try {
    const parsed = JSON.parse(await file.text());
    const res = await mutate('/api/admin/restore', parsed);
    await getControl(true);
    document.getElementById('refresh').click();
    controlNotice.textContent = `✓ Backup restaurado com sucesso (${res.routes} viagens e ${res.restoredHistory} cotações).`;
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
resetUsageButton?.addEventListener('click', async () => {
  if (!confirm('Zerar o contador local de tentativas para 0? Isso NÃO altera sua cota real na SerpApi; use apenas ao iniciar um novo ciclo de cobrança ou após conferir seu saldo no provedor.')) return;
  disableAll();
  try {
    await mutate('/api/usage/reset', {});
    await getControl();
    document.getElementById('refresh').click();
    controlNotice.textContent = 'Contador local zerado (0 tentativas registradas).';
  } catch (error) {
    await getControl().catch(() => {});
    controlNotice.textContent = error.message;
  }
});
document.getElementById('admin-logout')?.addEventListener('click', async () => {
  try { await fetch('/admin/logout', { method: 'POST', headers: { Accept: 'application/json' } }); } catch {}
  location.href = '/admin';
});
resolveLinkedTelegram().then(() => getControl(true)).catch(error => { controlNotice.textContent=error.message; disableAll(); });
