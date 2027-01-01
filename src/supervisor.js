import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { inspectAndBackup } from './recovery-backup.js';
import { recoveryDrill } from './webdav-backup.js';

const minute = 60000;
const labels = {
  healthy:'Monitor operacional', paused:'Monitor pausado', finished:'Monitor encerrado normalmente',
  external:'Monitor externo', missing:'Monitor interrompido', silent:'Monitor sem resposta',
  delayed:'Agenda atrasada', stalled:'Ciclo sem progresso', limited:'Limite de reinícios atingido',
  integrity:'Falha na verificação de dados ou backup', verified:'Dados e backup verificados',
  retry:'Tentativa de recuperação', failed:'Falha ao reiniciar', unavailable:'Supervisão indisponível',
  drillFailed:'Falha na cópia externa ou no teste de restauração', drillOk:'Teste de restauração recuperado'
};
const problems = new Set(['missing','silent','delayed','stalled']);

export function monitorCondition(info, now) {
  if (!info.wanted || info.state === 'stopping') return 'paused';
  if (info.external) return 'external';
  if (!info.managed) return info.state === 'stopped' && info.exitCode === 0 ? 'finished' : 'missing';
  if (now - (info.heartbeat ?? Date.parse(info.startedAt)) > 2 * minute) return 'silent';
  if (info.phase === 'waiting' && now - Date.parse(info.nextRunAt) > 5 * minute) return 'delayed';
  if (['running','starting'].includes(info.phase) && now - info.progress > 15 * minute) return 'stalled';
  return 'healthy';
}

export function supervisor(base, controller, {notify, inspect = inspectAndBackup, clock = Date.now, env = {}, drill = recoveryDrill} = {}) {
  const file = new URL('data/operations.json',base);
  const tmp = new URL('data/operations.'+process.pid+'.tmp',base);
  let state, previous, checking = false, stopped = false, timer, lastCheck = 0, failed = false;
  const status = () => {
    const offline = failed || !lastCheck || clock() - lastCheck > 3 * minute;
    const code = offline ? 'unavailable' : state.monitor;
    return { ok:!offline && !problems.has(code) && code !== 'limited' && !state.integrityError && !state.drillError,
      drill:state?.drill ?? null, drillError:Boolean(state?.drillError),
      label:labels[code], checkedAt:lastCheck ? new Date(lastCheck).toISOString() : null,
      backup:state?.backup ?? null, integrityError:Boolean(state?.integrityError),
      events:(state?.events ?? []).map(e=>({at:e.at,label:labels[e.code]})) };
  };
  async function save() {
    await writeFile(tmp,JSON.stringify(state),{mode:0o600});
    await rename(tmp,file);
  }
  async function tick() {
    if (checking || stopped) return;
    checking = true;
    try {
      await mkdir(new URL('data/',base),{recursive:true});
      if (!state) {
        try { state = JSON.parse(await readFile(file,'utf8')); }
        catch (e) { if (e.code !== 'ENOENT') throw e; state = {events:[],restarts:[]}; }
      }
      const now = clock(), at = new Date(now).toISOString();
      const notices = [];
      const record = (code,alert=true) => {
        state.events.unshift({at,code});
        state.events.length = Math.min(50,state.events.length);
        if (alert) notices.push(labels[code]);
      };
      state.restarts = state.restarts.filter(t=>now-t < 60 * minute);
      const info = await controller.supervision();
      let code = monitorCondition(info,now);
      if (problems.has(code) && state.restarts.length >= 3) code = 'limited';
      if (code !== state.monitor) {
        record(code, problems.has(code) || code === 'limited' ||
          (code === 'healthy' && (problems.has(state.monitor) || state.monitor === 'limited')));
        state.monitor = code;
      }
      if (problems.has(code) && !info.busy && !stopped &&
          (!state.restarts.length || now - state.restarts.at(-1) >= 2 * minute)) {
        state.restarts.push(now);
        record('retry',false);
        await save();
        try { if (!stopped) await controller.recoverMonitor(info.pid,()=>stopped); }
        catch { record('failed',false); }
      }
      if (!stopped && (!state.nextInspection || now >= state.nextInspection)) {
        try {
          state.backup = await inspect(base,new Date(now));
          if (state.integrityError) record('verified');
          delete state.busySince;
          state.integrityError = false;
          state.nextInspection = now + 60 * minute;
        } catch (e) {
          if (e.code === 'LOCK_BUSY') state.busySince ??= now;
          if (e.code !== 'LOCK_BUSY' || now - state.busySince > 30 * minute) {
            if (!state.integrityError) record('integrity');
            state.integrityError = true;
            state.nextInspection = now + 5 * minute;
          }
        }
      }
      const day = at.slice(0,10);
      if (!stopped && state.backup?.day === day && !state.integrityError &&
          (state.drill?.day !== day || state.drill.remote !== (env.BACKUP_WEBDAV_ENABLED === 'true') || state.drillError) &&
          !(state.nextDrill > now)) {
        try {
          state.drill = { ...await drill(base,day,env), checkedAt:at };
          if (state.drillError) record('drillOk');
          state.drillError = false;
          delete state.nextDrill;
        } catch {
          if (!state.drillError) record('drillFailed');
          state.drillError = true;
          state.nextDrill = now + 15 * minute;
        }
      }
      if (notices.length) state.pending = 'Radar · ' + notices.join(' · ');
      const serialized = JSON.stringify(state);
      if (serialized !== previous) { await save(); previous = serialized; }
      failed = false;
      lastCheck = clock();
      if (state.pending && notify && !stopped && (!state.retryAt || now >= state.retryAt)) {
        try { await notify(state.pending); delete state.pending; delete state.retryAt; }
        catch { state.retryAt = now + 5 * minute; }
        await save();
      }
    } catch { failed = true; console.error('Falha na supervisão operacional. Confira permissões e dados locais.'); }
    finally { checking = false; }
  }
  return { tick, status,
    start() { if (!timer) { timer=setInterval(tick,30000); timer.unref(); void tick(); } },
    stop() { stopped=true; clearInterval(timer); }
  };
}
