/**
 * What changed since the committed run, and which results that makes stale.
 * This drives the amber "changed" markers and the read-only "why is this
 * stale" view (the dependency idea from the Flow concept).
 */
import { motorContentKey, stableStringify } from '../application/caseResolver';
import type { RocketVehicle } from '../core/types';
import type { Design, StageRef } from './store';

export type Input = 'geometry' | 'mass' | 'motor' | 'launch' | 'recovery' | 'fin material' | 'calibration';
export interface Change { id: string; partId?: string; field: string; label: string; from: unknown; to: unknown; input: Input }

export const FIELD_LABELS: Record<string, string> = {
  windTable: 'Wind profile',
  length: 'Length', baseDiameter: 'Base diameter', wallThickness: 'Wall', shape: 'Profile shape',
  shapeParameter: 'Power exponent n', ogiveRadiusRatio: 'Ogive radius ratio k',
  outerDiameter: 'Outer diameter', innerDiameter: 'Inner diameter',
  foreDiameter: 'Fore diameter', aftDiameter: 'Aft diameter', finCount: 'Fin count', rootChord: 'Root chord', tipChord: 'Tip chord', span: 'Span', sweepLength: 'Sweep',
  thickness: 'Thickness', crossSection: 'Cross-section', axialOffset: 'Position', materialId: 'Material', massOverride: 'Mass override', mass: 'Mass', diameter: 'Diameter', cd: 'Cd',
  railLength: 'Rail length', railElevationDeg: 'Rail angle', railAzimuthDeg: 'Rail azimuth', launchAltitudeASL: 'Site elevation', windSpeedSurface: 'Wind', windAzimuthDeg: 'Wind from',
  mainDeployAltitudeAGL: 'Main deploy', deployRole: 'Parachute role', packedLengthM: 'Packed length', packedDiameterM: 'Packed diameter', motorId: 'Motor', motorCurve: 'Motor curve', shearPa: 'Fin shear modulus', dragCalibration: 'Drag calibration',
  altitudeM: 'Site elevation', temperatureC: 'Site temperature', nozzleExitDiameter: 'Nozzle exit diameter',
  nozzleBackPressureThrust: 'Nozzle back-pressure thrust', flightDragSource: 'Built-up flight drag',
  surfaceFinish: 'Surface finish', forceTurbulentFlow: 'Forced turbulent flow',
  transonicBoattailModel: 'Transonic / boattail model',
  tipRadius: 'Nose tip radius',
  ignitionDelayS: 'Sustainer ignition delay',
  separationDelayS: 'Separation delay',
  maxIgnitionTiltDeg: 'Max ignition tilt lockout',
  stageMotor: 'Sustainer motor',
  stageAssignment: 'Stage assignment',
};

function inputFor(type: string, field: string): Input {
  if (type === 'parachute') return 'recovery';
  if (field === 'materialId' || field === 'massOverride' || field === 'mass') return field === 'materialId' && type.includes('fin') ? 'fin material' : 'mass';
  return 'geometry';
}

/** Identity, labels, and where an override came from: none of them changes a result. */
const NOT_COMPARED: ReadonlySet<string> = new Set(['name', 'color', 'comment', 'id', 'type', 'massOverrideSource', 'cgOverrideSource']);

/** Part IDs whose geometry fields differ between two vehicle snapshots. */
export function geometryChangedPartIds(before: RocketVehicle, after: RocketVehicle): string[] {
  const byId = new Map(before.components.map((c) => [c.id, c]));
  const ids: string[] = [];
  for (const c of after.components) {
    const o = byId.get(c.id);
    if (!o) {
      ids.push(c.id);
      continue;
    }
    for (const k of new Set([...Object.keys(o), ...Object.keys(c)])) {
      if (NOT_COMPARED.has(k)) continue;
      if (inputFor(c.type, k) !== 'geometry') continue;
      const va = (o as unknown as Record<string, unknown>)[k];
      const vb = (c as unknown as Record<string, unknown>)[k];
      const changed = (typeof va === 'object' && va !== null && typeof vb === 'object' && vb !== null)
        ? stableStringify(va) !== stableStringify(vb)
        : va !== vb;
      if (changed) {
        ids.push(c.id);
        break;
      }
    }
  }
  return ids;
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

/**
 * Granular staging diff: adding/removing a stage reports the stage-count
 * transition, while edits inside an existing multi-stage layout report the
 * individual properties (delays, tilt lockout, upper-stage motor, part stage
 * assignments) instead of an opaque "2 stages → 2 stages".
 */
function diffStaging(a: Design, b: Design, out: Change[]): void {
  const sa = a.vehicle.staging;
  const sb = b.vehicle.staging;
  if (stableStringify(sa ?? null) === stableStringify(sb ?? null)) return;
  if (!sa || !sb || sa.stages.length !== sb.stages.length) {
    out.push({
      id: 'vehicle:staging',
      field: 'staging',
      label: 'Staging configuration',
      from: sa ? `${sa.stages.length} stages` : 'single stage',
      to: sb ? `${sb.stages.length} stages` : 'single stage',
      input: 'geometry',
    });
    return;
  }
  const n = sa.stages.length;
  const isTwo = n === 2;
  let emitted = 0;
  for (let i = 0; i < n; i += 1) {
    const prev = sa.stages[i];
    const next = sb.stages[i];
    const prefix = next.name || `Stage ${n - i}`;
    if (prev.ignitionDelayS !== next.ignitionDelayS) {
      out.push({
        id: `vehicle:staging:${i}:ignitionDelayS`,
        field: 'ignitionDelayS',
        label: isTwo && i === 0 ? 'Sustainer ignition delay' : `${prefix} ignition delay`,
        from: prev.ignitionDelayS,
        to: next.ignitionDelayS,
        input: 'geometry',
      });
      emitted += 1;
    }
    if (prev.separationDelayS !== next.separationDelayS) {
      out.push({
        id: `vehicle:staging:${i}:separationDelayS`,
        field: 'separationDelayS',
        label: isTwo ? 'Separation delay' : `${prefix} separation delay`,
        from: prev.separationDelayS,
        to: next.separationDelayS,
        input: 'geometry',
      });
      emitted += 1;
    }
    if ((prev.maxIgnitionTiltDeg ?? null) !== (next.maxIgnitionTiltDeg ?? null)) {
      out.push({
        id: `vehicle:staging:${i}:maxIgnitionTiltDeg`,
        field: 'maxIgnitionTiltDeg',
        label: isTwo && i === 0 ? 'Max ignition tilt lockout' : `${prefix} max ignition tilt lockout`,
        from: prev.maxIgnitionTiltDeg ?? null,
        to: next.maxIgnitionTiltDeg ?? null,
        input: 'geometry',
      });
      emitted += 1;
    }
    if (stableStringify(prev.motor ?? null) !== stableStringify(next.motor ?? null)) {
      out.push({
        id: `vehicle:staging:${i}:motor`,
        field: 'stageMotor',
        label: isTwo && i === 0 ? 'Sustainer motor' : `${prefix} motor`,
        from: prev.motor?.designation ?? null,
        to: next.motor?.designation ?? null,
        input: 'motor',
      });
      emitted += 1;
    }
  }
  const prevAssign = sa.stages.map((s) => s.componentIds);
  const nextAssign = sb.stages.map((s) => s.componentIds);
  if (stableStringify(prevAssign) !== stableStringify(nextAssign)) {
    const prevStageOf = new Map<string, string>();
    const nextStageOf = new Map<string, string>();
    sa.stages.forEach((st, idx) => { for (const id of st.componentIds) prevStageOf.set(id, `S${n - idx}`); });
    sb.stages.forEach((st, idx) => { for (const id of st.componentIds) nextStageOf.set(id, `S${n - idx}`); });
    const moved = b.vehicle.components.filter((c) => prevStageOf.has(c.id) && nextStageOf.has(c.id) && prevStageOf.get(c.id) !== nextStageOf.get(c.id));
    if (moved.length === 1) {
      const c = moved[0];
      out.push({
        id: `vehicle:staging:assign:${c.id}`,
        partId: c.id,
        field: 'stageAssignment',
        label: `${c.name} · Stage assignment`,
        from: prevStageOf.get(c.id)!,
        to: nextStageOf.get(c.id)!,
        input: 'geometry',
      });
      emitted += 1;
    } else if (moved.length > 1) {
      out.push({
        id: 'vehicle:staging:assign',
        field: 'stageAssignment',
        label: 'Stage assignment',
        from: moved.map((c) => `${c.name} (${prevStageOf.get(c.id)})`).join(', '),
        to: moved.map((c) => `${c.name} (${nextStageOf.get(c.id)})`).join(', '),
        input: 'geometry',
      });
      emitted += 1;
    } else if (emitted === 0 && !out.some((c) => c.field === 'added' || c.field === 'removed')) {
      const summarize = (stages: typeof sa.stages) => stages.map((st, idx) => `S${n - idx}: ${st.componentIds.length}`).join(' · ');
      out.push({
        id: 'vehicle:staging:assign',
        field: 'stageAssignment',
        label: 'Stage assignment',
        from: summarize(sa.stages),
        to: summarize(sb.stages),
        input: 'geometry',
      });
      emitted += 1;
    }
  }
  if (emitted === 0 && !out.some((c) => c.field === 'added' || c.field === 'removed')) {
    out.push({
      id: 'vehicle:staging',
      field: 'staging',
      label: 'Staging configuration',
      from: sa.stages.map((s) => s.name).join(' / '),
      to: sb.stages.map((s) => s.name).join(' / '),
      input: 'geometry',
    });
  }
}

export function diffDesigns(a: Design, b: Design): Change[] {
  const out: Change[] = [];
  const byId = new Map(a.vehicle.components.map((c) => [c.id, c]));
  for (const c of b.vehicle.components) {
    const o = byId.get(c.id);
    if (!o) { out.push({ id: `${c.id}:added`, partId: c.id, field: 'added', label: `${c.name} added`, from: null, to: c.name, input: 'geometry' }); continue; }
    for (const k of new Set([...Object.keys(o), ...Object.keys(c)])) {
      if (NOT_COMPARED.has(k)) continue;
      const va = (o as unknown as Record<string, unknown>)[k], vb = (c as unknown as Record<string, unknown>)[k];
      const changed = (typeof va === 'object' && va !== null && typeof vb === 'object' && vb !== null)
        ? stableStringify(va) !== stableStringify(vb)
        : va !== vb;
      if (changed) out.push({ id: `${c.id}:${String(k)}`, partId: c.id, field: String(k), label: `${c.name} · ${FIELD_LABELS[String(k)] ?? String(k)}`, from: va, to: vb, input: inputFor(c.type, String(k)) });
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
  diffStaging(a, b, out);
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
export const DEPENDS: Partial<Record<StageRef, Input[]>> = {
  flight: ['geometry', 'mass', 'motor', 'launch', 'fin material', 'calibration'],
  recovery: ['geometry', 'mass', 'motor', 'launch', 'recovery', 'calibration'],
  verify: ['geometry', 'mass', 'motor', 'launch', 'recovery', 'fin material', 'calibration'],
  build: ['geometry', 'mass', 'motor', 'launch', 'recovery', 'fin material', 'calibration']
};
export const RESULTS_OF: Partial<Record<StageRef, string>> = {
  flight: 'trajectory, events, flutter margin, Monte Carlo',
  recovery: 'descent and landing results',
  verify: 'flight, recovery and flutter gates',
  build: 'the pre-export check'
};

export function staleReasons(stage: StageRef, changes: Change[]): Change[] {
  const deps = DEPENDS[stage];
  return deps ? changes.filter((c) => deps.includes(c.input)) : [];
}
