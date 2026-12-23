/**
 * Neon's fourteen steps with two changes: Recovery is split into where the
 * parachutes sit and how the rocket comes down, and Events sits under the charts.
 * Every tool stays in a visible tab.
 */
import { TOOL, type ToolId } from '../tools';
import { WORKFLOW_STEPS as NEON_STEPS, panelAbout as neonAbout, panelName as neonName, type StepId, type WorkflowPhase, type PhaseId } from '../neon/workflow';
import type { LucideIcon } from 'lucide-react';

export { WORKFLOW_PHASES, phaseOf, type StepId } from '../neon/workflow';
export type { WorkflowPhase };

/** `packing` is the first half of the Recovery tool; `recovery` is the second. */
export type PanelId = 'parts' | 'packing' | ToolId;
export interface WorkflowStep { id: StepId; phase: PhaseId; label: string; about: string; icon: LucideIcon; panels: readonly PanelId[] }

const PANELS: Partial<Record<StepId, readonly PanelId[]>> = {
  recovery: ['packing', 'recovery'],
  flight: ['results', 'timeline', 'model-history'],
};
export const WORKFLOW_STEPS: readonly WorkflowStep[] = NEON_STEPS.map((s) => ({ ...s, panels: PANELS[s.id] ?? s.panels }));

/** The tab a tool lives in. */
export const homeOf = (panel: PanelId): PanelId => (panel === 'events' ? 'timeline' : panel);

/** Where a link that names a tool lands. "Go to Design" means the parts, and a recovery fix is made on the parachutes. */
export const linkTarget = (tool: ToolId): PanelId => (tool === 'mass' ? 'parts' : tool === 'recovery' ? 'packing' : tool);

/** The tool behind a panel, for the parts of the app that only know tools. */
export const toolOf = (panel: Exclude<PanelId, 'parts'>): ToolId => (panel === 'packing' ? 'recovery' : panel);

export function stepOf(panel: PanelId): WorkflowStep {
  const home = homeOf(panel);
  const hit = WORKFLOW_STEPS.find((s) => s.panels.includes(home));
  if (!hit) throw new Error(`Panel "${panel}" is not mapped in the Neon 4 workflow`);
  return hit;
}
export const stepIndexOf = (id: StepId): number => WORKFLOW_STEPS.findIndex((s) => s.id === id);

const NAMES: Partial<Record<PanelId, string>> = { packing: 'Packing', recovery: 'Descent', timeline: 'Charts and events', 'model-history': 'Model and assumptions' };
const ABOUT: Partial<Record<PanelId, string>> = {
  packing: 'Which parachutes you carry, where they sit, and when each one opens.',
  recovery: 'How fast it falls, how long it takes, and how hard it lands.',
  timeline: 'What happens and when, then every curve through the flight.',
  'model-history': 'What the prediction is based on, and the raw values the engine used.',
};
export const panelName = (p: PanelId): string => NAMES[p] ?? (p === 'packing' ? 'Packing' : neonName(p));
export const panelAbout = (p: PanelId): string => ABOUT[p] ?? (p === 'packing' ? '' : neonAbout(p));
export { TOOL };
