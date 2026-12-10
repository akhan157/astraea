/**
 * What changed since the committed run, and which results that makes stale.
 * This drives the amber "changed" markers and the read-only "why is this
 * stale" view (the dependency idea from the Flow concept).
 */
import { motorContentKey, stableStringify } from '../application/caseResolver';
import type { Design, StageId } from './store';

export type Input = 'geometry' | 'mass' | 'motor' | 'launch' | 'recovery' | 'fin material' | 'calibration';
export interface Change { id: string; partId?: string; field: string; label: string; from: unknown; to: unknown; input: Input }

export const FIELD_LABELS: Record<string, string> = {
  windTable: 'Wind profile',
  length: 'Length', baseDiameter: 'Base diameter', wallThickness: 'Wall', shape: 'Profile', outerDiameter: 'Outer diameter', innerDiameter: 'Inner diameter',
  foreDiameter: 'Fore diameter', aftDiameter: 'Aft diameter', finCount: 'Fin count', rootChord: 'Root chord', tipChord: 'Tip chord', span: 'Span', sweepLength: 'Sweep',
  thickness: 'Thickness', crossSection: 'Cross-section', axialOffset: 'Position', materialId: 'Material', massOverride: 'Weighed mass', mass: 'Mass', diameter: 'Diameter', cd: 'Cd',
  railLength: 'Rail length', railElevationDeg: 'Rail angle', railAzimuthDeg: 'Rail azimuth', launchAltitudeASL: 'Site elevation', windSpeedSurface: 'Wind', windAzimuthDeg: 'Wind from',
  mainDeployAltitudeAGL: 'Main deploy', deployRole: 'Parachute role', packedLengthM: 'Packed length', packedDiameterM: 'Packed diameter', motorId: 'Motor', motorCurve: 'Motor curve', shearPa: 'Fin shear modulus', dragCalibration: 'Drag calibration',
  altitudeM: 'Site elevation', temperatureC: 'Site temperature', nozzleExitDiameter: 'Nozzle exit diameter',
  nozzleBackPressureThrust: 'Nozzle back-pressure thrust', flightDragSource: 'Built-up flight drag',
  transonicBoattailModel: 'Transonic / boattail model',
  tipRadius: 'Nose tip radius',
};

function inputFor(type: string, field: string): Input {
  if (type === 'parachute') return 'recovery';
  if (field === 'materialId' || field === 'massOverride' || field === 'mass') return field === 'materialId' && type.includes('fin') ? 'fin material' : 'mass';
  return 'geometry';
}

/**
 * Content key of the motor a design flies, or null when the design carries no
 * catalog or does not resolve one. Freshness keys on this (audit divergence 5):
 * importing a replacement under an id already in use changes the flown motor
 * without changing `motorId`, and must still show as a change.
 */
function motorKeyOf(d: Design): string | null {
  const motor = d.motors?.[d.motorId];
  return motor === undefined ? null : motorContentKey(motor);
}

export function diffDesigns(a: Design, b: Design): Change[] {
  const out: Change[] = [];
  const byId = new Map(a.vehicle.components.map((c) => [c.id, c]));
  for (const c of b.vehicle.components) {
    const o = byId.get(c.id);
    if (!o) { out.push({ id: `${c.id}:added`, partId: c.id, field: 'added', label: `${c.name} added`, from: null, to: c.name, input: 'geometry' }); continue; }
    for (const k of new Set([...Object.keys(o), ...Object.keys(c)])) {
      if (k === 'name' || k === 'color' || k === 'comment' || k === 'id' || k === 'type') continue;
      const va = (o as unknown as Record<string, unknown>)[k], vb = (c as unknown as Record<string, unknown>)[k];
      if (va !== vb) out.push({ id: `${c.id}:${String(k)}`, partId: c.id, field: String(k), label: `${c.name} · ${FIELD_LABELS[String(k)] ?? String(k)}`, from: va, to: vb, input: inputFor(c.type, String(k)) });
    }
  }
  for (const o of a.vehicle.components) if (!b.vehicle.components.some((c) => c.id === o.id)) out.push({ id: `${o.id}:removed`, partId: o.id, field: 'removed', label: `${o.name} removed`, from: o.name, to: null, input: 'geometry' });
  if (a.motorId !== b.motorId) {
    out.push({ id: 'motor', field: 'motorId', label: 'Motor', from: a.motorId, to: b.motorId, input: 'motor' });
  } else {
    const before = motorKeyOf(a);
    const after = motorKeyOf(b);
    if (before !== null && after !== null && before !== after) {
      out.push({ id: 'motor:content', field: 'motorCurve', label: 'Motor curve', from: before, to: after, input: 'motor' });
    }
  }
  // Union of keys: an option present on one side only (the flown wind profile) is a change too.
  for (const k of [...new Set([...Object.keys(a.options), ...Object.keys(b.options)])] as (keyof Design['options'])[]) {
    // The drag scale is reported once, as the calibration, below.
    if (k === 'dragCdScale') continue;
    const same = k === 'windTable' ? JSON.stringify(a.options[k]) === JSON.stringify(b.options[k]) : a.options[k] === b.options[k];
    if (!same) out.push({ id: `opt:${k}`, field: k, label: FIELD_LABELS[k] ?? k, from: a.options[k], to: b.options[k], input: k === 'mainDeployAltitudeAGL' ? 'recovery' : 'launch' });
  }
  // Vehicle-level inputs: a run reads them (the run key already moves with the
  // vehicle), so a change here must mark the committed result stale instead of
  // leaving the banner on "current" while the badge says "stale".
  const siteBefore = a.vehicle.launchSite;
  const siteAfter = b.vehicle.launchSite;
  if (siteBefore?.altitudeM !== siteAfter?.altitudeM) {
    out.push({ id: 'vehicle:altitudeM', field: 'altitudeM', label: FIELD_LABELS.altitudeM, from: siteBefore?.altitudeM, to: siteAfter?.altitudeM, input: 'launch' });
  }
  if (siteBefore?.temperatureC !== siteAfter?.temperatureC) {
    out.push({ id: 'vehicle:temperatureC', field: 'temperatureC', label: FIELD_LABELS.temperatureC, from: siteBefore?.temperatureC ?? null, to: siteAfter?.temperatureC ?? null, input: 'launch' });
  }
  const vehicleFields = [
    'surfaceFinish',
    'forceTurbulentFlow',
    'nozzleExitDiameter',
    'nozzleBackPressureThrust',
    'flightDragSource',
    'transonicBoattailModel',
  ] as const;
  for (const field of vehicleFields) {
    const before = a.vehicle[field];
    const after = b.vehicle[field];
    if (before !== after) {
      out.push({ id: `vehicle:${field}`, field, label: FIELD_LABELS[field] ?? field, from: before ?? null, to: after ?? null, input: 'geometry' });
    }
  }
  if (stableStringify(a.vehicle.staging ?? null) !== stableStringify(b.vehicle.staging ?? null)) {
    out.push({
      id: 'vehicle:staging',
      field: 'staging',
      label: 'Staging configuration',
      from: a.vehicle.staging ? `${a.vehicle.staging.stages.length} stages` : 'single stage',
      to: b.vehicle.staging ? `${b.vehicle.staging.stages.length} stages` : 'single stage',
      input: 'geometry',
    });
  }
  if (a.shearPa !== b.shearPa) out.push({ id: 'shear', field: 'shearPa', label: FIELD_LABELS.shearPa, from: a.shearPa, to: b.shearPa, input: 'fin material' });
  if (stableStringify(a.dragCalibration ?? null) !== stableStringify(b.dragCalibration ?? null)) {
    out.push({
      id: 'calibration',
      field: 'dragCalibration',
      label: FIELD_LABELS.dragCalibration,
      from: a.dragCalibration === undefined ? 'none' : `scale ${a.dragCalibration.scale.toFixed(3)}`,
      to: b.dragCalibration === undefined ? 'none' : `scale ${b.dragCalibration.scale.toFixed(3)}`,
      input: 'calibration',
    });
  }
  return out;
}

/** Which inputs each stage's committed results depend on. Live stages (Airframe, Motor, Aero) never go stale. */
export const DEPENDS: Partial<Record<StageId, Input[]>> = {
  flight: ['geometry', 'mass', 'motor', 'launch', 'fin material', 'calibration'],
  recovery: ['geometry', 'mass', 'motor', 'launch', 'recovery', 'calibration'],
  verify: ['geometry', 'mass', 'motor', 'launch', 'recovery', 'fin material', 'calibration'],
  build: ['geometry', 'mass', 'motor', 'launch', 'recovery', 'fin material', 'calibration']
};
export const RESULTS_OF: Partial<Record<StageId, string>> = {
  flight: 'trajectory, events, flutter margin, Monte Carlo',
  recovery: 'descent and landing results',
  verify: 'flight, recovery and flutter gates',
  build: 'the pre-export check'
};

export function staleReasons(stage: StageId, changes: Change[]): Change[] {
  const deps = DEPENDS[stage];
  return deps ? changes.filter((c) => deps.includes(c.input)) : [];
}
