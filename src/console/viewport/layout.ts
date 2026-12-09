/**
 * Three.js-free axial layout helpers and hooks shared by the 2D drawing, the
 * parts tree, the Airframe mass budget, and the lazy-loaded 3D viewport scene.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { NoseconeComponent, RocketVehicle } from '../../core/types';
import type { VehicleMassRollup } from '../../core/mass';
import type { AeroModelSelection } from '../../application/aeroModel';
import type { StabilityBreakdown } from '../data/contract';
import { useStabilityOf } from '../hooks';

export interface LayoutPart { start: number; end: number; cg: number; mass: number }
export interface Layout { length: number; parts: Record<string, LayoutPart>; radiusAt: (x: number) => number; refR: number }
export interface Look { selected?: string | null; hovered?: string | null; ghost?: boolean; xray?: boolean; changedParts?: Set<string>; opacity?: number }

/** Axial layout from the native stability contributions. */
export function layoutFrom(stability: StabilityBreakdown): Layout {
  return layoutFromParts(stability.parts, stability.refDiameter);
}

/**
 * The same layout from the native geometry+mass rollup (`aggregate_mass`),
 * which no aero model owns. Used only when the selected model publishes no
 * labelled breakdown, so the drawn shape survives a model swap while the
 * CG/CP markers stay the selected model's own totals.
 */
export function layoutFromGeometry(rollup: VehicleMassRollup): Layout {
  return layoutFromParts(
    rollup.components.map((c) => ({ id: c.id, axialStart: c.axialStart, axialEnd: c.axialEnd, cg: c.globalCG, mass: c.mass })),
    rollup.referenceDiameter,
  );
}

function layoutFromParts(
  parts: ReadonlyArray<{ id: string; axialStart: number; axialEnd: number; cg: number; mass: number }>,
  refDiameter: number,
): Layout {
  const byId: Record<string, LayoutPart> = {};
  for (const p of parts) byId[p.id] = { start: p.axialStart, end: p.axialEnd, cg: p.cg, mass: p.mass };
  const length = parts.reduce((max, p) => Math.max(max, p.axialEnd), 0);
  const refR = refDiameter / 2;
  return { length: length > 0 ? length : 1, parts: byId, radiusAt: () => refR, refR };
}

/**
 * A layout paired with the vehicle and native breakdown that produced it.
 * While the next vehicle's stability is in flight, the last ready snapshot is
 * returned, so the 3D view keeps drawing the last laid-out shape instead of
 * rendering nothing on every slider step.
 */
export interface LayoutSnapshot {
  layout: Layout;
  vehicle: RocketVehicle;
  breakdown: StabilityBreakdown;
}

export function useLayoutSnapshot(vehicle: RocketVehicle, aeroModel?: AeroModelSelection): LayoutSnapshot | null {
  const { breakdown, geometry } = useStabilityOf(vehicle, aeroModel);
  const current = useMemo<LayoutSnapshot | null>(() => {
    if (breakdown === null) return null;
    const layout = breakdown.parts.length > 0
      ? layoutFrom(breakdown)
      : geometry === null ? null : layoutFromGeometry(geometry);
    return layout === null ? null : { layout, vehicle, breakdown };
  }, [breakdown, geometry, vehicle]);
  const lastReady = useRef<LayoutSnapshot | null>(null);
  useEffect(() => {
    if (current !== null) lastReady.current = current;
  }, [current]);
  return current ?? lastReady.current;
}

/** Layout for a vehicle, from the cached native stability result (last ready layout while the next loads). */
export function useLayout(vehicle: RocketVehicle, aeroModel?: AeroModelSelection): Layout | null {
  return useLayoutSnapshot(vehicle, aeroModel)?.layout ?? null;
}

export function noseR(c: NoseconeComponent, x: number): number {
  const R = c.baseDiameter / 2, Ln = c.length, u = Math.min(Math.max(x / Ln, 0), 1);
  switch (c.shape) {
    case 'conical': return R * u;
    case 'elliptical': return R * Math.sqrt(Math.max(0, 1 - (1 - u) ** 2));
    case 'parabolic': return R * (2 * u - u * u);
    case 'vonkarman': { const th = Math.acos(1 - 2 * u); return (R / Math.sqrt(Math.PI)) * Math.sqrt(th - Math.sin(2 * th) / 2); }
    default: { const rho = (R * R + Ln * Ln) / (2 * R); return Math.sqrt(Math.max(0, rho * rho - (Ln - x) ** 2)) + R - rho; }
  }
}
