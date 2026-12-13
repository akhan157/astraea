// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REVISION_STORAGE_KEY,
  configureRevisionStorage,
  resetRevisionStoreForTests,
  useRevisionStore,
  type RevisionStorageLike,
} from './revisionStore';
import { IDBFactory } from 'fake-indexeddb';
import { backUpHistory, readHistoryBackup } from './revisionBackup';
import { readProject, writeProject } from '../formats/projectJson';
import { adoptProject, resolveMotorSpec, serializeProject, useProjectStore } from './project';
import { parseSnapshotEnvelope } from '../application/revisions';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import { useAnalysisStore } from './analysis';
import { consoleActions } from '../console/store';
import { resetConsoleState } from '../console/testFixtures';
import type { BodyTubeComponent } from '../core/types';
import type { FlightRun } from '../console/data/contract';
import type { LiftoffStability } from '../console/data/liftoffStability';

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
    vi.stubGlobal('indexedDB', new IDBFactory());
    resetConsoleState();
    backing = createMemoryStorage();
    configureRevisionStorage(backing);
    resetRevisionStoreForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    configureRevisionStorage(undefined);
    resetConsoleState();
  });

  describe('captured project records', () => {
    const project = useProjectStore.getState;
    const revisions = useRevisionStore.getState;

    beforeEach(() => project().loadPreset('estesAlpha'));

    function editRecord(scale: number) {
      const id = project().project.workspace.motorId;
      const curve = CERTIFIED_MOTORS[id].thrustCurve.map(p => ({ ...p, thrust: p.thrust * scale }));
      expect(project().stageCurve('propulsion', id, curve)).toBe(true);
      project().applyStudio('propulsion');
      return curve;
    }

    it.each(['restore', 'switch'])('%s commits records atomically across undo and redo', action => {
      const id = project().project.workspace.motorId;
      const first = editRecord(0.85);
      const saved = revisions().saveCheckpoint({ label: 'First' })!;
      if (action === 'switch') expect(revisions().createVariant({ name: 'Second' }).ok).toBe(true);
      const second = editRecord(0.95);
      const check = (expected: typeof first) => {
        expect(resolveMotorSpec(id, project().motors)?.thrustCurve).toEqual(expected);
        const records = readProject(serializeProject()).motorRecords.filter(record => record.id === id);
        expect(records).toHaveLength(1);
        expect(records[0].motor.thrustCurve).toEqual(expected);
      };
      const changed = vi.fn();
      const unsubscribe = useProjectStore.subscribe(changed);
      const result = action === 'switch'
        ? revisions().switchVariant(saved.variantId, { force: true })
        : revisions().restoreRevision(saved.id, { force: true });
      unsubscribe();
      expect(result.ok).toBe(true);
      expect(changed).toHaveBeenCalledTimes(1);
      check(first);
      project().undo();
      check(second);
      project().redo();
      check(first);
    });

    it('clears a newer override when restoring a bundled record', () => {
      const saved = revisions().saveCheckpoint({ label: 'Original' })!;
      const original = readProject(serializeProject()).motorRecords;
      editRecord(0.95);
      const edited = readProject(serializeProject()).motorRecords;
      expect(revisions().restoreRevision(saved.id, { force: true }).ok).toBe(true);
      expect(readProject(serializeProject()).motorRecords).toEqual(original);
      project().undo();
      expect(readProject(serializeProject()).motorRecords).toEqual(edited);
      project().redo();
      expect(readProject(serializeProject()).motorRecords).toEqual(original);
    });

    it.each(['promote', 'branch'])('%s serializes the captured registry and cleared override', action => {
      const initial = project().project;
      adoptProject({ ...initial, finShearModulusPa: 1e9 });
      project().editProject({ label: 'Clear', key: 'clear', project: project().project, shearPa: undefined });
      editRecord(0.85);
      const expected = readProject(serializeProject());
      editRecord(0.95);
      const undoIndex = project().past.length - 1;
      const branch = action === 'branch'
        ? revisions().createVariant({ name: 'Earlier', source: { kind: 'undo-checkpoint', undoIndex } })
        : null;
      const snapshot = branch === null ? revisions().promoteUndoCheckpoint(undoIndex) : branch.ok ? branch.snapshot : null;
      expect(snapshot).toBeTruthy();
      const parsed = parseSnapshotEnvelope(snapshot!);
      expect(parsed.motorRecords).toEqual(expected.motorRecords);
      expect(parsed.finShearModulusPa).toBeUndefined();
      expect(readProject(serializeProject()).motorRecords).not.toEqual(expected.motorRecords);
    });
  });

  it.each([false, true])('refuses stale writes with a populated base of %s', populated => {
    if (populated) useRevisionStore.getState().saveCheckpoint({ label: 'Shared' });
    const stale = useRevisionStore.getState();
    stale.saveCheckpoint({ label: 'Tab A' });
    const bytes = backing.getItem(REVISION_STORAGE_KEY);
    useRevisionStore.setState(stale);
    expect(stale.saveCheckpoint({ label: 'Tab B' })).toBeNull();
    expect(useRevisionStore.getState().lastError).toMatch(/another tab.*reload/i);
    expect(useRevisionStore.getState().ledger).toBe(stale.ledger);
    expect(backing.getItem(REVISION_STORAGE_KEY)).toBe(bytes);
  });

  it('rechecks storage after encoding and before overwriting the shared map', () => {
    const read = backing.getItem;
    let reads = 0;
    backing.getItem = key => {
      if (++reads === 2) backing.setItem(key, 'changed during save');
      return read(key);
    };
    expect(useRevisionStore.getState().saveCheckpoint({ label: 'Stale' })).toBeNull();
    expect(read(REVISION_STORAGE_KEY)).toBe('changed during save');
  });

  it('rechecks corrupt bytes after asynchronous recovery erasure', async () => {
    backing.setItem(REVISION_STORAGE_KEY, 'broken');
    resetRevisionStoreForTests();
    const pending = useRevisionStore.getState().clearCorruptedStorage();
    backing.setItem(REVISION_STORAGE_KEY, 'changed during reset');
    expect(await pending).toBe(false);
    expect(backing.getItem(REVISION_STORAGE_KEY)).toBe('changed during reset');
    expect(useRevisionStore.getState().lastError).toMatch(/history changed/i);
  });

  it('does not advance the durable base when a quota failure leaves edits in memory', () => {
    const save = useRevisionStore.getState().saveCheckpoint;
    save({ label: 'Base' });
    const base = useRevisionStore.getState();
    const write = backing.setItem;
    backing.setItem = () => { throw new Error('quota'); };
    save({ label: 'Temporary' });
    const temporary = useRevisionStore.getState();
    backing.setItem = write;
    useRevisionStore.setState(base);
    save({ label: 'Other tab' });
    useRevisionStore.setState(temporary);
    expect(save({ label: 'Retry' })).toBeNull();
    expect(useRevisionStore.getState().ledger).toBe(temporary.ledger);
    resetRevisionStoreForTests();
    expect(useRevisionStore.getState().ledger.revisions.at(-1)?.label).toBe('Other tab');
  });

  it('refuses overflow and conflicting IDs atomically while accepting exact duplicates', () => {
    useRevisionStore.getState().saveCheckpoint({ label: 'Keep' });
    const { ledger, importBundleJson, exportBundleJson } = useRevisionStore.getState();
    const original = backing.getItem(REVISION_STORAGE_KEY);
    expect(importBundleJson(exportBundleJson())).toEqual({ ok: true, importedCount: 0 });
    const bundle = JSON.parse(exportBundleJson());
    const revision = bundle.ledger.revisions[0];
    bundle.ledger.revisions = Array.from({ length: 100 }, (_, i) => ({
      ...revision, id: 'old-' + i, createdAt: '2000-01-01T00:00:00.000Z',
    }));
    expect(importBundleJson(JSON.stringify(bundle))).toMatchObject({ ok: false, error: expect.stringMatching(/limit/) });
    bundle.ledger.revisions = [{ ...revision, label: 'Different' }];
    expect(importBundleJson(JSON.stringify(bundle))).toMatchObject({ ok: false, error: expect.stringMatching(/revision ID/) });
    bundle.ledger.variants[0].name = 'Other';
    expect(importBundleJson(JSON.stringify(bundle))).toMatchObject({ ok: false, error: expect.stringMatching(/variant ID/) });
    expect(useRevisionStore.getState().ledger).toBe(ledger);
    expect(backing.getItem(REVISION_STORAGE_KEY)).toBe(original);
  });

  it('accepts exactly 100 revisions without moving the local head and refuses further additions', () => {
    const store = useRevisionStore.getState();
    const saved = store.saveCheckpoint({ label: 'Keep head' })!;
    const bundle = JSON.parse(store.exportBundleJson());
    bundle.ledger.revisions = Array.from({ length: 99 }, (_, i) => ({
      ...saved, id: 'old-' + i, createdAt: '2000-01-01T00:00:00.000Z',
    }));
    bundle.ledger.variants[0].headRevisionId = 'old-98';
    expect(store.importBundleJson(JSON.stringify(bundle))).toEqual({ ok: true, importedCount: 99 });
    const { ledger } = useRevisionStore.getState();
    expect(ledger.variants[0].headRevisionId).toBe(saved.id);
    expect(ledger.revisions).toHaveLength(100);
    expect(store.saveCheckpoint({ label: 'Extra' })).toBeNull();
    expect(store.createVariant({ name: 'Extra' }).ok).toBe(false);
    expect(store.restoreRevision(saved.id, { backupBeforeRestore: true }).ok).toBe(false);
    expect(useRevisionStore.getState().ledger).toBe(ledger);
  });

  it('blocks forced restores, backups and variant switches until staged edits are resolved', () => {
    const store = useRevisionStore.getState();
    const target = store.saveCheckpoint({ label: 'Before' })!;
    store.createVariant({ name: 'Second' });
    const before = useRevisionStore.getState().ledger;
    const project = useProjectStore.getState();
    project.stageWorkspace('trajectory', { waiverRadiusM: 12345 });
    for (const options of [{ force: true }, { backupBeforeRestore: true }]) {
      expect(store.restoreRevision(target.id, options)).toMatchObject({ blocked: true });
      expect(store.switchVariant(target.variantId, options)).toMatchObject({ blocked: true });
    }
    expect(useRevisionStore.getState().ledger).toBe(before);
    expect(useProjectStore.getState().project).toBe(project.project);
    expect(useProjectStore.getState().drafts.trajectory.workspace.waiverRadiusM).toBe(12345);
    project.revertStudio('trajectory');
    expect(store.restoreRevision(target.id, { force: true }).ok).toBe(true);
  });

  it('keeps corrupt bytes on recovery failure and clears pending backups and RAM on retry', async () => {
    configureRevisionStorage(null);
    useRevisionStore.getState().saveCheckpoint({ label: 'Temporary' });
    const { ledger } = useRevisionStore.getState();
    configureRevisionStorage(backing);
    backing.setItem(REVISION_STORAGE_KEY, 'broken');
    backing.setItem('unrelated', 'keep');
    const reload = () => {
      useRevisionStore.setState({ loadedEpoch: -1 });
      useRevisionStore.getState().syncForCurrentProject();
    };
    reload();
    const clear = useRevisionStore.getState().clearCorruptedStorage;
    vi.stubGlobal('indexedDB', undefined);
    expect(await clear()).toBe(false);
    expect(backing.getItem(REVISION_STORAGE_KEY)).toBe('broken');
    vi.stubGlobal('indexedDB', new IDBFactory());
    const pending = backUpHistory(ledger);
    expect(await clear()).toBe(true);
    await pending;
    reload();
    expect(useRevisionStore.getState().ledger.revisions).toHaveLength(0);
    expect(await readHistoryBackup(ledger.projectKey)).toBeNull();
    expect(backing.getItem('unrelated')).toBe('keep');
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

  it('refuses a reset when storage changes or removal fails', async () => {
    backing.setItem(REVISION_STORAGE_KEY, 'broken');
    resetRevisionStoreForTests();
    backing.setItem(REVISION_STORAGE_KEY, 'replaced');
    expect(await useRevisionStore.getState().clearCorruptedStorage()).toBe(false);
    expect(backing.getItem(REVISION_STORAGE_KEY)).toBe('replaced');
    resetRevisionStoreForTests();
    backing.removeItem = () => { throw new Error('blocked'); };
    expect(await useRevisionStore.getState().clearCorruptedStorage()).toBe(false);
    expect(useRevisionStore.getState().storageMode).toBe('corrupted');
  });

  it('refuses to overwrite corrupted storage, preserves raw bytes, and supports explicit reset', async () => {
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
    expect(await useRevisionStore.getState().clearCorruptedStorage()).toBe(true);
    expect(useRevisionStore.getState().storageMode).toBe('localstorage');
    expect(useRevisionStore.getState().corruptedRaw).toBeNull();
    expect(useRevisionStore.getState().saveCheckpoint({ label: 'Recovered save' })).not.toBeNull();
  });

  it('preserves original results, provenance, and verification when branching from a saved checkpoint', () => {
    const sha = '9'.repeat(64);
    const r = (value: number, unit: string) => ({ value, unit, confidence: 'modeled' as const });
    const fakeRun = {
      rev: 1,
      engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
      summary: {
        validity: 'PASS',
        enveloped: true,
        offNominalExcursion: false,
        apogee: r(1520, 'm'),
        apogeeTime: r(14.5, 's'),
        maxSpeed: r(185, 'm/s'),
        maxMach: r(0.55, 'M'),
        maxAccelG: r(12.2, 'g'),
        railExitSpeed: r(23.0, 'm/s'),
        burnoutAltitude: r(180, 'm'),
        landingSpeed: r(5.4, 'm/s'),
        landingEnergy: r(30, 'J'),
        drift: r(140, 'm'),
        flightTime: r(82.5, 's'),
        weathercockAngleDeg: r(1.8, 'deg'),
        landingNominal: true,
      },
      events: [],
      gates: [],
    } as unknown as FlightRun;

    const liftoff: LiftoffStability = {
      margin: r(2.25, 'cal'),
      loadedCg: r(1.1, 'm'),
      geometry: r(2.7, 'cal'),
      motorDesignation: 'K550W',
    };

    const baseline = useRevisionStore.getState().saveCheckpoint({
      label: 'Qualified baseline',
      liveRun: {
        freshness: 'current',
        inputKey: 'input-key-baseline',
        run: fakeRun,
        engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
        liftoffStability: liftoff,
      },
    });
    expect(baseline).not.toBeNull();
    expect(baseline?.metrics.resultsFresh).toBe(true);
    expect(baseline?.metrics.apogeeM).toBe(1520);
    expect(baseline?.metrics.staticMarginCal).toBeCloseTo(2.25, 6);
    expect(baseline?.metrics.descentTimeS).toBeCloseTo(68, 6);
    expect(baseline?.evidence.engineIdentity?.sha256).toBe(sha);
    expect(baseline?.verification?.evaluated).toBe(true);

    // Edit the live design so the live workspace no longer matches the checkpoint.
    const tube = useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent;
    consoleActions.setComponent('nsl-bt1', { length: tube.length + 0.2 }, 'Lengthen after baseline');

    // Branch a new variant directly from the saved checkpoint.
    const branched = useRevisionStore.getState().createVariant({
      name: 'Checkpoint branch',
      source: { kind: 'revision', revisionId: baseline!.id },
    });
    expect(branched.ok).toBe(true);
    if (!branched.ok) return;

    expect(branched.snapshot.parentId).toBe(baseline!.id);
    expect(branched.snapshot.kind).toBe('variant-branch');
    expect(branched.snapshot.contentHash).toBe(baseline!.contentHash);
    expect(branched.snapshot.metrics).toEqual(baseline!.metrics);
    expect(branched.snapshot.evidence).toEqual(baseline!.evidence);
    expect(branched.snapshot.verification).toEqual(baseline!.verification);

    // Reload from storage to confirm persisted round-trip preserves everything.
    resetRevisionStoreForTests();
    const reloadedSnap = useRevisionStore.getState().ledger.revisions.find((rev) => rev.id === branched.snapshot.id);
    expect(reloadedSnap?.metrics).toEqual(baseline!.metrics);
    expect(reloadedSnap?.evidence).toEqual(baseline!.evidence);
    expect(reloadedSnap?.verification).toEqual(baseline!.verification);
  });

  it('imports older v1 bundles without verification or new metric fields cleanly', () => {
    const saved = useRevisionStore.getState().saveCheckpoint({ label: 'Legacy checkpoint' });
    expect(saved).not.toBeNull();
    const rawBundle = JSON.parse(useRevisionStore.getState().exportBundleJson());
    rawBundle.ledger.revisions[0].id = 'legacy-rev-1';
    delete rawBundle.ledger.revisions[0].verification;
    delete rawBundle.ledger.revisions[0].metrics.staticMarginCal;
    delete rawBundle.ledger.revisions[0].metrics.descentTimeS;
    delete rawBundle.ledger.revisions[0].metrics.driftM;
    delete rawBundle.ledger.revisions[0].metrics.maxSectionEnergyJ;

    const imported = useRevisionStore.getState().importBundleJson(JSON.stringify(rawBundle));
    expect(imported).toEqual({ ok: true, importedCount: 1 });
    const rev = useRevisionStore.getState().ledger.revisions.find((r) => r.id === 'legacy-rev-1');
    expect(rev).toBeDefined();
    expect(rev?.verification).toBeUndefined();
    expect(rev?.metrics.staticMarginCal).toBeNull();
    expect(rev?.metrics.descentTimeS).toBeNull();
  });
});
