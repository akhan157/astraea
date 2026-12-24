/**
 * How the rocket comes apart and hangs under its parachutes. The simulation
 * records one point and flies the parachute as drag on it, so it says nothing
 * about how the parts hang: this is a drawing, built from where the parachutes
 * are packed and which hull parts meet there. The place, height and moment of
 * each opening are the recorded ones.
 */
import * as THREE from 'three';
import type { RocketVehicle } from '../../core/types';
import type { Layout } from '../../console/viewport/layout';
import { resolveRecoveryChutes } from '../../sim/parachuteRoles';
import { ease } from './motion';

const HULL = new Set(['nosecone', 'bodytube', 'transition']);

export interface Piece { id: string; from: number; to: number; ids: Set<string> }
export interface Breakup { pieces: Piece[]; /** Station the airframe parts at, by event. Null when it stays whole. */ drogue: number | null; main: number | null; length: number }

/** Cut the airframe at the hull joint nearest each packed parachute. Two cuts are never so close that only a coupler is left between them. */
export function breakupOf(vehicle: RocketVehicle, layout: Layout): Breakup {
  const hull = vehicle.components.filter((c) => HULL.has(c.type) && layout.parts[c.id]).map((c) => layout.parts[c.id]).sort((a, b) => a.start - b.start);
  const joints = hull.slice(1).map((p) => p.start).filter((s) => s > 1e-6 && s < layout.length - 1e-6);
  const chutes = resolveRecoveryChutes(vehicle.components);
  const near = (id: string | undefined, but: number | null) => {
    const part = id === undefined ? undefined : layout.parts[id];
    if (!part) return null;
    const mid = (part.start + part.end) / 2;
    const open = joints.filter((j) => but === null || Math.abs(j - but) > layout.length * 0.06).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    return open[0] ?? but;
  };
  const drogue = chutes.ok ? near(chutes.drogue?.id, null) : null;
  const main = !chutes.ok ? null : chutes.main?.id === chutes.drogue?.id ? drogue : near(chutes.main?.id, drogue);
  const stations = [0, ...[...new Set([drogue, main])].filter((s): s is number => s !== null).sort((a, b) => a - b), layout.length];
  const pieces = stations.slice(1).map((to, i) => ({ id: `${i}`, from: stations[i], to, ids: new Set<string>() }));
  for (const c of vehicle.components) {
    const p = layout.parts[c.id];
    if (!p) continue;
    const mid = (p.start + p.end) / 2;
    (pieces.find((s) => mid < s.to) ?? pieces[pieces.length - 1]).ids.add(c.id);
  }
  return { pieces, drogue, main, length: layout.length };
}

export interface Pose { at: THREE.Vector3; turn: THREE.Quaternion }
/** Everything relative to the recorded point, metres, up = +Y. `knot` is where the parachute ties on. */
export interface Hang { pieces: Pose[]; knot: THREE.Vector3 }

const UP = new THREE.Vector3(0, 1, 0);

/** A point at `station` on a piece, given the pose of the piece's middle. */
export const stationOn = (piece: Piece, pose: Pose, station: number): THREE.Vector3 =>
  new THREE.Vector3(0, (piece.from + piece.to) / 2 - station, 0).applyQuaternion(pose.turn).add(pose.at);

/** Before anything opens: one rigid airframe about its middle. */
export function wholePose(b: Breakup, turn: THREE.Quaternion): Pose[] {
  return b.pieces.map((p) => ({ at: new THREE.Vector3(0, b.length / 2 - (p.from + p.to) / 2, 0).applyQuaternion(turn).add(new THREE.Vector3(0, b.length / 2, 0)), turn: turn.clone() }));
}

/** Pieces that have not parted from each other yet move as one. */
function groupsOf(b: Breakup, mainOpen: boolean): Piece[][] {
  const cuts = [b.drogue, mainOpen ? b.main : null].filter((s): s is number => s !== null);
  const groups: Piece[][] = [];
  b.pieces.forEach((p, i) => { if (i === 0 || cuts.includes(p.from)) groups.push([p]); else groups[groups.length - 1].push(p); });
  return groups;
}

/** Hanging from a parachute tied on at the cut that opened for it. */
export function hangPose(b: Breakup, role: 'drogue' | 'main', t: number, mainOpen: boolean): Hang {
  const cut = role === 'main' ? b.main : b.drogue;
  const groups = groupsOf(b, mainOpen);
  const span = (g: Piece[]) => [g[0].from, g[g.length - 1].to] as const;
  const fore = cut === null ? [] : groups.filter((g) => span(g)[1] <= cut + 1e-9).reverse();
  const aft = groups.filter((g) => !fore.includes(g));
  const gap = b.length * 0.14;
  const drop = (chain: Piece[][]) => chain.reduce((sum, g) => sum + gap + span(g)[1] - span(g)[0], 0);
  // The shorter side rides high on its cord, so the two sides never knock together.
  const foreHigh = drop(fore) <= drop(aft);
  const poses = new Map<Piece, Pose>();
  let low = 0;
  for (const [chain, down, side] of [[fore, true, 1], [aft, false, -1]] as const) {
    let from = new THREE.Vector3();
    const high = (chain === fore) === foreHigh;
    const other = chain === fore ? aft : fore;
    chain.forEach((g, level) => {
      const cord = level === 0 && !high && other.length > 0 ? drop(other) + gap : gap * 1.6;
      // A slow swing, each part lagging the one above it.
      const lag = t * 1.25 - level * 0.7 - (down ? 0.9 : 0);
      const swing = new THREE.Vector3(Math.sin(lag) * 0.07 + side * (high && level === 0 ? 0.16 : 0.03), -1, Math.cos(lag * 0.83) * 0.06).normalize();
      const lean = new THREE.Vector3(Math.sin(lag - 0.5) * 0.1, -1, Math.cos(lag * 0.83 - 0.5) * 0.09).normalize();
      const [a, z] = span(g);
      const top = from.clone().addScaledVector(swing, cord);
      const end = top.clone().addScaledVector(lean, z - a);
      const turn = new THREE.Quaternion().setFromUnitVectors(UP, down ? lean : lean.clone().negate());
      turn.multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.sin(t * 0.31 + side) * 1.4));
      for (const p of g) {
        const along = down ? z - (p.from + p.to) / 2 : (p.from + p.to) / 2 - a;
        poses.set(p, { at: top.clone().addScaledVector(lean, along), turn });
      }
      low = Math.min(low, end.y);
      from = end;
    });
  }
  // The recorded height is the lowest part's, so the drawing touches the ground exactly when the run does.
  const lift = new THREE.Vector3(0, -low, 0);
  poses.forEach((p) => p.at.add(lift));
  return { pieces: b.pieces.map((p) => poses.get(p)!), knot: lift.clone() };
}

/** Lying on the ground downwind of one another, a moment after touchdown. */
export function restPose(b: Breakup, along: THREE.Vector3, radius: number, ground: (x: number, z: number) => number): Pose[] {
  let reach = 0;
  return [...b.pieces].reverse().map((p, i) => {
    const len = p.to - p.from;
    const at = along.clone().multiplyScalar(reach + len / 2);
    reach += len + b.length * 0.18;
    at.y = ground(at.x, at.z) + radius;
    const dir = along.clone().applyAxisAngle(UP, [0.35, -0.5, 0.2][i % 3]);
    return { at, turn: new THREE.Quaternion().setFromUnitVectors(UP, dir) };
  }).reverse();
}

export function mix(a: Pose, b: Pose, k: number): Pose {
  return { at: a.at.clone().lerp(b.at, k), turn: a.turn.clone().slerp(b.turn, k) };
}

/** Seconds for the parts to swing from one arrangement to the next. */
export const SWING_S = 2.2;

export interface Moment { t: number; drogueAt: number | null; mainAt: number | null; /** Recorded attitude now, and when the first parachute opened. */ turn: THREE.Quaternion; turnAtOpen: THREE.Quaternion }

/** The drawing at a moment. Null `knot` while nothing is open. */
export function arrange(b: Breakup, m: Moment): { pieces: Pose[]; cords: [THREE.Vector3, THREE.Vector3][]; knot: THREE.Vector3 | null } {
  const under = m.drogueAt !== null && m.t >= m.drogueAt;
  const onMain = m.mainAt !== null && m.t >= m.mainAt;
  if (!under && !onMain) return { pieces: wholePose(b, m.turn), cords: [], knot: null };
  const settle = (h: Hang, from: Pose[], knotFrom: THREE.Vector3, k: number, parted: boolean) => {
    const pieces: Pose[] = [];
    for (const g of groupsOf(b, parted)) {
      const at = pieces.length, mid = (g[0].from + g[g.length - 1].to) / 2;
      const middle = (all: Pose[]): Pose => ({ at: stationOn(g[0], all[at], mid), turn: all[at].turn });
      const now = mix(middle(from), middle(h.pieces), k);
      for (const p of g) pieces.push({ at: new THREE.Vector3(0, mid - (p.from + p.to) / 2, 0).applyQuaternion(now.turn).add(now.at), turn: now.turn });
    }
    return { pieces, knot: knotFrom.clone().lerp(h.knot, k) };
  };
  const whole = wholePose(b, m.turnAtOpen);
  const cutPoint = (cut: number | null) => { const i = Math.max(0, b.pieces.findIndex((p) => cut !== null && Math.abs(p.from - cut) < 1e-9)); return stationOn(b.pieces[i], whole[i], cut ?? 0); };
  let now: { pieces: Pose[]; knot: THREE.Vector3 } | null = null;
  if (under) {
    now = settle(hangPose(b, 'drogue', m.t, false), whole, cutPoint(b.drogue), ease((m.t - m.drogueAt!) / SWING_S), false);
  }
  if (onMain) {
    now = settle(hangPose(b, 'main', m.t, true), now?.pieces ?? whole, now?.knot ?? cutPoint(b.main), ease((m.t - m.mainAt!) / SWING_S), true);
  }
  return { ...now!, cords: cordsFor(b, now!, onMain ? 'main' : 'drogue') };
}

/** Which ends are tied to which, read off the current poses so a cord always meets its parts. */
export function cordsFor(b: Breakup, now: { pieces: Pose[]; knot: THREE.Vector3 }, role: 'drogue' | 'main'): [THREE.Vector3, THREE.Vector3][] {
  const cut = role === 'main' ? b.main : b.drogue;
  if (cut === null) return [[now.knot, stationOn(b.pieces[0], now.pieces[0], 0)]];
  const cords: [THREE.Vector3, THREE.Vector3][] = [];
  b.pieces.slice(1).forEach((p, i) => {
    const fore = stationOn(b.pieces[i], now.pieces[i], p.from), aft = stationOn(p, now.pieces[i + 1], p.from);
    if (Math.abs(p.from - cut) < 1e-9) cords.push([now.knot, fore], [now.knot, aft]);
    else if (role === 'main') cords.push([fore, aft]);
  });
  return cords;
}
