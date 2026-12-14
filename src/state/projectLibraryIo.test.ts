/**
 * Browser-library open/save through projectIo, with storage responses held
 * back so the document can change underneath them (review v1.0.0 §2):
 * a late open never replaces newer edits, a late save never marks a different
 * revision saved, a memory-only save never reads as saved, and conflicts or
 * unreadable storage are reported with a recovery step.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryBackend, createProjectEnvelope, type ProjectEnvelope } from '../formats/projectJson';
import { startWorkingSession, workingSessionSlot } from './workingSession';
import { PRESET_ESTES_ALPHA } from './presets';

const held = vi.hoisted(() => ({
  save: null as null | ((...args: unknown[]) => Promise<unknown>),
  load: null as null | ((...args: unknown[]) => Promise<unknown>),
}));

vi.mock('./projectLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./projectLibrary')>();
  return {
    ...actual,
    saveProjectSlot: (...args: Parameters<typeof actual.saveProjectSlot>) => (held.save ? held.save(...args) : actual.saveProjectSlot(...args)),
    loadProjectSlot: (...args: Parameters<typeof actual.loadProjectSlot>) => (held.load ? held.load(...args) : actual.loadProjectSlot(...args)),
  };
});

import { useProjectStore } from './project';
import { openProjectFromLibrary, saveProjectToLibrary, useProjectIo } from './projectIo';
import { LibraryNameConflictError, LibraryStorageCorruptError, PROJECT_LIBRARY_FALLBACK_KEY, resetProjectLibrary, type SavedProjectResult } from './projectLibrary';
import type { StorageLike } from '../formats/projectStorage';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function rename(name: string): void {
  const store = useProjectStore.getState();
  store.editProject({ label: `Rename ${name}`, key: `rename:${name}`, project: { ...store.project, vehicle: { ...store.project.vehicle, name } } });
}

function envelope(name: string): ProjectEnvelope {
  return createProjectEnvelope({ vehicle: { ...structuredClone(PRESET_ESTES_ALPHA), name } });
}

function savedResult(name: string, extra: Partial<SavedProjectResult> = {}): SavedProjectResult {
  const now = new Date().toISOString();
  return { id: 'slot-1', name, vehicleName: name, savedAt: now, updatedAt: now, sizeBytes: 10, componentCount: 1, temporary: false, persistence: 'indexeddb', replaced: false, ...extra };
}

const memoryStorage = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
};

beforeEach(() => {
  held.save = null;
  held.load = null;
  resetProjectLibrary({ indexedDB: null, storage: memoryStorage() });
  useProjectStore.getState().newProject();
  useProjectIo.setState({ report: null, status: null });
  rename('Working Rocket');
});

afterEach(() => {
  resetProjectLibrary();
});

describe('library save', () => {
  it('marks the project saved when the document is unchanged', async ({ onTestFinished }) => {
    const storage = createMemoryBackend();
    const controller = await startWorkingSession(storage, 60000);
    onTestFinished(controller.stop);
    const outcome = await saveProjectToLibrary('Rev A');
    expect(outcome.status).toMatchObject({ kind: 'ok', message: 'Saved “Rev A” to browser library' });
    expect(useProjectStore.getState().file.kind).toBe('saved');
    expect((await workingSessionSlot(storage).load())?.project.vehicle.name).toBe('Working Rocket');
    rename('Second revision');
    const again = await saveProjectToLibrary('rev a');
    expect((await workingSessionSlot(storage).load())?.project.vehicle.name).toBe('Second revision');
    expect(again.status.message).toBe('Replaced “rev a” in browser library');
  });

  it('a late save never marks an edited document saved', async () => {
    const gate = deferred<SavedProjectResult>();
    held.save = () => gate.promise;
    const pending = saveProjectToLibrary('Rev A');
    rename('Edited while saving');
    gate.resolve(savedResult('Rev A'));
    const outcome = await pending;
    expect(useProjectStore.getState().file.kind).toBe('dirty-unsaved');
    expect(outcome.status.message).toMatch(/earlier snapshot.*current changes are not saved yet/);
  });

  it('a late save after switching projects neither marks the new project saved nor reports into it', async () => {
    const gate = deferred<SavedProjectResult>();
    held.save = () => gate.promise;
    const pending = saveProjectToLibrary('Rev A');
    useProjectStore.getState().newProject();
    const fileBefore = useProjectStore.getState().file;
    gate.resolve(savedResult('Rev A'));
    await pending;
    expect(useProjectStore.getState().file).toEqual(fileBefore);
    expect(useProjectIo.getState().status).toBeNull();
  });

  it('keeps the unsaved status and offers a file copy when storage is blocked', async () => {
    const blocked: StorageLike = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
    resetProjectLibrary({ indexedDB: null, storage: blocked });
    const outcome = await saveProjectToLibrary('Rev A');
    expect(outcome.saved?.temporary).toBe(true);
    expect(outcome.status).toMatchObject({ kind: 'info', recovery: 'save-file' });
    expect(outcome.status.message).toMatch(/only in this tab’s memory/);
    expect(useProjectStore.getState().file.kind).toBe('dirty-unsaved');
  });

  it('reports a same-name conflict without overwriting and returns the conflicting slot', async () => {
    held.save = async () => { throw new LibraryNameConflictError(savedResult('Rev A', { id: 'other-tab' })); };
    const outcome = await saveProjectToLibrary('Rev A', { expect: null });
    expect(outcome.conflict?.id).toBe('other-tab');
    expect(outcome.status.kind).toBe('error');
    expect(outcome.status.message).toMatch(/already exists.*Nothing was overwritten.*Project menu/);
    expect(useProjectStore.getState().file.kind).toBe('dirty-unsaved');
  });

  it('refuses to save over an unreadable fallback store and offers its bytes for recovery', async () => {
    const storage = memoryStorage();
    storage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, '{ corrupt');
    resetProjectLibrary({ indexedDB: null, storage });
    const outcome = await saveProjectToLibrary('Rev A');
    expect(outcome.status).toMatchObject({ kind: 'error', recovery: 'download-library-data' });
    expect(storage.data.get(PROJECT_LIBRARY_FALLBACK_KEY)).toBe('{ corrupt');
    held.save = async () => { throw new LibraryStorageCorruptError('x'); };
    expect((await saveProjectToLibrary('Rev B')).status.recovery).toBe('download-library-data');
  });
});

describe('library open', () => {
  it('a late open never replaces edits made while storage was slow', async () => {
    const gate = deferred<ProjectEnvelope | null>();
    held.load = () => gate.promise;
    const pending = openProjectFromLibrary({ id: 'slot-1', name: 'Rev A' });
    rename('Edited while opening');
    gate.resolve(envelope('Stored Rev A'));
    const status = await pending;
    expect(useProjectStore.getState().project.vehicle.name).toBe('Edited while opening');
    expect(status.kind).toBe('cancelled');
  });

  it('an older open that finishes last never replaces the newer one', async () => {
    const first = deferred<ProjectEnvelope | null>();
    const second = deferred<ProjectEnvelope | null>();
    const gates = [first, second];
    held.load = () => gates.shift()!.promise;
    const older = openProjectFromLibrary({ id: 'a', name: 'Older' });
    const newer = openProjectFromLibrary({ id: 'b', name: 'Newer' });
    second.resolve(envelope('Newer rocket'));
    await newer;
    expect(useProjectStore.getState().project.vehicle.name).toBe('Newer rocket');
    first.resolve(envelope('Older rocket'));
    await older;
    expect(useProjectStore.getState().project.vehicle.name).toBe('Newer rocket');
    expect(useProjectIo.getState().status?.message).toBe('Opened “Newer” from browser library');
  });

  it('opens a stored slot when nothing changed meanwhile', async () => {
    const saved = await saveProjectToLibrary('Rev A');
    rename('Something else');
    const status = await openProjectFromLibrary(saved.saved!);
    expect(useProjectStore.getState().project.historySlotId).toBe(saved.saved!.id);
    expect(status).toMatchObject({ kind: 'ok', message: 'Opened “Rev A” from browser library' });
    expect(useProjectStore.getState().project.vehicle.name).toBe('Working Rocket');
  });
});
