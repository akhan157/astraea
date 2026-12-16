/**
 * Serial staging from an OpenRocket import (coverage-10pct row R8).
 *
 * OpenRocket lists stages top first (sustainer … booster). Flight stage j flies
 * ORK stages 0..N−1−j: the first stage to burn is the whole stack, the last is
 * the sustainer alone. Each flight stage's vehicle carries the unburned motors
 * of the stages above it as named dead mass at their mounts. Mass components
 * are placed from the start of the last body tube before them, so a mass part
 * whose reference tube was dropped is re-anchored to keep its absolute station.
 *
 * Supported events: an upper stage ignites at the stage below's burnout (or at
 * its separation) with a delay; a lower stage separates at its own burnout
 * with a delay. Other events (ejection, altitude, launch airstart) are refused
 * with a reason rather than approximated.
 */
import { aggregateVehicleMass } from '../core/mass';
import type { BodyTubeComponent, MassComponent, RocketComponent, RocketVehicle, TrapezoidFinSetComponent, VehicleStaging } from '../core/types';
import type { MotorSpec } from '../propulsion/motorDatabase';
import type { OrkStage } from '../formats/orkParser';
import type { BoosterRecoverySpec, StagedFlightStage } from '../tauri/bridge';
import { resolveRecoveryChutes } from '../sim/parachuteRoles';
import { nextComponentId } from '../state/componentOps';

const IGNITION_OK = new Set(['automatic', 'burnout', 'separation', 'launch']);
const SEPARATION_OK = new Set(['burnout', 'upperignition']);

/** Re-anchor mass components so their absolute stations survive dropping parts. */
function truncate(full: RocketVehicle, keep: ReadonlySet<string>): RocketComponent[] {
  const roll = aggregateVehicleMass(full);
  const start = new Map(roll.components.map((r) => [r.id, r.axialStart]));
  const kept = full.components.filter((c) => keep.has(c.id));
  let lastTubeStart = 0;
  return kept.map((c) => {
    if (c.type === 'bodytube') lastTubeStart = start.get(c.id) ?? lastTubeStart;
    if (c.type === 'masscomponent' || c.type === 'parachute') {
      return { ...c, axialOffset: (start.get(c.id) ?? 0) - lastTubeStart };
    }
    return c;
  });
}

/** Validate an ORK stage list's events and turn it into the vehicle's staging record. */
export function stagingFromOrk(stages: readonly OrkStage[], motors: readonly MotorSpec[]): VehicleStaging {
  const n = stages.length;
  if (n < 2) throw new Error('staging: the file has one stage; fly it as an ordinary flight');
  if (motors.length !== n) throw new Error(`staging: ${n} stages need ${n} motors (one per stage, top first)`);
  for (let k = 0; k < n; k++) {
    const st = stages[k];
    if (k < n - 1 && st.ignitionEvent && !IGNITION_OK.has(st.ignitionEvent)) {
      throw new Error(`staging: stage '${st.name}' ignites on '${st.ignitionEvent}', which is not modelled (supported: at the lower stage's burnout or separation)`);
    }
    if (k > 0 && st.separationEvent && !SEPARATION_OK.has(st.separationEvent)) {
      throw new Error(`staging: stage '${st.name}' separates on '${st.separationEvent}', which is not modelled (supported: at its burnout)`);
    }
  }
  return {
    stages: stages.map((st, k) => ({
      name: st.name,
      componentIds: [...st.componentIds],
      ...(k < n - 1 ? { motor: motors[k] } : {}),
      ignitionDelayS: k < n - 1 ? st.ignitionDelayS ?? 0 : 0,
      separationDelayS: k > 0 ? st.separationDelayS ?? 0 : 0,
    })),
  };
}

/** Flight stages for a vehicle with a staging record; `motor` flies the bottom stage. */
export function flightStagesOf(vehicle: RocketVehicle, motor: MotorSpec): StagedFlightStage[] {
  const staging = vehicle.staging;
  if (!staging || staging.stages.length < 2) throw new Error('staging: the vehicle has no stages');
  const n = staging.stages.length;
  const motors = staging.stages.map((st, k) => {
    if (k === n - 1) return motor;
    if (!st.motor) throw new Error(`staging: stage '${st.name}' has no motor`);
    return st.motor;
  });
  const { staging: _s, ...plain } = vehicle;
  return buildFlightStages(plain, staging.stages, motors);
}

/** ORK stages straight to flight stages (validation, then the shared builder). */
export function stagedFromOrk(
  vehicle: RocketVehicle,
  stages: readonly OrkStage[],
  motors: readonly MotorSpec[],
): StagedFlightStage[] {
  const staging = stagingFromOrk(stages, motors);
  return buildFlightStages(vehicle, staging.stages, motors);
}

/**
 * True when every stage is non-empty and its components form contiguous
 * fore-to-aft runs in vehicle component order (no middle sustainer part
 * isolated inside a lower stage creating a geometry gap).
 */
export function isStagingContiguous(
  components: readonly RocketComponent[],
  stages: VehicleStaging['stages'],
): boolean {
  if (stages.length < 2) return true;
  const stageById = new Map<string, number>();
  for (let k = 0; k < stages.length; k += 1) {
    if (stages[k].componentIds.length === 0) return false;
    for (const id of stages[k].componentIds) {
      if (stageById.has(id)) return false;
      stageById.set(id, k);
    }
  }
  let maxStage = -1;
  for (const comp of components) {
    const s = stageById.get(comp.id);
    if (s === undefined) continue;
    if (s < maxStage) return false;
    maxStage = s;
  }
  return true;
}

function buildFlightStages(
  vehicle: RocketVehicle,
  stages: VehicleStaging['stages'],
  motors: readonly MotorSpec[],
): StagedFlightStage[] {
  if (!isStagingContiguous(vehicle.components, stages)) {
    throw new Error('staging: stages must form contiguous fore-to-aft runs in vehicle component order');
  }
  const n = stages.length;
  const roll = aggregateVehicleMass(vehicle);
  const startOf = new Map(roll.components.map((r) => [r.id, r]));
  const out: StagedFlightStage[] = [];
  for (let j = 0; j < n; j++) {
    const bottom = n - 1 - j;
    const keep = new Set(stages.slice(0, bottom + 1).flatMap((s) => s.componentIds));
    let comps = truncate(vehicle, keep);
    // Prefer an explicit isMotorMount body tube in stage k (e.g. motor-case tube ahead of a short
    // slip-on fin-can sleeve), falling back to the aftmost body tube in the stage.
    const tubeOf = (k: number) => {
      const rev = [...stages[k].componentIds].reverse();
      const explicit = rev.find((id) => {
        const comp = vehicle.components.find((c) => c.id === id);
        return comp?.type === 'bodytube' && comp.isMotorMount;
      });
      return explicit ?? rev.find((id) => vehicle.components.find((c) => c.id === id)?.type === 'bodytube');
    };
    const activeTube = tubeOf(bottom);
    if (!activeTube) throw new Error(`staging: stage '${stages[bottom].name}' has no body tube to mount its motor`);
    comps = comps.map((c) => (c.type === 'bodytube' ? { ...c, isMotorMount: c.id === activeTube, assignedMotorId: c.id === activeTube ? motors[bottom].id : undefined } : c));
    // Unburned motors of the stages above, as dead mass seated at their mounts.
    const lastTubeId = [...comps].reverse().find((c) => c.type === 'bodytube')!.id;
    const lastTubeStart = startOf.get(lastTubeId)!.axialStart;
    for (let k = 0; k < bottom; k++) {
      const tube = tubeOf(k);
      if (!tube) continue;
      const rec = startOf.get(tube)!;
      const m = motors[k];
      const dead: MassComponent = {
        id: `staging-unburned-${k}`, name: `Unburned ${m.designation} (stage ${stages[k].name})`, type: 'masscomponent',
        mass: m.totalMass, length: m.length, axialOffset: rec.axialStart + rec.length - m.length - lastTubeStart, materialId: 'cardboard',
      };
      comps.push(dead);
    }
    const stageMeasured = vehicle.measuredMass?.flatMap((g) => {
      if (!g.componentIds || g.componentIds.length === 0) {
        return j === 0 ? [{ ...g, componentIds: [...keep] }] : [];
      }
      return g.componentIds.every((id) => keep.has(id)) ? [g] : [];
    });
    // Extract booster-stage parachutes and true booster-only max outer diameter
    // for post-separation booster propagation (and treat booster chutes as inert
    // mass on the combined stack so sustainer + booster chute roles never clash
    // before separation).
    let boosterRecovery: BoosterRecoverySpec | undefined;
    if (bottom > 0) {
      const boosterIds = new Set(stages[bottom].componentIds);
      const boosterComps = vehicle.components.filter((c) => boosterIds.has(c.id));
      const boosterChutes = resolveRecoveryChutes(boosterComps);
      let boosterMaxDiam = 0;
      for (const c of boosterComps) {
        if (c.type === 'bodytube' && c.outerDiameter > boosterMaxDiam) {
          boosterMaxDiam = c.outerDiameter;
        } else if (c.type === 'nosecone' && c.baseDiameter > boosterMaxDiam) {
          boosterMaxDiam = c.baseDiameter;
        } else if (c.type === 'transition') {
          boosterMaxDiam = Math.max(boosterMaxDiam, c.foreDiameter, c.aftDiameter);
        }
      }
      const hasBoosterChutes = boosterChutes.ok && Boolean(boosterChutes.drogue || boosterChutes.main);
      if (hasBoosterChutes || boosterMaxDiam > 0) {
        boosterRecovery = {
          ...(boosterChutes.ok && boosterChutes.drogue ? { drogue: { diameter: boosterChutes.drogue.diameter, cd: boosterChutes.drogue.cd } } : {}),
          ...(boosterChutes.ok && boosterChutes.main ? { mainChute: { diameter: boosterChutes.main.diameter, cd: boosterChutes.main.cd } } : {}),
          ...(boosterMaxDiam > 0 ? { refDiameterOverride: boosterMaxDiam } : {}),
        };
      }
      comps = comps.map((c) => {
        if (c.type === 'parachute' && boosterIds.has(c.id)) {
          const massComp: MassComponent = {
            id: c.id,
            name: c.name,
            type: 'masscomponent',
            mass: c.mass,
            length: c.packedLengthM ?? 0.05,
            axialOffset: c.axialOffset,
            materialId: c.materialId,
          };
          return massComp;
        }
        return c;
      });
    }
    const maxIgnitionTiltDeg = j === 0 ? undefined : stages[bottom].maxIgnitionTiltDeg;
    out.push({
      vehicle: {
        ...vehicle,
        id: `${vehicle.id}-flight-stage-${j + 1}`,
        components: comps,
        ...(stageMeasured && stageMeasured.length > 0 ? { measuredMass: stageMeasured } : { measuredMass: undefined }),
      },
      motor: motors[bottom],
      // The flight stage becomes active at the lower stage's separation; its
      // motor ignites after its own ignition delay (0 for the first stage).
      ignitionDelayS: j === 0 ? 0 : stages[bottom].ignitionDelayS,
      separationDelayS: bottom > 0 ? stages[bottom].separationDelayS : 0,
      ...(maxIgnitionTiltDeg === undefined ? {} : { maxIgnitionTiltDeg }),
      ...(boosterRecovery === undefined ? {} : { boosterRecovery }),
    });
  }
  return out;
}

/**
 * Native 2-stage authoring: convert a single-stage vehicle into a 2-stage
 * stack by keeping all existing components in Stage 2 (Sustainer) and appending
 * a fitted Booster stage (body tube + trapezoidal fin set) as Stage 1.
 * The vehicle's currently selected motor flies the Booster; `defaultUpperMotor`
 * is seeded onto the Sustainer so the 2-stage vehicle is immediately flyable.
 */
export function addBoosterStageToVehicle(
  vehicle: RocketVehicle,
  defaultUpperMotor: MotorSpec,
): { vehicle: RocketVehicle; selectId: string } {
  if (vehicle.staging && vehicle.staging.stages.length >= 2) {
    const boosterFirst = vehicle.staging.stages.at(-1)?.componentIds[0] ?? vehicle.components[0]?.id ?? '';
    return { vehicle, selectId: boosterFirst };
  }
  const existing = vehicle.components;
  const lastTube = [...existing].reverse().find((c): c is BodyTubeComponent => c.type === 'bodytube');
  const od = lastTube?.outerDiameter ?? 0.054;
  const wall = lastTube && lastTube.outerDiameter > lastTube.innerDiameter
    ? lastTube.outerDiameter - lastTube.innerDiameter
    : 0.003;
  const boosterLen = Math.max(0.14, Math.min(0.6, (lastTube?.length ?? 0.4) * 0.45));

  const boosterTubeId = nextComponentId(existing, 'bodytube');
  const boosterTube: BodyTubeComponent = {
    id: boosterTubeId,
    name: 'Booster Tube',
    type: 'bodytube',
    length: boosterLen,
    outerDiameter: od,
    innerDiameter: Math.max(0.005, od - wall),
    isMotorMount: true,
    materialId: lastTube?.materialId ?? 'cardboard',
    color: '#e2e8f0',
  };

  const withTube: RocketComponent[] = [
    ...existing.map((c) => (c.type === 'bodytube' ? { ...c, isMotorMount: false } : c)),
    boosterTube,
  ];
  const boosterFinId = nextComponentId(withTube, 'trapezoidfinset');
  const rootChord = Math.min(boosterLen * 0.65, Math.max(0.06, od * 2.2));
  const boosterFins: TrapezoidFinSetComponent = {
    id: boosterFinId,
    name: 'Booster Fins',
    type: 'trapezoidfinset',
    finCount: 4,
    rootChord,
    tipChord: rootChord * 0.45,
    span: Math.max(0.04, od * 1.4),
    sweepLength: rootChord * 0.4,
    thickness: Math.max(0.002, Math.min(0.005, od * 0.05)),
    crossSection: 'rounded',
    axialOffset: Math.max(0, boosterLen - rootChord),
    materialId: 'plywood',
    color: '#f59e0b',
  };

  const components: RocketComponent[] = [...withTube, boosterFins];
  const staging: VehicleStaging = {
    stages: [
      {
        name: 'Sustainer',
        componentIds: existing.map((c) => c.id),
        motor: defaultUpperMotor,
        ignitionDelayS: 0.5,
        separationDelayS: 0,
      },
      {
        name: 'Booster',
        componentIds: [boosterTubeId, boosterFinId],
        ignitionDelayS: 0,
        separationDelayS: 0.2,
      },
    ],
  };
  return {
    vehicle: { ...vehicle, components, staging },
    selectId: boosterTubeId,
  };
}

/**
 * Remove ONLY the lowest (bottom-most) booster stage:
 * - On a 2-stage rocket, restores a clean single-stage Sustainer vehicle.
 * - On a 3+ stage rocket, drops only the lowest booster stage (`stages.slice(0, -1)`),
 *   promoting the new lowest stage to Stage 1 while preserving all upper stages.
 */
export function removeBoosterStageFromVehicle(
  vehicle: RocketVehicle,
): { vehicle: RocketVehicle; selectId: string | null; promotedMotor?: MotorSpec } {
  const staging = vehicle.staging;
  if (!staging || staging.stages.length < 2) {
    return { vehicle, selectId: vehicle.components[0]?.id ?? null };
  }
  const remainingStages = staging.stages.slice(0, -1);
  // Capture the newly promoted lowest stage's configured motor BEFORE dropping
  // it from the StageDefinition so the caller binds it into workspace.motorId
  // instead of leaving the removed booster's motor active on the new bottom stage.
  const promotedMotor = remainingStages[remainingStages.length - 1]?.motor;
  const keepIds = new Set(remainingStages.flatMap((st) => st.componentIds));
  const kept = vehicle.components.filter((c) => keepIds.has(c.id));
  const lastTubeId = [...kept].reverse().find((c) => c.type === 'bodytube')?.id;
  const components = kept.map((c) =>
    c.type === 'bodytube' && lastTubeId ? { ...c, isMotorMount: c.id === lastTubeId } : c,
  );
  if (remainingStages.length < 2) {
    const { staging: _removed, ...rest } = vehicle;
    return {
      vehicle: { ...rest, components },
      selectId: lastTubeId ?? components[0]?.id ?? null,
      promotedMotor,
    };
  }
  const normalizedStages = remainingStages.map((st, idx) => {
    if (idx !== remainingStages.length - 1) return st;
    const { motor: _dropMotor, maxIgnitionTiltDeg: _dropTilt, ...restStage } = st;
    return { ...restStage, ignitionDelayS: 0 };
  });
  return {
    vehicle: { ...vehicle, components, staging: { ...staging, stages: normalizedStages } },
    selectId: lastTubeId ?? components[0]?.id ?? null,
    promotedMotor,
  };
}

/**
 * Reassign one component between stages in a multi-stage vehicle while
 * strictly preserving contiguous fore-to-aft stage runs and non-empty stages.
 * Sliding a mid-stage part into a lower/upper stage carries the contiguous
 * run to the boundary so no middle sustainer tube can ever be isolated inside
 * a lower stage; reassignments that would empty any stage are refused (no-op).
 */
export function assignComponentToStage(
  vehicle: RocketVehicle,
  componentId: string,
  targetStageIndex: number,
): RocketVehicle {
  const staging = vehicle.staging;
  if (!staging || targetStageIndex < 0 || targetStageIndex >= staging.stages.length) {
    return vehicle;
  }
  const pos = vehicle.components.findIndex((c) => c.id === componentId);
  if (pos < 0) return vehicle;
  const currentStageIndex = staging.stages.findIndex((st) => st.componentIds.includes(componentId));
  if (currentStageIndex === targetStageIndex) return vehicle;

  const stageById = new Map<string, number>();
  staging.stages.forEach((st, idx) => {
    for (const id of st.componentIds) stageById.set(id, idx);
  });

  if (currentStageIndex < 0) {
    stageById.set(componentId, targetStageIndex);
  } else if (targetStageIndex > currentStageIndex) {
    // Moving part aft: slide boundary forward so every part at/aft of `pos`
    // currently in stages `< targetStageIndex` moves cleanly with it.
    for (let i = pos; i < vehicle.components.length; i += 1) {
      const id = vehicle.components[i].id;
      const cur = stageById.get(id);
      if (cur !== undefined && cur < targetStageIndex) {
        stageById.set(id, targetStageIndex);
      }
    }
  } else {
    // Moving part fore: slide boundary aft so every part at/fore of `pos`
    // currently in stages `> targetStageIndex` moves cleanly with it.
    for (let i = 0; i <= pos; i += 1) {
      const id = vehicle.components[i].id;
      const cur = stageById.get(id);
      if (cur !== undefined && cur > targetStageIndex) {
        stageById.set(id, targetStageIndex);
      }
    }
  }

  const nextBuckets: string[][] = staging.stages.map(() => []);
  for (const comp of vehicle.components) {
    const s = stageById.get(comp.id);
    if (s !== undefined) nextBuckets[s].push(comp.id);
  }
  // Never leave any stage empty or non-contiguous.
  if (nextBuckets.some((b) => b.length === 0)) {
    return vehicle;
  }
  const stages = staging.stages.map((st, idx) => ({ ...st, componentIds: nextBuckets[idx] }));
  if (!isStagingContiguous(vehicle.components, stages)) {
    return vehicle;
  }
  return { ...vehicle, staging: { ...staging, stages } };
}

/**
 * Add a forward canard trapezoidal fin set on the first body tube, sized
 * conservatively (~45% of body diameter span) so it renders and simulates
 * cleanly with NACA 1307 downwash.
 */
export function addCanardFinSetToVehicle(
  vehicle: RocketVehicle,
): { vehicle: RocketVehicle; selectId: string } {
  const existing = vehicle.components;
  const firstTubeIdx = existing.findIndex((c): c is BodyTubeComponent => c.type === 'bodytube');
  const tube = firstTubeIdx >= 0 ? (existing[firstTubeIdx] as BodyTubeComponent) : undefined;
  const od = tube?.outerDiameter ?? 0.054;
  const id = nextComponentId(existing, 'trapezoidfinset');
  const rootChord = Math.max(0.03, Math.min(0.12, od * 1.1));
  const canard: TrapezoidFinSetComponent = {
    id,
    name: 'Forward Canards',
    type: 'trapezoidfinset',
    finCount: 4,
    rootChord,
    tipChord: rootChord * 0.45,
    span: Math.max(0.02, Math.min(0.08, od * 0.65)),
    sweepLength: rootChord * 0.35,
    thickness: Math.max(0.0015, Math.min(0.004, od * 0.04)),
    crossSection: 'rounded',
    axialOffset: Math.min(0.04, Math.max(0, (tube?.length ?? 0.2) * 0.1)),
    materialId: 'plywood',
    color: '#38bdf8',
  };
  // Insert right after the first body tube so the canard attaches to it in axial order.
  const insertAt = firstTubeIdx >= 0 ? firstTubeIdx + 1 : existing.length;
  const components = [
    ...existing.slice(0, insertAt),
    canard,
    ...existing.slice(insertAt),
  ];
  let next: RocketVehicle = { ...vehicle, components };
  if (next.staging && next.staging.stages.length >= 2) {
    next = assignComponentToStage(next, id, 0);
  }
  return { vehicle: next, selectId: id };
}

/** Keep `vehicle.staging` synchronized when a new part is appended via Add part. */
export function syncStagingOnAdd(vehicle: RocketVehicle, addedId: string): RocketVehicle {
  const staging = vehicle.staging;
  if (!staging || staging.stages.length < 2) return vehicle;
  // Appended parts sit at the tail (Booster stage).
  return assignComponentToStage(vehicle, addedId, staging.stages.length - 1);
}

/** Keep `vehicle.staging` synchronized when a part is removed. */
export function syncStagingOnRemove(vehicle: RocketVehicle, removedId: string): RocketVehicle {
  const staging = vehicle.staging;
  if (!staging || staging.stages.length < 2) return vehicle;
  const stages = staging.stages.map((st) => ({
    ...st,
    componentIds: st.componentIds.filter((id) => id !== removedId),
  }));
  // If a stage loses its last body tube, revert cleanly to single-stage.
  const valid = stages.every((st) =>
    st.componentIds.some((id) => vehicle.components.find((c) => c.id === id)?.type === 'bodytube'),
  );
  if (!valid) {
    const { staging: _dropped, ...rest } = vehicle;
    return rest;
  }
  return { ...vehicle, staging: { ...staging, stages } };
}
