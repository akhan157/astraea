/**
 * The live Mach sweep behind the Aero workbench: power-off and power-on drag,
 * CP and the engine's static margin at every Mach of the engine grid (0–6).
 * Recomputed from the current design (coalesced over slider bursts); the last
 * good sweep stays on screen, marked stale, while the next one computes.
 */
import { useEffect, useState } from 'react';
import { aeroCurvesOf } from '../../tauri/bridge';
import type { RocketVehicle } from '../../core/types';
import type { AeroModelSelection } from '../../application/aeroModel';
import { aeroModelDefect } from '../../application/aeroModel';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import type { AeroSweepPoint } from './aeroSweep';

export interface AeroSweep {
  vehicle: RocketVehicle;
  points: AeroSweepPoint[];
  maxTransonicCd: number;
  machAtMaxCd: number;
  subsonicCd: number;
  supersonicCdMach2: number;
  breakdownUnavailable: boolean;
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
          const [off, on] = await Promise.all([aeroCurvesOf(vehicle, false, aeroModel), aeroCurvesOf(vehicle, true, aeroModel)]);
          const points: AeroSweepPoint[] = off.dragCurves.map((p, i) => ({
            mach: p.mach, off: p.totalCd, on: on.dragCurves[i]?.totalCd ?? NaN, cp: p.cp, margin: p.staticMarginCalibers,
          }));
          if (live) setSweep({
            vehicle, points,
            maxTransonicCd: off.maxTransonicCd, machAtMaxCd: off.machAtMaxCd, subsonicCd: off.subsonicCd, supersonicCdMach2: off.supersonicCdMach2,
            breakdownUnavailable: off.breakdownUnavailable === true || on.breakdownUnavailable === true,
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
