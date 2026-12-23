/** Cut-away solids: the far half of a hollow part, with its wall shown on the cut. */
import * as THREE from 'three';
import type { RocketComponent, RocketVehicle } from '../../core/types';
import type { MotorSpec } from '../../propulsion/motorDatabase';
import { noseR, transitionR, type Layout } from '../../console/viewport/layout';
import { cosineStations, motorAftStation } from '../../console/viewport/Vehicle3D';

type XR = [number, number];
/** Closed wall outline as (station from the part's front, radius), or null for parts that are not tubes. */
export function wallOutline(c: RocketComponent): XR[] | null {
  const tube = (len: number, od: number, id: number): XR[] => [[0, od / 2], [len, od / 2], [len, id / 2], [0, id / 2]];
  if (c.type === 'bodytube') return tube(c.length, c.outerDiameter, Math.max(0, c.innerDiameter));
  if (c.type === 'internal' && c.outerDiameter) return tube(Math.max(c.length, 0.002), c.outerDiameter, c.innerDiameter ?? 0);
  if (c.type === 'nosecone' || c.type === 'transition') {
    const outer = cosineStations(48).map((u): XR => [u * c.length, Math.max(0.0004, c.type === 'nosecone' ? noseR(c, u * c.length) : transitionR(c, u * c.length))]);
    if (!c.isHollow) return [...outer, [c.length, 0], [0, 0]];
    return [...outer, ...outer.map(([x, r]): XR => [x, Math.max(0, r - c.wallThickness)]).reverse()];
  }
  return null;
}

/** Built nose-up like the rest of the model: y = -station. */
export function sectionGeometry(outline: XR[]): { shell: THREE.BufferGeometry; face: THREE.BufferGeometry } {
  const ring = [...outline, outline[0]].map(([x, r]) => new THREE.Vector2(r, -x));
  const shell = new THREE.LatheGeometry(ring, 56, Math.PI / 2, Math.PI);
  // Lathe normals are averaged across the wall corners; flat ones keep the edges crisp.
  const flat = shell.toNonIndexed();
  flat.computeVertexNormals();
  shell.dispose();
  const half = (sign: 1 | -1) => new THREE.Shape(outline.map(([x, r]) => new THREE.Vector2(sign * r, -x)));
  return { shell: flat, face: new THREE.ShapeGeometry([half(1), half(-1)]) };
}

export type ContentKind = 'motor' | 'chute' | 'load' | 'internal';
export interface Piece {
  id: string; name: string; kind: 'hull' | 'fins' | ContentKind;
  start: number; end: number; radius: number; mass?: number;
  /** Size was never entered, so the drawn size is only a stand-in. */
  guessed: boolean;
  /** Index of the hull part it sits in. */
  host: number;
  /** How many places up it moves when the rocket is pulled apart. */
  level: number;
}

const HULL = new Set<RocketComponent['type']>(['nosecone', 'bodytube', 'transition']);

export function pieces(vehicle: RocketVehicle, layout: Layout, motor?: MotorSpec): Piece[] {
  const hull = vehicle.components.filter((c) => HULL.has(c.type) && layout.parts[c.id]).sort((a, b) => layout.parts[a.id].start - layout.parts[b.id].start);
  const hostOf = (x: number) => Math.max(0, hull.findIndex((h, i) => x <= layout.parts[h.id].end + 1e-6 || i === hull.length - 1));
  const out: Piece[] = hull.map((c, host) => {
    const p = layout.parts[c.id];
    return { id: c.id, name: c.name, kind: 'hull', start: p.start, end: p.end, radius: layout.radiusAt((p.start + p.end) / 2), mass: p.mass, guessed: false, host, level: 0 };
  });
  const inside: Piece[] = [];
  for (const c of vehicle.components) {
    const p = layout.parts[c.id];
    if (!p || HULL.has(c.type)) continue;
    const skin = layout.radiusAt(p.start + 0.001);
    if (c.type.endsWith('finset')) { out.push({ id: c.id, name: c.name, kind: 'fins', start: p.start, end: p.end, radius: skin, mass: p.mass, guessed: false, host: hostOf(p.start + 0.001), level: 0 }); continue; }
    let len = 0.1, r = skin * 0.72, guessed = false, kind: ContentKind = 'load';
    if (c.type === 'parachute') { kind = 'chute'; guessed = c.packedLengthM === undefined || c.packedDiameterM === undefined; len = c.packedLengthM ?? Math.min(0.12, skin * 4); r = c.packedDiameterM !== undefined ? c.packedDiameterM / 2 : r; }
    if (c.type === 'masscomponent') { len = c.length; guessed = c.widthM === undefined && c.heightM === undefined; r = guessed ? r : Math.max(c.widthM ?? 0, c.heightM ?? 0) / 2; }
    if (c.type === 'internal') { kind = 'internal'; len = Math.max(c.length, 0.003); guessed = c.outerDiameter === undefined; r = c.outerDiameter ? c.outerDiameter / 2 : skin * 0.4; }
    inside.push({ id: c.id, name: c.name, kind, start: p.start, end: p.start + len, radius: r, mass: p.mass, guessed, host: hostOf(p.start + len / 2), level: 1 });
  }
  const aft = motor ? motorAftStation(vehicle, layout) : null;
  if (motor && aft !== null) inside.push({ id: 'motor', name: motor.designation, kind: 'motor', start: aft - motor.length, end: aft, radius: motor.diameter / 2, mass: motor.totalMass, guessed: false, host: hostOf(aft - motor.length / 2), level: 1 });
  // Things that overlap along the rocket rise to different heights, so nothing hides anything.
  inside.sort((a, b) => a.start - b.start);
  inside.forEach((p, i) => { while (inside.slice(0, i).some((q) => q.level === p.level && q.host === p.host && q.end > p.start - 0.01 && q.start < p.end + 0.01)) p.level += 1; });
  return [...out, ...inside];
}

/** Where a piece moves when the rocket is pulled `apart` (0 closed, 1 fully open): towards the nose, and up. */
export function spread(p: Piece, hulls: number, length: number, bodyR: number, apart: number): { x: number; y: number } {
  return { x: ((hulls - 1) / 2 - p.host) * length * 0.09 * apart, y: p.level * bodyR * 2.7 * apart };
}
