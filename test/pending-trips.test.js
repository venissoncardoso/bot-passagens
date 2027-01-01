import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPendingTripStore } from '../src/pending-trips.js';

test('persists pending activations without storing claim secrets and allows valid claim retries after restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-pending-store-'));
  const storagePath = new URL('data/pending-trips.json', pathToFileURL(`${dir}/`));
  const route = { origins: ['AJU'], destinations: ['REC'], startDate: '2030-01-01' };
  try {
    const firstStore = createPendingTripStore({ storagePath });
    const created = await firstStore.create(route);
    const diskState = await readFile(storagePath, 'utf8');
    assert.equal(diskState.includes(created.claimSecret), false);

    await firstStore.confirm(created.code, { chatId: '12345678', name: 'Pessoa', savedRoute: route });
    const restoredStore = createPendingTripStore({ storagePath });
    const claimed = await restoredStore.checkAndClaim(created.code, created.claimSecret);
    assert.equal(claimed.status, 'confirmed');
    assert.equal(claimed.user.chatId, '12345678');

    const retryStore = createPendingTripStore({ storagePath });
    const retry = await retryStore.checkAndClaim(created.code, created.claimSecret);
    assert.equal(retry.status, 'claimed');
    assert.equal(retry.user.chatId, '12345678');
    assert.equal(await retryStore.checkAndClaim(created.code, 'incorrect-secret'), null);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
