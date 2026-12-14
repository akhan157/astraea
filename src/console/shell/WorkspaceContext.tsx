import { useMemo } from 'react';
import { useSessionStore } from '../../state/session';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { useProjectStore } from '../../state/project';
import { describeEngineIdentity } from '../../engine/identity';
import { useAnalysisFreshness } from '../hooks';
import { C } from '../kit/theme';
import { airframeDraftPending, currentCandidateReadiness, runName, runPreflight, useWS, type WSView } from '../store';
import { openHelpCenter, useOnboardingStore } from './onboardingState';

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
  actionable: boolean;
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
    label: 'Running',
    tip: committed ? 'Showing previous run until this finishes.' : 'Results will appear in Flight.',
    destination: 'flight',
    actionable: true,
  };
  if (!native) return {
    label: 'Engine unavailable',
    tip: 'Save a project file in Build, then reopen in a browser with WebAssembly and Web Workers.',
    destination: 'build',
    actionable: true,
  };
  if (blocked) return {
    label: 'Inputs incomplete',
    tip: 'Fix the flagged inputs in Flight before running.',
    destination: 'flight',
    actionable: true,
  };
  if (runError) return {
    label: 'Run failed',
    tip: `${committed ? 'Previous result unchanged. ' : ''}Review the error in Flight and choose ${command} to retry.`,
    destination: 'flight',
    actionable: true,
  };
  if (airframeDraftPending()) return {
    label: 'Edits pending',
    tip: `Review staged edits in Design; ${command} applies them first.`,
    destination: 'airframe',
    actionable: true,
  };
  if (freshness === 'stale') return {
    label: 'Outdated',
    tip: `Inputs changed since the last run. Choose ${command} to update.`,
    destination: 'flight',
    actionable: false,
  };
  if (freshness !== 'current' || !(candidate ? committed?.candidate : committed?.run)) {
    return {
      label: 'No saved result',
      tip: `Choose ${command} to compute results in Flight.`,
      destination: 'flight',
      actionable: false,
    };
  }
  if (candidate) return {
    label: 'Current',
    tip: 'Experimental candidate result (unqualified).',
    destination: 'flight',
    actionable: true,
  };
  return {
    label: 'Current',
    tip: 'Results match current inputs.',
    destination: stage === 'flight' ? 'verify' : stage === 'design' || stage === 'aero' ? 'flight' : undefined,
    actionable: false,
  };
}

function ContextContent({ research }: { research: boolean }) {
  const workspace = useWS();
  const { committed, stage, set } = workspace;
  const { label, tip, topic = 'result-freshness', destination, actionable } = useRunGuidance(workspace);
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
  const showPartReturn = stage !== 'design' && !workspace.leftOpen;
  if (!actionable && !showPartReturn) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs" style={{ borderColor: C.line, color: C.muted }}>
      {actionable
        ? <div className="min-w-0"><strong role="status">{label}</strong> · {guidance}</div>
        : <div className="min-w-0" />}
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
        {actionable && (
          <button type="button" className="shrink-0 underline" style={{ color: C.accent }} onClick={() => openHelpCenter({ topicId: topic })}>Learn more</button>
        )}
      </div>
    </div>
  );
}
