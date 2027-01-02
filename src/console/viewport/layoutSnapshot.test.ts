import { describe, expect, it } from 'vitest';
import type { RocketVehicle } from '../../core/types';
import { keptSnapshot, type LayoutSnapshot } from './layout';

const vehicle = (id: string) => ({ id, name: id, version: '1', components: [] }) as unknown as RocketVehicle;
const drawn = (v: RocketVehicle) => ({ vehicle: v }) as LayoutSnapshot;

const [idle, loading, candidate] = [{ loading: false, candidateSelected: false }, { loading: true, candidateSelected: false }, { loading: false, candidateSelected: true }];

describe('keptSnapshot', () => {
  it('keeps the last shape for the same rocket, and for any rocket while it loads', () => {
    const last = drawn(vehicle('a'));
    expect(keptSnapshot(last, vehicle('a'), idle)).toBe(last);
    expect(keptSnapshot(last, vehicle('b'), loading)).toBe(last);
  });
  it('does not leave one rocket drawn in place of another', () => {
    expect(keptSnapshot(drawn(vehicle('a')), vehicle('b'), idle)).toBeNull();
    expect(keptSnapshot(null, vehicle('b'), loading)).toBeNull();
  });
  it('drops the shape of an edited design while the experimental model is selected', () => {
    const v = vehicle('a');
    expect(keptSnapshot(drawn(v), v, candidate)).not.toBeNull();
    expect(keptSnapshot(drawn(v), vehicle('a'), candidate)).toBeNull();
  });
});
