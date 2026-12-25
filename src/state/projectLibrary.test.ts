import { describe, expect, it, vi } from 'vitest';
import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createProjectEnvelope, writeProject, InvalidProjectError, type ProjectEnvelope } from '../formats/projectJson';
import { largeProject } from '../io/largeProject.fixture';
import type { StorageLike } from '../formats/projectStorage';
import { PRESET_ESTES_ALPHA, PRESET_NASA_STUDENT_LAUNCH } from './presets';
import {
  createProjectLibrary,
  LibraryNameConflictError,
  LibrarySlotMissingError,
  LibraryStorageCorruptError,
  MAX_LIBRARY_SLOT_BYTES,
  MAX_LIBRARY_SLOTS,
  PROJECT_LIBRARY_DB_VERSION,
  PROJECT_LIBRARY_FALLBACK_KEY,
  type SavedProjectResult,
} from './projectLibrary';

function makeProject(name: string, base = PRESET_NASA_STUDENT_LAUNCH): ProjectEnvelope {
  return createProjectEnvelope({
    vehicle: { ...structuredClone(base), name },
  });
}

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
}

it.each(['indexeddb', 'localstorage', 'memory'])('keeps imported history on first save and isolates copies in %s', async backend => {
  const lib = createProjectLibrary({
    indexedDB: backend === 'indexeddb' ? new IDBFactory() : null,
    storage: backend === 'localstorage' ? memoryStorage() : null,
  });
  const project = { ...makeProject('Original'), historySlotId: 'archive-1234' };
  const first = await lib.saveProjectSlot('First', project);
  const second = await lib.saveProjectSlot('Second', { ...makeProject('Copy'), historySlotId: project.historySlotId });
  expect(first.id).toBe(project.historySlotId);
  expect(second.id).not.toBe(first.id);
  expect((await lib.loadProjectSlot(first.id))?.vehicle.name).toBe('Original');
  expect((await lib.saveProjectSlot('Second', project)).id).toBe(second.id);
});

it.each(['indexeddb', 'localstorage', 'memory', 'merged fallback'])(
  'rejects a deleted overwrite target and protects a new same-name slot in %s',
  async backend => {
    const indexedDB = backend === 'indexeddb' || backend === 'merged fallback' ? new IDBFactory() : null;
    const storage = backend === 'localstorage' || backend === 'merged fallback' ? memoryStorage() : null;
    const browser = createProjectLibrary({ indexedDB, storage });
    const owner = backend === 'memory' ? browser : createProjectLibrary({
      indexedDB: backend === 'merged fallback' ? null : indexedDB, storage,
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const historySlotId = 'archive-1234';
      const original = await owner.saveProjectSlot('Rev A', { ...makeProject('Original'), historySlotId }, { expect: null });
      const [shown] = await browser.listSavedProjects();
      expect(await owner.deleteProjectSlot(original.id, { expect: original })).toBe(true);
      await expect(browser.saveProjectSlot(' rev  A ', makeProject('Stale'), { expect: shown }))
        .rejects.toBeInstanceOf(LibrarySlotMissingError);
      expect(await browser.deleteProjectSlot(original.id, { expect: shown })).toBe(false);

      const recreated = await owner.saveProjectSlot('Rev A', { ...makeProject('New owner'), historySlotId }, { expect: null });
      expect(recreated).toMatchObject({ id: original.id, updatedAt: original.updatedAt });
      await expect(browser.saveProjectSlot('Rev A', makeProject('Stale'), { expect: shown }))
        .rejects.toMatchObject({ name: 'LibraryNameConflictError', existing: { revision: recreated.revision } });
      await expect(browser.deleteProjectSlot(original.id, { expect: shown })).rejects.toBeInstanceOf(LibraryNameConflictError);
      const { id, updatedAt } = shown;
      await expect(browser.saveProjectSlot('Rev A', makeProject('Stale'), { expect: { id, updatedAt } }))
        .rejects.toBeInstanceOf(LibraryNameConflictError);
      expect((await browser.loadProjectSlot(id))?.vehicle.name).toBe('New owner');

      const updated = await browser.saveProjectSlot('Rev A', makeProject('Updated'), { expect: recreated });
      await expect(browser.deleteProjectSlot(id, { expect: recreated })).rejects.toBeInstanceOf(LibraryNameConflictError);
      expect(await browser.deleteProjectSlot(id, { expect: updated })).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  },
);

describe('projectLibrary — IndexedDB backend', () => {
  it('saves, lists, loads, updates by name, and deletes named project slots', async () => {
    const lib = createProjectLibrary({ indexedDB: new IDBFactory(), storage: null });
    expect(await lib.listSavedProjects()).toEqual([]);

    const subscale = await lib.saveProjectSlot('Subscale Rev A', makeProject('Subscale 3in', PRESET_ESTES_ALPHA));
    expect(subscale.name).toBe('Subscale Rev A');
    expect(subscale.vehicleName).toBe('Subscale 3in');
    expect(subscale.sizeBytes).toBeGreaterThan(0);
    expect(subscale.componentCount).toBe(PRESET_ESTES_ALPHA.components.length);

    // Ensure a distinct timestamp for ordering.
    await new Promise((r) => setTimeout(r, 5));
    const fullscale = await lib.saveProjectSlot('Full-scale Rev B', makeProject('Full-scale 6in'));

    const listed = await lib.listSavedProjects();
    expect(listed.map((p) => p.name)).toEqual(['Full-scale Rev B', 'Subscale Rev A']);

    const loaded = await lib.loadProjectSlot(subscale.id);
    expect(loaded).not.toBeNull();
    expect(loaded!.vehicle.name).toBe('Subscale 3in');
    expect(loaded!.vehicle.components).toHaveLength(PRESET_ESTES_ALPHA.components.length);

    // Updating by case-insensitive name replaces in place without creating a duplicate.
    await new Promise((r) => setTimeout(r, 5));
    const updated = await lib.saveProjectSlot('subscale rev a', makeProject('Subscale 3in v2', PRESET_ESTES_ALPHA));
    expect(updated.id).toBe(subscale.id);
    expect(updated.savedAt).toBe(subscale.savedAt);
    const listedAfterUpdate = await lib.listSavedProjects();
    expect(listedAfterUpdate).toHaveLength(2);
    expect(listedAfterUpdate[0].id).toBe(subscale.id);
    expect((await lib.loadProjectSlot(subscale.id))?.vehicle.name).toBe('Subscale 3in v2');

    // Deleting removes the slot and returns false for unknown ids.
    expect(await lib.deleteProjectSlot(fullscale.id)).toBe(true);
    expect(await lib.deleteProjectSlot('does-not-exist')).toBe(false);
    expect(await lib.loadProjectSlot(fullscale.id)).toBeNull();
    expect((await lib.listSavedProjects()).map((p) => p.id)).toEqual([subscale.id]);
  });

  it('enforces the 20-slot cap while still allowing updates to existing slots', async () => {
    const lib = createProjectLibrary({ indexedDB: new IDBFactory(), storage: null });
    for (let i = 1; i <= MAX_LIBRARY_SLOTS; i++) {
      await lib.saveProjectSlot(`Design ${i}`, makeProject(`Rocket ${i}`, PRESET_ESTES_ALPHA));
    }
    expect(await lib.listSavedProjects()).toHaveLength(MAX_LIBRARY_SLOTS);

    await expect(
      lib.saveProjectSlot('Design 21', makeProject('Rocket 21', PRESET_ESTES_ALPHA)),
    ).rejects.toThrow(/full.*20/i);

    // Updating an existing slot still succeeds when at capacity.
    const refreshed = await lib.saveProjectSlot('Design 1', makeProject('Rocket 1 Updated', PRESET_ESTES_ALPHA));
    expect(refreshed.vehicleName).toBe('Rocket 1 Updated');
    expect(await lib.listSavedProjects()).toHaveLength(MAX_LIBRARY_SLOTS);
  });

  it('rejects empty names and projects exceeding the 16 MiB slot limit', async () => {
    const lib = createProjectLibrary({ indexedDB: new IDBFactory(), storage: null });
    await expect(lib.saveProjectSlot('   ', makeProject('Empty'))).rejects.toThrow(/Enter a name/i);

    const oversized = makeProject('Huge', PRESET_ESTES_ALPHA);
    oversized.vehicle.notes = 'x'.repeat(MAX_LIBRARY_SLOT_BYTES + 1024);
    await expect(lib.saveProjectSlot('Oversized', oversized)).rejects.toThrow(/16 MiB/i);
    expect(await lib.listSavedProjects()).toEqual([]);
  });
});

describe('projectLibrary — graceful fallbacks', () => {
  it('falls back to localStorage when IndexedDB is unavailable', async () => {
    const storage = memoryStorage();
    const lib = createProjectLibrary({ indexedDB: null, storage });

    const slot = await lib.saveProjectSlot('Pad Backup', makeProject('Pad Rocket', PRESET_ESTES_ALPHA));
    expect(storage.data.has(PROJECT_LIBRARY_FALLBACK_KEY)).toBe(true);
    expect((await lib.listSavedProjects()).map((p) => p.name)).toEqual(['Pad Backup']);
    expect((await lib.loadProjectSlot(slot.id))?.vehicle.name).toBe('Pad Rocket');
    expect(await lib.deleteProjectSlot(slot.id)).toBe(true);
    expect(await lib.listSavedProjects()).toEqual([]);
  });

  it('falls back gracefully when IndexedDB open throws (e.g. private browsing)', async () => {
    const storage = memoryStorage();
    const brokenIdb = {
      open() {
        throw new Error('SecurityError: The operation is insecure');
      },
    } as unknown as IDBFactory;

    const lib = createProjectLibrary({ indexedDB: brokenIdb, storage });
    const slot = await lib.saveProjectSlot('Private Window', makeProject('Private Rocket', PRESET_ESTES_ALPHA));
    expect((await lib.loadProjectSlot(slot.id))?.vehicle.name).toBe('Private Rocket');
  });

  it('falls back to in-memory storage when both IndexedDB and localStorage are unavailable', async () => {
    const throwingStorage: StorageLike = {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('SecurityError'); },
    };
    const lib = createProjectLibrary({ indexedDB: null, storage: throwingStorage });
    expect(await lib.listSavedProjects()).toEqual([]);
    const slot = await lib.saveProjectSlot('Memory Slot', makeProject('In-Memory Rocket', PRESET_ESTES_ALPHA));
    expect((await lib.loadProjectSlot(slot.id))?.vehicle.name).toBe('In-Memory Rocket');
  });

  it('fails closed with InvalidProjectError when a stored slot carries corrupt project JSON', async () => {
    const storage = memoryStorage();
    storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, JSON.stringify({
      bad: {
        version: 1,
        id: 'bad',
        name: 'Corrupt',
        vehicleName: 'Corrupt',
        savedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        sizeBytes: 12,
        componentCount: 0,
        projectJson: '{ broken json',
      },
    }));
    const lib = createProjectLibrary({ indexedDB: null, storage });
    await expect(lib.loadProjectSlot('bad')).rejects.toThrow(InvalidProjectError);
  });
});

/*
 * Regression coverage for docs/reviews/v1.0.0/review.md §2 (storage):
 * memory-only saves, corrupt fallback bytes, and simultaneous same-name saves.
 */
const blockedStorage = (): StorageLike => ({
  getItem() { throw new Error('SecurityError'); },
  setItem() { throw new Error('SecurityError'); },
});

describe('projectLibrary — durability is reported, never implied', () => {
  it('marks a save that landed only in memory as temporary', async () => {
    const lib = createProjectLibrary({ indexedDB: null, storage: blockedStorage() });
    const saved = await lib.saveProjectSlot('Memory Slot', makeProject('Mem', PRESET_ESTES_ALPHA));
    expect(saved).toMatchObject({ temporary: true, persistence: 'memory', replaced: false });
    expect(await lib.persistence()).toBe('memory');
    // A new instance (a reload) cannot retrieve it: that is why it must not read as saved.
    const reloaded = createProjectLibrary({ indexedDB: null, storage: blockedStorage() });
    expect(await reloaded.listSavedProjects()).toEqual([]);
  });

  it('reports durable backends as not temporary, including after IndexedDB falls back', async () => {
    const idb = createProjectLibrary({ indexedDB: new IDBFactory(), storage: null });
    expect(await idb.saveProjectSlot('A', makeProject('A', PRESET_ESTES_ALPHA))).toMatchObject({ temporary: false, persistence: 'indexeddb' });
    const local = createProjectLibrary({ indexedDB: null, storage: memoryStorage() });
    expect(await local.saveProjectSlot('A', makeProject('A', PRESET_ESTES_ALPHA))).toMatchObject({ temporary: false, persistence: 'local-storage' });
    const broken = { open() { throw new Error('SecurityError'); } } as unknown as IDBFactory;
    const blockedBoth = createProjectLibrary({ indexedDB: broken, storage: blockedStorage() });
    expect(await blockedBoth.persistence()).toBe('memory');
    expect((await blockedBoth.saveProjectSlot('A', makeProject('A', PRESET_ESTES_ALPHA))).temporary).toBe(true);
  });
});

describe('projectLibrary — corrupt localStorage fallback', () => {
  it.each(['{ not json', '[1,2,3]', '"just a string"', 'null'])('refuses to write over unreadable bytes (%s) and keeps them recoverable', async (raw) => {
    const storage = memoryStorage();
    storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, raw);
    const lib = createProjectLibrary({ indexedDB: null, storage });
    await expect(lib.saveProjectSlot('Different', makeProject('Different', PRESET_ESTES_ALPHA))).rejects.toBeInstanceOf(LibraryStorageCorruptError);
    await expect(lib.deleteProjectSlot('anything')).rejects.toBeInstanceOf(LibraryStorageCorruptError);
    await expect(lib.listSavedProjects()).rejects.toBeInstanceOf(LibraryStorageCorruptError);
    expect(storage.data.get(PROJECT_LIBRARY_FALLBACK_KEY)).toBe(raw);
    expect(await lib.readUnreadableLibraryData()).toBe(raw);
  });

  it('keeps malformed individual entries byte-for-byte when saving or deleting others', async () => {
    const storage = memoryStorage();
    const malformed = { version: 2, id: 'future', name: 'From a newer build', extra: [1, 2] };
    storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, JSON.stringify({ future: malformed }));
    const lib = createProjectLibrary({ indexedDB: null, storage });
    expect(await lib.readUnreadableLibraryData()).toBeNull();
    const saved = await lib.saveProjectSlot('Rev A', makeProject('Rev A', PRESET_ESTES_ALPHA));
    expect(JSON.parse(storage.data.get(PROJECT_LIBRARY_FALLBACK_KEY)!).future).toEqual(malformed);
    expect(await lib.deleteProjectSlot(saved.id)).toBe(true);
    expect(JSON.parse(storage.data.get(PROJECT_LIBRARY_FALLBACK_KEY)!)).toEqual({ future: malformed });
  });
});

describe('projectLibrary — names are unique per normalized name', () => {
  const variants = ['Rev A', 'rev a', '  REV   A ', 'Ｒｅｖ Ａ', 'Rev\tA'];

  it('collapses simultaneous same-name saves from two tabs into one IndexedDB slot', async () => {
    const factory = new IDBFactory();
    const tabA = createProjectLibrary({ indexedDB: factory, storage: null, dbName: 'shared' });
    const tabB = createProjectLibrary({ indexedDB: factory, storage: null, dbName: 'shared' });
    const results = await Promise.all(variants.map((name, i) => (i % 2 ? tabB : tabA).saveProjectSlot(name, makeProject(`Rocket ${i}`, PRESET_ESTES_ALPHA))));
    const listed = await tabA.listSavedProjects();
    expect(listed).toHaveLength(1);
    expect(new Set(results.map((r) => r.id))).toEqual(new Set([listed[0].id]));
    expect(results.filter((r) => !r.replaced)).toHaveLength(1);
  });

  it.each([
    ['localStorage', () => createProjectLibrary({ indexedDB: null, storage: memoryStorage() })],
    ['memory', () => createProjectLibrary({ indexedDB: null, storage: null })],
  ])('collapses simultaneous same-name saves into one %s slot', async (_label, make) => {
    const lib = make();
    await Promise.all(variants.map((name, i) => lib.saveProjectSlot(name, makeProject(`Rocket ${i}`, PRESET_ESTES_ALPHA))));
    expect(await lib.listSavedProjects()).toHaveLength(1);
  });

  it('surfaces a conflict instead of overwriting a slot created or changed since the caller looked', async () => {
    const factory = new IDBFactory();
    const tabA = createProjectLibrary({ indexedDB: factory, storage: null, dbName: 'shared' });
    const tabB = createProjectLibrary({ indexedDB: factory, storage: null, dbName: 'shared' });
    // Both tabs saw no "Rev A" and create it at the same moment: exactly one wins.
    const settled = await Promise.allSettled([
      tabA.saveProjectSlot('Rev A', makeProject('From A', PRESET_ESTES_ALPHA), { expect: null }),
      tabB.saveProjectSlot('rev a', makeProject('From B', PRESET_ESTES_ALPHA), { expect: null }),
    ]);
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(LibraryNameConflictError);
    const winner = (settled.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<SavedProjectResult>).value;
    expect((rejected.reason as LibraryNameConflictError).existing.id).toBe(winner.id);

    // A replace against a stale revision is refused; the stored project is unchanged.
    const stale = { id: winner.id, updatedAt: '2000-01-01T00:00:00.000Z' };
    await expect(tabA.saveProjectSlot('Rev A', makeProject('Stale', PRESET_ESTES_ALPHA), { expect: stale })).rejects.toBeInstanceOf(LibraryNameConflictError);
    expect((await tabA.loadProjectSlot(winner.id))?.vehicle.name).toBe(winner.vehicleName);

    // Replacing the exact revision succeeds in place and yields a new revision token.
    const replaced = await tabA.saveProjectSlot('REV A', makeProject('Replaced', PRESET_ESTES_ALPHA), { expect: winner });
    expect(replaced).toMatchObject({ id: winner.id, replaced: true });
    expect(replaced.updatedAt > winner.updatedAt).toBe(true);
    expect(await tabB.listSavedProjects()).toHaveLength(1);
  });

  it('matches pre-existing slots saved with legacy (lowercase-only) names', async () => {
    const storage = memoryStorage();
    const lib = createProjectLibrary({ indexedDB: null, storage });
    const first = await lib.saveProjectSlot('Full  Scale', makeProject('One', PRESET_ESTES_ALPHA));
    const second = await lib.saveProjectSlot('full scale', makeProject('Two', PRESET_ESTES_ALPHA));
    expect(second.id).toBe(first.id);
    expect(await lib.listSavedProjects()).toHaveLength(1);
  });
});

it('accepts timestamp expectations for legacy entries and upgrades a slot on save', async () => {
  const storage = memoryStorage();
  const lib = createProjectLibrary({ indexedDB: null, storage });
  const first = await lib.saveProjectSlot('First', makeProject('Original'));
  const second = await lib.saveProjectSlot('Second', makeProject('Backup'));
  const raw = JSON.parse(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)!);
  delete raw[first.id].revision;
  delete raw[second.id].revision;
  storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, JSON.stringify(raw));

  const expectFirst = { id: first.id, updatedAt: first.updatedAt };
  const updated = await lib.saveProjectSlot('First', makeProject('Updated'), { expect: expectFirst });
  expect(updated).toMatchObject({ id: first.id, savedAt: first.savedAt, revision: expect.any(String) });
  expect((await lib.loadProjectSlot(second.id))?.vehicle.name).toBe('Backup');
  expect(JSON.parse(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)!)[second.id]).toEqual(raw[second.id]);
  expect(await lib.deleteProjectSlot(second.id, { expect: { id: second.id, updatedAt: second.updatedAt } })).toBe(true);
});

it('lists only safe team labels even when adjacent project data is malformed', async () => {
  const storage = memoryStorage();
  const lib = createProjectLibrary({ indexedDB: null, storage });
  const { id } = await lib.saveProjectSlot('Original', makeProject('Orion'));
  const original = JSON.parse(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)!)[id];
  const team = { name: '  North\n Wing ', owner: ' Ada ', contributors: ['Sam'], history: [{}], reviews: [{}] };
  const raw = JSON.stringify({
    [id]: original,
    valid: { ...original, id: 'valid', projectJson: JSON.stringify({ schemaVersion: '1.15.0', team }) },
    invalid: { ...original, id: 'invalid', projectJson: '{"team":{"name":[],"owner":42}}' },
    broken: { ...original, id: 'broken', projectJson: '{"team":' },
  });
  storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, raw);
  const entries = await lib.listSavedProjects();
  const legacy = entries.find(entry => entry.id === id)!;
  expect(entries).toHaveLength(4);
  expect(legacy).not.toHaveProperty('teamName');
  expect(entries.find(entry => entry.id === 'valid')).toEqual({ ...legacy, id: 'valid', teamName: 'North Wing', owner: 'Ada' });
  for (const key of ['invalid', 'broken']) {
    expect(entries.find(entry => entry.id === key)).toEqual({ ...legacy, id: key });
  }
  expect(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)).toBe(raw);
});

describe('projectLibrary — IndexedDB returns after fallback saves', () => {
  function workspace() {
    const indexedDB = new IDBFactory();
    const storage = memoryStorage();
    const reopen = () => createProjectLibrary({ indexedDB, storage });
    const offline = createProjectLibrary({ indexedDB: null, storage });
    return { storage, reopen, offline };
  }

  it('opens directly, preserves revisions, checks conflicts and deletes in the owning store', async () => {
    const { storage, reopen, offline } = workspace();
    const saved = await offline.saveProjectSlot('Rev A', makeProject('Fallback'));
    const raw = storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY);
    expect((await reopen().loadProjectSlot(saved.id))?.vehicle.name).toBe('Fallback');
    expect(await reopen().listSavedProjects()).toMatchObject([{ id: saved.id, updatedAt: saved.updatedAt }]);
    expect(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)).toBe(raw);
    await expect(reopen().saveProjectSlot('Ｒｅｖ A', makeProject('New'), { expect: null }))
      .rejects.toBeInstanceOf(LibraryNameConflictError);
    const updated = await reopen().saveProjectSlot('REV A', makeProject('Edited'), { expect: saved });
    expect(updated).toMatchObject({ id: saved.id, savedAt: saved.savedAt, replaced: true, persistence: 'local-storage' });
    expect(updated.updatedAt > saved.updatedAt).toBe(true);
    await expect(reopen().saveProjectSlot('Rev A', makeProject('Stale'), { expect: saved }))
      .rejects.toBeInstanceOf(LibraryNameConflictError);
    expect((await offline.loadProjectSlot(saved.id))?.vehicle.name).toBe('Edited');
    expect(await reopen().deleteProjectSlot(saved.id)).toBe(true);
    expect(await reopen().listSavedProjects()).toEqual([]);
  });

  it('keeps both same-name, same-ID projects independently editable and deletable', async () => {
    const { reopen, offline } = workspace();
    const historySlotId = 'archive-shared';
    const first = await reopen().saveProjectSlot('Rev A', { ...makeProject('DB'), historySlotId });
    await offline.saveProjectSlot('rev  a', { ...makeProject('Local'), historySlotId });
    const rows = await reopen().listSavedProjects();
    expect(rows).toHaveLength(2);
    const other = rows.find(row => row.id !== first.id)!;
    expect((await reopen().loadProjectSlot(other.id))?.vehicle.name).toBe('Local');
    await expect(reopen().saveProjectSlot('Rev A', makeProject('Ambiguous')))
      .rejects.toBeInstanceOf(LibraryNameConflictError);
    const updated = await reopen().saveProjectSlot('Rev A', makeProject('Changed'), { expect: other });
    expect(updated.id).toBe(other.id);
    expect((await reopen().loadProjectSlot(first.id))?.vehicle.name).toBe('DB');
    expect(await reopen().deleteProjectSlot(first.id)).toBe(true);
    expect(await reopen().deleteProjectSlot(first.id)).toBe(false);
    expect((await reopen().loadProjectSlot(other.id))?.vehicle.name).toBe('Changed');
    expect(await reopen().deleteProjectSlot(other.id)).toBe(true);
    expect(await reopen().listSavedProjects()).toEqual([]);
  });

  it('rejects a stale primary delete before changing the fallback alias', async () => {
    const { reopen, offline, storage } = workspace();
    const historySlotId = 'archive-shared';
    const first = await reopen().saveProjectSlot('Primary', { ...makeProject('DB'), historySlotId });
    await offline.saveProjectSlot('Backup', { ...makeProject('Local'), historySlotId });
    await reopen().saveProjectSlot('Primary', makeProject('Changed'), { expect: first });
    const raw = storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY);
    await expect(reopen().deleteProjectSlot(first.id, { expect: first })).rejects.toBeInstanceOf(LibraryNameConflictError);
    expect(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)).toBe(raw);
    expect((await reopen().loadProjectSlot(first.id))?.vehicle.name).toBe('Changed');
  });

  it('does not claim a fallback history ID or create past the combined limit', async () => {
    const { reopen, offline } = workspace();
    const project = { ...makeProject('Imported', PRESET_ESTES_ALPHA), historySlotId: 'import-owner' };
    const local = await offline.saveProjectSlot('Original', project);
    const lib = reopen();
    const copy = await lib.saveProjectSlot('Copy', project);
    expect(copy.id).not.toBe(local.id);
    for (let i = 2; i < MAX_LIBRARY_SLOTS; i++) await lib.saveProjectSlot('Item ' + i, project);
    await expect(lib.saveProjectSlot('Overflow', project)).rejects.toThrow(/full.*20/i);
    await offline.saveProjectSlot('Over limit while offline', project);
    expect(await reopen().listSavedProjects()).toHaveLength(MAX_LIBRARY_SLOTS + 1);
    expect((await lib.saveProjectSlot('Copy', project)).replaced).toBe(true);
    expect((await lib.saveProjectSlot('Original', project)).replaced).toBe(true);
  });

  it('leaves copies available after quota errors and an aborted primary delete', async () => {
    const { reopen, offline, storage } = workspace();
    const project = { ...makeProject('Imported'), historySlotId: 'archive-shared' };
    const first = await reopen().saveProjectSlot('Primary', project);
    await offline.saveProjectSlot('Backup', project);
    const original = await reopen().listSavedProjects();
    const raw = storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY);
    const write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
    await expect(reopen().deleteProjectSlot(first.id)).rejects.toThrow(/Quota/);
    await expect(reopen().saveProjectSlot('Backup', makeProject('Edit'))).rejects.toThrow(/Quota/);
    expect(await reopen().listSavedProjects()).toEqual(original);
    expect(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)).toBe(raw);
    write.mockRestore();
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(function (this: IDBObjectStore, key) {
      const result = this.get(key);
      this.transaction.abort();
      return result;
    });
    await expect(reopen().deleteProjectSlot(first.id)).rejects.toThrow(/delete failed/);
    remove.mockRestore();
    expect(await reopen().listSavedProjects()).toEqual(original);
    expect(await reopen().deleteProjectSlot(first.id)).toBe(true);
    expect(await reopen().listSavedProjects()).toMatchObject([{ name: 'Backup' }]);
  });

  it('deletes only the selected fallback when normalized names overlap', async () => {
    const { reopen, offline } = workspace();
    const db = await reopen().saveProjectSlot('Rev A', makeProject('DB'));
    const local = await offline.saveProjectSlot('Ｒｅｖ  A', makeProject('Local'));
    await expect(reopen().saveProjectSlot('Rev A', makeProject('New'), { expect: null }))
      .rejects.toBeInstanceOf(LibraryNameConflictError);
    await reopen().saveProjectSlot('Rev A', makeProject('Edited'), { expect: db });
    expect((await reopen().loadProjectSlot(local.id))?.vehicle.name).toBe('Local');
    expect(await reopen().deleteProjectSlot(local.id)).toBe(true);
    expect(await reopen().listSavedProjects()).toMatchObject([{ id: db.id, vehicleName: 'Edited' }]);
  });

  it('lists valid siblings and preserves invalid payloads and unknown entries during recovery', async () => {
    const { storage, reopen, offline } = workspace();
    const saved = await offline.saveProjectSlot('Good', makeProject('Local'));
    const map = JSON.parse(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)!);
    map.bad = { ...map[saved.id], id: 'bad', name: 'Broken', projectJson: '{' };
    map.future = { version: 2, id: 'future' };
    storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, JSON.stringify(map));
    expect(await reopen().listSavedProjects()).toHaveLength(2);
    await expect(reopen().loadProjectSlot('bad')).rejects.toBeInstanceOf(InvalidProjectError);
    expect(await reopen().deleteProjectSlot(saved.id)).toBe(true);
    expect(JSON.parse(storage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)!)).toEqual({ bad: map.bad, future: map.future });
  });

  it('keeps corrupt bytes recoverable without blocking healthy primary projects', async () => {
    const { storage, reopen } = workspace();
    const first = await reopen().saveProjectSlot('Primary', makeProject('DB'));
    storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, '{ broken');
    expect(await reopen().listSavedProjects()).toMatchObject([{ id: first.id }]);
    expect((await reopen().saveProjectSlot('Second', makeProject('DB'))).persistence).toBe('indexeddb');
    expect(await reopen().readUnreadableLibraryData()).toBe('{ broken');
  });
});

it('saves a large guided session without storing whitespace or losing samples', async () => {
  const library = createProjectLibrary({ indexedDB: new IDBFactory(), storage: null });
  const project = largeProject(5);
  expect(writeProject(project).length).toBeGreaterThan(MAX_LIBRARY_SLOT_BYTES);
  const saved = await library.saveProjectSlot('Practice copy', project);
  expect(saved.sizeBytes).toBeLessThan(MAX_LIBRARY_SLOT_BYTES);
  const reopened = await library.loadProjectSlot(saved.id);
  expect(reopened?.cases).toEqual(project.cases);
});

describe('projectLibrary — IndexedDB v2 split & v1->v2 swap/migration', () => {
  function seedV1Database(
    factory: IDBFactory,
    dbName: string,
    rows: Record<string, unknown>[],
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const req = factory.open(dbName, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('slots', { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('slots', 'readwrite');
        const store = tx.objectStore('slots');
        for (const row of rows) store.put(row);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('seed aborted')); };
      };
      req.onerror = () => reject(req.error);
    });
  }

  function inspectRawStores(
    factory: IDBFactory,
    dbName: string,
  ): Promise<{ version: number; storeNames: string[]; summaries: unknown[]; slots: unknown[] }> {
    return new Promise((resolve, reject) => {
      const req = factory.open(dbName, PROJECT_LIBRARY_DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const storeNames = Array.from(db.objectStoreNames).sort();
        const tx = db.transaction(['summaries', 'slots'], 'readonly');
        const sReq = tx.objectStore('summaries').getAll();
        const pReq = tx.objectStore('slots').getAll();
        tx.oncomplete = () => {
          const version = db.version;
          db.close();
          resolve({
            version,
            storeNames,
            summaries: Array.isArray(sReq.result) ? sReq.result : [],
            slots: Array.isArray(pReq.result) ? pReq.result : [],
          });
        };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });
  }

  it('migrates a populated v1 database atomically to v2, preserving payloads, team labels, legacy revisions, and unknown entries', async () => {
    const factory = new IDBFactory();
    const dbName = 'migrate-v1-to-v2';

    const alpha = makeProject('Alpha Migrated', PRESET_ESTES_ALPHA);
    const alphaJson = writeProject(alpha, 0);

    const teamProject: ProjectEnvelope = {
      ...makeProject('Team Rocket', PRESET_NASA_STUDENT_LAUNCH),
      team: { name: '  Aero  Club ', owner: ' Lin ', contributors: ['Sam'], history: [], reviews: [] } as unknown as ProjectEnvelope['team'],
    };
    const teamJson = writeProject(teamProject, 0);

    const unknownFuture = { version: 99, id: 'future-entry', extra: { keep: true } };

    await seedV1Database(factory, dbName, [
      {
        version: 1,
        id: 'legacy-alpha',
        name: 'Alpha Slot',
        vehicleName: 'Alpha Migrated',
        savedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
        // No revision token (legacy v1 record)
        sizeBytes: new TextEncoder().encode(alphaJson).byteLength,
        componentCount: alpha.vehicle.components.length,
        projectJson: alphaJson,
      },
      {
        version: 1,
        id: 'team-slot',
        name: 'Team Slot',
        vehicleName: 'Team Rocket',
        savedAt: '2026-01-03T00:00:00.000Z',
        updatedAt: '2026-01-04T00:00:00.000Z',
        revision: 'rev-team-1',
        sizeBytes: new TextEncoder().encode(teamJson).byteLength,
        componentCount: teamProject.vehicle.components.length,
        // Notice teamName/owner omitted on v1 row — migration must extract them into summaries
        projectJson: teamJson,
      },
      unknownFuture,
    ]);

    const lib = createProjectLibrary({ indexedDB: factory, storage: null, dbName });
    const listed = await lib.listSavedProjects();
    expect(listed.map((s) => s.id)).toEqual(['team-slot', 'legacy-alpha']);
    expect(listed[0]).toMatchObject({
      id: 'team-slot',
      name: 'Team Slot',
      revision: 'rev-team-1',
      teamName: 'Aero Club',
      owner: 'Lin',
    });
    expect(listed[1]).toMatchObject({
      id: 'legacy-alpha',
      name: 'Alpha Slot',
      savedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
    expect(listed[1].revision).toBeUndefined();

    // Payloads load identically after v1 -> v2 swap.
    expect((await lib.loadProjectSlot('legacy-alpha'))?.vehicle.name).toBe('Alpha Migrated');
    expect((await lib.loadProjectSlot('team-slot'))?.vehicle.name).toBe('Team Rocket');

    // Inspect raw IndexedDB v2 stores directly: summaries hold zero projectJson,
    // slots hold slim v2 payload records, and unknownFuture is preserved byte-for-byte.
    const raw = await inspectRawStores(factory, dbName);
    expect(raw.version).toBe(2);
    expect(raw.storeNames).toEqual(['slots', 'summaries']);
    expect(raw.summaries).toHaveLength(2);
    for (const s of raw.summaries) {
      expect(s).not.toHaveProperty('projectJson');
      expect((s as { version: number }).version).toBe(2);
    }
    const migratedPayload = raw.slots.find((r) => (r as { id: string }).id === 'legacy-alpha') as Record<string, unknown>;
    expect(Object.keys(migratedPayload).sort()).toEqual(['id', 'projectJson', 'version']);
    expect(migratedPayload.version).toBe(2);
    expect(raw.slots.find((r) => (r as { id: string }).id === 'future-entry')).toEqual(unknownFuture);

    // Updating a legacy migrated slot with timestamp-only expectation upgrades its revision cleanly.
    const updated = await lib.saveProjectSlot('Alpha Slot', makeProject('Alpha v2', PRESET_ESTES_ALPHA), {
      expect: { id: 'legacy-alpha', updatedAt: '2026-01-02T00:00:00.000Z' },
    });
    expect(updated).toMatchObject({ id: 'legacy-alpha', savedAt: '2026-01-01T00:00:00.000Z', replaced: true });
    expect(typeof updated.revision).toBe('string');
    expect((await lib.loadProjectSlot('legacy-alpha'))?.vehicle.name).toBe('Alpha v2');

    // Deleting removes from BOTH summaries and slots (no orphaned payload), leaving unknownFuture intact.
    expect(await lib.deleteProjectSlot('team-slot', { expect: listed[0] })).toBe(true);
    expect(await lib.loadProjectSlot('team-slot')).toBeNull();
    const rawAfterDelete = await inspectRawStores(factory, dbName);
    expect(rawAfterDelete.summaries.map((s) => (s as { id: string }).id)).toEqual(['legacy-alpha']);
    expect(rawAfterDelete.slots.map((s) => (s as { id: string }).id).sort()).toEqual(['future-entry', 'legacy-alpha']);
  });

  it('never touches the slots payload store during listSavedProjects', async () => {
    const factory = new IDBFactory();
    const dbName = 'zero-payload-list';
    const lib = createProjectLibrary({ indexedDB: factory, storage: null, dbName });

    await lib.saveProjectSlot('Heavy', largeProject(2));
    await lib.saveProjectSlot('Light', makeProject('Alpha', PRESET_ESTES_ALPHA));

    const txSpy = vi.spyOn(IDBDatabase.prototype, 'transaction');
    try {
      const listed = await lib.listSavedProjects();
      expect(listed).toHaveLength(2);
      expect(txSpy).toHaveBeenCalled();
      for (const [storeNames] of txSpy.mock.calls) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        expect(names).toEqual(['summaries']);
        expect(names).not.toContain('slots');
      }
    } finally {
      txSpy.mockRestore();
    }
  });

  it('handles cross-tab versionchange cleanly without blocking when another tab upgrades the DB', async () => {
    const factory = new IDBFactory();
    const dbName = 'cross-tab-versionchange';
    const lib = createProjectLibrary({ indexedDB: factory, storage: null, dbName });
    const saved = await lib.saveProjectSlot('Before Upgrade', makeProject('Rocket', PRESET_ESTES_ALPHA));

    // Simulate another tab opening version 3: lib's db.onversionchange must close
    // its v2 handle immediately rather than causing onblocked.
    await new Promise<void>((resolve, reject) => {
      const req = factory.open(dbName, 3);
      req.onblocked = () => reject(new Error('Upgrade was blocked by open connection'));
      req.onupgradeneeded = () => { /* no-op */ };
      req.onsuccess = () => {
        expect(req.result.version).toBe(3);
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });

    // Sanity-check the record is still readable at v3.
    await new Promise<void>((resolve, reject) => {
      const req = factory.open(dbName, 3);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('summaries', 'readonly');
        const getReq = tx.objectStore('summaries').get(saved.id);
        tx.oncomplete = () => {
          expect((getReq.result as { name: string }).name).toBe('Before Upgrade');
          db.close();
          resolve();
        };
      };
      req.onerror = () => reject(req.error);
    });
  });

  it('keeps summaries and slots in sync when a write transaction aborts mid-save', async () => {
    const factory = new IDBFactory();
    const dbName = 'atomic-write-abort';
    const lib = createProjectLibrary({ indexedDB: factory, storage: null, dbName });
    const first = await lib.saveProjectSlot('First', makeProject('One', PRESET_ESTES_ALPHA));

    // Abort on the second put() inside upsertByName (the slotsStore.put call).
    const origPut = IDBObjectStore.prototype.put;
    let putCalls = 0;
    const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      putCalls += 1;
      if (putCalls === 2) {
        this.transaction.abort();
        throw new Error('Simulated quota abort');
      }
      return origPut.call(this, value, key);
    });
    try {
      await expect(lib.saveProjectSlot('Second', makeProject('Two', PRESET_ESTES_ALPHA))).rejects.toThrow();
    } finally {
      putSpy.mockRestore();
    }

    const raw = await inspectRawStores(factory, dbName);
    expect(raw.summaries.map((s) => (s as { id: string }).id)).toEqual([first.id]);
    expect(raw.slots.map((s) => (s as { id: string }).id)).toEqual([first.id]);
    expect((await lib.listSavedProjects()).map((s) => s.id)).toEqual([first.id]);
  });
});
