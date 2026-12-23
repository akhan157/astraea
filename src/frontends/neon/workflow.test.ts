import { describe, expect, it } from 'vitest';
import { STAGES } from '../../console/store';
import { TOOLS, toolFor } from '../tools';
import { ALL_PANELS, WORKFLOW_PHASES, WORKFLOW_STEPS, stepIndexOf, stepOf, type PanelId, type StepId } from './workflow';

const at = (id: StepId) => stepIndexOf(id);

describe('Neon workflow', () => {
  it('makes every tool in TOOLS and parts reachable exactly once', () => {
    const expected: PanelId[] = ['parts', ...TOOLS.map((t) => t.id)];
    for (const panel of expected) {
      const holders = WORKFLOW_STEPS.filter((s) => s.panels.includes(panel));
      expect(holders, `panel "${panel}" should be reachable once`).toHaveLength(1);
      expect(stepOf(panel)).toBe(holders[0]);
    }
    expect(ALL_PANELS).toHaveLength(expected.length);
    expect(new Set(ALL_PANELS).size).toBe(expected.length);
  });

  it('resolves every workstation stage home to a valid step', () => {
    for (const stage of STAGES) {
      const home = toolFor(stage.id);
      expect(home, `stage ${stage.id}`).not.toBeNull();
      expect(() => stepOf(home!)).not.toThrow();
    }
  });

  it('orders steps from goal and design through flight, deep checks, review, launch, and logs', () => {
    expect(at('goal')).toBe(0);
    for (const before of ['parts', 'weight', 'motor', 'recovery'] as const) {
      expect(at(before)).toBeLessThan(at('flight'));
    }
    for (const after of ['aero', 'loads', 'landing', 'tune', 'checks', 'build', 'launch-day', 'logs'] as const) {
      expect(at(after)).toBeGreaterThan(at('flight'));
    }
    expect(WORKFLOW_STEPS.at(-1)!.id).toBe('logs');

    // Every step references a valid phase, and phases appear in declared order.
    const phaseOrder = WORKFLOW_PHASES.map((p) => p.id);
    let lastPhaseIdx = 0;
    for (const step of WORKFLOW_STEPS) {
      const idx = phaseOrder.indexOf(step.phase);
      expect(idx).toBeGreaterThanOrEqual(lastPhaseIdx);
      lastPhaseIdx = idx;
    }
  });
});
