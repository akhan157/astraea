// @vitest-environment jsdom
/**
 * Integration tests for Issue #14 (field / recovery radius drift & Monte Carlo
 * containment checks) and Issue #17 bullet #17 (customizable apogee tolerance %).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MissionStage } from './Mission';
import { VerifyStage } from './Verify';
import { RunSummaryStrip } from './RunSummary';
import { TOOL } from '../../frontends/tools';
import { copilotProfile } from '../shell/CopilotPanel';
import { goalMiss } from '../../frontends/neon4/layout';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { useSessionStore } from '../../state/session';
import { useOnboardingStore } from '../shell/onboardingState';
import { consoleActions, currentRunKey, designOf, type FlightPayload } from '../store';
import { toFlightRun } from '../data/adapter';
import { stableStringify } from '../../application/caseResolver';
import { createProjectEnvelope, readProject, writeProject } from '../../formats/projectJson';
import { consoleJobStub, flightResult, resetConsoleState, stubEngine } from '../testFixtures';

let teardown: () => void;
const initialMode = useOnboardingStore.getState().interfaceMode;

beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState({ defaultFlightDrag: true });
  useOnboardingStore.setState({ interfaceMode: 'advanced' });
  useSessionStore.getState().setUnits('metric');
  consoleJobStub();
});

afterEach(() => {
  cleanup();
  teardown();
  useOnboardingStore.setState({ interfaceMode: initialMode });
  useSessionStore.getState().setUnits('metric');
});

function commitRun(overrides: Parameters<typeof flightResult>[0] = {}): string {
  const store = useProjectStore.getState();
  const design = designOf(store.project, store.mission, store.shearPa, undefined, store.motors);
  const inputKey = currentRunKey();
  if (inputKey === null) throw new Error('case is not runnable');
  const token = useAnalysisStore.getState().start('flight', inputKey);
  const payload: FlightPayload = {
    design,
    run: toFlightRun(flightResult(overrides), design.vehicle, 'certified', inputKey, store.project.revision, 1),
    previous: null,
  };
  useAnalysisStore.getState().resolve('flight', token, payload);
  return inputKey;
}

function commitEnsemble(distancesM: number[]): void {
  const workspace = useProjectStore.getState().project.workspace;
  const key = `${currentRunKey() ?? 'invalid'}|ensemble:${stableStringify(workspace.ensemble)}`;
  const runs = distancesM.map((x, i) => ({
    runIndex: i,
    outcome: 'supported-nominal-terminal' as const,
    endpoint: { x, y: 0 },
    terminated: true,
    terminationReason: 'touchdown',
    touchdownNominal: true,
    validity: 'PASS',
    enveloped: true,
    offNominalExcursion: false,
    failureMessage: null,
    apogeeM: 300,
    landingSpeedMps: 5,
    landingDescentRateMps: 4.5,
  }));
  const eligibleEndpoints = runs.map((r) => ({ runIndex: r.runIndex, point: r.endpoint }));
  const token = useAnalysisStore.getState().start('ensemble', key);
  useAnalysisStore.getState().resolve('ensemble', token, {
    dispersion: {
      landings: eligibleEndpoints.map((e) => e.point),
      eligibleEndpoints,
      mean: { x: 0, y: 0 },
      sigma1: 10,
      sigma2: 10,
      thetaDeg: 0,
      r50: 0,
      r90: 0,
      r99: 0,
      ok: runs.length,
      failed: 0,
      runs,
    },
  });
}

describe('Issue #14: Field / recovery radius & Verify drift checks', () => {
  it('edits and clears Field / recovery radius in Mission and Goal & pad, honoring metric/imperial units', () => {
    const view = render(<Tooltip.Provider><MissionStage /></Tooltip.Provider>);
    const input = screen.getByLabelText('Field / recovery radius (m)') as HTMLInputElement;
    expect(input.value).toBe('');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '250' } });
    fireEvent.blur(input);
    expect(useProjectStore.getState().project.workspace.waiverRadiusM).toBe(250);

    // Switching to imperial converts display to feet and converts typed feet back to meters.
    act(() => useSessionStore.getState().setUnits('imperial'));
    view.rerender(<Tooltip.Provider><MissionStage /></Tooltip.Provider>);
    const impInput = screen.getByLabelText('Field / recovery radius (ft)') as HTMLInputElement;
    expect(impInput.value).toBe('820');
    fireEvent.focus(impInput);
    fireEvent.change(impInput, { target: { value: '1000' } });
    fireEvent.blur(impInput);
    expect(useProjectStore.getState().project.workspace.waiverRadiusM).toBeCloseTo(304.8, 1);

    // Goal & pad (tools.tsx) shares the exact same field radius state.
    cleanup();
    act(() => useSessionStore.getState().setUnits('metric'));
    const LaunchPanel = TOOL.launch.Body;
    render(<Tooltip.Provider><LaunchPanel /></Tooltip.Provider>);
    const padInput = screen.getByLabelText('Field / recovery radius (m)') as HTMLInputElement;
    expect(padInput.value).toBe('305');
    fireEvent.focus(padInput);
    fireEvent.change(padInput, { target: { value: '' } });
    fireEvent.blur(padInput);
    expect(useProjectStore.getState().project.workspace.waiverRadiusM).toBeUndefined();
  });

  it('flags Alpha III high drift against a declared field radius in Verify with an actionable Recovery link', () => {
    act(() => {
      useProjectStore.getState().loadPreset('estesAlpha');
      consoleActions.setWaiverRadius(200, 'Field / recovery radius');
    });
    act(() => {
      commitRun({ landingPosition: { x: 1390, y: 0, z: 0 }, landingDistance: 1390 });
    });
    const view = render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    const driftRow = document.querySelector('[data-score-row="drift_radius"]');
    expect(driftRow).not.toBeNull();
    expect(driftRow?.querySelector('[data-check-status]')?.getAttribute('data-check-status')).toBe('fail');
    expect(driftRow?.textContent).toContain('Use a smaller drogue, lower main deploy altitude, or launch in lighter wind.');
    expect(driftRow?.textContent).toContain('Recovery');
    expect(document.querySelector('[data-verify-verdict]')?.getAttribute('data-verify-verdict')).toBe('fail');

    // Raising the field radius above 1,390 m flips the check to pass immediately without re-running.
    act(() => consoleActions.setWaiverRadius(1500, 'Field / recovery radius'));
    view.rerender(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    expect(document.querySelector('[data-score-row="drift_radius"] [data-check-status]')?.getAttribute('data-check-status')).toBe('pass');
  });

  it('merges field radius and NASA SL driftMaxM into one counted Essentials row using the stricter result', () => {
    useOnboardingStore.setState({ interfaceMode: 'essentials' });
    act(() => {
      consoleActions.setWorkspace({ ruleset: 'nasa-sl' }, 'NASA SL');
      consoleActions.setWaiverRadius(200, 'Field / recovery radius');
    });
    // 400 m clears NASA SL (762 m) but violates the 200 m field radius.
    act(() => {
      commitRun({ landingPosition: { x: 400, y: 0, z: 0 }, landingDistance: 400 });
    });
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    const allChecks = screen.getByRole('table', { name: 'All checks' });
    const rows = Array.from(allChecks.querySelectorAll('[data-score-row]'));
    const countedTotal = Array.from(document.querySelectorAll('[data-verdict-count]'))
      .reduce((sum, el) => sum + Number(el.firstElementChild?.textContent ?? 0), 0);
    expect(rows.length).toBe(countedTotal);
    expect(document.querySelector('[data-score-row="drift_radius"] [data-check-status]')?.getAttribute('data-check-status')).toBe('fail');
    expect(document.querySelector('[data-score-row="rule:driftMaxM"]')).toBeNull();
  });

  it('checks current Monte Carlo 90% landing containment against the field radius in Verify', () => {
    act(() => consoleActions.setWaiverRadius(200, 'Field / recovery radius'));
    act(() => {
      commitRun({ landingPosition: { x: 150, y: 0, z: 0 }, landingDistance: 150 });
      commitEnsemble([120, 160, 210, 260, 320]);
    });
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    expect(document.querySelector('[data-score-row="drift_radius"] [data-check-status]')?.getAttribute('data-check-status')).toBe('pass');
    const mcRow = document.querySelector('[data-score-row="mc_landing_radius"]');
    expect(mcRow).not.toBeNull();
    expect(mcRow?.querySelector('[data-check-status]')?.getAttribute('data-check-status')).toBe('fail');
    expect(mcRow?.textContent).toContain('Recovery');
  });
});

describe('Issue #17 bullet #17: Customizable apogee tolerance %', () => {
  it('defaults to 5%, updates Mission, RunSummaryStrip, Copilot profile and goalMiss when changed, and round-trips in .astraea.json', () => {
    act(() => {
      consoleActions.setMission({ targetApogeeM: 500 }, 'Target apogee');
      commitRun({ apogeeAltitude: 540 }); // +8.0% above 500 m
    });
    const payload = useAnalysisStore.getState().completed.flight!.payload as FlightPayload;
    if (!('run' in payload)) throw new Error('expected FlightRun');

    // Default 5%: +8.0% is NOT within 5%.
    const summaryView = render(<Tooltip.Provider><RunSummaryStrip run={payload.run} stale={false} /></Tooltip.Provider>);
    expect(summaryView.container.textContent).not.toContain('within 5%');
    expect(goalMiss(540, 500)?.near).toBe(false);
    expect(copilotProfile(500).apogeeTolerancePct).toBe(5);

    // Set custom 10% tolerance via MissionStage input.
    cleanup();
    render(<Tooltip.Provider><MissionStage /></Tooltip.Provider>);
    const tolInput = screen.getByLabelText('Apogee tolerance (%)') as HTMLInputElement;
    expect(tolInput.placeholder).toBe('5');
    fireEvent.focus(tolInput);
    fireEvent.change(tolInput, { target: { value: '10' } });
    fireEvent.blur(tolInput);
    expect(useProjectStore.getState().mission.apogeeTolerancePct).toBe(10);

    cleanup();
    const updatedSummary = render(<Tooltip.Provider><RunSummaryStrip run={payload.run} stale={false} /></Tooltip.Provider>);
    expect(updatedSummary.container.textContent).toContain('within 10%');
    expect(goalMiss(540, 500, 10)?.near).toBe(true);
    expect(copilotProfile(500, 'metric', {}, 10).apogeeTolerancePct).toBe(10);

    // Project JSON round-trip preserves apogeeTolerancePct and waiverRadiusM, and rejects invalid values.
    const state = useProjectStore.getState();
    const env = createProjectEnvelope({
      vehicle: state.project.vehicle,
      workspace: { ...state.project.workspace, waiverRadiusM: 350 },
      mission: state.mission,
      motorRecords: state.project.motorRecords,
    });
    const back = readProject(writeProject(env));
    expect(back.mission.apogeeTolerancePct).toBe(10);
    expect(back.workspace.waiverRadiusM).toBe(350);
    expect(() => readProject(JSON.stringify({ ...env, mission: { ...env.mission, apogeeTolerancePct: 0 } }))).toThrow(/apogeeTolerancePct/);
    expect(() => readProject(JSON.stringify({ ...env, mission: { ...env.mission, apogeeTolerancePct: 120 } }))).toThrow(/apogeeTolerancePct/);
  });
});
