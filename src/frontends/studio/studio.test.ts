import { describe, expect, it } from 'vitest';
import type { BodyTubeComponent, RocketComponent, RocketVehicle, TrapezoidFinSetComponent } from '../../core/types';
import type { ProjectEnvelope } from '../../formats/projectJson';
import type { Layout } from '../../console/viewport/layout';
import { CERTIFIED_MOTORS } from '../../propulsion/motorDatabase';
import { PRESET_NASA_STUDENT_LAUNCH } from '../../state/presets';
import { anchorFor, applyHandle, handlesFor, settle } from './handles';
import { pieces, spread, wallOutline } from './section';
import { smoothPath } from './FlightView';
import type { Vec } from './stage';

const vehicle = PRESET_NASA_STUDENT_LAUNCH;
/** Nose at 0, tubes end to end, everything else at its offset from its tube. */
function layoutOf(v: RocketVehicle): Layout {
  const parts: Record<string, { start: number; end: number; cg: number; mass: number }> = {};
  let x = 0, tube = 0;
  for (const c of v.components) {
    if (c.type === 'nosecone' || c.type === 'bodytube' || c.type === 'transition') { tube = x; parts[c.id] = { start: x, end: x + c.length, cg: x, mass: 1 }; x += c.length; }
    else { const at = tube + ((c as { axialOffset?: number }).axialOffset ?? 0); parts[c.id] = { start: at, end: at + ('rootChord' in c ? c.rootChord : 0.1), cg: at, mass: 1 }; }
  }
  return { parts, length: x, refR: 0.076, radiusAt: () => 0.076 } as unknown as Layout;
}
const layout = layoutOf(vehicle);
const byId = (cs: readonly RocketComponent[], id: string) => cs.find((c) => c.id === id)!;
const handle = (id: string, field: string) => handlesFor(vehicle.components, id, layout, layout.length / 2).find((h) => h.field === field)!;

describe('drag grips', () => {
  it('stops at the limits the inspector uses, whatever the drag asks for', () => {
    const span = handle('nsl-fins', 'span');
    expect(settle(span, 99, 0.001)).toBe(span.max);
    expect(settle(span, -99, 0.001)).toBe(span.min);
    expect(settle(span, 0.18249, 0.001)).toBeCloseTo(0.182, 9);
  });
  it('never lets a tube close on its own bore, or fins slide off their tube', () => {
    // The wall is kept while the tube shrinks, so the limit is the wall itself.
    expect(handle('nsl-bt2', 'outerDiameter').min).toBeGreaterThanOrEqual(0.0075 - 1e-9);
    expect(handle('nsl-fins', 'axialOffset').max).toBeCloseTo(1.45 - 0.32, 6);
  });
  it('keeps aft fins at the tail when their tube is dragged longer', () => {
    const at = { ...vehicle, components: vehicle.components.map((c) => (c.id === 'nsl-fins' ? { ...c, axialOffset: 1.13 } as RocketComponent : c)) };
    const next = applyHandle({ vehicle: at } as ProjectEnvelope, 'nsl-bt2', 'length', 1.6, anchorFor(at.components, 'nsl-bt2', 'length')).vehicle.components;
    expect((byId(next, 'nsl-bt2') as BodyTubeComponent).length).toBeCloseTo(1.6, 9);
    expect((byId(next, 'nsl-fins') as TrapezoidFinSetComponent).axialOffset).toBeCloseTo(1.28, 6);
  });
});

describe('cut-away', () => {
  const motor = Object.values(CERTIFIED_MOTORS)[0];
  const list = pieces(vehicle, layout, motor);
  it('shows every part once, plus the motor', () => {
    expect(list.map((p) => p.id).sort()).toEqual([...vehicle.components.map((c) => c.id), 'motor'].sort());
  });
  it('says when a packed size was never entered', () => {
    expect(list.filter((p) => p.guessed).map((p) => p.id).sort()).toEqual(['nsl-drogue', 'nsl-main']);
    const sized = { ...vehicle, components: vehicle.components.map((c) => (c.id === 'nsl-main' ? { ...c, packedLengthM: 0.3, packedDiameterM: 0.12 } as RocketComponent : c)) };
    expect(pieces(sized, layout).find((p) => p.id === 'nsl-main')).toMatchObject({ guessed: false, radius: 0.06 });
  });
  it('draws a tube wall from its real diameters', () => {
    expect(wallOutline(byId(vehicle.components, 'nsl-bt2'))).toEqual([[0, 0.076], [1.45, 0.076], [1.45, 0.0725], [0, 0.0725]]);
  });
  it('is the real layout until pulled apart, and keeps the order when it is', () => {
    const hull = list.filter((p) => p.kind === 'hull');
    expect(list.every((p) => { const d = spread(p, hull.length, 3, 0.076, 0); return d.x === 0 && d.y === 0; })).toBe(true);
    const xs = hull.map((p) => spread(p, hull.length, 3, 0.076, 1).x);
    expect(xs).toEqual([...xs].sort((a, b) => b - a));
  });
});

describe('flight path drawing', () => {
  it('smooths rounding steps without moving fast sections or the ends', () => {
    const slow = Array.from({ length: 30 }, (_, i): Vec => [Math.round(i * 0.3) / 10, 0, 0]);
    const out = smoothPath(slow);
    expect(out[0]).toEqual(slow[0]);
    expect(out[29]).toEqual(slow[29]);
    for (let i = 5; i < 25; i++) expect(Math.abs(out[i][0] - i * 0.03)).toBeLessThan(0.02);
    const fast = Array.from({ length: 10 }, (_, i): Vec => [0, i * i * 5, 0]);
    expect(smoothPath(fast)[5]).toEqual(fast[5]);
  });
});
