/**
 * Which dimensions of a part can be dragged, where each grip sits in the scene,
 * and what a drag may do. Limits are the inspector's own, so a grip can never
 * make a shape the fields would refuse.
 */
import { keepTubeWall, minTubeOuterDiameter } from '../../state/componentOps';
import type { RocketComponent } from '../../core/types';
import type { ProjectEnvelope } from '../../formats/projectJson';
import type { Layout } from '../../console/viewport/layout';
import { SPECS } from '../../console/shell/Inspector';
import { captureTubeAnchor, parentAxialBounds, tubeLengthFloor, tubeLengthPatches, type TubeAnchor } from '../../console/shell/partBounds';

export type P3 = [number, number, number];
export interface Handle {
  field: string; label: string;
  /** Grip position, and the far end of its dimension line, in scene metres. */
  at: P3; from: P3;
  /** Direction that makes the value larger. */
  axis: P3;
  /** Value change per metre dragged along `axis`. */
  gain: number;
  value: number; min: number; max: number;
  /** Side of the grip its label sits on. */
  side: 'left' | 'right' | 'up' | 'down';
}

const AFT: P3 = [-1, 0, 0];
const UP: P3 = [0, 1, 0];

/** Angle of the drawn fin that points most nearly up, so its grips are never behind the body. */
export function topFinAngle(count: number): number {
  let best = 0, score = -Infinity;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const s = -Math.cos(a) - Math.sin(a) * 0.2;
    if (s > score) { score = s; best = a; }
  }
  return best;
}

export function handlesFor(components: readonly RocketComponent[], id: string, layout: Layout, noseX: number): Handle[] {
  const index = components.findIndex((c) => c.id === id);
  const c = components[index];
  const part = c && layout.parts[id];
  if (!c || !part) return [];
  const x = (station: number) => noseX - station;
  const { start, end } = part;
  const make = (field: string, h: Omit<Handle, 'field' | 'label' | 'value' | 'min' | 'max'>): Handle => {
    const spec = SPECS[c.type].flatMap((g) => g.fields).find((f) => f.field === field)!;
    let min = spec.min ?? 0, max = spec.max ?? 10;
    if (c.type === 'bodytube' && field === 'length') { min = Math.max(min, tubeLengthFloor(components, index)); max = Math.max(max, min); }
    if (c.type === 'bodytube' && field === 'outerDiameter') min = Math.max(min, minTubeOuterDiameter(c));
    if (field === 'axialOffset') max = Math.min(max, parentAxialBounds(components, index, c)?.offsetMax ?? max);
    return { field, label: field === 'axialOffset' ? 'Position' : spec.label, value: Number((c as unknown as Record<string, unknown>)[field]), min, max: Math.max(min, max), ...h };
  };
  const front = (station: number, r: number): P3 => [x(station), 0, r];
  const top = (station: number, r: number): P3 => [x(station), r, 0];
  switch (c.type) {
    case 'nosecone': {
      const r = c.baseDiameter / 2;
      return [
        make('length', { at: front(end, r), from: front(start, r), axis: AFT, gain: 1, side: 'down' }),
        make('baseDiameter', { at: top(end - c.length * 0.02, r), from: [x(end - c.length * 0.02), -r, 0], axis: UP, gain: 2, side: 'up' }),
      ];
    }
    case 'bodytube': {
      const r = c.outerDiameter / 2, mid = (start + end) / 2;
      return [
        make('length', { at: front(end, r), from: front(start, r), axis: AFT, gain: 1, side: 'down' }),
        make('outerDiameter', { at: top(mid, r), from: [x(mid), -r, 0], axis: UP, gain: 2, side: 'up' }),
      ];
    }
    case 'transition': {
      const f = c.foreDiameter / 2, a = c.aftDiameter / 2;
      return [
        make('length', { at: front(end, a), from: front(start, f), axis: AFT, gain: 1, side: 'down' }),
        make('foreDiameter', { at: top(start, f), from: [x(start), -f, 0], axis: UP, gain: 2, side: 'right' }),
        make('aftDiameter', { at: top(end, a), from: [x(end), -a, 0], axis: UP, gain: 2, side: 'left' }),
      ];
    }
    case 'trapezoidfinset': case 'ellipticalfinset': case 'freeformfinset': {
      const angle = topFinAngle(c.finCount);
      const u: P3 = [0, -Math.cos(angle), -Math.sin(angle)];
      const r = layout.radiusAt(start + 0.001);
      const at = (station: number, out: number): P3 => [x(station), u[1] * (r + out), u[2] * (r + out)];
      const position = make('axialOffset', { at: at(start, 0), from: at(start, 0), axis: AFT, gain: 1, side: 'right' });
      if (c.type === 'freeformfinset') return [position];
      if (c.type === 'ellipticalfinset') return [
        make('span', { at: at(start + c.rootChord / 2, c.span), from: at(start + c.rootChord / 2, 0), axis: u, gain: 1, side: 'up' }),
        make('rootChord', { at: at(start + c.rootChord, 0), from: at(start, 0), axis: AFT, gain: 1, side: 'left' }),
        position,
      ];
      const lead = start + c.sweepLength;
      return [
        make('span', { at: at(lead + c.tipChord / 2, c.span), from: at(lead + c.tipChord / 2, 0), axis: u, gain: 1, side: 'up' }),
        make('sweepLength', { at: at(lead, c.span), from: at(start, c.span), axis: AFT, gain: 1, side: 'right' }),
        make('tipChord', { at: at(lead + c.tipChord, c.span), from: at(lead, c.span), axis: AFT, gain: 1, side: 'left' }),
        make('rootChord', { at: at(start + c.rootChord, 0), from: at(start, 0), axis: AFT, gain: 1, side: 'left' }),
        position,
      ];
    }
    default: {
      const r = layout.radiusAt(start);
      return [make('axialOffset', { at: front(start, r), from: front(start, r), axis: AFT, gain: 1, side: 'up' })];
    }
  }
}

/** Snap to a whole step in the shown unit, then to the limits. */
export function settle(h: Pick<Handle, 'min' | 'max'>, value: number, step: number): number {
  const snapped = Math.round(value / step) * step;
  return Number(Math.min(h.max, Math.max(h.min, snapped)).toFixed(7));
}

export function anchorFor(components: readonly RocketComponent[], id: string, field: string): TubeAnchor | null {
  return field === 'length' ? captureTubeAnchor(components, components.findIndex((c) => c.id === id)) : null;
}

/** The same edit the inspector makes: a tube takes its aft fins with it in one undo step. */
export function applyHandle(project: ProjectEnvelope, id: string, field: string, value: number, anchor: TubeAnchor | null): ProjectEnvelope {
  const { components } = project.vehicle;
  const index = components.findIndex((c) => c.id === id);
  if (index < 0) return project;
  const patches = anchor
    ? new Map(tubeLengthPatches(components, index, anchor, value).map((p) => [p.id, p.patch as Partial<RocketComponent>]))
    : new Map([[id, keepTubeWall(components.find((c) => c.id === id)!, { [field]: value } as Partial<RocketComponent>)]]);
  return { ...project, vehicle: { ...project.vehicle, components: components.map((c) => (patches.has(c.id) ? ({ ...c, ...patches.get(c.id) } as RocketComponent) : c)) } };
}
