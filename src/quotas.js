import { today } from './core.js';
import { flightPowersBalance } from './flightpowers-quota.js';
import { providerSettings } from './provider-settings.js';

// Somente leitura. Nunca misturar créditos de cadastro com cotas mensais.
export async function quotaOverview(config, env, readUsage, ids = ['serpapi', 'flightpowers', 'searchapi']) {
  const selected = providerSettings(config).id;
  return Promise.all(ids.map(async flightProvider => {
    const candidate = { ...config, flightProvider };
    const { id, label, key, budget } = providerSettings(candidate, { overview: true });
    let remaining = null, pilot = null, renewal = null, operational = null, stale = false, daily;
    if (budget > 0) {
      try {
        const state = await readUsage(candidate);
        const { requests } = state;
        if (id === 'flightpowers') pilot = flightPowersBalance(state);
        if (Number.isSafeInteger(requests) && requests >= 0) {
          if (id === 'serpapi' && config.economyEnabled && /^\d{4}-\d{2}-\d{2}$/.test(state.daily?.date) &&
              Number.isSafeInteger(state.daily.spent) && state.daily.spent >= 0) {
            daily = { date:state.daily.date, spent:state.daily.spent };
          }
          remaining = Math.max(0, budget - requests);
          operational = pilot?.available ?? remaining;
          if (id === 'serpapi' && state.account) {
            const { used, remaining: remote, checkedAt } = state.account;
            if ([used,remote].every(n => Number.isSafeInteger(n) && n >= 0)) {
              operational = Math.min(remaining, Math.max(0, remote - Math.max(0, requests - used)));
            } else operational = null;
            if (/^\d{4}-\d{2}-\d{2}$/.test(state.account.renewal)) renewal = state.account.renewal;
            stale = Boolean(state.syncFailed) || !(Date.now() - Date.parse(checkedAt) < 48 * 3600000);
          }
          if (id === 'serpapi' && state.syncFailed) stale = true;
          if (pilot?.provider != null) {
            renewal = today(config.timezone, new Date(state.remote.resetAt));
            stale = !(Date.now() - Date.parse(state.remote.checkedAt) < 48 * 3600000);
          }
        }
      } catch (error) {
        // Um contador secundário ilegível não deve bloquear o painel.
        if (id === selected) throw error;
      }
    } else remaining = 0;
    return { id, label, active: id === selected, configured: Boolean(env[key]?.trim()), budget, remaining, pilot, operational, renewal, stale, daily };
  }));
}
