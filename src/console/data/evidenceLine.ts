/**
 * Coverage-10pct criterion 4: the evidence behind a recorded flight, read from
 * the run's own model manifest (never the live design). Each line names a check
 * from docs/internal/accuracy-research/coverage-10pct that covers a feature this
 * flight actually used, a known open gap where one applies, and the outputs no
 * measured flight has checked yet.
 */
import type { FlightRun } from './contract';

export interface FlightEvidence {
  checked: string[];
  gaps: string[];
  notChecked: string[];
}

export function flightEvidence(run: FlightRun): FlightEvidence {
  const m = run.manifest ?? {};
  const drag = String(m.axialDrag ?? '');
  const stageDrag = drag.split(' | ');
  const revisedSquareFinDrag = stageDrag.every((stage) => stage.includes('Niskanen square-fin pressure above Mach 0.9'));
  const mach = run.summary.maxMach.value;
  const checked: string[] = [];
  const gaps: string[] = [];
  if (drag.startsWith('calibrated') || /stage \d+: calibrated/.test(drag)) {
    const simulatorError = revisedSquareFinDrag ? '7.3' : '7.2';
    checked.push(`Built-up drag: apogee within ${simulatorError} % of OpenRocket on 10 equal-input cases; 6.8 % mean |error| on 23 published flights (19/23 within ±10 %; RASAero II: 5.4 %)`);
  } else if (drag.startsWith('legacy')) {
    gaps.push('Legacy drag tables: no equal-input simulator check');
  }
  if (/modelled via strip-integrated polygon planform/.test(drag)) checked.push('Freeform fins: strip-integrated built-up polygon planform (8.8 % MAPE on 10 dev flights; 1 blind pass B28 at −1.98 %)');
  if (/modelled as its equivalent trapezoid/.test(drag)) checked.push('Freeform/elliptical fins as their equivalent trapezoid: lift slope within 3 %, CP within 0.5 % of length');
  if (/symmetric double wedge assumed/.test(drag)) gaps.push('Double-wedge bevels not given: symmetric wedge assumed');
  if (typeof m.airbrakes === 'string') checked.push('Air brakes: Camoes within 4.6 % of RocketPy; simulated closed-loop apogee tracking within 0.1 % of reachable targets (not flight-tested)');
  if (typeof m.staging === 'string') {
    checked.push('Staging: subsonic two-stage case within 3.3 % of OpenRocket');
    if (stageDrag.length === 2 && stageDrag.every((stage) => /^stage \d+: calibrated/.test(stage)) &&
      typeof mach === 'number' && Number.isFinite(mach) && mach >= 1.5) {
      if (revisedSquareFinDrag) checked.push('Two-stage supersonic: apogee within 5.9 % of OpenRocket on the S14 test case');
      else gaps.push('Two-stage supersonic: 17.5 % below OpenRocket on the one test case (supersonic fin drag; open)');
    }
  }
  if (typeof m.motorMass === 'string') checked.push('Tank motor: hybrid within 8.5 %, liquid within 0.7 % of RocketPy on equal inputs');
  if (typeof mach === 'number' && Number.isFinite(mach)) {
    if (mach >= 1.5) {
      const simulatorError = revisedSquareFinDrag ? '2.8' : '3.4';
      checked.push(`Supersonic: apogee within ${simulatorError} % of OpenRocket on a single-stage case; 19-point ARCAS wind-tunnel CP MAE 3.61 pp (M 0.60–3.96)`);
      if (revisedSquareFinDrag) gaps.push('Above Mach 2.5, published flights ran −15.6 % (Proteus 6) to −20.3 % (Qu8k) low and base-free supersonic tunnel axial force (M ≥ 1.5) remains unvalidated');
      else gaps.push('Supersonic fin drag reads high on thick or square-edged fins (open)');
    } else if (mach >= 0.8) {
      checked.push('Transonic: ARCAS wind-tunnel axial-force gates pass (< 15 %: 13.85 % short, 12.97 % long)');
      gaps.push('Transonic: aft CP excursion near Mach 1.0–1.2 remains understated against ARCAS tunnel data (open)');
    }
  }
  return {
    checked,
    gaps,
    notChecked: ['Rail-exit speed (numerically verified only); recovery descent rates, landing drift, and 1-flight drag calibration remain Engineering model pending prospective flight validation'],
  };
}
