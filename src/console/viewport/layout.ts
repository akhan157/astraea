/**
 * Three.js-free axial layout helpers and hooks shared by the 2D drawing, the
 * parts tree, the Airframe mass budget, and the lazy-loaded 3D viewport scene.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { NoseconeComponent, RocketVehicle, TransitionComponent } from '../../core/types';
import { evaluateNoseconeRadius } from '../../core/noseGeometry';
import type { VehicleMassRollup } from '../../core/mass';
import type { AeroModelSelection } from '../../application/aeroModel';
import type { StabilityBreakdown } from '../data/contract';
import { useStabilityOf } from '../hooks';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { useProjectStore } from '../../state/project';

export interface LayoutPart { start: number; end: number; cg: number; mass: number }
export interface Layout { length: number; parts: Record<string, LayoutPart>; radiusAt: (x: number) => number; refR: number }
export interface Look { selected?: string | null; hovered?: string | null; ghost?: boolean; xray?: boolean; changedParts?: Set<string>; opacity?: number }

/** Axial layout from the native stability contributions. */
export function layoutFrom(stability: StabilityBreakdown, vehicle?: RocketVehicle): Layout {
  return layoutFromParts(stability.parts, stability.refDiameter, vehicle);
}

/**
 * The same layout from the native geometry+mass rollup (`aggregate_mass`),
 * which no aero model owns. Used only when the selected model publishes no
 * labelled breakdown, so the drawn shape survives a model swap while the
 * CG/CP markers stay the selected model's own totals.
 */
export function layoutFromGeometry(rollup: VehicleMassRollup, vehicle?: RocketVehicle): Layout {
  return layoutFromParts(
    rollup.components.map((c) => ({ id: c.id, axialStart: c.axialStart, axialEnd: c.axialEnd, cg: c.globalCG, mass: c.mass })),
    rollup.referenceDiameter,
    vehicle,
  );
}

interface HullSpan {
  start: number;
  end: number;
  radiusAt: (x: number) => number;
}

function buildHullSpans(byId: Record<string, LayoutPart>, vehicle?: RocketVehicle): HullSpan[] {
  if (!vehicle) return [];
  const spans: HullSpan[] = [];
  for (const c of vehicle.components) {
    const p = byId[c.id];
    if (!p) continue;
    if (c.type === 'bodytube') {
      const r = c.outerDiameter / 2;
      spans.push({ start: p.start, end: p.end, radiusAt: () => r });
    } else if (c.type === 'nosecone') {
      spans.push({ start: p.start, end: p.end, radiusAt: (x) => noseR(c, x - p.start) });
    } else if (c.type === 'transition') {
      spans.push({ start: p.start, end: p.end, radiusAt: (x) => transitionR(c, x - p.start) });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return spans;
}

function layoutFromParts(
  parts: ReadonlyArray<{ id: string; axialStart: number; axialEnd: number; cg: number; mass: number }>,
  refDiameter: number,
  vehicle?: RocketVehicle,
): Layout {
  const byId: Record<string, LayoutPart> = {};
  for (const p of parts) byId[p.id] = { start: p.axialStart, end: p.axialEnd, cg: p.cg, mass: p.mass };
  const length = parts.reduce((max, p) => Math.max(max, p.axialEnd), 0);
  const refR = refDiameter / 2;
  const spans = buildHullSpans(byId, vehicle);
  const radiusAt = (x: number): number => {
    if (spans.length === 0) return refR;
    const eps = 1e-6;
    for (const span of spans) {
      if (x >= span.start - eps && x <= span.end + eps) {
        const r = span.radiusAt(Math.min(span.end, Math.max(span.start, x)));
        if (Number.isFinite(r) && r > 0) return r;
      }
    }
    // Nearest hull span fallback if x falls slightly outside all spans.
    let best: HullSpan | null = null;
    let bestDist = Infinity;
    for (const span of spans) {
      const dist = x < span.start ? span.start - x : x > span.end ? x - span.end : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = span;
      }
    }
    if (best) {
      const r = best.radiusAt(Math.min(best.end, Math.max(best.start, x)));
      if (Number.isFinite(r) && r > 0) return r;
    }
    return refR;
  };
  return { length: length > 0 ? length : 1, parts: byId, radiusAt, refR };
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

/**
 * The last drawn shape stands in while the next one loads, so the view does not blink. After that it may only
 * stand in for the same rocket. The experimental model works out no layout, so there it must be the same design.
 */
export function keptSnapshot(last: LayoutSnapshot | null, vehicle: RocketVehicle, state: { loading: boolean; candidateSelected: boolean }): LayoutSnapshot | null {
  if (last === null || last.vehicle === vehicle) return last;
  if (state.candidateSelected) return null;
  return state.loading || last.vehicle.id === vehicle.id ? last : null;
}

export function useLayoutSnapshot(vehicle: RocketVehicle, aeroModel?: AeroModelSelection): LayoutSnapshot | null {
  const { breakdown, geometry, loading } = useStabilityOf(vehicle, aeroModel);
  const candidateSelected = useProjectStore((s) => isCandidateFlightModel(resolveFlightModel(s.project.flightModel)));
  const current = useMemo<LayoutSnapshot | null>(() => {
    if (breakdown === null) return null;
    const layout = breakdown.parts.length > 0
      ? layoutFrom(breakdown, vehicle)
      : geometry === null ? null : layoutFromGeometry(geometry, vehicle);
    return layout === null ? null : { layout, vehicle, breakdown };
  }, [breakdown, geometry, vehicle]);
  const lastReady = useRef<LayoutSnapshot | null>(null);
  useEffect(() => {
    if (current !== null) lastReady.current = current;
  }, [current]);
  return current ?? keptSnapshot(lastReady.current, vehicle, { loading, candidateSelected });
}

/** Layout for a vehicle, from the cached native stability result (last ready layout while the next loads). */
export function useLayout(vehicle: RocketVehicle, aeroModel?: AeroModelSelection): Layout | null {
  return useLayoutSnapshot(vehicle, aeroModel)?.layout ?? null;
}

export function noseR(c: NoseconeComponent, x: number): number {
  return evaluateNoseconeRadius(c.shape, c.length, c.baseDiameter / 2, x, {
    shapeParameter: c.shapeParameter,
    ogiveRadiusRatio: c.ogiveRadiusRatio,
  });
}

/**
 * Radius along a transition (boattail or expanding shoulder) at local axial
 * station `x` in `[0, c.length]`. Conical transitions interpolate linearly;
 * curved profiles (`ogive`, `parabolic`, `haack`, `elliptical`) meet the
 * larger end with a smooth horizontal tangent and terminate exactly at both
 * authored end radii.
 */
export function transitionR(c: TransitionComponent, x: number): number {
  const rFore = Math.max(0, c.foreDiameter / 2);
  const rAft = Math.max(0, c.aftDiameter / 2);
  const len = c.length;
  if (!(len > 0)) return rFore;
  const t = Math.min(1, Math.max(0, x / len));
  const shape = c.shape ?? 'conical';
  const rMax = Math.max(rFore, rAft);
  const rMin = Math.min(rFore, rAft);
  const dr = rMax - rMin;
  if (shape === 'conical' || dr < 1e-12) {
    return rFore + (rAft - rFore) * t;
  }
  // s = 0 at the narrower end, s = 1 at the wider end (horizontal tangent).
  const s = rFore >= rAft ? 1 - t : t;
  let frac = s;
  switch (shape) {
    case 'ogive': {
      const rho = (dr * dr + len * len) / (2 * dr);
      const dx = len * (1 - s);
      frac = (Math.sqrt(Math.max(0, rho * rho - dx * dx)) + dr - rho) / dr;
      break;
    }
    case 'parabolic':
      frac = 2 * s - s * s;
      break;
    case 'haack': {
      const theta = Math.acos(Math.max(-1, Math.min(1, 1 - 2 * s)));
      const val = Math.max(0, theta - Math.sin(2 * theta) / 2);
      frac = Math.sqrt(val / Math.PI);
      break;
    }
    case 'elliptical': {
      const inv = 1 - s;
      frac = Math.sqrt(Math.max(0, 1 - inv * inv));
      break;
    }
    default:
      frac = s;
      break;
  }
  return rMin + dr * Math.min(1, Math.max(0, frac));
}
