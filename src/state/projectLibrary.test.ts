import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createProjectEnvelope, InvalidProjectError, type ProjectEnvelope } from '../formats/projectJson';
import type { StorageLike } from '../formats/projectStorage';
import { PRESET_ESTES_ALPHA, PRESET_NASA_STUDENT_LAUNCH } from './presets';
import {
  createProjectLibrary,
  MAX_LIBRARY_SLOT_BYTES,
  MAX_LIBRARY_SLOTS,
  PROJECT_LIBRARY_FALLBACK_KEY,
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
