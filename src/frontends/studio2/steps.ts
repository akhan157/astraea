/**
 * Studio's left menu: the work in the order it is done, from drawing the rocket
 * to flying it. Links and shortcuts still speak the five original workspace
 * names, so each of those is also a step here and holds what its link opens.
 */
import {
  Activity, FileOutput, Flame, Gauge, MapPin, PencilRuler, Rocket, ShieldCheck, SlidersHorizontal, Umbrella, Wind, type LucideIcon,
} from 'lucide-react';
import type { ToolId } from '../tools';

export type Panel = 'parts' | ToolId;
export type StepId = 'design' | 'motor' | 'recovery' | 'aero' | 'loads' | 'site' | 'flight' | 'refine' | 'verify' | 'build' | 'launch';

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
  { id: 'design', label: 'Design', about: 'Parts, weight and saved versions', icon: PencilRuler, panels: ['parts', 'mass', 'revisions'] },
  { id: 'motor', label: 'Motor', about: 'Choose or size a motor', icon: Flame, panels: ['motor'] },
  { id: 'recovery', label: 'Recovery', about: 'Parachutes and landing speed', icon: Umbrella, panels: ['recovery'] },
  { id: 'aero', label: 'Aero', about: 'Drag and stability', icon: Wind, panels: ['aero', 'breakdown', 'inputs'], phase: true },
  { id: 'loads', label: 'Loads', about: 'Whether it holds together: loads, flutter and heat', icon: Gauge, panels: ['structures', 'flutter', 'thermal'] },
  { id: 'site', label: 'Site', about: 'Target altitude, rail, wind and weather', icon: MapPin, panels: ['launch', 'mission'], phase: true },
  { id: 'flight', label: 'Flight', about: 'What the simulation predicts', icon: Activity, panels: ['results', 'timeline', 'events', 'map', 'model-history'] },
  { id: 'refine', label: 'Refine', about: 'Try changes, hit the target and see the spread', icon: SlidersHorizontal, panels: ['trade', 'airbrakes', 'monte-carlo'] },
  { id: 'verify', label: 'Verify', about: 'Safety checks and competition rules', icon: ShieldCheck, panels: ['checks'], phase: true },
  { id: 'build', label: 'Build', about: 'Drawings, printable parts and files', icon: FileOutput, panels: ['exports'] },
  { id: 'launch', label: 'Launch', about: 'The card for launch day, and the logs afterwards', icon: Rocket, panels: ['card', 'evidence'] },
];

export const stepOf = (panel: Panel): Step => STEPS.find((s) => s.panels.includes(panel))!;
