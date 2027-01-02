/** Inside: the rocket cut in half lengthways, everything named in place, and a slider that pulls it apart. */
import { useEffect, useMemo, useState } from 'react';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import type { EllipticalFinSetComponent, FreeformFinSetComponent, TrapezoidFinSetComponent } from '../../core/types';
import { finExtrudeGeometry } from '../../console/viewport/Vehicle3D';
import { resolvePartAppearance, vehicleBounds } from '../../console/viewport/appearance';
import { useUnits } from '../../console/hooks';
import { show } from '../../console/kit/units';
import type { ToolId } from '../tools';
import { CameraRig, Label, Stage, StudioLight, useStageRocket, type Box, type Vec } from './stage';
import { pieces, sectionGeometry, spread, wallOutline, type Piece } from './section';

const SIDE: Vec = [0.1, 0.24, 1];
const CONTENT: Record<string, string> = { motor: '#c8553d', chute: '#d99a2b', load: '#4f7fb5', internal: '#8b8f86' };
const KIND: Record<Piece['kind'], string> = { hull: '', fins: '', motor: 'Motor', chute: 'Parachute', load: 'Load', internal: 'Internal part' };
type Fin = TrapezoidFinSetComponent | EllipticalFinSetComponent | FreeformFinSetComponent;

function Section({ outline, color, on }: { outline: [number, number][]; color: string; on: boolean }) {
  const geo = useMemo(() => sectionGeometry(outline), [outline]);
  useEffect(() => () => { geo.shell.dispose(); geo.face.dispose(); }, [geo]);
  const edge = useMemo(() => [1, -1].map((side) => [...outline, outline[0]].map(([x, r]): Vec => [side * r, -x, 0.0004])), [outline]);
  return <>
    {/* A real wall is often thinner than a pixel; the drawn line keeps the cut visible. */}
    {edge.map((points, i) => <Line key={i} points={points} color={on ? '#0b7f9d' : '#1f2a33'} lineWidth={1.7} />)}
    <mesh geometry={geo.shell}><meshStandardMaterial color={color} roughness={0.62} metalness={0.05} side={THREE.DoubleSide} emissive={on ? '#0e8fb0' : '#000'} emissiveIntensity={0.45} /></mesh>
    <mesh geometry={geo.face} position={[0, 0, 0.0002]}><meshBasicMaterial color={on ? '#0b7f9d' : '#1f2a33'} side={THREE.DoubleSide} toneMapped={false} /></mesh>
  </>;
}

function BackFins({ c, r, color, on }: { c: Fin; r: number; color: string; on: boolean }) {
  const geo = useMemo(() => finExtrudeGeometry(c, r), [c, r]);
  useEffect(() => () => geo.dispose(), [geo]);
  // The cut removes the near half, and the fins on it.
  const angles = Array.from({ length: c.finCount }, (_, i) => (i / c.finCount) * Math.PI * 2).filter((a) => -Math.sin(a) < 0.1);
  return <>{angles.map((a) => <mesh key={a} geometry={geo} rotation={[0, a, 0]}><meshStandardMaterial color={color} roughness={0.6} emissive={on ? '#0e8fb0' : '#000'} emissiveIntensity={0.45} /></mesh>)}</>;
}

/** Model skins are often near black; a cut-away needs them light enough to read the inside against. */
function lift(hex: string): string {
  const c = new THREE.Color(hex), hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return `#${c.setHSL(hsl.h, Math.min(hsl.s, 0.35), 0.56 + hsl.l * 0.3).getHexString()}`;
}

export function InsideView({ openTool, focus }: { openTool: (id: ToolId) => void; focus: { id: string | null; n: number } }) {
  const { s, snapshot, noseX, fit, motor } = useStageRocket();
  const units = useUnits();
  const [apart, setApart] = useState(0);
  const layout = snapshot?.layout, vehicle = snapshot?.vehicle;
  const list = useMemo(() => (vehicle && layout ? pieces(vehicle, layout, motor) : []), [vehicle, layout, motor]);
  const outlines = useMemo(() => new Map((vehicle?.components ?? []).map((c) => [c.id, wallOutline(c)])), [vehicle]);
  const length = layout?.length ?? 1, bodyR = layout?.refR ?? 0.05;
  const reach = snapshot ? vehicleBounds(snapshot.vehicle, snapshot.layout).radius : 0.1;
  const hulls = list.filter((p) => p.kind === 'hull').length;
  const levels = Math.max(1, ...list.map((p) => p.level));
  // Framed for fully open, so pulling it apart never needs a camera move.
  const wide = length * (0.5 + 0.045 * Math.max(0, hulls - 1));
  const mid = noseX - length / 2;
  const open = apart > 0.02;
  const box: Box = { min: [mid - (open ? wide : length / 2), -reach * 1.5, -reach], max: [mid + (open ? wide : length / 2), open ? Math.max(reach, levels * bodyR * 2.7 + bodyR) : reach * 1.5, reach * 0.2] };
  const f = list.find((p) => p.id === focus.id);
  const shot: Box = f ? { min: [noseX - f.end, -f.radius, -f.radius], max: [noseX - f.start, f.radius, 0] } : box;
  const mass = (kg?: number) => { if (kg === undefined) return null; const t = show(kg, 'mass', units); return `${t.text} ${t.unit}`; };
  const pick = (p: Piece) => { if (p.id === 'motor') openTool('motor'); else s.set({ selectedId: p.id }); };
  const guessed = list.filter((p) => p.guessed);

  return (
    <div className="st-fill">
      <Stage className="st-inside" label="Cut-away view of the rocket" onMiss={() => s.set({ selectedId: null })}
        overlay={<>
          {/* Keep both rows of labels clear of the fins. */}
          <Label id="clear" lane="top" at={[noseX - length, reach * 0.8, 0]}>{null}</Label>
          <Label id="clear-below" lane="bottom" at={[noseX - length, -reach * 0.8, 0]}>{null}</Label>
          {list.map((p) => {
          const d = spread(p, hulls, length, bodyR, apart);
          const below = p.kind === 'hull' || p.kind === 'fins';
          const at: Vec = [noseX - (p.start + p.end) / 2 + d.x, d.y + (below ? -p.radius : p.radius), 0];
          return (
            <Label key={p.id} id={`part:${p.id}`} at={at} lane={below ? 'bottom' : 'top'} className="st-part" style={{ '--tone': below ? 'var(--st-ink)' : CONTENT[p.kind] } as React.CSSProperties}>
              <button type="button" aria-pressed={s.selectedId === p.id} onClick={() => pick(p)} onPointerEnter={() => s.set({ hoverId: p.id })} onPointerLeave={() => s.set({ hoverId: null })}>
                <b>{p.name}</b><span>{[KIND[p.kind], mass(p.mass), p.guessed && 'size not entered'].filter(Boolean).join(', ')}</span>
              </button>
            </Label>
          );
        })}
        </>}>
        <StudioLight level={0.55} />
        <CameraRig shot={{ key: `${vehicle?.id ?? ''}|${fit}|${open}|${focus.id ?? ''}|${focus.n}`, box: shot, dir: SIDE, fill: f ? 0.4 : 0.82, inset: { top: 20, bottom: 110 } }} />
        <hemisphereLight args={['#ffffff', '#8f9a9c', 0.75]} />
        <directionalLight position={[1, -3, 3]} intensity={1.5} />
        {vehicle && layout && list.map((p) => {
          const c = vehicle.components.find((v) => v.id === p.id);
          const d = spread(p, hulls, length, bodyR, apart);
          const on = s.selectedId === p.id || s.hoverId === p.id;
          const outline = outlines.get(p.id);
          const skin = c ? lift(resolvePartAppearance(c).color) : '#999';
          const mids = noseX - (p.start + p.end) / 2;
          return (
            <group key={p.id} position={[d.x, d.y, 0]} onClick={(e) => { e.stopPropagation(); pick(p); }} onPointerOver={(e) => { e.stopPropagation(); s.set({ hoverId: p.id }); }} onPointerOut={() => s.set({ hoverId: null })}>
              <group rotation={[0, 0, -Math.PI / 2]} position={[noseX - p.start, 0, 0]}>
                {p.kind === 'fins' ? <BackFins c={c as Fin} r={p.radius} color={skin} on={on} />
                  : outline ? <Section outline={outline} color={p.kind === 'internal' ? CONTENT.internal : skin} on={on} />
                    : (
                      <mesh position={[0, -(p.end - p.start) / 2, 0]}>
                        <cylinderGeometry args={[p.radius, p.radius, p.end - p.start, 48]} />
                        <meshStandardMaterial color={CONTENT[p.kind]} roughness={p.kind === 'motor' ? 0.35 : 0.8} metalness={p.kind === 'motor' ? 0.25 : 0} transparent={p.guessed} opacity={p.guessed ? 0.5 : 1} emissive={on ? '#0e8fb0' : '#000'} emissiveIntensity={0.5} />
                      </mesh>
                    )}
              </group>
              {p.level > 0 && open && <Line points={[[mids, -p.radius, 0], [mids, -d.y, 0]]} color="#1f2a33" lineWidth={1} transparent opacity={0.4} />}
            </group>
          );
        })}
        <Line points={[[mid - wide * 1.05, 0, 0], [mid + wide * 1.05, 0, 0]]} color="#1f2a33" lineWidth={1} dashed dashSize={length * 0.02} gapSize={length * 0.01} transparent opacity={0.35} />
      </Stage>
      <div className="st-apart">
        <label htmlFor="st-apart">Pull apart</label>
        <input id="st-apart" type="range" min={0} max={1} step={0.01} value={apart} onChange={(e) => setApart(e.target.valueAsNumber)} />
      </div>
      {guessed.length > 0 && <p className="st-aside">See-through parts have no size entered yet, so they are drawn at a stand-in size.</p>}
    </div>
  );
}
