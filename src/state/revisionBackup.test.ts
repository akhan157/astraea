import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createInitialLedger } from '../application/revisions';
import { backUpHistory, readHistoryBackup } from './revisionBackup';

afterEach(() => vi.unstubAllGlobals());

it('queues overflow writes and recovers the latest backup for the requested project', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const a = createInitialLedger('a');
  const b = createInitialLedger('b');
  const updated = structuredClone(a);
  updated.variants[0].name = 'Second';
  await Promise.all([backUpHistory(a), backUpHistory(b), backUpHistory(updated)]);
  expect((await readHistoryBackup('a'))?.ledger.variants[0].name).toBe('Second');
  expect((await readHistoryBackup('b'))?.ledger.projectKey).toBe('b');
  expect(await readHistoryBackup('missing')).toBeNull();
});

it('reports unavailable recovery storage without poisoning later reads', async () => {
  vi.stubGlobal('indexedDB', undefined);
  await expect(backUpHistory(createInitialLedger('a'))).rejects.toThrow();
  vi.stubGlobal('indexedDB', new IDBFactory());
  expect(await readHistoryBackup('a')).toBeNull();
});
