import { useMemo } from 'react';
import { useAnalysisStore } from '../../state/analysis';
import { useProjectStore } from '../../state/project';
import { captureCurrentLiveRun } from '../../state/revisionStore';
import { useLiftoffStability, useStability } from '../hooks';

export function useRevisionRun() {
  const project = useProjectStore(s => s.project);
  const mission = useProjectStore((s) => s.mission);
  const shearPa = useProjectStore((s) => s.shearPa);
  const motors = useProjectStore((s) => s.motors);
  const flightRecord = useAnalysisStore((s) => s.records.flight);
  const completedFlight = useAnalysisStore((s) => s.completed.flight);
  const analysisHistoryLength = useAnalysisStore((s) => s.history.length);
  const liftoffStability = useLiftoffStability();
  const stabilityBreakdown = useStability();
  return useMemo(
    () => captureCurrentLiveRun({ liftoffStability, stabilityBreakdown }),
    [project, mission, shearPa, motors, analysisHistoryLength, flightRecord, completedFlight, liftoffStability, stabilityBreakdown],
  );
}
