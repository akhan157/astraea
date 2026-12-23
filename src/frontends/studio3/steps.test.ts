import { describe, expect, it } from 'vitest';
import { STAGES } from '../../console/store';
import { TOOLS, toolFor } from '../tools';
import { STEPS, type Panel, type StepId } from './steps';

const at = (id: StepId) => STEPS.findIndex((s) => s.id === id);
const holding = (p: Panel) => STEPS.filter((s) => s.panels.includes(p)).map((s) => s.id);

describe('Studio 3 menu', () => {
  it('holds every tool, and only the mass budget twice: to estimate, then to enter what the scale said', () => {
    for (const p of ['parts', ...TOOLS.map((t) => t.id)] as Panel[]) expect(holding(p), p).toHaveLength(p === 'mass' ? 2 : 1);
    expect(holding('mass')).toEqual(['design', 'build']);
  });

  it('keeps the original workspace names, each holding what its link opens', () => {
    for (const stage of STAGES) expect(STEPS.find((s) => s.label === stage.label)!.panels).toContain(toolFor(stage.id));
  });

  it('follows the work: goal first, what a flight needs before it, what needs a flight after it', () => {
    expect(at('goal')).toBe(0);
    for (const before of ['design', 'motor', 'recovery'] as const) expect(at(before)).toBeLessThan(at('flight'));
    for (const after of ['loads', 'landing', 'verify', 'logs'] as const) expect(at(after)).toBeGreaterThan(at('flight'));
    expect(STEPS.at(-1)!.id).toBe('logs');
  });
});
