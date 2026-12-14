import { useMemo } from 'react';
import { useSessionStore } from '../../state/session';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { useProjectStore } from '../../state/project';
import { describeEngineIdentity } from '../../engine/identity';
import { useAnalysisFreshness } from '../hooks';
import { C } from '../kit/theme';
import { airframeDraftPending, currentCandidateReadiness, runName, runPreflight, useWS, type StageId, type WSView } from '../store';
import { openHelpCenter, useOnboardingStore } from './onboardingState';

const tips: Record<StageId, [string, string]> = {
  design: ['Select a part to edit it. Undo brings back the previous design.', 'undo-and-safe-edits'],
  aero: ['The chart shows how drag changes with speed. Hover over the curve to read individual values.', 'aero-coefficients'],
  flight: ['Compare results here or open Timeline to explore the flight.', 'result-freshness'],
  verify: ['Review each failed or unknown check before sharing results.', 'check-statuses'],
  build: ['Save a project file to keep a copy outside this browser.', 'saving-and-storage'],
};

export function WorkspaceContext() {
  const mode = useOnboardingStore(s => s.interfaceMode);
  const tour = useWS(s => s.onboarding);
  if (mode === 'advanced' || tour !== null) return null;
  return <ContextContent research={mode === 'research'} />;
}

interface Guidance {
  label: string;
  tip: string;
  topic?: string;
  destination?: 'flight' | 'verify' | 'airframe' | 'build';
}

const actionLabels = {
  flight: 'Open Flight',
  verify: 'Open Verify',
  airframe: 'Review edits',
  build: 'Open Build',
};

function useRunGuidance(s: WSView): Guidance {
  const { committed, running, stage, runError, native, design } = s;
  const freshness = useAnalysisFreshness();
  const draft = useProjectStore(s => s.drafts.airframe);
  const project = useProjectStore(s => s.project);
  const motors = useProjectStore(s => s.motors);
  const mission = useProjectStore(s => s.mission);
  const shear = useProjectStore(s => s.shearPa);
  const profile = useSessionStore(s => s.environmentProfile);
  const candidate = isCandidateFlightModel(resolveFlightModel(design.flightModel));
  const command = candidate ? 'Run candidate' : 'Run simulation';
  // Readiness helpers read the stores directly. Keep hover and scrub updates
  // out of the dependencies while tracking both committed and staged inputs.
  const blocked = useMemo(() => {
    if (running || !native) return false;
    return candidate ? currentCandidateReadiness()?.issues.length !== 0 : !runPreflight().runnable;
  }, [running, native, candidate, project, motors, mission, shear, draft, profile]);
  if (running) return {
    label: 'Simulation in progress',
    tip: committed ? 'Any results shown are from the previous run. Wait for the new result before comparing.' : 'Wait for the result to appear in Flight.',
    destination: 'flight',
  };
  if (!native) return {
    label: 'Engine unavailable',
    tip: 'Save a project file in Build, then reopen it in a browser with WebAssembly and Web Workers.',
    destination: 'build',
  };
  if (blocked) return {
    label: 'Inputs incomplete',
    tip: 'Review the flagged inputs in Flight before starting a run.',
    destination: 'flight',
  };
  if (runError) return {
    label: 'Run failed',
    tip: `${committed ? 'The previous result is unchanged. ' : ''}Review the error in Flight, then choose ${command} to retry.`,
    destination: 'flight',
  };
  if (airframeDraftPending()) return {
    label: 'Edits pending',
    tip: `Review staged edits in Design. ${command} applies them before calculating a new result.`,
    destination: 'airframe',
  };
  if (freshness === 'stale') return {
    label: 'Outdated',
    tip: `The saved result uses earlier inputs. Choose ${command} before comparing results.`,
    destination: 'flight',
  };
  if (freshness !== 'current' || !(candidate ? committed?.candidate : committed?.run)) {
    if (stage === 'flight' || stage === 'verify' || candidate) return {
      label: 'No saved result',
      tip: `Choose ${command} to see results for the selected model in Flight.`,
      destination: 'flight',
    };
    return { label: 'No saved result', tip: tips[stage][0], topic: tips[stage][1] };
  }
  if (candidate) return { label: 'Current', tip: 'Review the experimental result in Flight. It remains unqualified.', destination: 'flight' };
  return { label: 'Current', tip: tips[stage][0], topic: tips[stage][1], destination: stage === 'flight' ? 'verify' : stage === 'design' || stage === 'aero' ? 'flight' : undefined };
}

function ContextContent({ research }: { research: boolean }) {
  const workspace = useWS();
  const { committed, stage, set } = workspace;
  const { label, tip, topic = 'result-freshness', destination } = useRunGuidance(workspace);
  const guidance = <span>{tip}{' '}
    {destination && destination !== stage && <button type="button" className="underline" style={{ color: C.accent }}
      onClick={() => set(destination === 'airframe' ? { stage: destination, rightOpen: true } : { stage: destination })}>
      {actionLabels[destination]}
    </button>}
  </span>;
  if (research) {
    const run = committed?.run;
    return (
      <details className="shrink-0 border-b px-3 py-1.5 text-xs" style={{ borderColor: C.line, color: C.muted }}>
        <summary className="cursor-pointer" style={{ color: C.accent }}>
          Run provenance · {label}{run ? ` · ${runName(run)}` : ''}
        </summary>
        <div className="mt-2 max-h-32 overflow-auto space-y-1 pb-1">
          <div>{guidance}</div>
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
  const selectedPart = workspace.selectedId
    ? workspace.design.vehicle.components.find((c) => c.id === workspace.selectedId)
    : undefined;
  const showPartReturn = !research && stage !== 'design' && !workspace.leftOpen;
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs" style={{ borderColor: C.line, color: C.muted }}>
      <div className="min-w-0"><strong role="status">{label}</strong> · {guidance}</div>
      <div className="flex shrink-0 items-center gap-3">
        {showPartReturn && (
          <span className="inline-flex items-center gap-2">
            <button
              type="button"
              data-return-to-design=""
              className="underline hover:opacity-80"
              style={{ color: C.fg }}
              onClick={() => set({ stage: 'design', ...(selectedPart ? { selectedId: selectedPart.id, rightOpen: true } : {}) })}
            >
              {selectedPart ? `Edit ${selectedPart.name}` : 'Edit in Design'}
            </button>
            <button
              type="button"
              className="underline hover:opacity-80"
              style={{ color: C.dim }}
              onClick={() => set({ leftOpen: true })}
            >
              Parts
            </button>
          </span>
        )}
        <button type="button" className="shrink-0 underline" style={{ color: C.accent }} onClick={() => openHelpCenter({ topicId: topic })}>Learn more</button>
      </div>
    </div>
  );
}
