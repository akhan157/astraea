// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ModelStatusPanel, engineAttribution } from './ModelStatusPanel';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { designOf, useConsoleJobs } from '../store';
import type { EngineIdentity } from '../../engine/identity';
import { LEGACY_FLIGHT_MODEL } from '../../application/flightModel';
import type { DragCalibration } from '../../application/dragCalibration';
import { stubEngine, resetConsoleState, consoleJobStub } from '../testFixtures';

let teardown: () => void;
beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState();
  consoleJobStub();
  useProjectStore.getState().loadPreset('estesAlpha');
});
afterEach(() => {
  cleanup();
  teardown();
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  vi.restoreAllMocks();
});

const panel = () => screen.getByRole('region', { name: 'Model and evidence status' });

const fit = (binding?: Record<string, string>, inputKey?: string, engineIdentity?: EngineIdentity): DragCalibration => ({
  scale: 0.9,
  ...(binding === undefined ? {} : { fitProvenance: { flightModelBinding: binding, uncalibratedRunKey: inputKey, ...(engineIdentity === undefined ? {} : { engineIdentity }) } }),
} as unknown as DragCalibration);

describe('model & evidence status panel', () => {
  it('warns when ensemble drag was refused', () => {
    useAnalysisStore.setState((state) => ({ completed: { ...state.completed, ensemble: {
      kind: 'ensemble', status: 'completed', inputKey: 'key', token: 1, startedAt: '', finishedAt: '', error: null,
      payload: { dispersion: { axialDrag: 'legacy 25-station Mach drag tables; legacy drag used (refused: fins)', physicsOptions: { flightDragSource: 'calibrated' } } },
    } as never } }));
    render(<ModelStatusPanel />);
    expect(panel().querySelector('[data-row="axial-drag"]')?.textContent).toContain('Built-up drag was requested but not used for this rocket.');
  });

  it('states the resolved model contract without presenting it as a qualification', () => {
    render(<ModelStatusPanel />);
    const region = panel();
    expect(region.querySelector('[data-model-id]')!.textContent).toBe(LEGACY_FLIGHT_MODEL.modelId);
    expect(region.textContent).toContain(LEGACY_FLIGHT_MODEL.environmentId);
    expect(region.textContent).toContain(LEGACY_FLIGHT_MODEL.mechanicalModelId);
    expect(region.textContent).toContain(LEGACY_FLIGHT_MODEL.calibrationPolicyId);
    expect(region.textContent).toContain('not an executable');
    expect(region.textContent).not.toContain('Explicitly selected');
    expect(region.textContent).toContain('Legacy model contract');
    expect(region.textContent).not.toMatch(/qualified model|validated model|\bPASS\b/);
    const claim = region.querySelector('[data-validation-claim]');
    expect(claim?.textContent).toContain('Astraea default built-up model');
    expect(claim?.textContent).toContain('B15–B27');
    expect(claim?.textContent).toContain('B32–B38');
    expect(claim?.textContent).toMatch(/not flight approval/i);
    expect(region.querySelector('a[href*="docs/accuracy.md"]')).toBeTruthy();
  });

  it('states every engine-attribution outcome exactly, including the unreachable-in-stub same branch', () => {
    // The test engine reports kind 'test-engine' with a null checksum, so a
    // 'same' comparison cannot be seeded through the stub; the pure mapping is
    // the authoritative wording and all four states are pinned here.
    expect(engineAttribution('same', true)).toBe('Matches the current engine bytes.');
    expect(engineAttribution('different', true)).toBe('Different engine — differences may not be from the design alone.');
    expect(engineAttribution('unknown', true)).toBe('Engine match unknown — differences may not be from the design alone.');
    expect(engineAttribution('same', false)).toBe('Run a simulation to compare engine identity.');
  });

  it('renders honest attribution for recorded runs and warns unless same', async () => {
    const view = render(<ModelStatusPanel />);
    const region = panel();
    expect(region.textContent).toContain('no completed run recorded');
    expect(region.textContent).toContain('Run a simulation to compare engine identity.');
    expect(region.querySelector('[data-engine-attribution]')!.getAttribute('data-engine-tone')).toBe('muted');

    await act(async () => { await useConsoleJobs.getState().run(); });
    const seed = (engineIdentity: EngineIdentity | undefined) => {
      const completed = useAnalysisStore.getState().completed;
      const record = completed.flight!;
      const payload = structuredClone(record.payload) as { run: { engineIdentity?: EngineIdentity } };
      if (engineIdentity === undefined) delete payload.run.engineIdentity;
      else payload.run.engineIdentity = engineIdentity;
      useAnalysisStore.setState({ completed: { ...completed, flight: { ...record, payload } } });
    };
    seed({ kind: 'production-rust-wasm', sha256: 'a'.repeat(64) });
    view.rerender(<ModelStatusPanel />);
    expect(panel().querySelector('[data-engine-attribution]')!.textContent)
      .toBe(engineAttribution('different', true));
    expect(panel().querySelector('[data-engine-attribution]')!.getAttribute('data-engine-tone')).toBe('warn');

    seed({ kind: 'test-engine', sha256: null });
    view.rerender(<ModelStatusPanel />);
    expect(panel().querySelector('[data-engine-attribution]')!.textContent)
      .toBe(engineAttribution('unknown', true));
    expect(panel().querySelector('[data-engine-attribution]')!.getAttribute('data-engine-tone')).toBe('warn');

    seed(undefined);
    view.rerender(<ModelStatusPanel />);
    expect(panel().querySelector('[data-engine-attribution]')!.textContent)
      .toBe(engineAttribution('unknown', true));
    expect(panel().querySelector('[data-engine-attribution]')!.getAttribute('data-engine-tone')).toBe('warn');
  });

  it('distinguishes no artifact, active legacy fit, bound fit and inactive foreign fit', async () => {
    const { rerender } = render(<ModelStatusPanel />);
    expect(panel().textContent).toContain('None (using model drag).');

    const set = (calibration: DragCalibration | undefined) =>
      useProjectStore.setState({ project: { ...useProjectStore.getState().project, dragCalibration: calibration } });

    set(fit());
    rerender(<ModelStatusPanel />);
    expect(panel().querySelector('[data-calibration-binding]')!.getAttribute('data-calibration-binding')).toBe('legacy-unverified');
    expect(panel().textContent).toContain('not a validation of the model');

    const state = useProjectStore.getState();
    const currentKey = designOf(state.project, state.mission).calibrationFitInputKey!;
    set(fit({ ...LEGACY_FLIGHT_MODEL }, currentKey));
    rerender(<ModelStatusPanel />);
    expect(panel().querySelector('[data-calibration-binding]')!.getAttribute('data-calibration-binding')).toBe('bound');

    set(fit({ ...LEGACY_FLIGHT_MODEL, modelId: 'candidate-future' }, currentKey));
    rerender(<ModelStatusPanel />);
    expect(panel().querySelector('[data-calibration-binding]')!.getAttribute('data-calibration-binding')).toBe('incompatible');
    expect(panel().textContent).toContain('does not affect runs');

    // A recorded engine identity must match exactly: the test engine has no
    // SHA-256, so this is pending and the scale is not dispatched.
    set(fit({ ...LEGACY_FLIGHT_MODEL }, currentKey, { kind: 'test-engine', sha256: null }));
    rerender(<ModelStatusPanel />);
    await waitFor(() => expect(panel().querySelector('[data-calibration-binding]')!.getAttribute('data-calibration-binding')).toBe('bound-engine-unknown'));
    expect(panel().textContent).toContain('cannot be verified');

    set(fit({ ...LEGACY_FLIGHT_MODEL }, currentKey, { kind: 'production-rust-wasm', sha256: 'a'.repeat(64) }));
    rerender(<ModelStatusPanel />);
    await waitFor(() => expect(panel().querySelector('[data-calibration-binding]')!.getAttribute('data-calibration-binding')).toBe('bound-engine-different'));
    expect(panel().textContent).toContain('differs from this engine');
  });

  it('opens third-party notices in an accessible in-app dialog on desktop instead of a same-origin target=_blank link', async () => {
    render(<ModelStatusPanel />);
    expect(panel().querySelector('a[href="../third-party-notices.txt"][target="_blank"]')).toBeTruthy();
    cleanup();

    (window as unknown as { __TAURI__?: unknown }).__TAURI__ = {};
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('THIRD-PARTY NOTICES\nApache-2.0\n', { status: 200 }),
    );
    render(<ModelStatusPanel />);
    expect(panel().querySelector('a[href="../third-party-notices.txt"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Third-party notices' }));

    const dialog = await screen.findByRole('dialog', { name: 'Third-party notices' });
    await waitFor(() => expect(dialog.textContent).toContain('THIRD-PARTY NOTICES'));
    expect(fetchSpy).toHaveBeenCalledWith('../third-party-notices.txt');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Third-party notices' })).toBeNull();
  });
});
