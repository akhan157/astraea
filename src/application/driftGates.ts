/**
 * Field / recovery-radius verification gates for nominal drift and Monte Carlo
 * landing containment (Issue #14).
 *
 * Pure functions over the committed flight run, current Monte Carlo dispersion,
 * and declared field/waiver radius so Verify, RunSummary, status counts, and
 * exported reports all evaluate the same check.
 */
import type { Dispersion, FlightRun, Gate } from '../console/data/contract';
import { qualifyByValidity } from '../console/data/adapter';
import { show } from '../console/kit/units';
import type { Units } from '../state/session';
import { evaluateWaiverContainment } from './dispersionStats';
import { landingAvailability } from './flightLanding';

export const DRIFT_FIX_HINT = 'Use a smaller drogue, lower main deploy altitude, or launch in lighter wind.';

/**
 * Stricter positive finite drift limit from the declared field / recovery
 * radius (`workspace.waiverRadiusM`) and the selected ruleset's `driftMaxM`.
 */
export function effectiveDriftRadiusM(
  waiverRadiusM: number | undefined,
  rulesetDriftMaxM: number | undefined,
): number | undefined {
  const field = waiverRadiusM !== undefined && Number.isFinite(waiverRadiusM) && waiverRadiusM > 0 ? waiverRadiusM : undefined;
  const rule = rulesetDriftMaxM !== undefined && Number.isFinite(rulesetDriftMaxM) && rulesetDriftMaxM > 0 ? rulesetDriftMaxM : undefined;
  if (field !== undefined && rule !== undefined) return Math.min(field, rule);
  return field ?? rule;
}

function fmtDist(meters: number, units: Units): string {
  const s = show(meters, 'dist', units, 0);
  return `${s.text} ${s.unit}`;
}

/**
 * Safety screen comparing nominal landing drift from the pad against the
 * project's declared field / recovery radius (`workspace.waiverRadiusM`).
 */
export function driftRadiusGate(run: FlightRun, waiverRadiusM: number, units: Units): Gate {
  const radiusText = fmtDist(waiverRadiusM, units);
  const threshold = `≤ ${radiusText}`;
  const avail = landingAvailability(run);
  const driftM = run.summary.drift.value;

  if (!avail.available || !Number.isFinite(driftM)) {
    const status: Gate['status'] = run.summary.validity === 'FAIL' ? 'invalid' : 'unknown';
    const why = !avail.available ? avail.reason : 'the run reported no finite landing drift';
    return {
      id: 'drift_radius',
      label: 'Drift vs field radius',
      stage: 'recovery',
      status,
      value: { value: Number.NaN, unit: 'm', confidence: 'unknown', reason: why },
      threshold,
      reason: status === 'invalid' ? `Not judged: ${why}.` : `Drift unavailable: ${why}.`,
      advice: 'See Run validity or Flight results; a normal touchdown is needed to check landing drift.',
      fixStage: 'flight',
    };
  }

  const raw = driftM <= waiverRadiusM ? 'pass' : 'fail';
  const status = qualifyByValidity(raw, run.summary.validity);
  const driftText = fmtDist(driftM, units);
  const baseReason = raw === 'pass'
    ? `Nominal drift ${driftText} stays within the ${radiusText} field / recovery radius.`
    : `Nominal drift ${driftText} exceeds the ${radiusText} field / recovery radius.`;
  const reason = status === 'unknown'
    ? `${baseReason} Run validity is ${run.summary.validity}, so this check is not confirmed.`
    : baseReason;

  return {
    id: 'drift_radius',
    label: 'Drift vs field radius',
    stage: 'recovery',
    status,
    value: run.summary.drift,
    threshold,
    reason,
    ...(status === 'fail'
      ? { advice: DRIFT_FIX_HINT, fixStage: 'recovery' as const }
      : status === 'unknown'
        ? { advice: 'See Run validity: the engine did not vouch for this run.', fixStage: 'flight' as const }
        : {}),
  };
}

/**
 * Safety screen comparing a current Monte Carlo landing dispersion against the
 * effective field / recovery radius (90% landing containment from the pad).
 */
export function mcLandingRadiusGate(dispersion: Dispersion, radiusM: number, units: Units): Gate {
  const radiusText = fmtDist(radiusM, units);
  const threshold = `90% ≤ ${radiusText}`;
  const eligible = dispersion.eligibleEndpoints?.map((e) => e.point) ?? dispersion.landings ?? [];
  const verdict = evaluateWaiverContainment({
    runs: dispersion.runs,
    eligiblePoints: eligible,
    counts: dispersion.counts,
    waiverRadiusM: radiusM,
  });

  if (verdict.status === 'no-samples' || verdict.containment === null) {
    return {
      id: 'mc_landing_radius',
      label: 'Monte Carlo landing area (90%)',
      stage: 'recovery',
      status: 'unknown',
      value: { value: Number.NaN, unit: 'm', confidence: 'unknown', reason: verdict.summary },
      display: 'No samples',
      threshold,
      reason: verdict.summary,
      advice: 'No supported nominal touchdowns in Monte Carlo; inspect excluded runs in Flight → Monte Carlo.',
      fixStage: 'flight',
    };
  }

  const p90 = verdict.containment.p90;
  const p90Text = fmtDist(p90, units);
  const pctIn = (verdict.fractionOfRequested * 100).toFixed(0);
  const display = `P90 ${p90Text} (${pctIn}% in)`;
  const value = {
    value: p90,
    unit: 'm',
    confidence: 'modeled' as const,
    reason: 'Monte Carlo P90 landing distance from the pad across supported nominal runs.',
  };

  if (verdict.status === 'outside') {
    return {
      id: 'mc_landing_radius',
      label: 'Monte Carlo landing area (90%)',
      stage: 'recovery',
      status: 'fail',
      value,
      display,
      threshold,
      reason: `${verdict.summary} P90 landing distance (${p90Text}) exceeds the ${radiusText} field / recovery radius.`,
      advice: DRIFT_FIX_HINT,
      fixStage: 'recovery',
    };
  }

  if (verdict.status === 'incomplete') {
    return {
      id: 'mc_landing_radius',
      label: 'Monte Carlo landing area (90%)',
      stage: 'recovery',
      status: 'unknown',
      value,
      display,
      threshold,
      reason: `${verdict.summary} P90 of supported runs (${p90Text}) is inside ${radiusText}, but excluded runs must be reviewed before judging containment.`,
      advice: 'Review excluded Monte Carlo runs in Flight → Monte Carlo before relying on landing containment.',
      fixStage: 'flight',
    };
  }

  if (verdict.status === 'partial') {
    const maxText = fmtDist(verdict.containment.max, units);
    return {
      id: 'mc_landing_radius',
      label: 'Monte Carlo landing area (90%)',
      stage: 'recovery',
      status: 'caution',
      value,
      display,
      threshold,
      reason: `${verdict.summary} P90 (${p90Text}) is within ${radiusText}, but the farthest simulated landing reached ${maxText}.`,
      advice: DRIFT_FIX_HINT,
      fixStage: 'recovery',
    };
  }

  return {
    id: 'mc_landing_radius',
    label: 'Monte Carlo landing area (90%)',
    stage: 'recovery',
    status: 'pass',
    value,
    display,
    threshold,
    reason: `${verdict.summary} P90 (${p90Text}) and all ${verdict.requested} runs landed within the ${radiusText} field / recovery radius.`,
  };
}
