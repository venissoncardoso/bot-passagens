import { airportPicker } from './airport-search.js';
const controlForm = document.getElementById('search-config');
const controlNotice = document.getElementById('control-notice');
const saveButton = document.getElementById('save-config');
const searchButton = document.getElementById('run-search');
let localToken, lastConfig, polling;
const pickerReady = fetch('/airports.json').then(response => {if(!response.ok)throw Error('Não foi possível carregar os aeroportos. Recarregue o painel.');return response.json();}).then(catalog=>airportPicker(catalog,controlForm));
pickerReady.catch(() => { controlNotice.textContent='Falha ao carregar o catálogo de aeroportos. Recarregue a página.'; saveButton.disabled=true; searchButton.disabled=true; });
const fields = ['startDate','endDate','maxPrice','intervalMinutes','maxDetailsPerCycle','requestBudget'];
const field = name => controlForm.elements.namedItem(name);
function showJob(job) {
  if (!job) return;
  if (job.state === 'running') controlNotice.textContent = 'Busca em andamento. Pode levar alguns minutos; não feche o terminal do painel.';
  else {
    controlNotice.textContent = job.state === 'success' ? 'Busca concluída. O histórico foi atualizado; alertas elegíveis foram processados pelo bot.' : 'A busca terminou com falha. Confira o resultado do ciclo no painel e as credenciais com npm run doctor.';
    document.getElementById('refresh').click();
    clearInterval(polling); polling = null; searchButton.disabled = false; saveButton.disabled = false;
  }
}
async function getControl(fill = false) {
  const response = await fetch('/api/control', { cache: 'no-store' });
  if (!response.ok) throw Error('Não foi possível carregar a configuração.');
  const result = await response.json();
  if (result.disabled) { controlNotice.textContent = 'Modo demonstração: edição e busca real desativadas.'; saveButton.disabled = true; searchButton.disabled = true; return; }
  localToken = result.token; lastConfig = result.config;
  document.getElementById('search-cost').textContent = `Até ${result.maxCalls} tentativas por ciclo (calendários + confirmações). Pode enviar alertas pelo Telegram. A cota real deve ser conferida no provedor.`;
  if (fill) {
    (await pickerReady).fill(lastConfig);
    for (const name of fields) field(name).value = lastConfig[name] ?? '';
    controlNotice.textContent = 'Configuração carregada. Edite os campos e salve antes de buscar.';
  }
  if (result.job?.state === 'running') { searchButton.disabled = true; saveButton.disabled = true; showJob(result.job); watch(); }
  else if (polling) showJob(result.job);
}
function watch() {
  if (!polling) polling = setInterval(() => getControl().catch(() => { controlNotice.textContent = 'Conexão com o painel interrompida. Recarregue a página para conferir a busca antes de tentar outra.'; clearInterval(polling); polling = null; }), 2000);
}
async function mutate(path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Token': localToken }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const result = await response.json(); if (!response.ok) throw Error(result.error ?? 'Falha na operação.'); return result;
}
controlForm.addEventListener('submit', async event => {
  event.preventDefault(); saveButton.disabled = true; searchButton.disabled = true;
  try {
    const config = { ...lastConfig, ...(await pickerReady).values(), startDate: field('startDate').value, endDate: field('endDate').value, maxPrice: field('maxPrice').value === '' ? null : Number(field('maxPrice').value) };
    for (const name of ['intervalMinutes','maxDetailsPerCycle','requestBudget']) config[name] = Number(field(name).value);
    await mutate('/api/config', config);
    await getControl(true); document.getElementById('refresh').click();
    controlNotice.textContent = 'Configuração salva. A busca manual usará estes valores; reinicie o monitor contínuo para usar a nova configuração.';
  } catch (error) { controlNotice.textContent = error.message; }
  finally { saveButton.disabled = false; searchButton.disabled = false; }
});
searchButton.addEventListener('click', async () => {
  if (!confirm('Executar um ciclo com a configuração SALVA? Isso usa a cota da API e pode enviar alertas no Telegram.')) return;
  searchButton.disabled = true; saveButton.disabled = true;
  try { await mutate('/api/search', {}); controlNotice.textContent = 'Busca iniciada. Aguardando o resultado…'; watch(); }
  catch (error) { controlNotice.textContent = error.message; searchButton.disabled = false; saveButton.disabled = false; }
});
getControl(true).catch(error => { controlNotice.textContent=error.message; searchButton.disabled=true; saveButton.disabled=true; });
