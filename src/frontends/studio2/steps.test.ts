import { describe, expect, it } from 'vitest';
import { STAGES } from '../../console/store';
import { TOOLS, toolFor } from '../tools';
import { STEPS } from './steps';

describe('Studio menu', () => {
  it('holds every tool exactly once, and never more than five to a step', () => {
    expect(STEPS.flatMap((s) => s.panels).sort()).toEqual(['parts', ...TOOLS.map((t) => t.id)].sort());
    for (const s of STEPS) expect(s.panels.length, s.id).toBeLessThanOrEqual(5);
  });

  it('keeps the original workspace names, in order, each holding what its link opens', () => {
    const names = STAGES.map((s) => s.label);
    expect(STEPS.map((s) => s.label).filter((l) => names.includes(l))).toEqual(names);
    for (const stage of STAGES) expect(STEPS.find((s) => s.label === stage.label)!.panels).toContain(toolFor(stage.id));
  });
});
