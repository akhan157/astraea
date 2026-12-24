/** Flightline's own panels: each input has one home, and the other places that use it say so and link there. */
import type { ReactNode } from 'react';
import { WeatherPanel } from '../../console/stages/WeatherPanel';
import { AeroControls } from '../../console/stages/AeroControls';
import { ExampleDesigns } from '../../console/stages/Mission';
import { describeLaunchSite } from '../../application/caseResolver';
import { flightWindTable } from '../../application/flightWind';
import { useProjectStore } from '../../state/project';
import { useUnits } from '../../console/hooks';
import { useWS } from '../../console/store';
import { show, type Kind } from '../../console/kit/units';
import { TOOL } from '../tools';
import type { PanelBodies } from '../neon4/Neon4';
import type { OpenPanel } from '../neon4/Panels';

const LaunchInputs = TOOL.launch.Body;

function GoalAndPad() {
  return <><LaunchInputs /><div className="nf-examples"><ExampleDesigns /></div></>;
}

/** What the next run flies in, to compare with the field. The numbers themselves are set in Goal & pad. */
function Conditions({ open }: { open: OpenPanel }) {
  const s = useWS();
  const units = useUnits();
  const windModel = useProjectStore((p) => p.project.workspace.windModel);
  const snapshots = useProjectStore((p) => p.project.snapshots);
  const layers = flightWindTable({ windModel }, snapshots);
  const o = s.design.options;
  const say = (v: number, kind: Kind, digits?: number) => { const x = show(v, kind, units, digits); return `${x.text} ${x.unit}`; };
  const deg = (v: number) => `${Math.round(v)}°`;
  const items: [string, ReactNode][] = [
    ['Place', s.design.mission.site || 'Not named'],
    ['Pad altitude and temperature', s.design.vehicle.launchSite ? describeLaunchSite(s.design.vehicle) : 'Not set, sea level standard day'],
    ['Wind', layers ? `Wind profile, ${layers.length} layers` : `${say(o.windSpeedSurface, 'speed')} from ${deg(o.windAzimuthDeg)}`],
    ['Rail', `${say(o.railLength, 'dist', 2)} at ${deg(o.railElevationDeg)}, pointing ${deg(o.railAzimuthDeg)}`],
  ];
  return (
    <section className="nf-day" aria-label="Conditions in the simulation">
      <div className="nf-day-head">
        <h3>What the simulation flies in</h3>
        <button type="button" className="ws-ghost fe-text-btn" onClick={() => open('launch')}>Change in Goal &amp; pad</button>
      </div>
      <dl>{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p>Check these against the field before you fly, then run again if anything changed.</p>
    </section>
  );
}

function LaunchDay({ open }: { open: OpenPanel }) {
  return <><Conditions open={open} /><WeatherPanel /></>;
}

function AeroInputs({ open }: { open: OpenPanel }) {
  return (
    <>
      <p className="nn-elsewhere">The table below follows your changes. <button type="button" onClick={() => open('aero')}>See the full curves</button></p>
      <AeroControls charts={false} />
    </>
  );
}

export const PANELS: PanelBodies = { launch: GoalAndPad, mission: LaunchDay, inputs: AeroInputs };
