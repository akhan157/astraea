/**
 * Studio 3's left menu, in the order rocketry teams work. The sources behind the
 * order are in docs/team-workflow.md. The first group is the loop a team goes
 * round many times: change the rocket, fly it, look, change it again.
 */
import {
  Activity, FileOutput, Flame, Gauge, NotebookPen, PencilRuler, Rocket, ShieldCheck, SlidersHorizontal, Target, Umbrella, Wind, Crosshair, type LucideIcon,
} from 'lucide-react';
import type { ToolId } from '../tools';

export type Panel = 'parts' | ToolId;
export type StepId = 'goal' | 'design' | 'motor' | 'recovery' | 'flight' | 'aero' | 'loads' | 'landing' | 'tune' | 'verify' | 'build' | 'launch' | 'logs';

export interface Step {
  id: StepId;
  label: string;
  about: string;
  icon: LucideIcon;
  /** The first one opens unless another was used last. */
  panels: Panel[];
  /** Starts a new phase of the work: a line is drawn above it. */
  phase?: true;
}

export const STEPS: Step[] = [
  { id: 'goal', label: 'Goal', about: 'The altitude to hit, and the rail and wind to fly in', icon: Target, panels: ['launch'] },
  { id: 'design', label: 'Design', about: 'Parts, weight and saved versions', icon: PencilRuler, panels: ['parts', 'mass', 'revisions'] },
  { id: 'motor', label: 'Motor', about: 'Choose or size a motor', icon: Flame, panels: ['motor'] },
  { id: 'recovery', label: 'Recovery', about: 'Parachutes and landing speed', icon: Umbrella, panels: ['recovery'] },
  { id: 'flight', label: 'Flight', about: 'What the simulation predicts. Not right yet? Go back up and change something', icon: Activity, panels: ['results', 'timeline', 'events', 'model-history'] },

  { id: 'aero', label: 'Aero', about: 'Drag and stability in detail', icon: Wind, panels: ['aero', 'breakdown', 'inputs'], phase: true },
  { id: 'loads', label: 'Loads', about: 'Whether it holds together at the speed it reached: flutter, loads and heat', icon: Gauge, panels: ['flutter', 'structures', 'thermal'] },
  { id: 'landing', label: 'Landing', about: 'Where it comes down, and how far that can spread', icon: Crosshair, panels: ['map', 'monte-carlo'] },
  { id: 'tune', label: 'Tune', about: 'Close in on the target altitude', icon: SlidersHorizontal, panels: ['trade', 'airbrakes'] },

  { id: 'verify', label: 'Verify', about: 'Safety checks and competition rules, before each design review', icon: ShieldCheck, panels: ['checks'], phase: true },
  { id: 'build', label: 'Build', about: 'Drawings and printable parts, then weigh the finished rocket', icon: FileOutput, panels: ['exports', 'mass'] },
  { id: 'launch', label: 'Launch', about: 'The forecast for the day and the card for the launch table', icon: Rocket, panels: ['mission', 'card'] },
  { id: 'logs', label: 'Logs', about: 'What really happened, compared with the prediction', icon: NotebookPen, panels: ['evidence'] },
];

/** The step a link to a tool opens: the first that holds it. */
export const stepOf = (panel: Panel): Step => STEPS.find((s) => s.panels.includes(panel))!;
