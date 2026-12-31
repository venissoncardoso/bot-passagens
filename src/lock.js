import { setTimeout as sleep } from 'node:timers/promises';
import { open, readFile, unlink } from 'node:fs/promises';

export async function acquireLock(path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await open(path, 'wx');
      try { await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })); }
      catch (error) { await handle.close(); await unlink(path); throw error; }
      return async () => { await handle.close(); await unlink(path); };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner;
      try { owner = JSON.parse(await readFile(path, 'utf8')); } catch {
        throw Object.assign(new Error(`Trava antiga sem identificação. Confira se há processos ativos antes de remover ${path}.`), { code: 'LOCK_UNREADABLE' });
      }
      if (!Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error('Trava inválida; confira data/monitor.lock.');
      try { process.kill(owner.pid, 0); }
      catch (probe) {
        if (probe.code === 'ESRCH' && attempt === 0) { await unlink(path); continue; }
        throw new Error('Não foi possível confirmar se o monitor anterior está ativo.');
      }
      throw Object.assign(new Error('Já existe um monitor ativo. Encerre-o com Ctrl+C antes de iniciar outro.'), { code: 'LOCK_BUSY' });
    }
  }
  throw new Error('Não foi possível adquirir a trava do monitor.');
}

export async function waitForCycle(path, signal) {
  let unreadable = 0;
  while (!signal.aborted) {
    try { return await acquireLock(path); }
    catch (error) {
      // A outra instância pode estar escrevendo o PID ou liberando a trava.
      if (error.code === 'LOCK_UNREADABLE' && unreadable < 3) unreadable++;
      else if (error.code !== 'LOCK_BUSY') throw error;
      try { await sleep(250, undefined, { signal }); }
      catch (err) { if (err.name !== 'AbortError') throw err; }
    }
  }
}
