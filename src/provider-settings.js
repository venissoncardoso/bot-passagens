export function providerSettings(config = {}) {
  const id = config.flightProvider ?? 'serpapi';
  if (config.searchApiBudget !== undefined && (!Number.isSafeInteger(config.searchApiBudget) || config.searchApiBudget < 0)) {
    throw Error('Limite da SearchApi inválido.');
  }
  if (id === 'searchapi') {
    const budget = config.searchApiBudget;
    if (!Number.isSafeInteger(budget) || budget < 1) throw Error('Informe um limite positivo para a SearchApi.');
    return { id, label: 'SearchApi', key: 'SEARCHAPI_API_KEY', budget, usage: 'data/usage-searchapi.json' };
  }
  if (id !== 'serpapi') throw Error('Provedor de voos inválido.');
  return { id, label: 'SerpAPI', key: 'SERPAPI_API_KEY', budget: config.requestBudget ?? 240, usage: 'data/usage.json' };
}
