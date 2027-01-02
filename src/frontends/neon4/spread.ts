/** The Monte Carlo landings as a layer for the flight view, with a plain line saying what they are. */
import { useMemo } from 'react';
import { padContainment } from '../../application/dispersionStats';
import { stableStringify } from '../../application/caseResolver';
import { useUnits } from '../../console/hooks';
import { show } from '../../console/kit/units';
import { currentRunKey, useWS } from '../../console/store';
import { useAnalysisStore } from '../../state/analysis';
import { useProjectStore } from '../../state/project';
import type { LandingSpread } from '../studio/FlightView';

export function useLandingSpread(): { spread: LandingSpread | null; text: string } {
  const job = useWS((s) => s.mc);
  const units = useUnits();
  const config = useProjectStore((s) => s.project.workspace.ensemble);
  const record = useAnalysisStore((s) => s.records.ensemble);
  const d = job?.partial;
  // The same landings and the same freshness test as the Monte Carlo panel.
  const spread = useMemo<LandingSpread | null>(() => {
    const points = d?.eligibleEndpoints?.map((e) => e.point) ?? d?.landings ?? [];
    return d && points.length > 0 ? { points, mean: d.mean, r90: (d.statisticsAvailable ?? d.ok > 0) ? d.r90 : null } : null;
  }, [d]);
  if (!spread) return { spread, text: 'Run Monte Carlo to see where it could land' };
  const old = record?.status === 'completed' && record.inputKey !== `${currentRunKey() ?? 'invalid'}|ensemble:${stableStringify(config)}`;
  const pad = padContainment(spread.points, undefined);
  const far = pad && show(pad.p90, 'dist', units);
  const r = spread.r90 === null ? null : show(spread.r90, 'dist', units);
  return { spread, text: `${old ? 'Outdated: ' : ''}${spread.points.length} simulated landings${r ? `, 90% inside the ${r.text} ${r.unit} circle` : ''}${far ? ` and within ${far.text} ${far.unit} of the pad` : ''}` };
}
