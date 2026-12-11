import { describe, expect, it } from 'vitest';
import type { BodyTubeComponent, RocketComponent, TrapezoidFinSetComponent } from '../../core/types';
import { captureTubeAnchor, isAftAnchoredFin, tubeLengthFloor, tubeLengthPatches } from './partBounds';

const tube = (id: string, length: number): BodyTubeComponent => ({
  id, name: 'Tube', type: 'bodytube', length, outerDiameter: 0.1, innerDiameter: 0.096, materialId: 'fiberglass',
});

const fin = (id: string, axialOffset: number, rootChord: number): TrapezoidFinSetComponent => ({
  id, name: id, type: 'trapezoidfinset', finCount: 4, rootChord, tipChord: rootChord * 0.5, span: 0.08,
  sweepLength: 0.02, thickness: 0.003, crossSection: 'rounded', axialOffset, materialId: 'carbonfiber',
});

describe('partBounds forward canard vs aft fin anchoring', () => {
  it('classifies fins in the aft half as aft-anchored and forward canards as front-anchored', () => {
    const canard = fin('canard', 0.05, 0.08);
    const tail = fin('tail', 0.75, 0.2);
    expect(isAftAnchoredFin(canard, 1.0)).toBe(false);
    expect(isAftAnchoredFin(tail, 1.0)).toBe(true);
  });

  it('keeps Forward Canards front-anchored while sliding tail fins when lengthening a tube', () => {
    const components: RocketComponent[] = [
      tube('t1', 1.0),
      fin('canard', 0.05, 0.08),
      fin('tail', 0.78, 0.2),
    ];
    const anchor = captureTubeAnchor(components, 0)!;
    expect(anchor.fins.map((f) => f.id)).toEqual(['tail']);

    const patches = tubeLengthPatches(components, 0, anchor, 1.4);
    expect(patches).toEqual([
      { id: 't1', patch: { length: 1.4 } },
      { id: 'tail', patch: { axialOffset: 1.18 } },
    ]);
    // Canard stays front-anchored; tail floor is 1.0 - 0.78 = 0.22 m, canard end is 0.13 m.
    expect(tubeLengthFloor(components, 0)).toBeCloseTo(0.22, 9);
  });

  it('includes internal parts in tubeLengthFloor', () => {
    const components: RocketComponent[] = [
      tube('t1', 1.0),
      { id: 'int1', name: 'Coupler', type: 'internal', part: 'tubecoupler', length: 0.12, outerDiameter: 0.095, innerDiameter: 0.09, axialOffset: 0.4, materialId: 'cardboard' },
    ];
    expect(tubeLengthFloor(components, 0)).toBeCloseTo(0.52, 9);
  });
});
