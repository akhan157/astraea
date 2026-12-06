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
import type { MassComponent, RocketComponent, RocketVehicle, VehicleStaging } from '../core/types';
import type { MotorSpec } from '../propulsion/motorDatabase';
import type { OrkStage } from '../formats/orkParser';
import type { StagedFlightStage } from '../tauri/bridge';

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

function buildFlightStages(
  vehicle: RocketVehicle,
  stages: VehicleStaging['stages'],
  motors: readonly MotorSpec[],
): StagedFlightStage[] {
  const n = stages.length;
  const roll = aggregateVehicleMass(vehicle);
  const startOf = new Map(roll.components.map((r) => [r.id, r]));
  const out: StagedFlightStage[] = [];
  for (let j = 0; j < n; j++) {
    const bottom = n - 1 - j;
    const keep = new Set(stages.slice(0, bottom + 1).flatMap((s) => s.componentIds));
    let comps = truncate(vehicle, keep);
    // The active motor sits in the bottom kept stage's last body tube.
    const tubeOf = (k: number) => [...stages[k].componentIds].reverse().find((id) => vehicle.components.find((c) => c.id === id)?.type === 'bodytube');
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
    });
  }
  return out;
}
