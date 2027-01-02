/**
 * Every tool in Astraea, once. The alternative front ends are built from this
 * list, so none can quietly drop one. `stage` and `tab` are the current
 * workstation's address for the same tool, which is how links inside the panels,
 * the command palette and Help find it here.
 */
import { ApogeeToleranceField, FieldRadiusField, TargetField } from '../console/stages/TargetField';
import type { ComponentType, ReactNode } from 'react';
import {
  Activity, BookCheck, Box, ChartLine, ClipboardCheck, Dice5, FileOutput, Flag, Flame, Gauge, GitBranch, History, ListChecks,
  ListOrdered, MapPin, Printer, Scale, SlidersHorizontal, Table2, Thermometer, Umbrella, Waves, Wind, type LucideIcon,
} from 'lucide-react';
import { useWS } from '../console/store';
import { useFreshness } from '../console/hooks';
import { FieldRow, InlineText, InspectorSection } from '../console/kit/Fields';
import { RunSummaryStrip } from '../console/stages/RunSummary';
import { useSessionStore, type ConsoleStage } from '../state/session';
import { isCandidateFlightModel, resolveFlightModel } from '../application/flightModel';
import type { FlightRun } from '../console/data/contract';
import { MassBudgetPanel } from '../console/stages/Airframe';
import { MotorStage } from '../console/stages/Motor';
import { RecoveryStage } from '../console/stages/Recovery';
import { RevisionPanel } from '../console/revisions/RevisionPanel';
import { AeroStage, Breakdown, FlutterPanel } from '../console/stages/Aero';
import { ThermalPanel } from '../console/stages/ThermalPanel';
import { StructuralPanel } from '../console/stages/StructuralPanel';
import { AeroControls } from '../console/stages/AeroControls';
import { AirbrakesPanel } from '../console/stages/AirbrakesPanel';
import { MomentArmHistoryPanel } from '../console/evidence/MomentArmHistoryPanel';
import {
  CandidateFlight, Events, FlightChrome, FlightNotices, FlightRunError, LaunchInspector, MissionWeather, MonteCarlo, NoFlightYet,
  ResultsTable, RunConfidence, RunScopeNotes, RunValidity,
} from '../console/stages/Flight';
import { FlightTimeline } from '../console/stages/FlightTimeline';
import { RecoveryMapPanel } from '../console/stages/RecoveryMapPanel';
import { TradeStudyPanel } from '../console/stages/TradeStudy';
import { VerifyInspector, VerifyStage } from '../console/stages/Verify';
import { BuildInspector, BuildStage } from '../console/stages/Build';
import { EvidenceStudio } from '../console/evidence/EvidenceStudio';
import { CandidateRefusalNotice } from '../console/stages/CandidateRefusalNotice';
import { FlightCard } from './FlightCard';
import { requestCompare } from './compare';

export type ToolId =
  | 'mass' | 'motor' | 'recovery'
  | 'aero' | 'breakdown' | 'inputs' | 'flutter' | 'structures' | 'thermal' | 'airbrakes' | 'model-history'
  | 'launch' | 'mission'
  | 'results' | 'timeline' | 'events' | 'map'
  | 'monte-carlo' | 'trade'
  | 'checks' | 'card' | 'evidence'
  | 'exports' | 'revisions';

export type GroupId = 'rocket' | 'air' | 'launch' | 'flight' | 'whatif' | 'ready' | 'files';

export const GROUPS: { id: GroupId; label: string }[] = [
  { id: 'rocket', label: 'Rocket' },
  { id: 'air', label: 'Air and loads' },
  { id: 'launch', label: 'Launch day' },
  { id: 'flight', label: 'Flight' },
  { id: 'whatif', label: 'What if' },
  { id: 'ready', label: 'Ready to fly' },
  { id: 'files', label: 'Files' },
];

export interface Tool {
  id: ToolId;
  group: GroupId;
  name: string;
  /** One plain line on what the tool answers. */
  about: string;
  icon: LucideIcon;
  stage: ConsoleStage;
  tab?: string;
  Body: ComponentType;
}

/** The run the results come from, or nothing while an experimental model is selected. */
export function useShownRun(): { run: FlightRun | undefined; candidate: boolean } {
  const s = useWS();
  const candidate = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  return { run: candidate ? undefined : s.committed?.run, candidate };
}

function WithRun({ children }: { children: (run: FlightRun) => ReactNode }) {
  const { run, candidate } = useShownRun();
  if (candidate) return <div className="p-3"><CandidateRefusalNotice title="Experimental flight model selected" message="This view reads the standard flight model. The candidate run and its results are in Results." /></div>;
  if (!run) return <><FlightRunError /><NoFlightYet /></>;
  return <><FlightNotices run={run} />{children(run)}</>;
}

function Results() {
  const stale = useFreshness('flight').state === 'stale';
  const { run, candidate } = useShownRun();
  if (candidate) return <div className="space-y-3 p-3"><CandidateFlight /></div>;
  if (!run) return <><FlightChrome compact={false} /><FlightRunError /><NoFlightYet /></>;
  return (
    <>
      <div className="px-3 pt-2.5"><RunSummaryStrip run={run} stale={stale} /></div>
      <FlightChrome compact={false} findings={false} />
      <FlightNotices run={run} />
      <div className="flex flex-wrap items-center gap-3 px-3 py-2">{!stale && <RunValidity run={run} />}<RunConfidence run={run} /></div>
      <div className="grid grid-cols-2 gap-3 px-3 pb-3"><RunScopeNotes run={run} /></div>
      <ResultsTable run={run} />
    </>
  );
}

function Launch() {
  const s = useWS();
  const m = s.design.mission;
  return (
    <>
      <InspectorSection title="Goal">
        <FieldRow label="Mission name"><InlineText value={m.name} ariaLabel="Mission name" onCommit={(name) => s.setMission({ name }, 'Rename mission')} className="w-[min(380px,62%)] min-w-[180px] text-right" /></FieldRow>
        <FieldRow label="Target apogee"><TargetField /></FieldRow>
        <FieldRow label="Apogee tolerance" hint="Allowed deviation from target apogee (default 5%)."><ApogeeToleranceField /></FieldRow>
        <FieldRow label="Field / recovery radius" hint="Optional recovery-area or waiver radius around the pad. Checked in Verify against drift and Monte Carlo landing spread."><FieldRadiusField /></FieldRow>
      </InspectorSection>
      <LaunchInspector />
    </>
  );
}

function ModelHistory() {
  const { run } = useShownRun();
  const fresh = useFreshness('flight');
  return <MomentArmHistoryPanel history={run?.momentArmHistory} engineIdentity={run?.engineIdentity} inputKey={run?.inputKey} stale={!!run && fresh.state !== 'current'} />;
}

function Checks() {
  const gate = useSessionStore((s) => s.selectedGate);
  const setGate = useSessionStore((s) => s.setSelectedGate);
  return (
    <div className="fe-beside" data-open={gate ? '' : undefined}>
      <div className="fe-stage"><VerifyStage /></div>
      {gate && (
        <aside aria-label="Selected check" className="fe-beside-panel">
          <button type="button" className="ws-ghost m-2 rounded px-2 py-1 text-[11.5px]" onClick={() => setGate(null)}>Close check</button>
          <VerifyInspector />
        </aside>
      )}
    </div>
  );
}

function Exports() {
  return (
    <div className="fe-beside" data-open="">
      <div className="fe-stage"><BuildStage /></div>
      <aside aria-label="Trace file" className="fe-beside-panel"><BuildInspector /></aside>
    </div>
  );
}

export const TOOLS: Tool[] = [
  { id: 'mass', group: 'rocket', name: 'Mass budget', about: 'What each part weighs, where the balance point is, and what you measured on the scale.', icon: Scale, stage: 'design', tab: 'mass', Body: MassBudgetPanel },
  { id: 'motor', group: 'rocket', name: 'Motor', about: 'Choose a motor, import a thrust curve, or size your own.', icon: Flame, stage: 'design', tab: 'motor', Body: () => <MotorStage embedded /> },
  { id: 'recovery', group: 'rocket', name: 'Recovery', about: 'Parachutes, when they open, and how hard each section lands.', icon: Umbrella, stage: 'design', tab: 'recovery', Body: () => <RecoveryStage embedded /> },

  { id: 'aero', group: 'air', name: 'Drag and stability curves', about: 'How drag and stability change with speed.', icon: ChartLine, stage: 'aero', Body: () => <AeroStage embedded /> },
  { id: 'breakdown', group: 'air', name: 'Stability by part', about: 'Which parts keep the rocket pointing forward.', icon: Table2, stage: 'aero', tab: 'breakdown', Body: Breakdown },
  { id: 'inputs', group: 'air', name: 'Aero inputs', about: 'Drag source, surface finish and the other numbers behind the curves.', icon: SlidersHorizontal, stage: 'aero', tab: 'inputs', Body: () => <AeroControls /> },
  { id: 'flutter', group: 'air', name: 'Fin flutter', about: 'How close the fins come to fluttering during the flight.', icon: Waves, stage: 'aero', tab: 'flutter', Body: FlutterPanel },
  { id: 'structures', group: 'air', name: 'Structural loads', about: 'Loads on the airframe at the highest air pressure.', icon: Gauge, stage: 'aero', tab: 'structures', Body: StructuralPanel },
  { id: 'thermal', group: 'air', name: 'Heating', about: 'How hot the nose and fins get.', icon: Thermometer, stage: 'aero', tab: 'thermal', Body: ThermalPanel },
  { id: 'airbrakes', group: 'air', name: 'Air brakes', about: 'Optional air brakes that trim the flight to a target altitude.', icon: Wind, stage: 'aero', tab: 'airbrakes', Body: AirbrakesPanel },
  { id: 'model-history', group: 'air', name: 'Flight model history', about: 'The raw mass, balance and lift values the engine used through the flight.', icon: History, stage: 'aero', tab: 'history', Body: ModelHistory },

  { id: 'mission', group: 'launch', name: 'Mission and weather', about: 'The launch site, the forecast and the winds aloft.', icon: Flag, stage: 'flight', tab: 'mission', Body: MissionWeather },
  { id: 'launch', group: 'launch', name: 'Goal, rail and wind', about: 'The altitude to hit and the conditions the simulation flies in.', icon: MapPin, stage: 'flight', Body: Launch },

  { id: 'results', group: 'flight', name: 'Results', about: 'Every predicted number, with how far to trust it.', icon: ListOrdered, stage: 'flight', tab: 'summary', Body: Results },
  { id: 'timeline', group: 'flight', name: 'Charts', about: 'Altitude, speed, loads and stability through the flight.', icon: Activity, stage: 'flight', tab: 'timeline', Body: () => <WithRun>{(run) => <FlightTimeline run={run} />}</WithRun> },
  { id: 'events', group: 'flight', name: 'Events', about: 'What happens, when, and how high.', icon: ListChecks, stage: 'flight', tab: 'events', Body: () => <WithRun>{(run) => <Events run={run} />}</WithRun> },
  { id: 'map', group: 'flight', name: 'Landing map', about: 'Where it should come down, on a map.', icon: Box, stage: 'flight', tab: 'map', Body: RecoveryMapPanel },

  { id: 'monte-carlo', group: 'whatif', name: 'Monte Carlo', about: 'Fly it many times with small variations to see the spread.', icon: Dice5, stage: 'flight', tab: 'mc', Body: MonteCarlo },
  { id: 'trade', group: 'whatif', name: 'Trade study', about: 'Sweep a dimension, find a motor, or compare two designs.', icon: GitBranch, stage: 'flight', tab: 'trade', Body: TradeStudyPanel },

  { id: 'checks', group: 'ready', name: 'Checks and rules', about: 'Safety checks and competition rules, with reports to hand in.', icon: ClipboardCheck, stage: 'verify', Body: Checks },
  { id: 'card', group: 'ready', name: 'Flight card', about: 'One page for the launch table.', icon: Printer, stage: 'verify', Body: FlightCard },
  { id: 'evidence', group: 'ready', name: 'Flight logs and calibration', about: 'Compare real flights with the prediction and tune the model to them.', icon: BookCheck, stage: 'verify', tab: 'validation', Body: () => <div className="p-3"><EvidenceStudio /></div> },

  { id: 'exports', group: 'files', name: 'Export', about: 'Drawings, simulator files, printable parts and reports.', icon: FileOutput, stage: 'build', Body: Exports },
  { id: 'revisions', group: 'files', name: 'Revisions', about: 'Saved versions of the design, and what changed between them.', icon: History, stage: 'design', tab: 'history', Body: () => <RevisionPanel onCompareSnapshot={requestCompare} /> },
];

export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<ToolId, Tool>;

/** What a bare "go to this stage" link opens. */
const STAGE_HOME: Record<ConsoleStage, ToolId> = { design: 'mass', aero: 'aero', flight: 'results', verify: 'checks', build: 'exports' };

export function toolFor(stage: ConsoleStage | string, tab?: string): ToolId | null {
  if (tab !== undefined) return TOOLS.find((t) => t.stage === stage && t.tab === tab)?.id ?? null;
  return STAGE_HOME[stage as ConsoleStage] ?? null;
}
