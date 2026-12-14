import type { FlightRun } from './contract';
import { builtUpDragStatus } from './builtUpDrag';
import { cohortError, cohortErrorOption } from './cohortError.generated';
import { predictionInterval } from './predictionInterval.generated';
import { DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';

/** Describes only the recorded invocation, never the currently edited design. */
export function expectedErrorLine(run: FlightRun): string {
  if (run.dragCalibration !== undefined) return 'No error band: drag calibration applied.';
  if (run.summary.validity !== 'PASS') return 'No error band: flight run did not pass validity checks.';
  if (run.summary.enveloped !== true) return 'No error band: flight left the modeled envelope.';
  const manifest = run.manifest ?? {};
  const axialDrag = manifest.axialDrag;
  if (
    typeof manifest.staging === 'string'
    || run.boosterTrajectory !== undefined
    || (typeof axialDrag === 'string' && /^stage \d+:/i.test(axialDrag))
  ) {
    return 'No error band: single-stage corpus does not cover staged flights.';
  }
  if (typeof manifest.airbrakes === 'string') {
    return 'No error band: single-stage corpus does not cover active air brakes.';
  }
  if (
    typeof manifest.motorCluster === 'string'
    || (typeof manifest.motorCurve === 'string' && /\bcluster\b/i.test(manifest.motorCurve))
  ) {
    return 'No error band: single-stage corpus does not cover motor clusters.';
  }
  const physics = run.physicsOptions;
  const drag = builtUpDragStatus(manifest);
  if (drag === 'refused' || (typeof axialDrag === 'string' && axialDrag.startsWith('legacy 25-station Mach drag tables') && physics?.flightDragSource === undefined)) return 'No error band for legacy drag.';
  if (drag !== 'used' || physics?.flightDragSource !== 'calibrated') return 'No error band for this flight.';
  const mach = run.summary.maxMach.value, apogee = run.summary.apogee.value;
  const machCeiling = Math.min(cohortError.maxMach, DEV_EMPIRICAL_MACH_MAX);
  if (typeof mach !== 'number' || !Number.isFinite(mach) || mach < 0 || mach > machCeiling ||
      typeof apogee !== 'number' || !Number.isFinite(apogee) || apogee < 0 || apogee > cohortError.maxApogee) {
    return 'No error band: outside the tested range.';
  }
  if (!Number.isFinite(physics.launchSiteTemperatureC)) return 'No error band: site temperature not set.';
  const regime = mach < 0.8 ? 'subsonic' : mach < 1.5 ? 'transonic' : 'supersonic';
  const value = cohortError[regime][cohortErrorOption];
  const displayed = cohortErrorOption === 'maximum' ? Math.ceil(value * 10) / 10 : value;
  return `Average apogee error ±${displayed.toFixed(1)} % (dev. data, ${cohortError[regime].airframes} rockets in this speed range; not a limit)`;
}

/**
 * Calibrated 90 % apogee interval for a recorded run, when the run is inside
 * the domain the measured-flight cohort covers (the same guards as the error
 * band above): [apogee × (1 + q05), apogee × (1 + q95)] from the split-conformal
 * calibration in `predictionInterval.generated.ts`. Null outside the domain.
 * The residuals are prediction − measured, so a measured apogee lies in
 * [pred / (1 + q95), pred / (1 + q05)].
 */
export function calibratedApogeeInterval(run: FlightRun): { loM: number; hiM: number; text: string } | null {
  if (!expectedErrorLine(run).startsWith('Average')) return null;
  const pred = run.summary.apogee.value;
  const loM = pred / (1 + predictionInterval.q95Pct / 100);
  const hiM = pred / (1 + predictionInterval.q05Pct / 100);
  const af = (predictionInterval.looCoverageAirframeWeighted * 100).toFixed(1);
  const fl = (predictionInterval.looCoverageFlights * 100).toFixed(1);
  return {
    loM, hiM,
    text: `90 % interval ${loM.toFixed(0)}–${hiM.toFixed(0)} m (model + input error from ${predictionInterval.flights} measured flights; leave-one-airframe-out coverage ${af} % airframe-weighted, ${fl} % individual-flight; development data)`,
  };
}
