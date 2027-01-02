/** Show what you are changing next to what it affects. Pictures open big, numbers and charts get the full width. Decided per tab. */
import { DEFAULT_APOGEE_TOLERANCE_PCT } from '../../application/mission';
import type { RocketComponent } from '../../core/types';
import { resolveRecoveryChutes } from '../../sim/parachuteRoles';
import type { PanelId } from './workflow';

export type StageView = 'shape' | 'inside' | 'flight' | 'workbench';
export const STAGE_VIEW_IDS: readonly StageView[] = ['shape', 'inside', 'flight', 'workbench'];

const BESIDE: readonly PanelId[] = ['parts', 'mass', 'packing', 'monte-carlo'];
export const besideByDefault = (panel: PanelId): boolean => BESIDE.includes(panel);

const INSIDE: readonly PanelId[] = ['packing', 'motor'];
const FLIGHT: readonly PanelId[] = ['recovery', 'results', 'timeline', 'model-history', 'map', 'monte-carlo'];
/** The picture a tab opens with. */
export const visualFor = (panel: PanelId): StageView => (INSIDE.includes(panel) ? 'inside' : FLIGHT.includes(panel) ? 'flight' : 'shape');

export interface GoalMiss { diff: number; near: boolean }
/** How far the predicted apogee is from the goal. Within tolerance (default 5%) counts as near, as in the run summary. */
export function goalMiss(apogeeM: number | undefined, targetM: number | undefined, tolerancePct: number = DEFAULT_APOGEE_TOLERANCE_PCT): GoalMiss | null {
  if (apogeeM === undefined || targetM === undefined || !Number.isFinite(apogeeM) || !(targetM > 0)) return null;
  const diff = apogeeM - targetM;
  return { diff, near: Math.abs(diff) / targetM <= tolerancePct / 100 };
}

/** Where a check's fix button should land, and which part to select there. Null keeps the button's own link. */
export function fixTarget(check: string, components: readonly RocketComponent[]): { panel: PanelId; partId?: string } | null {
  const id = check.replace(/^rule:/, '');
  if (['static_margin', 'marginMinCal', 'marginMaxCal', 'flutter'].includes(id)) {
    // The aft fin set is the one that steadies the rocket; canards come first in the list.
    const fins = components.filter((c) => c.type.endsWith('finset')).at(-1);
    return fins ? { panel: 'parts', partId: fins.id } : null;
  }
  if (id === 'rail_exit') return { panel: 'launch' };
  if (['driftMaxM', 'drift_radius', 'mc_landing_radius', 'descentTimeMaxS', 'landing_speed', 'landingSpeedMaxMps', 'sectionEnergyMaxJ'].includes(id)) {
    const chutes = resolveRecoveryChutes(components);
    const chute = !chutes.ok ? null : ['driftMaxM', 'drift_radius', 'mc_landing_radius', 'descentTimeMaxS'].includes(id) ? chutes.drogue ?? chutes.main : chutes.main ?? chutes.drogue;
    return { panel: 'packing', partId: chute?.id };
  }
  return null;
}
