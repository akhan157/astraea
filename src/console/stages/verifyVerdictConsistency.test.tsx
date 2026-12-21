// @vitest-environment jsdom
/**
 * Regression coverage for the 1.0.0 review: the Verify verdict, its counts,
 * the ruleset pill, Build's pre-export check and the exported report all
 * agree; a failed rule is never dropped; an invalid run never exports a PASS;
 * and a pending run after an edit never mixes revisions in the report.
 */
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VerifyStage } from './Verify';
import { RunSummaryStrip } from './RunSummary';
import { buildReportInputs, useVerificationData } from './RulesetPanel';
import { useVerificationVerdict } from './VerificationSummary';
import { useFreshness } from '../hooks';
import { verificationReportHtml, verificationReportMarkdown } from '../../application/verificationReport';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { useOnboardingStore } from '../shell/onboardingState';
import { consoleActions, currentRunKey, designOf, type FlightPayload } from '../store';
import { toFlightRun } from '../data/adapter';
import { activeTestEngine, consoleJobStub, flightResult, resetConsoleState, stabilityAnalysisFor, stubEngine } from '../testFixtures';

let teardown: () => void;
const initialMode = useOnboardingStore.getState().interfaceMode;

beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState({ defaultFlightDrag: true });
  useOnboardingStore.setState({ interfaceMode: 'advanced' });
  consoleJobStub();
});

afterEach(() => {
  cleanup();
  teardown();
  useOnboardingStore.setState({ interfaceMode: initialMode });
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

const renderVerify = () => render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
const tile = (name: string) => Number(document.querySelector(`[data-verdict-count="${name}"]`)?.firstElementChild?.textContent);
const report = () => {
  const { result } = renderHook(() => useVerificationData());
  return buildReportInputs(result.current);
};

describe('Verify verdict consistency', () => {
  it('counts a failed IREC rule in the verdict, the tiles, the pill, the status summary and the report', () => {
    act(() => consoleActions.setWorkspace({ ruleset: 'irec-10k' }, 'IREC 10k'));
    // 27.5 m/s clears the generic rail-exit screen but not IREC's 100 ft/s.
    act(() => { commitRun({ railExitVelocity: 27.5 }); });
    renderVerify();
    expect(document.querySelector('[data-score-row="rule:railExitMinMps"] [data-check-status]')?.getAttribute('data-check-status')).toBe('fail');
    expect(document.querySelector('[data-verify-verdict]')?.getAttribute('data-verify-verdict')).toBe('fail');
    expect(screen.getByText(/check(s)? failing/).textContent).toMatch(/^\d+ checks? failing$/);
    expect(screen.queryByText(/No failures/)).toBeNull();
    const fails = tile('fail');
    expect(fails).toBeGreaterThanOrEqual(1);
    expect(document.querySelector('[data-ruleset-summary]')?.textContent).toMatch(/1 fail/);

    const { result } = renderHook(() => useVerificationVerdict());
    expect(result.current.counts.fail).toBe(fails);
    expect(result.current.failing).toBe(true);

    const inputs = report();
    expect(inputs.verdict?.counts.fail).toBe(fails);
    const md = verificationReportMarkdown(inputs);
    expect(md).toMatch(/## Overall verdict\n\n\*\*\d+ checks? failing\.\*\*/);
    expect(md).toMatch(/\| Rail exit speed \| 27\.5 m\/s \| [^|]+ \| FAIL \|/);
    expect(md).toContain('## Safety screens');
  });

  it('updates the verdict when a custom rule changes from passing to failing', () => {
    act(() => consoleActions.setWorkspace({ ruleset: 'custom', customRules: { railExitMinMps: 20 } }, 'Custom'));
    act(() => { commitRun({ railExitVelocity: 27.5 }); });
    const view = renderVerify();
    const before = tile('fail');
    expect(document.querySelector('[data-score-row="rule:railExitMinMps"] [data-check-status]')?.getAttribute('data-check-status')).toBe('pass');
    act(() => consoleActions.setWorkspace({ customRules: { railExitMinMps: 40 } }, 'Custom rail exit'));
    view.rerender(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    expect(document.querySelector('[data-score-row="rule:railExitMinMps"] [data-check-status]')?.getAttribute('data-check-status')).toBe('fail');
    expect(tile('fail')).toBe(before + 1);
    expect(document.querySelector('[data-verify-verdict]')?.getAttribute('data-verify-verdict')).toBe('fail');
  });

  it('exports the qualified status: a pass from an invalid run is UNKNOWN in the scorecard, Markdown and HTML', () => {
    act(() => consoleActions.setWorkspace({ ruleset: 'irec-10k' }, 'IREC 10k'));
    act(() => { commitRun({ railExitVelocity: 40, validity: 'UNKNOWN' }); });
    renderVerify();
    expect(document.querySelector('[data-score-row="rule:railExitMinMps"] [data-check-status]')?.getAttribute('data-check-status')).toBe('unknown');
    const inputs = report();
    const rail = inputs.checks.find((c) => c.id === 'railExitMinMps');
    expect(rail).toMatchObject({ status: 'unknown', rawStatus: 'pass' });
    const md = verificationReportMarkdown(inputs);
    expect(md).toMatch(/\| Rail exit speed \| 40\.0 m\/s \| [^|]+ \| UNKNOWN \| Run validity is UNKNOWN/);
    expect(md).not.toMatch(/\| Rail exit speed \|[^\n]*\| PASS \|/);
    expect(verificationReportHtml(inputs)).toMatch(/<td class="unknown">UNKNOWN<\/td>/);
    expect(document.querySelector('[data-ruleset-summary]')?.textContent).not.toMatch(/\bpass\b.*\bpass\b/);
  });

  it('merges overlapping rules into one visible row per counted outcome in Essentials and orders attention-first', () => {
    useOnboardingStore.setState({ interfaceMode: 'essentials' });
    act(() => consoleActions.setWorkspace({ ruleset: 'irec-10k' }, 'IREC 10k'));
    // 27.5 m/s clears the generic rail-exit screen (15 m/s) but fails IREC (30.5 m/s).
    act(() => { commitRun({ railExitVelocity: 27.5 }); });
    renderVerify();
    const allChecks = screen.getByRole('table', { name: 'All checks' });
    const rows = Array.from(allChecks.querySelectorAll('[data-score-row]'));
    const countedTotal = Array.from(document.querySelectorAll('[data-verdict-count]'))
      .reduce((sum, el) => sum + Number(el.firstElementChild?.textContent ?? 0), 0);
    expect(rows.length).toBe(countedTotal);
    expect(screen.getByRole('table', { name: 'Optional targets' })).toBeTruthy();
    // Failing rail_exit row reflects the stricter IREC outcome and sorts ahead of passing rows.
    const rail = document.querySelector('[data-score-row="rail_exit"] [data-check-status]');
    expect(rail?.getAttribute('data-check-status')).toBe('fail');
    const firstStatus = rows[0]?.querySelector('[data-check-status]')?.getAttribute('data-check-status');
    expect(firstStatus).toBe('fail');
  });

  it('drives RunSummaryStrip from the same qualified verdict as Verify so a failing competition rule never reads All checks passed', () => {
    act(() => consoleActions.setWorkspace({ ruleset: 'irec-10k' }, 'IREC 10k'));
    // 27.5 m/s clears the generic rail_exit screen (15 m/s) but fails IREC (30.5 m/s).
    act(() => { commitRun({ railExitVelocity: 27.5 }); });
    const payload = useAnalysisStore.getState().completed.flight!.payload as FlightPayload;
    if (!('run' in payload)) throw new Error('expected legacy FlightRun payload');
    render(<Tooltip.Provider><RunSummaryStrip run={payload.run} stale={false} /></Tooltip.Provider>);
    expect(screen.queryByText(/All \d+ checks passed/i)).toBeNull();
    expect(document.querySelector('[data-first-finding="rail_exit"]')).not.toBeNull();
    expect(document.querySelector('[data-gate-status="fail"]')).not.toBeNull();
  });

  it('fails closed on staged section kinetic energy when booster did not terminate', () => {
    act(() => {
      consoleActions.addBoosterStage();
      consoleActions.setWorkspace({ ruleset: 'nasa-sl' }, 'NASA SL');
    });
    act(() => {
      commitRun({
        landingVelocity: 5.0,
        boosterTrajectory: {
          separationTime: 2.0,
          separationAltitude: 150,
          apogeeAltitude: 220,
          apogeeTime: 4.5,
          landingPosition: { x: 40, y: 10, z: 120 },
          landingDistance: 41.2,
          landingVelocity: 4.5,
          impactTime: 3602,
          descentTime: 3600,
          boosterMass: 0.4,
          hasRecovery: true,
          terminated: false,
          points: [
            { time: 2.0, x: 5, y: 2, altitude: 150, speed: 90 },
            { time: 3602, x: 40, y: 10, altitude: 120, speed: 4.5 },
          ],
        },
      });
    });
    const inputs = report();
    const energyCheck = inputs.checks.find((c) => c.id === 'sectionEnergyMaxJ');
    expect(energyCheck?.status).toBe('unknown');
    expect(energyCheck?.value).toBeNull();
    const md = verificationReportMarkdown(inputs);
    expect(md).toMatch(/Jettisoned booster landing: unavailable/);
  });
});

describe('pending runs never mix revisions', () => {
  it('reports changes while a new run is in flight instead of claiming the old run is current', () => {
    commitRun();
    act(() => consoleActions.setLaunchAltitude(1234, 'Launch altitude'));
    const nextKey = currentRunKey();
    expect(nextKey).not.toBeNull();
    act(() => { useAnalysisStore.getState().start('flight', nextKey!); });
    const { result } = renderHook(() => useFreshness('verify'));
    expect(result.current.state).toBe('running');
    expect(result.current.reasons.length).toBeGreaterThan(0);
  });

  it('omits the previous run from the report while the rerun of edited inputs is pending', () => {
    act(() => consoleActions.setWorkspace({ ruleset: 'irec-10k' }, 'IREC 10k'));
    act(() => { commitRun({ railExitVelocity: 27.5, apogeeAltitude: 3200 }); });
    act(() => consoleActions.setLaunchAltitude(1234, 'Launch altitude'));
    act(() => { useAnalysisStore.getState().start('flight', currentRunKey()!); });
    const inputs = report();
    expect(inputs.flight).toBeUndefined();
    expect(inputs.provenance.inputKey).toBeUndefined();
    expect(inputs.runNote).toMatch(/omitted: a new run was in progress/);
    expect(inputs.checks.filter((c) => c.id !== 'marginMinCal' && c.id !== 'marginMaxCal').every((c) => c.status === 'needs-run')).toBe(true);
    // Only the live stability screen keeps a result; every flight screen waits for the new run.
    expect(inputs.safetyScreens!.filter((g) => g.status !== 'needs-run').length).toBeLessThanOrEqual(1);
    const md = verificationReportMarkdown(inputs);
    expect(md).not.toContain('## Nominal flight');
    expect(md).not.toContain('3200');
    expect(md).toContain('Flight results omitted');
    renderVerify();
    expect(document.querySelector('[data-verify-verdict]')?.getAttribute('data-verify-verdict')).not.toBe('pass');
    expect(document.querySelector('[data-score-row="rule:railExitMinMps"] [data-check-status]')?.getAttribute('data-check-status')).toBe('needs-run');
  });

  it('labels a complete prior snapshot when a rerun of the same inputs is pending', () => {
    const key = commitRun();
    act(() => { useAnalysisStore.getState().start('flight', key); });
    const inputs = report();
    expect(inputs.flight).toBeDefined();
    expect(inputs.provenance.inputKey).toBe(key);
    expect(inputs.runNote).toMatch(/A new run was in progress at export\. Flight results are from the completed run of .*input key matches/);
  });

  it('omits a run whose input key no longer matches the design even when no lifecycle change is pending', () => {
    commitRun();
    act(() => consoleActions.setLaunchAltitude(1234, 'Launch altitude'));
    const inputs = report();
    expect(inputs.flight).toBeUndefined();
    expect(inputs.runNote).toMatch(/last completed run is from earlier inputs/);
  });
});

it('reports recorded dispersion settings and full engine identity separately from editable defaults', () => {
  const { result } = renderHook(() => useVerificationData());
  const sha256 = 'ab'.repeat(32);
  const dispersion = {
    runs: [], engineIdentity: { kind: 'production-rust-wasm', sha256 },
  } as unknown as NonNullable<typeof result.current.dispersion>;
  const sigmas = {
    windAzimuthDegSigma: 1, railAngleDegSigma: 2, impulsePctSigma: 3,
    windSpeedPctSigma: 4, dragPctSigma: 5, dryMassPctSigma: 6, chuteCdPctSigma: 7,
    mainDeployAltSigmaM: 8, drogueDelaySigmaS: 0.25, windUvSigmaMps: 2, windGustFloorMps: 1.5,
  };
  const inputs = buildReportInputs({ ...result.current, dispersion, ensembleInputs: {
    ...sigmas, seed: 0, nRuns: 4, version: 'per-run-v2',
  } });
  expect(inputs.dispersion?.sigmas).toEqual(sigmas);
  for (const text of [verificationReportMarkdown(inputs), verificationReportHtml(inputs)]) {
    expect(text).toContain('Seed 0');
    expect(text).toContain('Sampler per-run-v2');
    expect(text).toContain(sha256);
    expect(text).toContain('drogueDelaySigmaS 0.25');
  }
  const legacy = buildReportInputs({ ...result.current, dispersion, ensembleInputs: undefined });
  expect(verificationReportMarkdown(legacy)).toContain('Seed unrecorded');
  expect(legacy.dispersion?.sigmas).toEqual({});
});

// Last on purpose: the per-vehicle stability result it stubs stays cached for the file.
describe('landing speed basis', () => {
  it('judges the landing limit on descent rate but section energy on total touchdown speed', async () => {
    const { vehicle } = useProjectStore.getState().project;
    activeTestEngine().invoke = async (cmd) => (cmd === 'stability' ? stabilityAnalysisFor(vehicle) : {});
    act(() => { commitRun({ landingVelocity: 14, landingDescentRate: 5 }); });
    const { result } = renderHook(() => useVerificationData());
    const rule = result.current.qualifiedChecks.find((c) => c.id === 'landingSpeedMaxMps');
    expect(rule).toMatchObject({ value: 5, status: 'pass' });
    await waitFor(() => expect(result.current.sections.length).toBeGreaterThan(0));
    for (const sec of result.current.sections) expect(sec.energyJ).toBeCloseTo(0.5 * sec.massKg * 14 ** 2, 9);
    const inputs = buildReportInputs(result.current);
    expect(inputs.flight).toMatchObject({ landingSpeedMps: 14, descentRateMps: 5 });
  });
});
