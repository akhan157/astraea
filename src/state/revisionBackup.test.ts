import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createInitialLedger } from '../application/revisions';
import { backUpHistory, clearHistoryBackups, readHistoryBackup } from './revisionBackup';

afterEach(() => vi.unstubAllGlobals());

it('queues overflow writes and recovers the latest backup for the requested project', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const a = createInitialLedger('a');
  const b = createInitialLedger('b');
  const updated = structuredClone(a);
  updated.variants[0].name = 'Second';
  await Promise.all([backUpHistory(a), backUpHistory(b), backUpHistory(updated, a)]);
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

it('protects another tab’s recovery copy and clears all queued copies in order', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const base = createInitialLedger('a');
  const newer = structuredClone(base);
  newer.variants[0].name = 'Newer';
  await backUpHistory(newer, base);
  await expect(backUpHistory(base, base)).rejects.toThrow();
  expect((await readHistoryBackup('a'))?.ledger.variants[0].name).toBe('Newer');
  const pending = backUpHistory(createInitialLedger('b'));
  await Promise.all([pending, clearHistoryBackups()]);
  expect(await readHistoryBackup('a')).toBeNull();
  expect(await readHistoryBackup('b')).toBeNull();
});
