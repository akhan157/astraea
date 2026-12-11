/**
 * P3: the parachute drawn during Flight playback. The open canopy comes only
 * from the run's recorded events and the engine's own drogue/main rule.
 */
import { describe, expect, it } from 'vitest';
import type { ParachuteComponent, RocketComponent } from '../../core/types';
import { canopyAnimationProfile, canopyAt, canopyGeometry, canopyPoints, canopyStateAt, DROGUE_HANDOFF_S } from './canopy';
import { envelopeRadius } from './framing';

const chute = (id: string, diameter: number, deployRole?: ParachuteComponent['deployRole']): ParachuteComponent => ({
  id, name: id, type: 'parachute', diameter, cd: 1, mass: 0.1, axialOffset: 0.1, materialId: 'cardboard', ...(deployRole ? { deployRole } : {}),
});
const TUBE: RocketComponent = { id: 't', name: 'T', type: 'bodytube', length: 1, outerDiameter: 0.1, innerDiameter: 0.097, materialId: 'cardboard' };
const EVENTS = [{ kind: 'rail_exit', t: 0.5 }, { kind: 'apogee_drogue', t: 11.6 }, { kind: 'main', t: 27.8 }, { kind: 'touchdown', t: 68.6 }];

describe('canopyAt', () => {
  const parts = [TUBE, chute('small', 0.6), chute('big', 2.4)];

  it('shows nothing before apogee, the drogue after it and the main after the main event', () => {
    expect(canopyAt(EVENTS, 5, parts)).toBeNull();
    expect(canopyAt(EVENTS, 11.6, parts)).toEqual({ role: 'drogue', diameterM: 0.6, name: 'small' });
    expect(canopyAt(EVENTS, 27.8, parts)).toEqual({ role: 'main', diameterM: 2.4, name: 'big' });
    expect(canopyAt(EVENTS, 60, parts)?.role).toBe('main');
  });

  it('follows declared roles, so a reordered pair draws the right canopy', () => {
    const swapped = [TUBE, chute('big', 2.4, 'main'), chute('small', 0.6, 'drogue')];
    expect(canopyAt(EVENTS, 15, swapped)?.diameterM).toBe(0.6);
    expect(canopyAt(EVENTS, 30, swapped)?.diameterM).toBe(2.4);
  });

  it('draws only what the run recorded and the design can name', () => {
    // No main event recorded: the drogue stays the drawn canopy.
    expect(canopyAt(EVENTS.filter((e) => e.kind !== 'main'), 40, parts)?.role).toBe('drogue');
    // No chute, no time, or a role clash: nothing is drawn.
    expect(canopyAt(EVENTS, 30, [TUBE])).toBeNull();
    expect(canopyAt(EVENTS, undefined, parts)).toBeNull();
    expect(canopyAt(EVENTS, 30, [TUBE, chute('a', 1, 'main'), chute('b', 1, 'main')])).toBeNull();
  });
});

describe('canopy geometry', () => {
  it('is to scale and clears the rocket in every attitude', () => {
    const r = envelopeRadius(1.485, 0.256);
    const g = canopyGeometry(2.4, r);
    expect(g.radius).toBeCloseTo(1.2, 9);
    // The rim sits above the pose-invariant sphere, so no pose pokes through.
    expect(g.rimY - g.radius).toBeCloseTo(r, 9);
    const points = canopyPoints(g, 8);
    expect(points).toHaveLength(9);
    expect(Math.max(...points.map((p) => p.y))).toBeCloseTo(g.rimY + g.radius, 9);
    expect(Math.max(...points.map((p) => Math.hypot(p.x, p.z)))).toBeCloseTo(1.2, 9);
  });
});

describe('canopyAnimationProfile & canopyStateAt', () => {
  const parts = [TUBE, chute('small', 0.6), chute('big', 2.4)];

  it('progresses smoothly through ejection, line-stretch, inflation overshoot, and steady open', () => {
    const p0 = canopyAnimationProfile(0, 'main');
    const pStretch = canopyAnimationProfile(0.25, 'main');
    const pInflate = canopyAnimationProfile(0.65, 'main');
    const pPeak = canopyAnimationProfile(0.95, 'main');
    const pOpen = canopyAnimationProfile(2.5, 'main');

    expect(p0.phase).toBe('ejection');
    expect(p0.lineExtension).toBe(0);
    expect(p0.inflation).toBeLessThan(0.2);
    expect(p0.puffProgress).toBe(0);

    expect(pStretch.phase).toBe('line-stretch');
    expect(pStretch.lineExtension).toBeGreaterThan(0.5);
    expect(pStretch.inflation).toBeLessThan(0.25);

    expect(pInflate.phase).toBe('inflating');
    expect(pInflate.lineExtension).toBe(1);
    expect(pInflate.inflation).toBeGreaterThan(pStretch.inflation);
    expect(pInflate.verticalStretch).toBeLessThan(p0.verticalStretch);

    // Elastic opening overshoot briefly exceeds 1.0 before settling cleanly.
    expect(pPeak.inflation).toBeGreaterThan(1.0);

    expect(pOpen.phase).toBe('open');
    expect(pOpen.puffProgress).toBeNull();
    expect(pOpen.inflation).toBeCloseTo(1, 2);
    expect(pOpen.verticalStretch).toBeCloseTo(1, 6);
    expect(pOpen.breathe).toBeGreaterThan(0.97);
    expect(pOpen.breathe).toBeLessThan(1.03);
  });

  it('retains a fading previousDrogue during main deployment handoff and drops it after DROGUE_HANDOFF_S', () => {
    const earlyMain = canopyStateAt(EVENTS, 27.8 + 0.1, parts)!;
    expect(earlyMain.role).toBe('main');
    expect(earlyMain.phase).toBe('ejection');
    expect(earlyMain.previousDrogue).not.toBeNull();
    expect(earlyMain.previousDrogue!.diameterM).toBe(0.6);
    expect(earlyMain.previousDrogue!.fade).toBeGreaterThan(0.9);

    const midMain = canopyStateAt(EVENTS, 27.8 + 0.5, parts)!;
    expect(midMain.previousDrogue).not.toBeNull();
    expect(midMain.previousDrogue!.fade).toBeLessThan(earlyMain.previousDrogue!.fade);

    const settledMain = canopyStateAt(EVENTS, 27.8 + DROGUE_HANDOFF_S + 0.4, parts)!;
    expect(settledMain.previousDrogue).toBeNull();
    expect(settledMain.phase).toBe('open');
  });
});
