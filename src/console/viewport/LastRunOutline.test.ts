import { describe, expect, it } from 'vitest';
import { PRESET_NASA_STUDENT_LAUNCH as vehicle } from '../../state/presets';
import { outlineSegments } from './LastRunOutline';
import type { Layout } from './layout';

const layout: Layout = {
  length: 3,
  refR: 0.08,
  radiusAt: () => 0.08,
  parts: {
    'nsl-fins': { start: 2.6, end: 3, mass: 0, cg: 0 },
    'nsl-nc': { start: 0, end: 0.6, mass: 0, cg: 0 },
  },
};

describe('last run outline', () => {
  it('draws only the original perimeter of each edited copy without internal mesh edges', () => {
    const part = vehicle.components.find(c => c.id === 'nsl-fins');
    if (part?.type !== 'trapezoidfinset') throw new Error('Missing example part');
    const { fixed, sides } = outlineSegments({ vehicle, layout }, new Set([part.id]));
    expect(sides).toHaveLength(0);
    expect(fixed).toHaveLength(part.finCount * 4 * 2);
    expect(Math.max(...fixed.map(([x, , z]) => Math.hypot(x, z)))).toBeCloseTo(0.08 * 0.995 + part.span);
    expect(Math.max(...fixed.map(([, y]) => y))).toBeCloseTo(0.4);
  });

  it('keeps both sides of a curved profile and one base ring', () => {
    const { fixed, sides } = outlineSegments({ vehicle, layout }, new Set(['nsl-nc']));
    expect(fixed).toHaveLength(32 * 2);
    expect(sides[0][1]).toBe(3);
    expect(sides[0][0]).toBe(-sides[sides.length / 2][0]);
    expect(sides.every(point => point.every(Number.isFinite))).toBe(true);
  });

  it('draws nothing for a new part with no previous shape', () => {
    expect(outlineSegments({ vehicle, layout }, new Set(['new']))).toEqual({ fixed: [], sides: [] });
  });
});
