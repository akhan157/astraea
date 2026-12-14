import { memo, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { Group, Vector3 } from 'three';
import { finShape, noseProfile, transitionProfile } from './Vehicle3D';
import type { LayoutSnapshot } from './layout';

type Point = [number, number, number];

// Sparse segments in model coordinates. Only the side profiles rotate to face
// the camera. End rings and planar edges stay attached to the original part.
export function outlineSegments({ vehicle, layout }: Pick<LayoutSnapshot, 'vehicle' | 'layout'>, ids: ReadonlySet<string>) {
  const fixed: Point[] = [];
  const sides: Point[] = [];
  const path = (target: Point[], points: Point[]) => {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) target.push(a, b);
    }
  };
  const ring = (y: number, r: number) => {
    path(fixed, Array.from({ length: 33 }, (_, i) => {
      const a = Math.PI * i / 16;
      return [r * Math.cos(a), y, r * Math.sin(a)];
    }));
  };
  for (const c of vehicle.components) {
    const part = layout.parts[c.id];
    if (!ids.has(c.id) || !part) continue;
    const y = layout.length - part.start;
    if (c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset' || c.type === 'freeformfinset') {
      const root = layout.radiusAt(part.start + 0.001) * 0.995;
      const perimeter = finShape(c).getPoints();
      for (let i = 0; i < c.finCount; i++) {
        const angle = i * 2 * Math.PI / c.finCount;
        const points: Point[] = perimeter.map(p => [(root + p.x) * Math.cos(angle), y + p.y, -(root + p.x) * Math.sin(angle)]);
        if (points.length) path(fixed, [...points, points[0]]);
      }
      continue;
    }
    const radius = layout.radiusAt(part.start);
    const r = c.type === 'bodytube' ? c.outerDiameter / 2
      : c.type === 'internal' ? (c.outerDiameter ?? radius * 1.2) / 2 : radius * 0.72;
    const length = c.type === 'parachute' ? Math.max(0.02, c.packedLengthM ?? 0.12)
      : c.type === 'masscomponent' ? Math.max(0.02, c.length)
      : c.type === 'internal' ? Math.max(0.003, c.length) : c.length;
    const profile = c.type === 'nosecone' ? noseProfile(c, part.start, length, layout.length)
      : c.type === 'transition' ? transitionProfile(c, part.start, length, layout.length)
      : [{ x: r, y }, { x: r, y: y - length }];
    for (const sign of [-1, 1]) path(sides, profile.map(p => [p.x * sign, p.y, 0]));
    if (c.type !== 'nosecone') ring(y, profile[0].x);
    ring(y - length, profile[profile.length - 1].x);
  }
  return { fixed, sides };
}

function Stroke({ points }: { points: Point[] }) {
  // Draw over the current surface so growth doesn't hide the old perimeter.
  return points.length ? <Line segments points={points} color="#FFD34E" lineWidth={2.25}
    transparent depthTest={false} depthWrite={false} toneMapped={false} renderOrder={10} /> : null;
}

export const LastRunOutline = memo(function LastRunOutline({ snapshot, ids }: { snapshot: LayoutSnapshot; ids: ReadonlySet<string> }) {
  const { fixed, sides } = useMemo(() => outlineSegments(snapshot, ids), [snapshot, ids]);
  const profile = useRef<Group>(null);
  const eye = useMemo(() => new Vector3(), []);
  useFrame(({ camera }) => {
    const group = profile.current;
    if (!group?.parent || !sides.length) return;
    group.parent.worldToLocal(eye.copy(camera.position));
    group.rotation.y = Math.atan2(eye.x, eye.z);
  });
  return <>
    <Stroke points={fixed} />
    <group ref={profile}><Stroke points={sides} /></group>
  </>;
}, (a, b) => a.snapshot === b.snapshot && a.ids.size === b.ids.size && [...a.ids].every(id => b.ids.has(id)));
