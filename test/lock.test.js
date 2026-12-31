import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, waitForCycle } from '../src/lock.js';

test('registra dono, impede execução simultânea e libera ao encerrar', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flight-lock-'));
  try {
    const path = join(dir, 'monitor.lock');
    const release = await acquireLock(path);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).pid, process.pid);
    await assert.rejects(acquireLock(path), /monitor ativo/);
    await release();
    const second = await acquireLock(path);
    await second();
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('não remove trava antiga vazia sem identificação', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flight-lock-'));
  try {
    const path = join(dir, 'monitor.lock');
    await writeFile(path, '');
    await assert.rejects(acquireLock(path), /sem identificação/);
    assert.equal(await readFile(path, 'utf8'), '');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('ciclo concorrente aguarda a liberação e pode ser cancelado', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cycle-'));
  try {
    const path = join(dir, 'cycle.lock');
    const release = await acquireLock(path);
    const controller = new AbortController();
    const waiting = waitForCycle(path, controller.signal);
    await new Promise(resolve => setTimeout(resolve, 40));
    controller.abort();
    assert.equal(await waiting, undefined);
    await release();
    const next = await waitForCycle(path, new AbortController().signal);
    await next();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
