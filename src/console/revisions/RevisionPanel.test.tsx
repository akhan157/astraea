// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { RevisionPanel } from './RevisionPanel';
import { Tooltip } from 'radix-ui';

vi.mock('../viewport/Viewport', () => ({ Viewport: () => null }));

import { DesignStage } from '../stages/Airframe';
import { consoleActions, resolveRun, type FlightPayload } from '../store';
import { designOf } from '../design';
import { useAnalysisStore } from '../../state/analysis';
import { useProjectStore } from '../../state/project';
import {
  REVISION_STORAGE_KEY,
  configureRevisionStorage,
  resetRevisionStoreForTests,
  useRevisionStore,
  type RevisionStorageLike,
} from '../../state/revisionStore';
import { requestDockTab } from '../stages/common';
import { resetConsoleState } from '../testFixtures';
import type { BodyTubeComponent } from '../../core/types';
import type { FlightRun } from '../data/contract';

function createMemoryStorage(): RevisionStorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

describe('RevisionPanel and DesignStage integration', () => {
  beforeEach(() => {
    resetConsoleState();
    configureRevisionStorage(createMemoryStorage());
    resetRevisionStoreForTests();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    configureRevisionStorage(undefined);
    resetConsoleState();
  });

  it('explains staged edits and disables restore and switching until discarded', () => {
    useRevisionStore.getState().saveCheckpoint({ label: 'Saved' });
    useProjectStore.getState().stageWorkspace('trajectory', { waiverRadiusM: 12345 });
    render(<Tooltip.Provider><RevisionPanel /></Tooltip.Provider>);
    expect(screen.getByText(/Apply or discard staged edits/)).toBeTruthy();
    const restore = screen.getByRole('button', { name: 'Restore' }) as HTMLButtonElement;
    expect(restore.disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Main' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => useProjectStore.getState().revertStudio('trajectory'));
    expect(restore.disabled).toBe(false);
  });

  it('confirms the scope of erasure and reports success only after recovery storage clears', async () => {
    const storage = createMemoryStorage();
    storage.setItem(REVISION_STORAGE_KEY, 'broken');
    configureRevisionStorage(storage);
    resetRevisionStoreForTests();
    vi.stubGlobal('indexedDB', undefined);
    render(<Tooltip.Provider><RevisionPanel /></Tooltip.Provider>);
    const erase = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset storage' }));
      expect(screen.getByText(/recovery copies for all projects/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Erase all history' }));
    };
    erase();
    expect(await screen.findByText(/Recovery copies may remain/)).toBeTruthy();
    vi.stubGlobal('indexedDB', new IDBFactory());
    erase();
    expect(await screen.findByText(/Erased revision history and recovery copies/)).toBeTruthy();
    expect(storage.getItem(REVISION_STORAGE_KEY)).toBeNull();
  });

  it('protects checkpoint and whole variant deletion with a cancellable confirmation', () => {
    requestDockTab('design', 'history');
    render(<Tooltip.Provider><DesignStage /></Tooltip.Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'New variant' }));
    fireEvent.change(screen.getByLabelText('New variant name'), { target: { value: 'Draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create variant' }));
    const ledger = () => useRevisionStore.getState().ledger;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const cancel = within(screen.getByRole('alertdialog')).getByText('Cancel');
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(ledger().revisions).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete variant Draft' }));
    const dialog = within(screen.getByRole('alertdialog'));
    expect(dialog.getByText(/1 saved checkpoint/)).toBeTruthy();
    expect(ledger().variants).toHaveLength(2);
    fireEvent.click(dialog.getByText('Delete variant'));
    expect(ledger().variants).toHaveLength(1);
    expect(ledger().revisions).toHaveLength(0);
  });

  it('creates named variants, saves persistent revisions, compares snapshots, and restores with unsaved protection', () => {
    const tube = useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent;
    const originalLength = tube.length;

    // Open the Revisions tab in the Design dock.
    requestDockTab('design', 'history');
    render(<Tooltip.Provider><DesignStage /></Tooltip.Provider>);
    const panel = within(screen.getByRole('region', { name: 'Variants and revision history' }));

    // Save baseline revision.
    fireEvent.change(panel.getByLabelText('Revision checkpoint label'), { target: { value: 'Baseline v1' } });
    fireEvent.click(panel.getByRole('button', { name: 'Save revision' }));
    expect(panel.getByText('Baseline v1')).toBeTruthy();

    // Create a named variant.
    fireEvent.click(panel.getByRole('button', { name: 'New variant' }));
    fireEvent.change(panel.getByLabelText('New variant name'), { target: { value: 'Extended airframe' } });
    fireEvent.click(panel.getByRole('button', { name: 'Create variant' }));
    expect(panel.getByRole('button', { name: 'Extended airframe' })).toBeTruthy();

    // Make an edit on the new variant (unsaved change).
    consoleActions.setComponent('nsl-bt1', { length: originalLength + 0.2 }, 'Lengthen body tube');

    // Switch filter to All variants so we can see and compare/restore Baseline v1.
    fireEvent.click(panel.getByRole('button', { name: /All variants/i }));

    // Compare Baseline v1 against current working design via Compare button -> also opens ComparePanel.
    const baselineItem = panel.getByText('Baseline v1').closest('[data-revision-id]') as HTMLElement;
    fireEvent.click(within(baselineItem).getByRole('button', { name: 'Compare' }));

    const compareRegion = within(screen.getByRole('region', { name: 'Revision comparison' }));
    expect(compareRegion.getByText(/Saved revision: Baseline v1/)).toBeTruthy();
    expect(compareRegion.getByText(`${tube.name} · Length`)).toBeTruthy();

    // Restore Baseline v1 -> triggers unsaved changes protection dialog.
    fireEvent.click(within(baselineItem).getByRole('button', { name: 'Restore' }));
    const dialog = within(panel.getByRole('alertdialog', { name: 'Unsaved changes protection' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save backup & restore' }));

    // Vehicle length should be back to original, and an auto-backup snapshot should exist.
    const restoredTube = useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent;
    expect(restoredTube.length).toBeCloseTo(originalLength, 6);
    const savedList = within(panel.getByRole('list', { name: 'Saved revision snapshots' }));
    expect(savedList.getByText(/Auto-backup before restoring "Baseline v1"/)).toBeTruthy();
  });

  it('shows temporary storage warning and JSON export when storage is unavailable', () => {
    configureRevisionStorage(null);
    resetRevisionStoreForTests();

    requestDockTab('design', 'history');
    render(<Tooltip.Provider><DesignStage /></Tooltip.Provider>);
    const panel = within(screen.getByRole('region', { name: 'Variants and revision history' }));

    expect(panel.getByText(/temporary for this session only/i)).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'Export JSON backup' }));
    expect(panel.getByLabelText('Exported revision JSON')).toBeTruthy();
  });

  it('updates current-vs-saved comparison reactively when a flight run completes and displays verification check changes and ruleset identity', () => {
    consoleActions.setWorkspace({ ruleset: 'nasa-sl' }, 'Select NASA SL ruleset');
    requestDockTab('design', 'history');
    render(<Tooltip.Provider><DesignStage /></Tooltip.Provider>);
    const panel = within(screen.getByRole('region', { name: 'Variants and revision history' }));

    // Save baseline before any flight run exists.
    fireEvent.change(panel.getByLabelText('Revision checkpoint label'), { target: { value: 'Pre-run baseline' } });
    fireEvent.click(panel.getByRole('button', { name: 'Save revision' }));

    const baselineItem = panel.getByText('Pre-run baseline').closest('[data-revision-id]') as HTMLElement;
    fireEvent.click(within(baselineItem).getByRole('button', { name: 'Compare' }));

    // Ruleset identity and verification check table should appear immediately with Needs run.
    expect(panel.getByText('Ruleset: NASA Student Launch')).toBeTruthy();
    const checkTable = within(panel.getByRole('table', { name: 'Verification check comparison' }));
    const descentRowBefore = checkTable.getByText('Descent time').closest('tr') as HTMLElement;
    expect(within(descentRowBefore).getByText('Unchanged')).toBeTruthy();

    // Now complete a matching flight run in useAnalysisStore WITHOUT touching useProjectStore.project.
    const store = useProjectStore.getState();
    const design = designOf(store.project, store.mission, store.shearPa, undefined, store.motors);
    const resolved = resolveRun(store.project, store.motors, design, store.shearPa);
    expect(resolved).not.toBeNull();
    const sha = '4'.repeat(64);
    const r = (value: number, unit: string) => ({ value, unit, confidence: 'modeled' as const });
    const fakeRun = {
      rev: 1,
      inputKey: resolved!.inputKey,
      engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
      summary: {
        validity: 'PASS',
        enveloped: true,
        offNominalExcursion: false,
        apogee: r(1480, 'm'),
        apogeeTime: r(14, 's'),
        maxSpeed: r(180, 'm/s'),
        maxMach: r(0.52, 'M'),
        maxAccelG: r(11.0, 'g'),
        railExitSpeed: r(22.5, 'm/s'),
        burnoutAltitude: r(160, 'm'),
        landingSpeed: r(5.1, 'm/s'),
        landingEnergy: r(28, 'J'),
        drift: r(180, 'm'),
        flightTime: r(120, 's'), // descent = 106 s > 90 s (NASA SL fail)
        weathercockAngleDeg: r(2.0, 'deg'),
        landingNominal: true,
      },
      events: [],
      gates: [],
    } as unknown as FlightRun;
    const payload: FlightPayload = { model: 'legacy', design, run: fakeRun, previous: null };

    act(() => {
      const token = useAnalysisStore.getState().start('flight', resolved!.inputKey);
      useAnalysisStore.getState().resolve('flight', token, payload);
    });

    // The comparison view must reactively update without any project edit.
    const metricTable = within(panel.getByRole('table', { name: 'Snapshot metric comparison' }));
    const descentMetricRow = metricTable.getByText('Descent time').closest('tr') as HTMLElement;
    expect(within(descentMetricRow).getByText('106 s')).toBeTruthy();

    const descentRowAfter = checkTable.getByText('Descent time').closest('tr') as HTMLElement;
    expect(within(descentRowAfter).getByText('Needs run')).toBeTruthy();
    expect(within(descentRowAfter).getByText('Fail')).toBeTruthy();
    expect(within(descentRowAfter).getByText('Changed')).toBeTruthy();
  });

  it('displays imported older v1 snapshots gracefully without recorded verification checks', () => {
    const saved = useRevisionStore.getState().saveCheckpoint({ label: 'Old history' });
    expect(saved).not.toBeNull();
    const rawBundle = JSON.parse(useRevisionStore.getState().exportBundleJson());
    rawBundle.ledger.revisions[0].id = 'old-v1-rev';
    rawBundle.ledger.revisions[0].label = 'Imported v1 checkpoint';
    delete rawBundle.ledger.revisions[0].verification;
    delete rawBundle.ledger.revisions[0].metrics.staticMarginCal;
    delete rawBundle.ledger.revisions[0].metrics.descentTimeS;
    delete rawBundle.ledger.revisions[0].metrics.driftM;
    delete rawBundle.ledger.revisions[0].metrics.maxSectionEnergyJ;
    expect(useRevisionStore.getState().importBundleJson(JSON.stringify(rawBundle)).ok).toBe(true);

    requestDockTab('design', 'history');
    render(<Tooltip.Provider><DesignStage /></Tooltip.Provider>);
    const panel = within(screen.getByRole('region', { name: 'Variants and revision history' }));

    const oldItem = panel.getByText('Imported v1 checkpoint').closest('[data-revision-id]') as HTMLElement;
    fireEvent.click(within(oldItem).getByRole('button', { name: 'Compare' }));

    expect(panel.getByText(/Verification checks were not recorded/i)).toBeTruthy();
    expect(panel.getByRole('table', { name: 'Verification check comparison' })).toBeTruthy();
  });
});
