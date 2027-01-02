/**
 * Experimental copilot — tier-1 deterministic checks.
 *
 * Thresholds are a team's design requirements, not physics, so they live in
 * an editable profile. The defaults are the owner's starting values from the
 * copilot handoff; they are stricter than the engine's own safety gates
 * (rail exit ≥ 15 m/s, landing ≤ 6 m/s in the 6-DOF result) and are labeled
 * as requirements, never as the engine's verdict.
 *
 * Fail closed: a check whose input the engine could not produce (no Tauri
 * shell, no flight case, a failed run, no apogee target) is `not-evaluated`
 * with the reason. It is never reported as a pass.
 */
import type { RocketVehicle, StabilityAnalysis, TransitionComponent } from '../core/types';
import { boattailSeparationCheck } from '../aero/protuberance';
import { touchdownDescentRate } from '../application/flightLanding';
import type { SixDofSimulationResult } from '../sim/sixDofSimulator';
import {
  errorText,
  flightQuantity,
  sixDofOptionsFor,
  stabilityQuantity,
  type CopilotEngine,
  type FlightCase,
} from './engine';
import type { CheckResult, Quantity } from './types';

export interface CheckProfile {
  /** Below this the vehicle is flagged understable (calibers). */
  minStabilityCal: number;
  /** Above this the vehicle is flagged overstable (calibers). */
  maxStabilityCal: number;
  /** Margin a stability fix aims for (calibers). */
  stabilityFixTargetCal: number;
  /** Minimum velocity leaving the rail (m/s). */
  minRailExitMps: number;
  /** Maximum descent rate at touchdown (m/s). */
  maxDescentMps: number;
  /** Target apogee AGL (m); absent = the apogee check is not evaluated. */
  targetApogeeM?: number;
  /** Allowed apogee deviation from the target (percent). */
  apogeeTolerancePct: number;
  /** Units for messages and thresholds; values stay SI. Absent = metric. */
  units?: 'metric' | 'imperial';
}

const MPS_TO_FTS = 3.28084;
/** A speed for a message, in the profile's units. */
function speedText(mps: number, p: CheckProfile): string {
  return p.units === 'imperial' ? `${(mps * MPS_TO_FTS).toFixed(1)} ft/s` : `${mps.toFixed(1)} m/s`;
}
/** An altitude for a message, in the profile's units. */
function altitudeText(m: number, p: CheckProfile): string {
  return p.units === 'imperial' ? `${(m * MPS_TO_FTS).toFixed(0)} ft` : `${m.toFixed(0)} m`;
}

/** Owner's starting values (docs/handoff/copilot-experimental.md). */
export const DEFAULT_CHECK_PROFILE: Readonly<CheckProfile> = Object.freeze({
  minStabilityCal: 1.0,
  maxStabilityCal: 3.0,
  stabilityFixTargetCal: 2.2,
  minRailExitMps: 30,
  maxDescentMps: 7.6,
  apogeeTolerancePct: 5,
});

export interface CheckRun {
  results: CheckResult[];
  /** Engine outputs the checks judged, kept so fixes and explanations reuse them. */
  stability?: StabilityAnalysis;
  flight?: SixDofSimulationResult;
}

const STABILITY_TITLE_LOW = 'Stability margin too low';
const STABILITY_TITLE_HIGH = 'Stability margin too high';
const STABILITY_TITLE_MIN_OK = 'Minimum stability margin';
const STABILITY_TITLE_MAX_OK = 'Maximum stability margin';
const RAIL_TITLE = 'Rail exit velocity';
const DESCENT_TITLE = 'Descent rate at touchdown';
const APOGEE_TITLE = 'Apogee vs target';
const BOATTAIL_TITLE = 'Transition flow separation';

function notEvaluated(id: CheckResult['id'], title: string, threshold: string, reason: string): CheckResult {
  return { id, title, status: 'not-evaluated', threshold, message: reason };
}

function stabilityChecks(analysis: StabilityAnalysis | null, reason: string, p: CheckProfile): CheckResult[] {
  const lowThreshold = `≥ ${p.minStabilityCal.toFixed(1)} cal`;
  const highThreshold = `≤ ${p.maxStabilityCal.toFixed(1)} cal`;
  if (!analysis) {
    return [
      notEvaluated('stability-low', STABILITY_TITLE_LOW, lowThreshold, reason),
      notEvaluated('stability-high', STABILITY_TITLE_HIGH, highThreshold, reason),
    ];
  }
  const margin = analysis.staticMarginCalibers;
  if (!Number.isFinite(margin)) {
    const why = analysis.cpUnavailable ?? 'The engine returned a non-finite stability margin.';
    return [
      notEvaluated('stability-low', STABILITY_TITLE_LOW, lowThreshold, why),
      notEvaluated('stability-high', STABILITY_TITLE_HIGH, highThreshold, why),
    ];
  }
  const value = stabilityQuantity(margin, 'cal');
  const low = margin < p.minStabilityCal;
  const high = margin > p.maxStabilityCal;
  return [
    {
      id: 'stability-low',
      title: low ? STABILITY_TITLE_LOW : STABILITY_TITLE_MIN_OK,
      status: low ? 'fail' : 'pass',
      value,
      threshold: lowThreshold,
      message: low
        ? `Margin ${margin.toFixed(2)} cal is below the ${p.minStabilityCal.toFixed(1)} cal requirement (understable).`
        : `Margin ${margin.toFixed(2)} cal meets the ${p.minStabilityCal.toFixed(1)} cal minimum.`,
    },
    {
      id: 'stability-high',
      title: high ? STABILITY_TITLE_HIGH : STABILITY_TITLE_MAX_OK,
      status: high ? 'fail' : 'pass',
      value,
      threshold: highThreshold,
      message: high
        ? `Margin ${margin.toFixed(2)} cal is above the ${p.maxStabilityCal.toFixed(1)} cal limit (overstable; weathercocking risk).`
        : `Margin ${margin.toFixed(2)} cal is within the ${p.maxStabilityCal.toFixed(1)} cal limit.`,
    },
  ];
}

function flightUnqualifiedReason(flight: SixDofSimulationResult): string | null {
  if (flight.validity !== 'PASS') {
    return flight.validity === 'FAIL'
      ? 'The flight run failed or timed out (validity FAIL); flight advisory not evaluated.'
      : `The flight run reported validity ${flight.validity}; flight advisory not evaluated.`;
  }
  if (!flight.enveloped) {
    return 'The flight left the modeled Mach/AoA envelope; flight advisory not evaluated.';
  }
  return null;
}

function flightChecks(flight: SixDofSimulationResult | null, reason: string, p: CheckProfile): CheckResult[] {
  const railThreshold = `≥ ${speedText(p.minRailExitMps, p)}`;
  const descentThreshold = `≤ ${speedText(p.maxDescentMps, p)}`;
  const apogeeThreshold =
    p.targetApogeeM !== undefined
      ? `${altitudeText(p.targetApogeeM, p)} ± ${p.apogeeTolerancePct}%`
      : 'no target set';
  if (!flight) {
    return [
      notEvaluated('rail-exit', RAIL_TITLE, railThreshold, reason),
      notEvaluated('descent-rate', DESCENT_TITLE, descentThreshold, reason),
      notEvaluated('apogee-target', APOGEE_TITLE, apogeeThreshold, reason),
    ];
  }

  const unqualified = flightUnqualifiedReason(flight);
  if (unqualified !== null) {
    const keepValue = flight.validity !== 'FAIL';
    const rail = flight.railExitVelocity;
    const landing = touchdownDescentRate(flight);
    const apogee = flight.apogeeAltitude;
    return [
      {
        ...notEvaluated('rail-exit', RAIL_TITLE, railThreshold, unqualified),
        ...(keepValue && Number.isFinite(rail) && rail > 0 ? { value: flightQuantity(flight, rail, 'm/s') } : {}),
      },
      {
        ...notEvaluated('descent-rate', DESCENT_TITLE, descentThreshold, unqualified),
        ...(keepValue && flight.terminated && flight.touchdownNominal && Number.isFinite(landing)
          ? { value: flightQuantity(flight, landing, 'm/s') }
          : {}),
      },
      {
        ...notEvaluated(
          'apogee-target',
          APOGEE_TITLE,
          apogeeThreshold,
          p.targetApogeeM === undefined ? 'No apogee target is set.' : unqualified,
        ),
        ...(keepValue && p.targetApogeeM !== undefined && Number.isFinite(apogee)
          ? { value: flightQuantity(flight, apogee, 'm') }
          : {}),
      },
    ];
  }

  const results: CheckResult[] = [];

  const rail = flight.railExitVelocity;
  if (!Number.isFinite(rail) || rail <= 0) {
    results.push(notEvaluated('rail-exit', RAIL_TITLE, railThreshold, 'The run reported no rail exit.'));
  } else {
    const ok = rail >= p.minRailExitMps;
    results.push({
      id: 'rail-exit',
      title: RAIL_TITLE,
      status: ok ? 'pass' : 'fail',
      value: flightQuantity(flight, rail, 'm/s'),
      threshold: railThreshold,
      message: ok
        ? `Leaves the rail at ${speedText(rail, p)}.`
        : `Leaves the rail at ${speedText(rail, p)}, below the ${speedText(p.minRailExitMps, p)} requirement.`,
    });
  }

  // Judged only when the run actually landed after apogee; a timeout or
  // abnormal impact has no descent rate. Sideways drift is not counted.
  if (!flight.terminated || !flight.touchdownNominal || !Number.isFinite(touchdownDescentRate(flight))) {
    results.push(
      notEvaluated('descent-rate', DESCENT_TITLE, descentThreshold, 'The run did not end in a nominal touchdown under recovery.'),
    );
  } else {
    const v = touchdownDescentRate(flight);
    const ok = v <= p.maxDescentMps;
    results.push({
      id: 'descent-rate',
      title: DESCENT_TITLE,
      status: ok ? 'pass' : 'fail',
      value: flightQuantity(flight, v, 'm/s'),
      threshold: descentThreshold,
      message: ok
        ? `Descends at ${speedText(v, p)} at touchdown.`
        : `Descends at ${speedText(v, p)} at touchdown, above the ${speedText(p.maxDescentMps, p)} limit.`,
    });
  }

  if (p.targetApogeeM === undefined) {
    results.push(notEvaluated('apogee-target', APOGEE_TITLE, apogeeThreshold, 'No apogee target is set.'));
  } else {
    const apogee = flight.apogeeAltitude;
    const target = p.targetApogeeM;
    const offPct = ((apogee - target) / target) * 100;
    const ok = Math.abs(offPct) <= p.apogeeTolerancePct;
    const direction = offPct >= 0 ? 'above' : 'below';
    results.push({
      id: 'apogee-target',
      title: APOGEE_TITLE,
      status: ok ? 'pass' : 'fail',
      value: flightQuantity(flight, apogee, 'm'),
      threshold: apogeeThreshold,
      message: `Apogee ${altitudeText(apogee, p)} is ${Math.abs(offPct).toFixed(1)}% ${direction} the ${altitudeText(target, p)} target.`,
    });
  }

  return results;
}

/**
 * Geometry advisory: a conical transition steeper than a 10° half-angle is
 * flagged for likely flow separation. Since v1.0.0, the default RANS-calibrated
 * built-up drag model includes a subsonic steep-boattail separation correlation
 * (Barrowman/Niskanen, L/ΔD < 3), while Classic/legacy drag, steep flares, and
 * transonic/supersonic separated flow remain unmodeled or approximate. Pure
 * geometry; no engine call.
 */
export function boattailCheck(vehicle: RocketVehicle): CheckResult {
  const threshold = '≤ 10.0° half-angle';
  const transitions = vehicle.components.filter((c): c is TransitionComponent => c.type === 'transition');
  if (transitions.length === 0) {
    return { id: 'boattail-separation', title: BOATTAIL_TITLE, status: 'pass', threshold, message: 'No transitions in the airframe.' };
  }
  let steepest: { name: string; halfAngleDeg: number; separated: boolean } | null = null;
  const flagged: string[] = [];
  for (const t of transitions) {
    let result;
    try {
      result = boattailSeparationCheck(t.foreDiameter, t.aftDiameter, t.length);
    } catch {
      return notEvaluated('boattail-separation', BOATTAIL_TITLE, threshold, `Transition '${t.name}' has non-finite geometry.`);
    }
    if (result.separated) flagged.push(`${t.name} (${result.halfAngleDeg.toFixed(1)}°)`);
    if (!steepest || result.halfAngleDeg > steepest.halfAngleDeg) steepest = { name: t.name, ...result };
  }
  const worst = steepest as { name: string; halfAngleDeg: number };
  const value: Quantity = {
    value: worst.halfAngleDeg,
    unit: '°',
    confidence: 'Modeled',
    source: 'geometry',
    confidenceReason: 'Cone half-angle from the transition dimensions; the 10° threshold is a classical rule of thumb.',
  };
  const omitsSubsonicSeparation =
    vehicle.flightDragSource === 'legacy' || vehicle.transonicBoattailModel === 'classic_oracle';
  return flagged.length > 0
    ? {
        id: 'boattail-separation',
        title: BOATTAIL_TITLE,
        status: 'fail',
        value,
        threshold,
        message: omitsSubsonicSeparation
          ? `Flow likely separates on ${flagged.join(', ')}. Classic/legacy drag omits subsonic steep-boattail separation drag, so predicted drag there is optimistic.`
          : `Flow likely separates on ${flagged.join(', ')}. Built-up RANS drag includes subsonic steep-boattail separation correlation, but transonic/supersonic separation and steep flares remain approximate.`,
      }
    : {
        id: 'boattail-separation',
        title: BOATTAIL_TITLE,
        status: 'pass',
        value,
        threshold,
        message: `Steepest transition '${worst.name}' is ${worst.halfAngleDeg.toFixed(1)}°, within the 10° separation threshold.`,
      };
}

/**
 * Runs every tier-1 check. Stability always runs; flight checks run only
 * when a flight case is supplied and the vehicle is single-stage. Engine
 * failures, multi-stage vehicles, and non-PASS/out-of-envelope flights become
 * not-evaluated results with the reason.
 */
export async function runChecks(
  vehicle: RocketVehicle,
  engine: CopilotEngine,
  flightCase: FlightCase | null,
  profile: CheckProfile = DEFAULT_CHECK_PROFILE,
): Promise<CheckRun> {
  let stability: StabilityAnalysis | null = null;
  let stabilityReason = '';
  try {
    stability = await engine.stability(vehicle);
  } catch (err) {
    stabilityReason = `Engine unavailable: ${errorText(err)}`;
  }

  const isStaged = Boolean(vehicle.staging && vehicle.staging.stages.length > 1);
  let flight: SixDofSimulationResult | null = null;
  let flightReason = isStaged
    ? 'Multi-stage flight advisories are not evaluated yet; review the staged run in Verify.'
    : 'No motor and launch setup selected, so no flight was simulated.';
  if (flightCase && !isStaged) {
    try {
      flight = await engine.simulate(vehicle, flightCase.motor, sixDofOptionsFor(flightCase.launch, flightCase));
    } catch (err) {
      flightReason = `Simulation failed: ${errorText(err)}`;
    }
  }

  return {
    results: [
      ...stabilityChecks(stability, stabilityReason, profile),
      ...flightChecks(flight, flightReason, profile),
      boattailCheck(vehicle),
    ],
    stability: stability ?? undefined,
    flight: flight ?? undefined,
  };
}
