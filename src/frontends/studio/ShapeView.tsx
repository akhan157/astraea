/**
 * Shape: the rocket on a studio floor, resized by pulling on it. The balance
 * line on the floor shows where it balances, where the air pushes, and the
 * stretch it should balance in.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useThree } from '@react-three/fiber';
import { ContactShadows, Line } from '@react-three/drei';
import * as THREE from 'three';
import { VehicleModel } from '../../console/viewport/Vehicle3D';
import { vehicleBounds } from '../../console/viewport/appearance';
import { MARGIN_MAX, MARGIN_MIN } from '../../console/data/adapter';
import { stabilityAdvice } from '../../console/data/liftoffStability';
import { useSizingGesture } from '../../console/shell/sizingGesture';
import { useWS } from '../../console/store';
import { useLiftoffStability, useUnits } from '../../console/hooks';
import { show, toSI } from '../../console/kit/units';
import { C } from '../../console/kit/theme';
import { PartContextMenu } from '../../console/viewport/Viewport';
import { CameraRig, Label, Stage, StudioLight, useStageRocket, type Box, type Vec } from './stage';
import { anchorFor, applyHandle, handlesFor, settle, type Handle } from './handles';

const C_LINE = '#0fa9c9';
const HOME: Vec = [0.34, 0.3, 1];

/** Scene pixels per metre along a direction at a point, for turning a mouse move into a size. */
type Probe = (at: Vec, axis: Vec) => { x: number; y: number };
function ProbeDriver({ probe }: { probe: { current: Probe | null } }) {
  const { camera, size } = useThree();
  useEffect(() => {
    probe.current = (at, axis) => {
      const px = (v: THREE.Vector3) => { const p = v.project(camera); return { x: (p.x / 2) * size.width, y: (-p.y / 2) * size.height }; };
      const e = 0.01;
      const a = px(new THREE.Vector3(...at)), b = px(new THREE.Vector3(at[0] + axis[0] * e, at[1] + axis[1] * e, at[2] + axis[2] * e));
      return { x: (b.x - a.x) / e, y: (b.y - a.y) / e };
    };
    return () => { probe.current = null; };
  }, [camera, size, probe]);
  return null;
}

function Grip({ h, partId, probe, active, setActive }: { h: Handle; partId: string; probe: { current: Probe | null }; active: string | null; setActive: (f: string | null) => void }) {
  const units = useUnits();
  const gesture = useSizingGesture(partId);
  const drag = useRef<{ x: number; y: number; px: { x: number; y: number }; h: Handle; anchor: ReturnType<typeof anchorFor>; moved: boolean } | null>(null);
  const [typing, setTyping] = useState(false);
  const step = units === 'metric' ? 0.001 : 0.00127;
  const text = show(h.value, 'len', units);
  const commit = (value: number, anchor: ReturnType<typeof anchorFor>) =>
    gesture.update(h.label, `edit:${partId}:${h.field}`, (project) => applyHandle(project, partId, h.field, value, anchor ?? anchorFor(project.vehicle.components, partId, h.field)));
  const components = useWS((st) => st.design.vehicle.components);
  const down = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !probe.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.start(e);
    drag.current = { x: e.clientX, y: e.clientY, px: probe.current(h.at, h.axis), h, anchor: anchorFor(components, partId, h.field), moved: false };
    setActive(h.field);
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    // Looking straight down the axis a tiny move would be metres; ask for a turn instead of jumping.
    const len2 = d.px.x ** 2 + d.px.y ** 2;
    if (len2 < 40 ** 2) return;
    const metres = (dx * d.px.x + dy * d.px.y) / len2;
    commit(settle(d.h, d.h.value + metres * d.h.gain, step), d.anchor);
  };
  const up = () => { if (drag.current && !drag.current.moved) setTyping(true); drag.current = null; setActive(null); };
  const key = (e: KeyboardEvent) => {
    const n = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (n) { e.preventDefault(); e.stopPropagation(); commit(settle(h, h.value + n * step * (e.shiftKey ? 10 : 1), step), null); }
    if (e.key === 'Enter') { e.preventDefault(); setTyping(true); }
  };
  const enter = (raw: string) => {
    const v = toSI(Number(raw.replace(/,/g, '')), 'len', units);
    if (raw.trim() !== '' && Number.isFinite(v)) commit(Math.min(h.max, Math.max(h.min, v)), null);
    setTyping(false);
  };
  // The dot and its label are one target: drag either, or click either to type.
  const grab = { 'data-scrub': '', onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: () => { drag.current = null; setActive(null); } };
  return (
    <div className="st-grip" data-side={h.side} data-field={h.field} data-on={active === h.field || typing || undefined} data-quiet={(active !== null && active !== h.field) || undefined}>
      <button type="button" {...grab} className="st-dot" role="slider" aria-label={h.label} aria-valuenow={text.value} aria-valuetext={`${text.text} ${text.unit}`} aria-valuemin={show(h.min, 'len', units).value} aria-valuemax={show(h.max, 'len', units).value}
        title={`${h.label}: drag, or click to type`} onKeyDown={key} />
      {typing
        ? <input className="st-type" aria-label={`${h.label} (${text.unit})`} autoFocus defaultValue={text.text.replace(/,/g, '')} onFocus={(e) => e.target.select()}
            onBlur={(e) => enter(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setTyping(false); }} />
        : <span className="st-dim" aria-hidden="true" {...grab}>{h.label} <b>{text.text}</b> {text.unit}</span>}
    </div>
  );
}

function Bar({ x0, x1, y, z, h, color, opacity = 1 }: { x0: number; x1: number; y: number; z: number; h: number; color: string; opacity?: number }) {
  return <mesh position={[(x0 + x1) / 2, y, z]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[Math.abs(x1 - x0), h]} /><meshBasicMaterial color={color} transparent opacity={opacity} toneMapped={false} depthWrite={false} /></mesh>;
}

export function ShapeView({ focus }: { focus: { id: string | null; n: number } }) {
  const { s, snapshot, noseX, fit, sizing, motor } = useStageRocket();
  const liftoff = useLiftoffStability();
  const units = useUnits();
  const probe = useRef<Probe | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const light = s.theme === 'light';
  const menu = useRef<HTMLSpanElement>(null);
  const [menuPart, setMenuPart] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), 8000); return () => clearTimeout(t); }, [notice]);
  const rightDown = useRef<{ x: number; y: number } | null>(null);
  const openMenu = useCallback((id: string, at: { x: number; y: number }) => {
    const d = rightDown.current;
    if (!d || Math.hypot(at.x - d.x, at.y - d.y) > 5) return;
    setMenuPart(id);
    menu.current?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
  }, []);

  const layout = snapshot?.layout;
  const length = layout?.length ?? 1;
  const reach = snapshot ? vehicleBounds(snapshot.vehicle, snapshot.layout).radius : 0.1;
  const floor = -reach * 1.06;
  const lineZ = reach * 1.25;
  const x = (station: number) => noseX - station;
  const home: Box = { min: [x(length), floor, -reach], max: [x(0), reach, lineZ] };
  const focused = focus.id !== null && layout ? layout.parts[focus.id] : undefined;
  const isFin = snapshot?.vehicle.components.find((c) => c.id === focus.id)?.type.endsWith('finset');
  const r = focused && layout ? (isFin ? reach : layout.radiusAt((focused.start + focused.end) / 2)) : reach;
  const box: Box = focused ? { min: [x(focused.end), isFin ? 0 : -r, -r * 0.3], max: [x(focused.start), r, r] } : home;
  const handles = useMemo(() => (snapshot && s.selectedId ? handlesFor(snapshot.vehicle.components, s.selectedId, snapshot.layout, noseX) : []), [snapshot, s.selectedId, noseX]);

  const cg = liftoff?.loadedCg.value, cp = snapshot?.breakdown.cp.value, margin = liftoff?.margin.value;
  const cal = layout ? layout.refR * 2 : 0;
  const known = [cg, cp, margin].every((v) => v !== undefined && Number.isFinite(v));
  const state = !known ? 'unknown' : margin! < MARGIN_MIN ? 'low' : margin! > MARGIN_MAX ? 'high' : 'ok';
  const stateText = { unknown: 'Stability not known', low: 'Too little stability', high: 'More stability than needed', ok: 'Stable' }[state];
  const len = (v: number) => { const t = show(v, 'len', units); return `${t.text} ${t.unit}`; };
  const good: [number, number] | null = known ? [Math.max(0, cp! - MARGIN_MAX * cal), Math.min(length, cp! - MARGIN_MIN * cal)] : null;
  const ink = light ? '#2a333c' : '#e8edf2';

  return (
    <div className="st-fill" onPointerDownCapture={(e) => { rightDown.current = e.button === 2 ? { x: e.clientX, y: e.clientY } : null; }}>
      <Stage className="st-shape" label="Rocket shape. Select a part, then drag its grips to resize it." onMiss={() => s.set({ selectedId: null })}
        overlay={<>
          {s.selectedId && handles.map((h) => <Label key={`${s.selectedId}:${h.field}`} id={`grip:${h.field}`} at={h.at}><Grip h={h} partId={s.selectedId!} probe={probe} active={active} setActive={setActive} /></Label>)}
          {known && <>
            <Label id="cg" at={[x(cg!), floor, lineZ]} lane="bottom" className="st-note"><span title="Balance point with the motor loaded, from the nose">Balance point <b>{len(cg!)}</b></span></Label>
            <Label id="cp" at={[x(cp!), floor, lineZ]} lane="bottom" className="st-note"><span title="Centre of pressure: where the air pushes, from the nose">Air pushes here <b>{len(cp!)}</b></span></Label>
          </>}
        </>}>
        <StudioLight />
        <ProbeDriver probe={probe} />
        <CameraRig shot={{ key: `${snapshot?.vehicle.id ?? ''}|${fit}|${focus.id ?? ''}|${focus.n}`, box, dir: focused ? undefined : HOME, fill: focused ? 0.55 : 0.97, inset: { top: 40, bottom: 60, side: 100 } }} />
        <hemisphereLight args={['#ffffff', '#59636d', 0.5]} />
        <directionalLight position={[2, 4, 3]} intensity={1.5} />
        {snapshot && (
          <group rotation={[0, 0, -Math.PI / 2]} position={[noseX - length, 0, 0]}>
            <VehicleModel interactive={sizing} vehicle={snapshot.vehicle} layout={snapshot.layout} motor={motor} look={{ selected: s.selectedId, hovered: s.hoverId }}
              onPick={(id) => s.set({ selectedId: id })} onHover={(hoverId) => s.set({ hoverId })} onContext={openMenu} />
          </group>
        )}
        {handles.map((h) => (h.at.every((v, i) => v === h.from[i]) ? null
          : <Line key={h.field} points={[h.from, h.at]} color={C_LINE} lineWidth={active === h.field ? 2.5 : 1.4} transparent opacity={active && active !== h.field ? 0.2 : 0.95} depthTest={false} renderOrder={5} />))}
        <ContactShadows position={[noseX - length / 2, floor - 0.001, 0]} scale={[length * 1.5, reach * 9]} far={reach * 2.4} blur={2.2} opacity={light ? 0.4 : 0.62} resolution={512} />
        <Bar x0={x(length)} x1={x(0)} y={floor} z={lineZ} h={cal * 0.045} color={ink} opacity={0.6} />
        {good && good[1] > good[0] && <Bar x0={x(good[1])} x1={x(good[0])} y={floor + 0.0005} z={lineZ} h={cal * 0.24} color={light ? '#1a8a58' : '#4cc98f'} opacity={0.85} />}
        {known && ([[cg!, '#5bb6e8'], [cp!, '#f0788a']] as const).map(([station, color]) => (
          <group key={color}>
            <Bar x0={x(station) - cal * 0.04} x1={x(station) + cal * 0.04} y={floor + 0.001} z={lineZ} h={cal * 0.62} color={color} />
            <mesh position={[x(station), 0, 0]} rotation={[0, Math.PI / 2, 0]} renderOrder={6}><torusGeometry args={[layout!.radiusAt(station) * 1.12, cal * 0.018, 10, 72]} /><meshBasicMaterial color={color} toneMapped={false} /></mesh>
          </group>
        ))}
      </Stage>
      <PartContextMenu trigger={menu} partId={menuPart} vehicle={s.design.vehicle} onPick={(id) => s.set({ selectedId: id })} onNotice={setNotice} />
      <div className="st-verdict" data-state={state} role="status">
        <b>{stateText}</b>{known && <span className="st-cal">{margin!.toFixed(2)} cal at liftoff. </span>}
        {known ? <span>{margin! > MARGIN_MAX || margin! < MARGIN_MIN ? stabilityAdvice(margin!) : 'The balance point sits in the green stretch.'}</span> : <span>{liftoff?.margin.reason ?? 'Waiting for the engine.'}</span>}
      </div>
      {notice && <p role="status" className="st-toast" style={{ color: C.warn }}>{notice}</p>}
    </div>
  );
}
