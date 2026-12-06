/**
 * Mass of an internal part for file export only (RockSim MassObject, OpenRocket
 * override). The flight, stability and mass rollup use the engine's
 * `internal_part_mass`; this mirrors it so an exported file carries the same
 * number. Never used for a prediction.
 */
import type { InternalComponent } from './types';
import { STANDARD_MATERIALS } from './types';

export function internalPartMassKg(c: InternalComponent): number {
  if (c.massOverride !== undefined) return c.massOverride;
  if (c.part === 'shockcord' || c.part === 'streamer') return c.mass ?? 0;
  const od = c.outerDiameter ?? 0;
  const id = c.part === 'bulkhead' ? (c.innerDiameter ?? 0) : (c.innerDiameter ?? 0);
  const rho = STANDARD_MATERIALS[c.materialId]?.density ?? 0;
  return rho * Math.PI / 4 * Math.max(0, od * od - id * id) * c.length;
}
