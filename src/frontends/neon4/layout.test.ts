import { describe, expect, it } from 'vitest';
import type { RocketComponent } from '../../core/types';
import { TOOLS } from '../tools';
import { besideByDefault, fixTarget, goalMiss, visualFor } from './layout';
import { WORKFLOW_STEPS, homeOf, linkTarget, stepOf, type PanelId } from './workflow';
import { placeLabels, legsOf } from './descent';

const part = (id: string, type: string, extra = {}) => ({ id, type, name: id, diameter: 1, cd: 1, mass: 1, axialOffset: 0, ...extra }) as unknown as RocketComponent;

describe('Neon 4', () => {
  it('keeps every tool in exactly one visible tab', () => {
    const tabs = WORKFLOW_STEPS.flatMap((s) => s.panels);
    for (const id of ['parts', 'packing', ...TOOLS.map((t) => t.id)] as PanelId[]) {
      expect(tabs.filter((t) => t === homeOf(id)), id).toHaveLength(1);
      expect(() => stepOf(id)).not.toThrow();
    }
    expect(new Set(tabs).size).toBe(tabs.length);
  });
  it('opens the picture only where it helps, and the right one', () => {
    expect(WORKFLOW_STEPS.flatMap((s) => s.panels).filter(besideByDefault)).toEqual(['parts', 'mass', 'packing', 'monte-carlo']);
    expect([visualFor('mass'), visualFor('packing'), visualFor('motor'), visualFor('results'), visualFor('monte-carlo')]).toEqual(['shape', 'inside', 'inside', 'flight', 'flight']);
  });
  it('sends a recovery link to the parachutes and a design link to the parts', () => {
    expect([linkTarget('recovery'), linkTarget('mass'), linkTarget('motor')]).toEqual(['packing', 'parts', 'motor']);
  });
  it('measures the miss against the goal', () => {
    expect(goalMiss(3003, 550)).toEqual({ diff: 2453, near: false });
    expect(goalMiss(547, 550)).toEqual({ diff: -3, near: true });
    expect(goalMiss(NaN, 550)).toBeNull();
    expect(goalMiss(500, 0)).toBeNull();
  });
  it('selects the part a check is about', () => {
    const parts = [part('canard', 'trapezoidfinset'), part('fins', 'trapezoidfinset'), part('d', 'parachute', { deployRole: 'drogue' }), part('m', 'parachute', { deployRole: 'main' })];
    expect(fixTarget('rule:marginMaxCal', parts)).toEqual({ panel: 'parts', partId: 'fins' });
    expect(fixTarget('rule:driftMaxM', parts)).toEqual({ panel: 'packing', partId: 'd' });
    expect(fixTarget('landing_speed', parts)).toEqual({ panel: 'packing', partId: 'm' });
    expect(fixTarget('landing_speed', [])).toEqual({ panel: 'packing', partId: undefined });
    expect(fixTarget('static_margin', [])).toBeNull();
    expect(fixTarget('validity', parts)).toBeNull();
  });
  it('averages the fall between openings and leaves out a landing that never came', () => {
    const ev = (kind: string, t: number, altitude: number) => ({ kind, t, altitude });
    const legs = legsOf([ev('apogee_drogue', 10, 500), ev('main', 30, 200), ev('touchdown', 70, 0)]);
    expect(legs.map((l) => [l.from.kind, l.seconds, l.rate])).toEqual([['apogee_drogue', 20, 15], ['main', 40, 5]]);
    expect(legsOf([ev('apogee_drogue', 10, 500), ev('main', 30, 200)])).toHaveLength(1);
    expect(legsOf([ev('apogee_drogue', 10, 500), ev('main', 10, 500), ev('touchdown', 60, 0)])).toHaveLength(1);
  });
  it('moves labels apart instead of stacking them', () => {
    const [a, b] = placeLabels([{ x: 100, y: 100, w: 150, h: 32 }, { x: 120, y: 105, w: 150, h: 32 }], 600, 200);
    expect(Math.abs(a.y - b.y) >= 32 || Math.abs(a.x - b.x) >= 150).toBe(true);
  });
});
