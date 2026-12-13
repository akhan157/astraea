import { describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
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
