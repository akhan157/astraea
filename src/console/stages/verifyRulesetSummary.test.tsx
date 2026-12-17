// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { VerifyStage } from './Verify';
import { summarizeRulesetChecks } from './RulesetPanel';
import { CalibrationCard } from '../evidence/CalibrationCard';
import { AltimetryCard } from '../evidence/AltimetryCard';
import { forgetLoadedLog } from '../evidence/loadedLog';
import { RULESETS, evaluateRuleset } from '../../application/rulesets';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { useSessionStore } from '../../state/session';
import { useOnboardingStore } from '../shell/onboardingState';
import { consoleActions, currentRunKey, designOf, type FlightPayload } from '../store';
import { toFlightRun } from '../data/adapter';
import { consoleJobStub, flightResult, resetConsoleState, stubEngine } from '../testFixtures';

let teardown: () => void;
const initialMode = useOnboardingStore.getState().interfaceMode;

beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState({ defaultFlightDrag: true });
  useOnboardingStore.setState({ interfaceMode: 'advanced' });
  consoleJobStub();
  forgetLoadedLog();
});

afterEach(() => {
  cleanup();
  forgetLoadedLog();
  teardown();
  useOnboardingStore.setState({ interfaceMode: initialMode });
});

function commitRun(overrides: Parameters<typeof flightResult>[0] = {}): void {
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
}

describe('Verify stage ruleset summary & provenance', () => {
  it('summarizes ruleset pass/fail/caution/pending counts accurately', () => {
    const checks = evaluateRuleset(RULESETS['nasa-sl'], {
      railExitMps: 20,
      marginAtRailExitCal: 2.3,
      driftM: 500,
      descentTimeS: 60,
      maxSectionEnergyJ: 128.5,
      apogeeM: 1500,
    });
    const sum = summarizeRulesetChecks(RULESETS['nasa-sl'], checks);
    expect(sum.pass).toBe(5);
    expect(sum.fail).toBe(1);
    expect(sum.tone).toBe('bad');
    expect(sum.text).toBe('NASA SL: 5 pass · 1 fail');
  });

  it('surfaces failing competition ruleset checks in Verify StageHeader alongside generic GateSummary', () => {
    act(() => {
      useProjectStore.getState().loadPreset('nasaStudent');
      consoleActions.setWorkspace({ ruleset: 'nasa-sl' }, 'NASA SL');
    });
    // High drift causes NASA SL failure while generic safety gates remain passing.
    commitRun({ landingPosition: { x: 1200, y: 0, z: 0 }, maxMach: 3.45 });
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    const pill = document.querySelector('[data-ruleset-summary="bad"]');
    expect(pill).not.toBeNull();
    expect(pill!.textContent).toMatch(/NASA SL:.*1 fail/);
    const provenance = document.querySelector('[data-run-provenance]');
    expect(provenance).not.toBeNull();
    expect(provenance!.textContent).toContain('Astraea 1.1 RANS-calibrated');
    expect(provenance!.textContent).toContain('US76 default fallback (0–1000 km; >100 km rarefied)');
    expect(document.querySelector('[data-empirical-mach-caution]')?.textContent).toContain('3.45');
  });

  it('shows Classic parity in the provenance strip when classic_oracle is selected', () => {
    act(() => consoleActions.setVehicle({ transonicBoattailModel: 'classic_oracle' }, 'Classic parity'));
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    expect(document.querySelector('[data-run-provenance]')?.textContent).toContain('Classic parity');
  });
});

describe('CalibrationCard built-up drag switch & AltimetryCard immediate apogee', () => {
  it('offers an in-card switch to legacy drag when built-up drag blocks fitting, and can restore built-up drag', () => {
    render(<CalibrationCard log={null} />);
    const switchBtn = screen.getByRole('button', { name: 'Switch to legacy drag for fitting' });
    expect(switchBtn).toBeTruthy();
    expect(screen.queryByText(/Turn built-up flight drag off/)).toBeNull();
    fireEvent.click(switchBtn);
    expect(useProjectStore.getState().project.vehicle.flightDragSource).toBe('legacy');
    const restoreBtn = screen.getByRole('button', { name: 'Restore built-up drag' });
    expect(restoreBtn).toBeTruthy();
    fireEvent.click(restoreBtn);
    expect(useProjectStore.getState().project.vehicle.flightDragSource).toBeUndefined();
  });

  it('computes parsed apogee immediately on Parse and respects imperial units', async () => {
    act(() => useSessionStore.getState().setUnits('imperial'));
    render(<AltimetryCard />);
    const textarea = screen.getByLabelText('Altimeter CSV data');
    fireEvent.change(textarea, { target: { value: 'time_s,altitude_m\n0,0\n2,100\n4,50\n' } });
    fireEvent.click(screen.getByRole('button', { name: /Parse/ }));
    expect(await screen.findByText('328.1 ft')).toBeTruthy();
  });
});
