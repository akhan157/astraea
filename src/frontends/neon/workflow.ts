/**
 * Neon's workflow spine: 14 plain-English steps grouped into 4 phases, ordered
 * top-to-bottom in the sequence college rocketry teams actually work (see
 * docs/team-workflow.md). Every tool in TOOLS appears once, plus 'parts' for
 * the PartsTree + PartInspector assembly editor.
 */
import {
  Activity,
  BookCheck,
  Crosshair,
  FileOutput,
  Flame,
  Gauge,
  Layers,
  Rocket,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Umbrella,
  Wind,
  type LucideIcon,
} from 'lucide-react';
import { TOOL, type ToolId } from '../tools';

export type PanelId = 'parts' | ToolId;

export type PhaseId = 'design' | 'check' | 'review' | 'launch';

export type StepId =
  | 'goal'
  | 'parts'
  | 'weight'
  | 'motor'
  | 'recovery'
  | 'flight'
  | 'aero'
  | 'loads'
  | 'landing'
  | 'tune'
  | 'checks'
  | 'build'
  | 'launch-day'
  | 'logs';

export interface WorkflowPhase {
  id: PhaseId;
  label: string;
}

export interface WorkflowStep {
  id: StepId;
  phase: PhaseId;
  label: string;
  about: string;
  icon: LucideIcon;
  panels: readonly PanelId[];
}

export const WORKFLOW_PHASES: readonly WorkflowPhase[] = [
  { id: 'design', label: 'Design & fly' },
  { id: 'check', label: 'Check & tune' },
  { id: 'review', label: 'Review & build' },
  { id: 'launch', label: 'Launch & logs' },
];

export const WORKFLOW_STEPS: readonly WorkflowStep[] = [
  // Phase 1: Design & fly — the fast core iteration loop
  {
    id: 'goal',
    phase: 'design',
    label: 'Goal & pad',
    about: 'Target altitude, launch rail, and baseline wind.',
    icon: Target,
    panels: ['launch'],
  },
  {
    id: 'parts',
    phase: 'design',
    label: 'Parts',
    about: 'Add, order, and edit every component in the rocket.',
    icon: Layers,
    panels: ['parts'],
  },
  {
    id: 'weight',
    phase: 'design',
    label: 'Weight & CG',
    about: 'Part weights, balance point, and measured scale overrides.',
    icon: Scale,
    panels: ['mass'],
  },
  {
    id: 'motor',
    phase: 'design',
    label: 'Motor',
    about: 'Pick a catalog motor, import a thrust curve, or size one.',
    icon: Flame,
    panels: ['motor'],
  },
  {
    id: 'recovery',
    phase: 'design',
    label: 'Recovery',
    about: 'Parachutes, deployment events, and descent rate.',
    icon: Umbrella,
    panels: ['recovery'],
  },
  {
    id: 'flight',
    phase: 'design',
    label: 'Flight',
    about: 'Predicted apogee, flight charts, events, and raw model history.',
    icon: Activity,
    panels: ['results', 'timeline', 'events', 'model-history'],
  },

  // Phase 2: Check & tune — deeper engineering checks after a flight run
  {
    id: 'aero',
    phase: 'check',
    label: 'Aerodynamics',
    about: 'Drag and stability curves, part breakdown, and aero settings.',
    icon: Wind,
    panels: ['aero', 'breakdown', 'inputs'],
  },
  {
    id: 'loads',
    phase: 'check',
    label: 'Loads & heat',
    about: 'Fin flutter margin, airframe loads at max-Q, and heating.',
    icon: Gauge,
    panels: ['flutter', 'structures', 'thermal'],
  },
  {
    id: 'landing',
    phase: 'check',
    label: 'Landing',
    about: 'Recovery map and Monte Carlo landing spread.',
    icon: Crosshair,
    panels: ['map', 'monte-carlo'],
  },
  {
    id: 'tune',
    phase: 'check',
    label: 'Tune altitude',
    about: 'Trade studies and air brakes to close in on the target.',
    icon: SlidersHorizontal,
    panels: ['trade', 'airbrakes'],
  },

  // Phase 3: Review & build — verification, drawings, exports, and versions
  {
    id: 'checks',
    phase: 'review',
    label: 'Checks & rules',
    about: 'Safety checks and competition rules for design reviews.',
    icon: ShieldCheck,
    panels: ['checks'],
  },
  {
    id: 'build',
    phase: 'review',
    label: 'Build & files',
    about: 'Drawings, simulator exports, printable parts, and saved revisions.',
    icon: FileOutput,
    panels: ['exports', 'revisions'],
  },

  // Phase 4: Launch & logs — launch-day prep and post-flight comparison
  {
    id: 'launch-day',
    phase: 'launch',
    label: 'Launch day',
    about: 'Launch site weather, winds aloft, and the printable flight card.',
    icon: Rocket,
    panels: ['mission', 'card'],
  },
  {
    id: 'logs',
    phase: 'launch',
    label: 'Flight logs',
    about: 'Compare real flight recordings with predictions and calibrate drag.',
    icon: BookCheck,
    panels: ['evidence'],
  },
];

export const ALL_PANELS: readonly PanelId[] = WORKFLOW_STEPS.flatMap((s) => s.panels);

export function stepOf(panel: PanelId): WorkflowStep {
  const hit = WORKFLOW_STEPS.find((s) => s.panels.includes(panel));
  if (!hit) throw new Error(`Panel "${panel}" is not mapped in Neon workflow`);
  return hit;
}

export function stepIndexOf(stepId: StepId): number {
  return WORKFLOW_STEPS.findIndex((s) => s.id === stepId);
}

export function phaseOf(phaseId: PhaseId): WorkflowPhase {
  return WORKFLOW_PHASES.find((p) => p.id === phaseId)!;
}

export function panelName(panel: PanelId): string {
  return panel === 'parts' ? 'Parts' : TOOL[panel].name;
}

export function panelAbout(panel: PanelId): string {
  return panel === 'parts'
    ? 'Add, reorder, and tune every component in the rocket.'
    : TOOL[panel].about;
}
