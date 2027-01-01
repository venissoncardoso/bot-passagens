import { reportedProvider } from './provider-settings.js';
import { readFile } from 'node:fs/promises';
import { belongsToChat, currentOffers, resolveRoutes } from './core.js';
import { readHistoryRecords } from './history.js';
import { readUserPrefs } from './user-prefs.js';

export async function readJsonSafe(url, fallback) {
  try { return JSON.parse(await readFile(url, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

export async function createBotDataProvider(base, controller = null) {
  return {
    async getSnapshot() {
      if (!base) return { config: {}, routes: [], usage: { requests: 0, budget: 240 }, runtime: null, monitorActive: false, records: [] };
      const config = await readJsonSafe(new URL('config.json', base), {});
      const runtime = await readJsonSafe(new URL('data/runtime.json', base), null);
      const backend = reportedProvider(config, runtime);
      const usage = await readJsonSafe(new URL(backend.usage, base), { requests: 0 });
      const lock = await readJsonSafe(new URL('data/monitor.lock', base), null);
      let monitorActive = false;
      if (Number.isInteger(lock?.pid) && lock.pid > 0) {
        try { process.kill(lock.pid, 0); monitorActive = true; } catch {}
      }
      const routes = resolveRoutes(config);
      const records = await readHistoryRecords(base);
      return {
        config,
        routes,
        usage: { requests: usage.requests ?? 0, budget: backend.budget },
        runtime,
        monitorActive,
        records
      };
    },
    async toggleUserRoutes(chatId, { includeDefault = false, updateId = null } = {}) {
      if (!controller?.saveUserRoutes || !base) throw new Error('Alteração rápida indisponível no momento.');
      const config = await readJsonSafe(new URL('config.json', base), {});
      const routes = resolveRoutes(config);
      const owned = routes.filter(r => belongsToChat(r, chatId, includeDefault));
      if (!owned.length) return { changed: false, empty: true };
      if (Number.isSafeInteger(updateId) && owned.some(r => Number.isSafeInteger(r.telegramUpdateId) && r.telegramUpdateId >= updateId)) {
        return { changed: false, duplicate: true, paused: owned.every(r => r.enabled === false), count: owned.length };
      }
      const anyActive = owned.some(r => r.enabled !== false);
      const updated = owned.map(r => ({
        ...r,
        enabled: !anyActive,
        ...(Number.isSafeInteger(updateId) ? { telegramUpdateId: updateId } : {})
      }));
      await controller.saveUserRoutes(chatId, updated, { includeDefault });
      return { changed: true, paused: anyActive, count: updated.length };
    },
    async setSingleRouteEnabled(chatId, routeId, enabled, { includeDefault = false } = {}) {
      if (!controller?.saveUserRoutes || !base) throw new Error('Alteração rápida indisponível no momento.');
      const config = await readJsonSafe(new URL('config.json', base), {});
      const routes = resolveRoutes(config);
      const owned = routes.filter(r => belongsToChat(r, chatId, includeDefault));
      const target = owned.find(r => r.id === routeId);
      if (!target) return { found: false };
      const updated = owned.map(r => (r.id === routeId ? { ...r, enabled: Boolean(enabled) } : r));
      await controller.saveUserRoutes(chatId, updated, { includeDefault });
      return { found: true, route: { ...target, enabled: Boolean(enabled) } };
    },
    async lowerRouteTargetPrice(chatId, routeId, { includeDefault = false, factor = 0.9, updateId = null } = {}) {
      if (!controller?.saveUserRoutes || !base) throw new Error('Alteração rápida indisponível no momento.');
      const config = await readJsonSafe(new URL('config.json', base), {});
      const routes = resolveRoutes(config);
      const owned = routes.filter(r => belongsToChat(r, chatId, includeDefault));
      const target = owned.find(r => r.id === routeId);
      if (!target) return { found: false };
      if (Number.isSafeInteger(updateId) && Number.isSafeInteger(target.telegramUpdateId) && target.telegramUpdateId >= updateId) {
        return { found: true, duplicate: true, route: target, maxPrice: target.maxPrice };
      }
      let basePrice = Number.isFinite(target.maxPrice) && target.maxPrice > 0 ? target.maxPrice : null;
      if (basePrice === null) {
        const records = await readHistoryRecords(base);
        const matching = currentOffers(records, [target], config.timezone).map(o => o.price);
        if (matching.length) basePrice = Math.min(...matching);
      }
      if (!Number.isFinite(basePrice) || basePrice <= 0) return { found: true, noBasePrice: true, route: target };
      const raw = basePrice * factor;
      const nextPrice = basePrice > 100
        ? Math.max(50, Math.min(Math.floor(basePrice - 1), Math.floor(raw / 10) * 10))
        : Math.max(50, Math.floor(raw));
      if (nextPrice >= basePrice) return { found: true, alreadyMinimum: true, route: target, maxPrice: basePrice };
      const updated = owned.map(r => (r.id === routeId ? {
        ...r,
        maxPrice: nextPrice,
        ...(Number.isSafeInteger(updateId) ? { telegramUpdateId: updateId } : {})
      } : r));
      await controller.saveUserRoutes(chatId, updated, { includeDefault });
      return { found: true, route: { ...target, maxPrice: nextPrice }, previousPrice: basePrice, nextPrice };
    },
    async startMonitor() {
      if (!controller?.startMonitor) throw new Error('Controle do monitor indisponível.');
      return controller.startMonitor();
    },
    async stopMonitor() {
      if (!controller?.stopMonitor) throw new Error('Controle do monitor indisponível.');
      return controller.stopMonitor();
    },
    async runSearch() {
      if (!controller?.search) throw new Error('Busca manual indisponível.');
      return controller.search();
    },
    async exportBackup() {
      if (!controller?.exportBackup) throw new Error('Exportação de backup indisponível.');
      return controller.exportBackup();
    },
    async addUserRoute(chatId, routeInput, opts = {}) {
      if (!controller?.addUserRoute) throw new Error('Ativação direta indisponível no momento.');
      return controller.addUserRoute(chatId, routeInput, opts);
    },
    async checkUserRoutesNow(chatId, opts = {}) {
      if (!controller?.searchUserRoutes) throw new Error('Verificação imediata indisponível no momento.');
      return controller.searchUserRoutes(chatId, opts);
    },
    async getUserPrefs(chatId) {
      if (!base) return { favorites: [], read: {}, updatedAt: null };
      try { return await readUserPrefs(base, chatId); }
      catch { return { favorites: [], read: {}, updatedAt: null }; }
    }
  };
}
