/**
 * The live Mach sweep behind the Aero workbench: power-off and power-on drag,
 * CP and the engine's static margin at every Mach of the engine grid (0–6).
 * Recomputed from the current design (coalesced over slider bursts); the last
 * good sweep stays on screen, marked stale, while the next one computes.
 */
import { useEffect, useState } from 'react';
import { aeroCurvePairOf, aeroCurvesOf } from '../../tauri/bridge';
type AeroCurves = Awaited<ReturnType<typeof aeroCurvesOf>>;
import type { RocketVehicle } from '../../core/types';
import { AERO_MODEL_VERSION_METHOD_ONLY, type AeroModelSelection } from '../../application/aeroModel';
import { aeroModelDefect } from '../../application/aeroModel';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import type { AeroSweepPoint } from './aeroSweep';

/** Calibrated built-up drag sweep (matches Flight's K3 default and respects `transonicBoattailModel`). */
export const CALIBRATED_SWEEP_MODEL: AeroModelSelection = {
  modelId: 'aero-buildup',
  modelVersion: AERO_MODEL_VERSION_METHOD_ONLY,
  terms: { transonic: 'buildup' },
};

/**
 * Result of `fetchEffectiveAeroCurves`: tuple-compatible (`[off, on]`) AND
 * carries named `{ off, on, fallbackToLegacy }` fields so both destructuring
 * styles work and callers can surface an active fallback badge when the
 * built-up provider refuses a shape.
 */
export type EffectiveAeroCurvesResult = [AeroCurves, AeroCurves] & {
  off: AeroCurves;
  on: AeroCurves;
  fallbackToLegacy: boolean;
};

function curvesResult(off: AeroCurves, on: AeroCurves, fallbackToLegacy: boolean): EffectiveAeroCurvesResult {
  return Object.assign([off, on] as [AeroCurves, AeroCurves], { off, on, fallbackToLegacy });
}

/**
 * Fetch power-off and power-on drag curves matching the vehicle's active flight
 * drag model: when no explicit research `aeroModel` is selected and the vehicle
 * uses calibrated built-up drag (the K3 default), query the built-up provider so
 * `transonicBoattailModel` (RANS-calibrated vs Classic) updates Aero live, and
 * gracefully fall back to legacy curves on shapes the built-up provider refuses,
 * flagging `fallbackToLegacy: true` when that fallback occurs.
 */
export async function fetchEffectiveAeroCurves(
  vehicle: RocketVehicle,
  aeroModel: AeroModelSelection | undefined,
): Promise<EffectiveAeroCurvesResult> {
  if (aeroModel !== undefined) {
    const [off, on] = await aeroCurvePairOf(vehicle, aeroModel);
    return curvesResult(off, on, false);
  }
  const legacy = async (fallback: boolean): Promise<EffectiveAeroCurvesResult> => {
    const [off, on] = await Promise.all([aeroCurvesOf(vehicle, false), aeroCurvesOf(vehicle, true)]);
    return curvesResult(off, on, fallback);
  };
  if (vehicle.flightDragSource === 'legacy') return legacy(false);
  try {
    const [off, on] = await aeroCurvePairOf(vehicle, CALIBRATED_SWEEP_MODEL);
    return curvesResult(off, on, false);
  } catch {
    return legacy(true);
  }
}

/**
 * Compute the peak transonic drag coefficient from the sweep points, excluding
 * the low-Reynolds M ≈ 0.00 friction spike that can exceed the wave-drag peak
 * on slender high-L/D vehicles.
 */
export function transonicPeakOf(
  points: readonly AeroSweepPoint[],
  fallbackCd: number,
  fallbackMach: number,
): { cd: number; mach: number } {
  const finite = points.filter((p) => Number.isFinite(p.mach) && Number.isFinite(p.off));
  const band = finite.filter((p) => p.mach >= 0.7 && p.mach <= 1.6);
  const pool = band.length > 0 ? band : finite.filter((p) => p.mach >= 0.3);
  if (pool.length === 0) return { cd: fallbackCd, mach: fallbackMach };
  let best = pool[0];
  for (const p of pool) {
    if (p.off > best.off) best = p;
  }
  return { cd: best.off, mach: best.mach };
}

export interface AeroSweep {
  vehicle: RocketVehicle;
  points: AeroSweepPoint[];
  maxTransonicCd: number;
  machAtMaxCd: number;
  subsonicCd: number;
  supersonicCdMach2: number;
  breakdownUnavailable: boolean;
  /** True when the built-up calibrated sweep refused the shape and fell back to legacy curves. */
  fallbackToLegacy: boolean;
}

export function useAeroSweep(vehicle: RocketVehicle, aeroModel: AeroModelSelection | undefined, refused: boolean): {
  sweep: AeroSweep | null; stale: boolean; error: string | null;
} {
  const [sweep, setSweep] = useState<AeroSweep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const defect = aeroModel === undefined ? null : aeroModelDefect(aeroModel);
  useEffect(() => {
    let live = true;
    setError(null);
    if (refused) { setSweep(null); setError(CANDIDATE_REFUSAL.legacyAero); return () => { live = false; }; }
    if (defect !== null) { setSweep(null); setError(defect); return () => { live = false; }; }
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const { off, on, fallbackToLegacy } = await fetchEffectiveAeroCurves(vehicle, aeroModel);
          const points: AeroSweepPoint[] = off.dragCurves.map((p, i) => ({
            mach: p.mach, off: p.totalCd, on: on.dragCurves[i]?.totalCd ?? NaN, cp: p.cp, margin: p.staticMarginCalibers,
          }));
          const peak = transonicPeakOf(points, off.maxTransonicCd, off.machAtMaxCd);
          if (live) setSweep({
            vehicle, points,
            maxTransonicCd: peak.cd, machAtMaxCd: peak.mach, subsonicCd: off.subsonicCd, supersonicCdMach2: off.supersonicCdMach2,
            breakdownUnavailable: off.breakdownUnavailable === true || on.breakdownUnavailable === true,
            fallbackToLegacy,
          });
        } catch (err) {
          if (live) setError(err instanceof Error ? err.message : String(err));
        }
      })();
    }, 140);
    return () => { live = false; clearTimeout(timer); };
  }, [vehicle, aeroModel, refused, defect]);
  return { sweep, stale: sweep !== null && sweep.vehicle !== vehicle, error };
}
