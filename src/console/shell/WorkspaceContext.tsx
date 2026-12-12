import { describeEngineIdentity } from '../../engine/identity';
import { useAnalysisFreshness } from '../hooks';
import { C } from '../kit/theme';
import { runName, useWS, type StageId } from '../store';
import { openHelpCenter, useOnboardingStore } from './onboardingState';

const tips: Record<StageId, [string, string]> = {
  design: ['Select a part to edit it. Undo brings back the previous design.', 'undo-and-safe-edits'],
  aero: ['Select a point on the chart to explore how drag changes with speed.', 'aero-coefficients'],
  flight: ['Move along the timeline to inspect the simulated flight.', 'result-freshness'],
  verify: ['Review each failed or unknown check before sharing results.', 'check-statuses'],
  build: ['Save a project file to keep a copy outside this browser.', 'saving-and-storage'],
};

export function WorkspaceContext() {
  const mode = useOnboardingStore(s => s.interfaceMode);
  const tour = useWS(s => s.onboarding);
  if (mode === 'advanced' || tour !== null) return null;
  return <ContextContent research={mode === 'research'} />;
}

function ContextContent({ research }: { research: boolean }) {
  const { committed, running, stage, runError } = useWS();
  const freshness = useAnalysisFreshness();
  const label = running ? 'Simulation in progress' : runError ? 'Run failed'
    : freshness === 'current' ? 'Current' : freshness === 'stale' ? 'Outdated' : 'No saved result';
  if (research) {
    const run = committed?.run;
    return (
      <details className="shrink-0 border-b px-3 py-1.5 text-xs" style={{ borderColor: C.line, color: C.muted }}>
        <summary className="cursor-pointer" style={{ color: C.accent }}>
          Run provenance · {label}{run ? ` · ${runName(run)}` : ''}
        </summary>
        <div className="mt-2 max-h-32 overflow-auto space-y-1 pb-1">
          {committed ? <>
            <p>Last completed simulation · {committed.design.vehicle.name} · {committed.candidate ? 'Experimental candidate' : 'Standard model'}</p>
            <p className="break-all font-mono select-text">{describeEngineIdentity(committed.engineIdentity)}</p>
            {run && <p>Recorded {new Date(run.at).toLocaleString()} · Run validity {run.summary.validity}</p>}
          </> : <p>Complete a simulation to record its engine and inputs.</p>}
          <button type="button" className="underline" onClick={() => openHelpCenter({ topicId: 'run-provenance' })}>How to compare runs</button>
        </div>
      </details>
    );
  }
  const [tip, topic] = runError ? ['Review the run error in Flight, then try again.', 'result-freshness']
    : running ? ['Wait for the new result before comparing runs.', 'result-freshness']
    : freshness === 'stale' ? ['Your inputs changed. Run the simulation again to update results.', 'result-freshness']
    : !committed && (stage === 'verify' || stage === 'flight') ? ['Choose Run simulation to see flight results.', 'result-freshness'] : tips[stage];
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs" style={{ borderColor: C.line, color: C.muted }}>
      <span>{tip}</span>
      <button type="button" className="shrink-0 underline" style={{ color: C.accent }} onClick={() => openHelpCenter({ topicId: topic })}>Learn more</button>
    </div>
  );
}
