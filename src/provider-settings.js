export const flightPowersSettings = Object.freeze({
  id: 'flightpowers', label: 'FlightPowers', key: 'FLIGHTPOWERS_API_KEY',
  budget: 45, reserve: 5, usage: 'data/usage-flightpowers.json'
});

export function supportsFlightPowers(route) {
  return (route.adults ?? 1) === 1 && (route.travelClass ?? 1) === 1 && !route.flexDays &&
    ((route.tripType === 'round_trip' && !route.roundTripDays) || route.startDate === route.endDate);
}

export function reportedProvider(config, runtime) {
  const selected = runtime?.selectedProvider;
  if (config.flightProvider !== 'auto' || !['flightpowers', 'searchapi'].includes(selected)) {
    return providerSettings(config);
  }
  return providerSettings({ ...config, flightProvider: selected }, { overview: true });
}

export function providerSettings(config = {}, { overview = false } = {}) {
  const id = config.flightProvider === 'auto' ? 'serpapi' : config.flightProvider ?? 'serpapi';
  if (config.searchApiBudget !== undefined && (!Number.isSafeInteger(config.searchApiBudget) || config.searchApiBudget < 0)) {
    throw Error('Limite da SearchApi inválido.');
  }
  if (id === 'flightpowers') return flightPowersSettings;
  if (id === 'searchapi') {
    const budget = config.searchApiBudget ?? 0;
    if (!overview && budget < 1) throw Error('Informe um limite positivo para a SearchApi.');
    return { id, label: 'SearchApi', key: 'SEARCHAPI_API_KEY', budget, usage: 'data/usage-searchapi.json' };
  }
  if (id !== 'serpapi') throw Error('Provedor de voos inválido.');
  return { id, label: 'SerpAPI', key: 'SERPAPI_API_KEY', budget: config.requestBudget ?? 240, usage: 'data/usage.json' };
}
