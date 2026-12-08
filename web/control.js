import { airportPicker } from './airport-search.js';
const controlForm = document.getElementById('search-config');
const controlNotice = document.getElementById('control-notice');
const saveButton = document.getElementById('save-config');
const searchButton = document.getElementById('run-search');
const startMonitorButton = document.getElementById('start-monitor');
const stopMonitorButton = document.getElementById('stop-monitor');
const resetUsageButton = document.getElementById('reset-usage');
let localToken, lastConfig, polling, lastMonitorState;
const pickerReady = fetch('/airports.json').then(response => {if(!response.ok)throw Error('Não foi possível carregar os aeroportos. Recarregue o painel.');return response.json();}).then(catalog=>airportPicker(catalog,controlForm));
pickerReady.catch(() => { controlNotice.textContent='Falha ao carregar o catálogo de aeroportos. Recarregue a página.'; disableAll(); });
const fields = ['tripType','roundTripDays','startDate','endDate','adults','maxPrice','maxStops','departureTimeStart','departureTimeEnd','intervalMinutes','maxDetailsPerCycle','requestBudget'];
const field = name => controlForm.elements.namedItem(name);
const roundTripWrap = document.getElementById('round-trip-days-wrap');
function syncTripType() {
  const isRoundTrip = field('tripType').value === 'round_trip';
  const daysInput = field('roundTripDays');
  if (roundTripWrap) roundTripWrap.hidden = !isRoundTrip;
  daysInput.disabled = !isRoundTrip;
  daysInput.required = isRoundTrip;
  if (isRoundTrip && !daysInput.value) daysInput.value = '7';
}
field('tripType')?.addEventListener('change', syncTripType);
function disableAll() {
  for (const button of [saveButton, searchButton, startMonitorButton, stopMonitorButton, resetUsageButton]) if (button) button.disabled = true;
}
function syncControls(result) {
  const jobRunning = result.job?.state === 'running';
  const monitor = result.monitor ?? {};
  const monitorManaged = Boolean(monitor.managed);
  const monitorActive = Boolean(monitor.active);
  const locked = jobRunning || monitorActive;
  saveButton.disabled = locked;
  searchButton.disabled = locked;
  if (resetUsageButton) resetUsageButton.disabled = locked;
  if (startMonitorButton && stopMonitorButton) {
    startMonitorButton.hidden = monitorManaged;
    stopMonitorButton.hidden = !monitorManaged;
    startMonitorButton.disabled = locked;
    stopMonitorButton.disabled = !monitorManaged || monitor.state === 'stopping';
  }
  if (lastMonitorState && lastMonitorState !== monitor.state) document.getElementById('refresh').click();
  lastMonitorState = monitor.state;
  if (monitorManaged) {
    controlNotice.textContent = monitor.state === 'stopping' ? 'Encerrando monitor contínuo…' : 'Monitor contínuo em execução pelo painel. Pare o monitor antes de editar a configuração.';
    watch();
  } else if (monitor.external) {
    controlNotice.textContent = `Monitor ativo fora do painel (PID ${monitor.pid}). Encerre-o no terminal com Ctrl+C para editar ou iniciar pelo painel.`;
    watch();
  } else if (!jobRunning && polling && !result.job) {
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
    controlNotice.textContent = 'Modo demonstração: edição, controle do monitor e buscas reais desativados.';
    disableAll();
    if (stopMonitorButton) stopMonitorButton.hidden = true;
    return;
  }
  localToken = result.token; lastConfig = result.config;
  document.getElementById('search-cost').textContent = `Até ${result.maxCalls} tentativas por ciclo (calendários + confirmações). Pode enviar alertas pelo Telegram. A cota real deve ser conferida no provedor.`;
  if (fill) {
    (await pickerReady).fill(lastConfig);
    if (lastConfig.maxStops !== undefined && lastConfig.maxStops !== null) {
      const select = field('maxStops');
      if (![...select.options].some(o => o.value === String(lastConfig.maxStops))) select.append(new Option(`Até ${lastConfig.maxStops} escalas`, String(lastConfig.maxStops)));
    }
    for (const name of fields) field(name).value = lastConfig[name] ?? '';
    field('tripType').value = lastConfig.tripType ?? 'one_way';
    field('roundTripDays').value = lastConfig.roundTripDays ?? '';
    syncTripType();
    field('adults').value = lastConfig.adults ?? 1;
    field('airlines').value = Array.isArray(lastConfig.airlines) ? lastConfig.airlines.join(', ') : '';
    controlNotice.textContent = 'Configuração carregada. Edite os campos e salve antes de buscar ou iniciar o monitor.';
  }
  syncControls(result);
  if (result.job?.state === 'running') { showJob(result.job); watch(); }
  else if (polling && !result.monitor?.active) showJob(result.job);
}
function watch() {
  if (!polling) polling = setInterval(() => getControl().catch(() => { controlNotice.textContent = 'Conexão com o painel interrompida. Recarregue a página para conferir o estado antes de tentar outra ação.'; clearInterval(polling); polling = null; }), 2000);
}
async function mutate(path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Token': localToken }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const result = await response.json(); if (!response.ok) throw Error(result.error ?? 'Falha na operação.'); return result;
}
controlForm.addEventListener('submit', async event => {
  event.preventDefault(); disableAll();
  try {
    const tripType = field('tripType').value;
    const config = {
      ...lastConfig, ...(await pickerReady).values(),
      tripType,
      roundTripDays: tripType === 'round_trip' ? Number(field('roundTripDays').value) : null,
      startDate: field('startDate').value, endDate: field('endDate').value,
      adults: Number(field('adults').value),
      maxPrice: field('maxPrice').value === '' ? null : Number(field('maxPrice').value),
      maxStops: field('maxStops').value === '' ? null : Number(field('maxStops').value),
      departureTimeStart: field('departureTimeStart').value || null,
      departureTimeEnd: field('departureTimeEnd').value || null,
      airlines: field('airlines').value.split(/[,;]/).map(s => s.trim()).filter(Boolean)
    };
    for (const name of ['intervalMinutes','maxDetailsPerCycle','requestBudget']) config[name] = Number(field(name).value);
    await mutate('/api/config', config);
    await getControl(true); document.getElementById('refresh').click();
    controlNotice.textContent = 'Configuração salva. A busca manual e o monitor usarão estes valores.';
  } catch (error) { controlNotice.textContent = error.message; await getControl().catch(() => {}); }
});
searchButton.addEventListener('click', async () => {
  if (!confirm('Executar um ciclo com a configuração SALVA? Isso usa a cota da API e pode enviar alertas no Telegram.')) return;
  disableAll();
  try { await mutate('/api/search', {}); controlNotice.textContent = 'Busca iniciada. Aguardando o resultado…'; watch(); }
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
  } catch (error) { controlNotice.textContent = error.message; await getControl().catch(() => {}); }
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
  } catch (error) { controlNotice.textContent = error.message; await getControl().catch(() => {}); }
});
resetUsageButton?.addEventListener('click', async () => {
  if (!confirm('Zerar o contador local de tentativas para 0? Isso NÃO altera sua cota real na SerpApi; use apenas ao iniciar um novo ciclo de cobrança ou após conferir seu saldo no provedor.')) return;
  disableAll();
  try {
    await mutate('/api/usage/reset', {});
    await getControl();
    document.getElementById('refresh').click();
    controlNotice.textContent = 'Contador local zerado (0 tentativas registradas).';
  } catch (error) { controlNotice.textContent = error.message; await getControl().catch(() => {}); }
});
getControl(true).catch(error => { controlNotice.textContent=error.message; disableAll(); });
