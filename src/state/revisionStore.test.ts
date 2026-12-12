// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  REVISION_STORAGE_KEY,
  configureRevisionStorage,
  resetRevisionStoreForTests,
  useRevisionStore,
  type RevisionStorageLike,
} from './revisionStore';
import { readProject, writeProject } from '../formats/projectJson';
import { adoptProject, useProjectStore } from './project';
import { useAnalysisStore } from './analysis';
import { consoleActions } from '../console/store';
import { resetConsoleState } from '../console/testFixtures';
import type { BodyTubeComponent } from '../core/types';

function createMemoryStorage(): RevisionStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

describe('state/revisionStore', () => {
  let backing: ReturnType<typeof createMemoryStorage>;

  beforeEach(() => {
    resetConsoleState();
    backing = createMemoryStorage();
    configureRevisionStorage(backing);
    resetRevisionStoreForTests();
  });

  afterEach(() => {
    configureRevisionStorage(undefined);
    resetConsoleState();
  });

  it('isolates copies of the same vehicle across recovery and quota failures', () => {
    const project = useProjectStore.getState().project;
    const open = (historySlotId: string) => {
      adoptProject(readProject(writeProject({ ...project, historySlotId })));
      useRevisionStore.getState().syncForCurrentProject();
      return useRevisionStore.getState();
    };
    open('a').saveCheckpoint({ label: 'Only A' });
    expect(open('b').ledger.revisions).toHaveLength(0);
    const write = backing.setItem;
    backing.setItem = () => { throw new Error('quota'); };
    useRevisionStore.getState().saveCheckpoint({ label: 'Only B' });
    expect(open('a').ledger.revisions.map(r => r.label)).toEqual(['Only A']);
    expect(open('b').ledger.revisions.map(r => r.label)).toEqual(['Only B']);
    expect(useRevisionStore.getState().storageMode).toBe('memory');
    backing.setItem = write;
    useRevisionStore.getState().saveCheckpoint({ label: 'B again' });
    expect(useRevisionStore.getState().storageMode).toBe('localstorage');
    expect(open('a').ledger.revisions).toHaveLength(1);
    expect(open('b').ledger.revisions).toHaveLength(2);
  });

  it('compresses large histories and reads every snapshot back', () => {
    for (let i = 0; i < 8; i++) useRevisionStore.getState().saveCheckpoint({ label: 'Revision ' + i });
    expect(backing.getItem(REVISION_STORAGE_KEY)).toMatch(/^gzip-v1:/);
    resetRevisionStoreForTests();
    expect(useRevisionStore.getState().ledger.revisions).toHaveLength(8);
  });

  it('persists named variants and revision history across store reloads', () => {
    const store = useRevisionStore.getState();
    const s1 = store.saveCheckpoint({ label: 'Baseline v1', note: 'Initial config' });
    expect(s1).not.toBeNull();

    const created = useRevisionStore.getState().createVariant({ name: 'Heavy Fins', description: 'Thicker fin set' });
    expect(created.ok).toBe(true);

    // Enforces case-insensitive normalized name uniqueness.
    const dup = useRevisionStore.getState().createVariant({ name: '  heavy   fins ' });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toMatch(/already exists/i);

    // Simulate reload by re-reading from storage.
    resetRevisionStoreForTests();
    const reloaded = useRevisionStore.getState();
    expect(reloaded.ledger.variants.map((v) => v.name)).toEqual(['Main', 'Heavy Fins']);
    expect(reloaded.ledger.revisions).toHaveLength(2);
    expect(reloaded.storageMode).toBe('localstorage');
  });

  it('protects unsaved changes on restore, creates an auto-backup, and supports undo', () => {
    const tube = useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent;
    const originalLength = tube.length;

    const saved = useRevisionStore.getState().saveCheckpoint({ label: 'Original length' });
    expect(saved).not.toBeNull();

    // Edit the design so there are unsaved changes.
    consoleActions.setComponent('nsl-bt1', { length: originalLength + 0.25 }, 'Extend body tube');
    const editedLength = (useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent).length;
    expect(editedLength).toBeCloseTo(originalLength + 0.25, 6);

    // First restore attempt without confirmation flag must stop and request confirmation.
    const guarded = useRevisionStore.getState().restoreRevision(saved!.id);
    expect(guarded.ok).toBe(false);
    expect('needsConfirmation' in guarded && guarded.needsConfirmation).toBe(true);
    // Vehicle must remain untouched.
    expect((useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent).length)
      .toBeCloseTo(originalLength + 0.25, 6);

    // Confirm with backupBeforeRestore: auto-backup is saved and original length is restored.
    const restored = useRevisionStore.getState().restoreRevision(saved!.id, { backupBeforeRestore: true });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.backup?.kind).toBe('auto-backup');
    }
    expect((useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent).length)
      .toBeCloseTo(originalLength, 6);

    // Restoring is undoable via standard Ctrl+Z.
    useProjectStore.getState().undo();
    expect((useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent).length)
      .toBeCloseTo(originalLength + 0.25, 6);
  });

  it('blocks restore while a simulation is actively running', () => {
    const saved = useRevisionStore.getState().saveCheckpoint({ label: 'Pre-run' });
    expect(saved).not.toBeNull();

    useAnalysisStore.getState().start('flight', 'active-key');
    const res = useRevisionStore.getState().restoreRevision(saved!.id, { force: true });
    expect(res.ok).toBe(false);
    expect('blocked' in res && res.blocked).toBe(true);
  });

  it('promotes existing session edit checkpoints into persistent history without attaching live runs', () => {
    const tube = useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent;
    const beforeLength = tube.length;
    consoleActions.setComponent('nsl-bt1', { length: beforeLength + 0.1 }, 'Lengthen tube');

    const promoted = useRevisionStore.getState().promoteUndoCheckpoint(0, 'Before lengthen');
    expect(promoted).not.toBeNull();
    expect(promoted?.evidence.runFreshness).toBe('none');
    expect(promoted?.metrics.resultsFresh).toBe(false);
  });

  it('honestly marks storage temporary when browser storage is blocked', () => {
    configureRevisionStorage(null);
    resetRevisionStoreForTests();
    const state = useRevisionStore.getState();
    expect(state.storageMode).toBe('memory');
    expect(state.storageWarning).toMatch(/temporary/i);

    const saved = state.saveCheckpoint({ label: 'In-memory snapshot' });
    expect(saved).not.toBeNull();
    expect(useRevisionStore.getState().storageMode).toBe('memory');
  });

  it('refuses a reset when storage changes or removal fails', () => {
    backing.setItem(REVISION_STORAGE_KEY, 'broken');
    resetRevisionStoreForTests();
    backing.setItem(REVISION_STORAGE_KEY, 'replaced');
    expect(useRevisionStore.getState().clearCorruptedStorage()).toBe(false);
    expect(backing.getItem(REVISION_STORAGE_KEY)).toBe('replaced');
    resetRevisionStoreForTests();
    backing.removeItem = () => { throw new Error('blocked'); };
    expect(useRevisionStore.getState().clearCorruptedStorage()).toBe(false);
    expect(useRevisionStore.getState().storageMode).toBe('corrupted');
  });

  it('refuses to overwrite corrupted storage, preserves raw bytes, and supports explicit reset', () => {
    const corruptedBytes = '{"version":1,"projects":{"bad":CORRUPTED';
    backing.setItem(REVISION_STORAGE_KEY, corruptedBytes);
    resetRevisionStoreForTests();

    const state = useRevisionStore.getState();
    expect(state.storageMode).toBe('corrupted');
    expect(state.corruptedRaw).toBe(corruptedBytes);

    // Attempting to save must fail without overwriting the original corrupted bytes.
    const attempt = state.saveCheckpoint({ label: 'Should not clobber' });
    expect(attempt).toBeNull();
    expect(backing.getItem(REVISION_STORAGE_KEY)).toBe(corruptedBytes);

    // Explicit recovery clears corrupted storage cleanly.
    useRevisionStore.getState().clearCorruptedStorage();
    expect(useRevisionStore.getState().storageMode).toBe('localstorage');
    expect(useRevisionStore.getState().corruptedRaw).toBeNull();
    expect(useRevisionStore.getState().saveCheckpoint({ label: 'Recovered save' })).not.toBeNull();
  });
});
