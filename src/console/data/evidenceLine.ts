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
    checked.push(`Built-up drag: apogee within ${simulatorError} % of OpenRocket on 10 equal-input cases; 5.8 % average error on 23 published flights (RASAero II: 5.4 %)`);
  } else if (drag.startsWith('legacy')) {
    gaps.push('Legacy drag tables: no equal-input simulator check');
  }
  if (/modelled via strip-integrated polygon planform/.test(drag)) checked.push('Freeform fins: strip-integrated built-up polygon planform (trapezoid equivalence within 1e-9)');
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
      checked.push(`Supersonic: apogee within ${simulatorError} % of OpenRocket on a single-stage case; ARCAS axial force within 9.7 % of CFD and CP within 2.2 pp of tunnel data`);
      if (revisedSquareFinDrag) gaps.push('High-Mach apogee was about 12 % low on two published flights with rounded fins');
      else gaps.push('Supersonic fin drag reads high on thick or square-edged fins (open)');
    } else if (mach >= 0.8) gaps.push('Transonic: fin drag peak near Mach 1 missing; axial force 22–32 % below the ARCAS tunnel data (open)');
  }
  return {
    checked,
    gaps,
    notChecked: ['Rail-exit speed, descent rates and landing drift: no qualified flight measurements yet'],
  };
}
