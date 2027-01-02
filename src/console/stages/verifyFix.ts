import { type StageRef } from '../store';
import { setConsoleState } from '../hooks';
import { useProjectStore } from '../../state/project';
import type { Gate } from '../data/contract';

import { DRIFT_FIX_HINT } from '../../application/driftGates';

const FIX: Record<string, { stage: StageRef; hint: string }> = {
  geometry_sanity: { stage: 'design', hint: 'Adjust the flagged part dimensions or motor fit in Design.' },
  static_margin: { stage: 'airframe', hint: 'Move mass forward, or change fin span or position.' },
  rail_exit: { stage: 'mission', hint: 'Use a longer rail, or a motor with more thrust at liftoff.' },
  flutter: { stage: 'design', hint: 'Thicker fins, a stiffer material, a tested shear modulus, or less speed.' },
  envelope: { stage: 'flight', hint: 'Check where Mach or angle of attack left the modeled range.' },
  landing_speed: { stage: 'recovery', hint: 'A larger main parachute or a higher drag coefficient lowers touchdown speed.' },
  drift_radius: { stage: 'recovery', hint: DRIFT_FIX_HINT },
  mc_landing_radius: { stage: 'recovery', hint: DRIFT_FIX_HINT },
  validity: { stage: 'build', hint: 'The engine flagged this run; inspect Build → Trace JSON or review Flight conditions.' }
};

export const STAGE_LABEL: Record<StageRef, string> = {
  design: 'Design',
  mission: 'Mission & Weather',
  airframe: 'Design',
  motor: 'Motor',
  aero: 'Aero',
  flight: 'Flight',
  recovery: 'Recovery',
  verify: 'Verify',
  build: 'Build',
};

/**
 * Where to change a check, pointing the same way as its result. A passing
 * check needs no change; a check with its own advice uses it; otherwise the
 * stage default applies only to a failure.
 */
export function fixOf(g: Gate): { stage: StageRef; hint: string } | null {
  if (g.status === 'pass' || g.status === 'n/a') return null;
  const base = FIX[g.id];
  const stage = g.fixStage ?? base?.stage;
  if (stage === undefined) return null;
  if (g.advice !== undefined) return { stage, hint: g.advice };
  if (g.status === 'fail' && base !== undefined) return { stage, hint: base.hint };
  if (g.status === 'unknown') return { stage, hint: 'Supply the missing input, then check again.' };
  return null;
}

const FIN_CHECKS = ['static_margin', 'marginMinCal', 'marginMaxCal', 'flutter'];

/** Open the place that fixes a check. A fin check opens with the aft fins selected, ready to edit. */
export function goToFix(stage: StageRef, check?: string): void {
  const components = useProjectStore.getState().project.vehicle.components;
  const fins = check !== undefined && FIN_CHECKS.includes(check.replace(/^rule:/, ''))
    ? components.filter((c) => c.type.endsWith('finset')).at(-1)
    : undefined;
  setConsoleState({ stage, ...(fins ? { selectedId: fins.id, rightOpen: true } : {}) });
}
