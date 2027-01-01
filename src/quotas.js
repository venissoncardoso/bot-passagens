import { flightPowersBalance } from './flightpowers-quota.js';
import { providerSettings } from './provider-settings.js';

// Somente leitura. Nunca misturar créditos de cadastro com cotas mensais.
export async function quotaOverview(config, env, readUsage) {
  const selected = providerSettings(config).id;
  return Promise.all(['serpapi', 'flightpowers', 'searchapi'].map(async flightProvider => {
    const candidate = { ...config, flightProvider };
    const { id, label, key, budget } = providerSettings(candidate, { overview: true });
    let remaining = null, pilot = null;
    if (budget > 0) {
      try {
        const state = await readUsage(candidate);
        const { requests } = state;
        if (id === 'flightpowers') pilot = flightPowersBalance(state);
        if (Number.isSafeInteger(requests) && requests >= 0) remaining = Math.max(0, budget - requests);
      } catch (error) {
        // Um contador secundário ilegível não deve bloquear o painel.
        if (id === selected) throw error;
      }
    } else remaining = 0;
    return { id, label, active: id === selected, configured: Boolean(env[key]?.trim()), budget, remaining, pilot };
  }));
}
