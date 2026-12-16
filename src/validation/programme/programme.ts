/**
 * Coverage-10pct criterion-2 benchmark: every manifest flight through the
 * normal import → simulate path, measured apogee by METRICS §1.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseOrkFileWithReport } from '../../formats/orkParser';
import { parseRaspEng } from '../../formats/engParser';
import { CERTIFIED_MOTORS, type MotorSpec } from '../../propulsion/motorDatabase';
import { G69N, G77RL, G79WL, H128W } from '../miniDx3/motors';
import { reconcileStageAggregate } from '../development/dofproVehicles';
import { parseRavenFip } from '../development/benchmark';
import { simulateFlight } from '../../tauri/bridge';
import { instantiateEngine } from '../../engine/core';
import { setTestEngine, type EngineInvoke } from '../../engine';
import type { RocketVehicle } from '../../core/types';
import { AIRFRAMES, FLIGHTS, MOTOR_FILES, type ProgrammeFlight } from './manifest';

export interface Sample { t: number; h: number }
export interface Measured {
  apogeeM: number | null;
  padPressurePa: number | null;
  eligible: boolean;
  reasons: string[];
}

function pressureAltitude(pa: number): number {
  return 44330.77 * (1 - (pa / 101325) ** 0.190263);
}

/** Raven FIP: native pad-zeroed AGL channel (A2) in declared feet (A1), via the strict ragged-row decoder. */
export function parseRaven(text: string): { agl: Sample[]; padPa: number | null } {
  const d = parseRavenFip(text, '[Altitude (Baro-Ft-AGL)]', undefined, undefined, 'Baro (Atm)');
  return { agl: d.samples.map((x) => ({ t: x.timeS, h: x.altitudeM })), padPa: d.pressureSample?.pressurePa ?? null };
}

/** MS5 pressure (declared Pa) → pressure altitude above the pre-liftoff pad median (A1, A2). */
export function parseMs5(text: string): { agl: Sample[]; padPa: number | null; padSamples: number } {
  const raw: { t: number; pa: number }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('MS5,')) continue;
    const f = line.split(',').map((s) => s.trim());
    const t = parseFloat(f[2]) / 1e6;
    const pa = parseFloat(f[6]);
    if (Number.isFinite(t) && Number.isFinite(pa)) raw.push({ t, pa });
  }
  if (raw.length < 10) return { agl: [], padPa: null, padSamples: 0 };
  const alt = raw.map((r) => ({ t: r.t, h: pressureAltitude(r.pa) }));
  // Liftoff: first sample 10 m above the first second's median (structure only).
  const first = alt.filter((s) => s.t - alt[0].t <= 1).map((s) => s.h).sort((x, y) => x - y);
  const ref0 = first[Math.floor(first.length / 2)];
  const lift = alt.findIndex((s) => s.h > ref0 + 10);
  const pre = raw.slice(0, lift > 0 ? lift : 0).map((r) => r.pa).sort((x, y) => x - y);
  if (pre.length < 3) return { agl: [], padPa: null, padSamples: pre.length };
  const padPa = pre[Math.floor(pre.length / 2)];
  const h0 = pressureAltitude(padPa);
  return { agl: alt.map((s) => ({ t: s.t, h: s.h - h0 })), padPa, padSamples: pre.length };
}

/** METRICS §1: max of the centred 5-sample running median; A3 peak inside the record. */
export function extractApogee(agl: Sample[]): { apogeeM: number | null; reasons: string[] } {
  if (agl.length < 5) return { apogeeM: null, reasons: ['A1: no altitude samples'] };
  const med: Sample[] = [];
  for (let i = 2; i < agl.length - 2; i++) {
    const w = agl.slice(i - 2, i + 3).map((s) => s.h).sort((x, y) => x - y);
    med.push({ t: agl[i].t, h: w[2] });
  }
  let k = 0;
  for (let i = 1; i < med.length; i++) if (med[i].h > med[k].h) k = i;
  const peak = med[k];
  const after = med.slice(k + 1).find((s) => s.t >= peak.t + 1);
  if (!after || !(after.h < peak.h)) return { apogeeM: null, reasons: ['A3: no descending sample ≥1 s after the peak'] };
  return { apogeeM: peak.h, reasons: [] };
}

export async function measure(root: string, f: ProgrammeFlight): Promise<Measured> {
  const text = new TextDecoder('latin1').decode(await readFile(join(root, f.log)));
  const reasons: string[] = [];
  if (f.anomaly) reasons.push(`A4: ${f.anomaly}`);
  let agl: Sample[]; let padPa: number | null;
  if (f.format === 'raven-fip') ({ agl, padPa } = parseRaven(text));
  else {
    const r = parseMs5(text);
    agl = r.agl; padPa = r.padPa;
    if (r.padPa === null) reasons.push(`A2: ${r.padSamples} pre-liftoff pressure samples (<3)`);
  }
  const ap = extractApogee(agl);
  reasons.push(...ap.reasons);
  return { apogeeM: ap.apogeeM, padPressurePa: padPa, eligible: reasons.length === 0, reasons };
}

export async function loadMotor(motorRoot: string, key: string): Promise<MotorSpec> {
  const src = MOTOR_FILES[key];
  if (src === 'bundled') {
    const bundled: Record<string, MotorSpec> = { C6: CERTIFIED_MOTORS.estes_c6, G69N, G77RL, G79WL, H128W };
    const m = bundled[key];
    if (!m) throw new Error(`no bundled motor ${key}`);
    return m;
  }
  if (!src) throw new Error(`no motor source for ${key}`);
  const bytes = await readFile(join(motorRoot, src.path));
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (!sha.startsWith(src.sha256Prefix)) throw new Error(`${src.path}: SHA-256 ${sha} does not match pinned ${src.sha256Prefix}`);
  return parseRaspEng(new TextDecoder().decode(bytes));
}

/** Import the ORK, drop its stage-override point mass / measuredMass groups, then set the documented aggregate. */
export async function buildVehicle(root: string, airframeId: string, motorId: string): Promise<RocketVehicle> {
  const a = AIRFRAMES.find((x) => x.id === airframeId);
  if (!a) throw new Error(`unknown airframe ${airframeId}`);
  const { vehicle } = await parseOrkFileWithReport(new Uint8Array(await readFile(join(root, a.ork))));
  const { measuredMass: _dropped, ...withoutMeasured } = vehicle;
  const shell: RocketVehicle = {
    ...withoutMeasured,
    id: a.id,
    components: vehicle.components
      .filter((c) => !(c.type === 'masscomponent' && /mass\/CG override$/.test(c.name)))
      .map((c) => (c.type === 'bodytube' ? { ...c, isMotorMount: true, assignedMotorId: motorId } : c)),
  };
  // Only the last body tube carries the motor.
  const lastTube = shell.components.map((c) => c.type).lastIndexOf('bodytube');
  shell.components = shell.components.map((c, i) => (c.type === 'bodytube' && i !== lastTube ? { ...c, isMotorMount: false, assignedMotorId: undefined } : c));
  return reconcileStageAggregate(shell, { massKg: a.massKg, cgM: a.cgM }).vehicle;
}

export interface FlightRow {
  id: string; airframe: string; status: string; motor: string;
  measuredM: number | null;
  /** Sensor-equivalent (barometric-indicated) predicted apogee AGL. */
  predictedM: number | null;
  predictedGeometricM?: number | null;
  sensorFactor?: number;
  errorPct: number | null;
  eligible: boolean; reasons: string[]; aeroPath: string; maxMach: number | null;
}

/** Simulate one flight at a given launch elevation without reading its log (frozen predictions). */
export async function predictAt(dataRoot: string, motorRoot: string, engineBytes: Uint8Array, f: ProgrammeFlight, elevation: number) {
  const motor = await loadMotor(motorRoot, f.motor);
  const vehicle = await buildVehicle(dataRoot, f.airframe, motor.id);
  const engine = await instantiateEngine(engineBytes);
  setTestEngine((async (cmd, args) => engine.call(cmd, args)) as EngineInvoke);
  try {
    const r = await simulateFlight({ ...vehicle, launchSite: { altitudeM: elevation, ...(f.tempC !== undefined ? { temperatureC: f.tempC } : {}) } }, motor, {
      launchAltitudeASL: elevation, railLength: 1.83, railElevationDeg: 88, railAzimuthDeg: 0,
      windSpeedSurface: f.windMs, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150,
    });
    const tIsaPad = 288.15 - 0.0065 * elevation;
    const tPad = f.tempC !== undefined ? f.tempC + 273.15 : tIsaPad;
    return { geometricM: r.apogeeAltitude, sensorFactor: tIsaPad / tPad, indicatedM: r.apogeeAltitude * tIsaPad / tPad, maxMach: r.maxMach ?? null };
  } finally { setTestEngine(null); }
}

export async function runFlight(dataRoot: string, motorRoot: string, engineBytes: Uint8Array, f: ProgrammeFlight): Promise<FlightRow> {
  const m = await measure(dataRoot, f);
  const motor = await loadMotor(motorRoot, f.motor);
  const vehicle = await buildVehicle(dataRoot, f.airframe, motor.id);
  const elevation = m.padPressurePa !== null ? pressureAltitude(m.padPressurePa) : 0;
  const engine = await instantiateEngine(engineBytes);
  setTestEngine((async (cmd, args) => engine.call(cmd, args)) as EngineInvoke);
  let predicted: number | null = null; let aeroPath = ''; let maxMach: number | null = null;
  try {
    const r = await simulateFlight({ ...vehicle, launchSite: { altitudeM: elevation, ...(f.tempC !== undefined ? { temperatureC: f.tempC } : {}) } }, motor, {
      launchAltitudeASL: elevation, launchSiteTemperatureC: f.tempC,
      railLength: 1.83, railElevationDeg: 88, railAzimuthDeg: 0,
      windSpeedSurface: f.windMs, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150,
    });
    predicted = r.apogeeAltitude;
    maxMach = r.maxMach ?? null;
    aeroPath = String((r as unknown as { runManifest?: Record<string, unknown> }).runManifest?.axialDrag ?? '');
  } finally { setTestEngine(null); }
  // Sensor-equivalent prediction (M4): both loggers convert pressure to height
  // with the ISA lapse, so for a constant-lapse atmosphere their AGL reads the
  // geometric AGL times T_ISA(pad pressure altitude) / T_pad. T_pad is the
  // temperature the run used (documented, else ISA, giving a factor of 1).
  const tIsaPad = 288.15 - 0.0065 * elevation;
  const tPad = f.tempC !== undefined ? f.tempC + 273.15 : tIsaPad;
  const sensorFactor = tIsaPad / tPad;
  const predictedIndicated = predicted !== null ? predicted * sensorFactor : null;
  const errorPct = m.apogeeM !== null && predictedIndicated !== null ? (100 * (predictedIndicated - m.apogeeM)) / m.apogeeM : null;
  return { id: f.id, airframe: f.airframe, status: f.status, motor: f.motor, measuredM: m.apogeeM, predictedM: predictedIndicated, predictedGeometricM: predicted, sensorFactor, errorPct, eligible: m.eligible, reasons: m.reasons, aeroPath, maxMach };
}

export async function runAll(dataRoot: string, motorRoot: string, engineBytes: Uint8Array, only?: string[]): Promise<FlightRow[]> {
  const rows: FlightRow[] = [];
  for (const f of FLIGHTS) {
    if (only && only.length && !only.some((o) => f.id.includes(o) || f.airframe === o)) continue;
    try { rows.push(await runFlight(dataRoot, motorRoot, engineBytes, f)); }
    catch (e) { rows.push({ id: f.id, airframe: f.airframe, status: f.status, motor: f.motor, measuredM: null, predictedM: null, errorPct: null, eligible: false, reasons: [`run failed: ${(e as Error).message}`], aeroPath: '', maxMach: null }); }
  }
  return rows;
}

/**
 * Amendment 1 scatter floor: flights with identical documented inputs (same
 * motor) share one constant c; F = mean over the cell's flights of
 * |c_motor − m|/m, minimised per motor group, from measurements alone (%).
 * The minimiser of a weighted absolute deviation is one of the data points.
 */
export function scatterFloor(groups: number[][]): number {
  const n = groups.reduce((k, g) => k + g.length, 0);
  if (n === 0) return 0;
  let total = 0;
  for (const g of groups) {
    const cost = (c: number) => g.reduce((s, m) => s + Math.abs(c - m) / m, 0);
    total += Math.min(...g.map(cost));
  }
  return (100 * total) / n;
}

/** Amendment 1 pass bar: MAPE ≤ max(10 %, F + 5 pp). */
export function passBar(scatterFloorPct: number): number {
  return Math.max(10, scatterFloorPct + 5);
}

/** Per-airframe summary per METRICS §1, never pooled across data statuses. */
export function summarise(rows: FlightRow[]) {
  const groups = new Map<string, FlightRow[]>();
  for (const r of rows) if (r.eligible && r.errorPct !== null) {
    const k = `${r.airframe}|${r.status}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.entries()].map(([key, rs]) => {
    const airframe = key.split('|')[0];
    const e = rs.map((r) => r.errorPct as number);
    const sorted = [...e].sort((x, y) => x - y);
    return {
      airframe, n: rs.length, statuses: [...new Set(rs.map((r) => r.status))].join('+'),
      mape: e.reduce((s, x) => s + Math.abs(x), 0) / e.length,
      medianSigned: sorted[Math.floor((sorted.length - 1) / 2)] / 2 + sorted[Math.ceil((sorted.length - 1) / 2)] / 2,
      within10: e.filter((x) => Math.abs(x) <= 10).length,
      scatterFloorPct: scatterFloor([...new Set(rs.map((r) => r.motor))].map((mo) => rs.filter((r) => r.motor === mo).map((r) => r.measuredM as number))),
    };
  });
}
