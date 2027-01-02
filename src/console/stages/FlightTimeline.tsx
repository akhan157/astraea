import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FileCode, FileSpreadsheet, ImageDown, Pause, Play, RotateCcw } from 'lucide-react';
import { InfoPopover } from '../kit/InfoPopover';
import { useSessionStore } from '../../state/session';
import type { FlightEvent, FlightRun } from '../data/contract';
import { burnWindowsOf, displayFlightEvents } from '../data/adapter';
import { useWS } from '../store';
import { useUnits } from '../hooks';
import { Viewport } from '../viewport/Viewport';
import { canopyStateAt } from '../viewport/canopy';
import {
  buildFlightTrajectory,
  DEFAULT_FULL_FLIGHT,
  effectivePlaybackSpeed,
  flightPhaseLabel,
  plumeStateAt,
  sampleTelemetryAt,
  type FlightCameraMode,
  type FlightLandingSpread,
  type PlaybackSpeed,
} from './flightPlayback';
import { EventStrip, TimeStack, paneValueAt, type Pane, type TimeDomain } from '../kit/Charts';
import { ValueUnit } from '../kit/Value';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { Checkbox, Range } from '../kit/Controls';
import { Segmented } from '../kit/Fields';
import { saveProjectTo } from '../../io/files';
import {
  STABILITY_REF_CAL,
  STANDARD_GRAVITY,
  flightCsvFilename,
  flightPngFilename,
  flightSvgFilename,
  formatFlightCsv,
  formatFlightSvg,
  stabilityMarginSeries,
  type ExportChannelId,
} from './flightExport';

function nearestSample(times: number[], t: number): number {
  let low = 0;
  let high = times.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (times[mid] < t) low = mid;
    else high = mid;
  }
  return Math.abs(times[low] - t) <= Math.abs(times[high] - t) ? low : high;
}

/** Seconds the airframe pieces take to settle on the field after touchdown. */
const TOUCHDOWN_SETTLE_S = 2.5;

export function FlightPose({ run }: { run: FlightRun }) {
  const s = useWS();
  const units = useUnits();
  const [playing, setPlaying] = useState(false);
  const [full, setFull] = useState(DEFAULT_FULL_FLIGHT);
  const [speed, setSpeed] = useState<PlaybackSpeed>('auto');
  const [cameraMode, setCameraMode] = useState<FlightCameraMode>('whole');
  const [rest, setRest] = useState(1);
  const restRef = useRef(1);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const frame = useRef<HTMLDivElement | null>(null);
  const times = run.series.t;
  const fullEnd = times[times.length - 1] ?? 0;
  const end = full ? fullEnd : Math.min(fullEnd, run.summary.apogeeTime.value * 1.08);
  const down = run.terminationReason !== 'timeout' && run.events.some((e) => e.kind === 'touchdown');
  const set = s.set;
  const design = s.committed!.design;
  const peakThrust = useMemo(
    () => run.telemetry.reduce((max, pt) => (Number.isFinite(pt.thrust) && pt.thrust > max ? pt.thrust : max), 0),
    [run.telemetry],
  );
  const spread = useMemo<FlightLandingSpread | null>(() => {
    const partial = s.mc?.partial;
    if (!partial) return null;
    const pts = partial.eligibleEndpoints?.map((e) => e.point) ?? partial.landings ?? [];
    if (pts.length === 0) return null;
    return { points: pts, mean: partial.mean, r90: partial.statisticsAvailable ? partial.r90 : null };
  }, [s.mc?.partial]);
  const trajectory = useMemo(
    () => buildFlightTrajectory(run, design.options, design.vehicle.components, spread, end),
    [run, design.options, design.vehicle.components, spread, end],
  );
  const jumpEvents = useMemo(() => {
    const out = trajectory?.marks ?? [];
    if (out.length > 0) return out;
    const pick: Array<{ key: string; kind: FlightEvent['kind']; label: string; t: number; lead: number; frac: number; color: string; altitude: number }> = [];
    const safeEnd = Math.max(1e-6, end);
    const add = (kind: FlightEvent['kind'], label: string, color: string, lead = 0) => {
      const ev = run.events.find((e) => e.kind === kind);
      if (ev) pick.push({ key: `${kind}-${ev.t}`, kind, label, t: ev.t, lead, frac: Math.max(0, Math.min(1, ev.t / safeEnd)), color, altitude: ev.altitude });
    };
    add('burnout', 'Burnout', '#f2592b');
    add('apogee_drogue', 'Drogue', '#a04fd0', 0.25);
    add('main', 'Main', '#0a8f72', 0.25);
    add('touchdown', 'Touchdown', '#22c55e');
    return pick;
  }, [trajectory?.marks, run.events, end]);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth > 0) setViewport({ w: el.clientWidth, h: el.clientHeight }); };
    measure();
    // jsdom and older browsers may not expose ResizeObserver; a window resize
    // listener still keeps the compact/wide decision correct.
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!playing || times.length === 0) return;
    let raf = 0;
    let last = performance.now();
    const advance = (now: number) => {
      const state = useSessionStore.getState();
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      const from = state.scrubT ?? 0;
      last = now;
      if (from < end) {
        const rate = effectivePlaybackSpeed(speed, run.events, from, end);
        const nextT = Math.min(end, from + dt * rate);
        if (nextT >= end) {
          restRef.current = 0;
          setRest(0);
        }
        set({ scrubT: nextT });
        if (nextT >= end && (!full || !down)) {
          setPlaying(false);
          return;
        }
      } else if (full && down) {
        restRef.current = Math.min(1, restRef.current + dt / TOUCHDOWN_SETTLE_S);
        setRest(restRef.current);
        if (restRef.current >= 1) {
          setPlaying(false);
          return;
        }
      } else {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(advance);
    };
    raf = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(raf);
  }, [playing, end, full, down, speed, set, times, run.events]);
  const scrubT = Math.min(s.scrubT ?? 0, end);
  const point = sampleTelemetryAt(run.telemetry, times, scrubT);
  const canopyState = canopyStateAt(run.events, point?.time, design.vehicle.components);
  const plume = plumeStateAt(point, peakThrust);
  const phase = flightPhaseLabel(point, run.events, canopyState);
  const phaseColor = phase?.tone === 'burn' ? C.changed
    : phase?.tone === 'chute' ? C.s3
      : phase?.tone === 'ok' ? C.ok
        : phase?.tone === 'accent' ? C.accent
          : C.muted;
  const railExitT = run.events.find((e) => e.kind === 'rail_exit')?.t;
  // Angle of attack is not meaningful while the vehicle is still constrained
  // by the rail (or, without a recorded rail exit, at low airspeed). This is a
  // display decision only; the sampled value is untouched.
  const aoaNote = point === undefined ? null
    : railExitT !== undefined
      ? (point.time < railExitT ? 'on rail' : null)
      : (point.speed < 5 ? 'low speed' : null);
  const aoaTitle = railExitT !== undefined
    ? 'Angle of attack is not displayed before rail exit in this run.'
    : 'Angle of attack is not displayed below 5 m/s airspeed on a run without a rail-exit event.';
  const aoaReadout = point && (aoaNote
    ? <span title={aoaTitle}><span style={{ color: C.dim }}>—</span> <span className="text-[10px]" style={{ color: C.dim }}>{aoaNote}</span></span>
    : <ValueUnit value={point.angleOfAttackDeg} kind="angle" />);
  const downrangeM = point ? Math.hypot(point.position.x, point.position.y) : 0;
  // The floating card needs a wide, tall canvas: on the 636 px canvas a
  // 1280-wide window gives, the widest tilted pose reaches under the card and
  // the fit does not re-run on a pose change, so the pose could slide behind it.
  // A full-width strip cuts a clean horizontal band out of the region instead
  // and keeps every value on one visible line.
  const compactReadout = viewport.w > 0 && (viewport.w < 700 || viewport.h < 420);
  const jumpToTime = (target: number) => {
    setPlaying(false);
    restRef.current = 1;
    setRest(1);
    if (!full && target > end) setFull(true);
    set({ scrubT: Math.max(0, Math.min(fullEnd, target)) });
  };
  const jumpToEvent = (ev: { t: number; lead: number }) => {
    jumpToTime(Math.max(0, ev.t - ev.lead));
  };
  const visibleMarks = jumpEvents.filter((m) => m.t <= end + 1e-6);
  const flightProps = trajectory ? {
    run,
    design,
    trajectory,
    time: scrubT,
    rest,
    cameraMode,
    spread,
    units,
    onJumpToEvent: jumpToTime,
  } : null;
  const scrubber = (
    <label
      className="flex min-w-0 items-center gap-2.5 rounded px-2 py-0 text-[11px]"
      style={{
        background: `color-mix(in srgb, ${C.panel} 88%, transparent)`,
        border: `1px solid ${C.line}`,
        color: C.fg,
      }}
    >
      <span className="shrink-0">Flight scrubber</span>
      <span className="relative flex min-w-0 flex-1 items-center">
        {visibleMarks.length > 0 && (
          <span aria-hidden="true" data-scrubber-events="" className="pointer-events-none absolute inset-x-1.5 inset-y-0 z-10">
            {visibleMarks.map((m) => (
              <span
                key={m.key}
                data-event-marker={m.kind}
                title={`${m.label} (T+${m.t.toFixed(2)} s)`}
                className="absolute top-0.5 h-3 w-[2px] -translate-x-1/2 rounded-full"
                style={{ left: `${Math.max(0, Math.min(1, m.t / Math.max(1e-6, end))) * 100}%`, background: m.color }}
              />
            ))}
          </span>
        )}
        <Range
          ariaLabel="Flight scrubber"
          className="flex-1"
          min={0}
          max={end}
          step="0.01"
          value={scrubT}
          onChange={(nextT) => {
            setPlaying(false);
            restRef.current = 1;
            setRest(1);
            set({ scrubT: nextT });
          }}
        />
      </span>
    </label>
  );
  return <div ref={frame} className="relative h-full min-h-0" data-flight-camera={cameraMode} data-full-flight={full ? 'true' : 'false'}>
    <Viewport
      vehicle={design.vehicle}
      aeroModel={design.aeroModel}
      motor={design.motors?.[design.motorId]}
      attitude={point?.q}
      canopy={canopyState}
      plume={plume}
      flight={flightProps}
      onPresetSelect={() => { if (cameraMode === 'pad') setCameraMode('whole'); }}
      look={{}}
      showGhost={false}
      toolbar={<>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium leading-tight"
          style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
          disabled={!point}
          onClick={() => {
            if (!playing && scrubT >= end) {
              restRef.current = 1;
              setRest(1);
              set({ scrubT: 0 });
            }
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause size={10} /> : <Play size={10} />}
          {playing ? 'Pause' : 'Play'}
        </button>
        <Segmented
          ariaLabel="Playback speed"
          size="sm"
          value={speed}
          onChange={setSpeed}
          options={[
            { value: 'auto', label: 'Auto', title: 'Plays launch, chutes and landing in real time and hurries through long coast/descent' },
            { value: 1, label: '1×', title: 'Real-time playback (1×)' },
            { value: 4, label: '4×', title: '4× playback speed' },
            { value: 10, label: '10×', title: '10× playback speed' },
          ]}
        />
        <span
          className="inline-flex shrink-0 items-center rounded px-1.5 py-0.5"
          style={{ background: C.panel, border: `1px solid ${C.line}` }}
        >
          <Checkbox
            checked={full}
            onChange={(next) => { setFull(next); }}
            className="gap-1.5 text-[10.5px] leading-tight"
          >
            Full flight
          </Checkbox>
        </span>
        {trajectory && (
          <Segmented
            ariaLabel="Flight camera"
            size="sm"
            value={cameraMode}
            onChange={setCameraMode}
            options={[
              { value: 'whole', label: 'Whole flight', title: 'See the full 3D trajectory, launch pad, ground track, and landing' },
              { value: 'ride', label: 'Ride along', title: 'Follow the rocket up close through burn, separation, and parachute descent' },
              { value: 'pad', label: 'From the pad', title: 'Track the rocket from the launch pad through a zoom lens' },
            ]}
          />
        )}
      </>}
    />
    {point ? (compactReadout ? (
      // Short or narrow canvas: the readout shares the bottom band with the
      // scrubber it describes, so the canvas loses one band instead of two.
      // It stays a full-width strip, which is what keeps the widest tilted
      // pose clear of the chrome (the camera does not refit on a pose change).
      <div className="absolute right-3 bottom-1.5 left-3 flex flex-col gap-0.5">
        <div role="group" aria-label="Flight pose readout"
          className="thin-scroll flex items-center gap-3 overflow-x-auto whitespace-nowrap rounded px-2.5 py-0.5 text-[11px] leading-tight"
          style={{ background: C.panel, border: `1px solid ${C.line}` }} title="Pose from the native body-to-navigation quaternion.">
          <span className="font-geist-mono" style={{ color: C.fg }}>T+{point.time.toFixed(2)} s</span>
          {phase && <span className="rounded px-1.5 py-px text-[10px] font-medium" style={{ color: phaseColor, background: `color-mix(in srgb, ${phaseColor} 12%, transparent)` }}>{phase.label}</span>}
          <span>Alt <ValueUnit value={point.altitude} kind="dist" /></span>
          <span>Airspeed <ValueUnit value={point.speed} kind="speed" /></span>
          <span>Mach <ValueUnit value={point.mach} kind="mach" /></span>
          <span>Drift <ValueUnit value={downrangeM} kind="dist" /></span>
          <span>AoA {aoaReadout}</span>
          <span>q <ValueUnit value={point.dynamicPressure} kind="press" /></span>
        </div>
        {scrubber}
      </div>
    ) : <div role="group" aria-label="Flight pose readout" className="absolute top-12 right-3 w-56 space-y-1 overflow-y-auto rounded p-3 text-[12px]"
      style={{ background: C.panel, border: `1px solid ${C.line}`, maxHeight: 'calc(100% - 5.5rem)' }}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <p className="font-geist-mono text-[14px] whitespace-nowrap">T+{point.time.toFixed(2)} s</p>
        {phase && <span className="rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap" style={{ color: phaseColor, background: `color-mix(in srgb, ${phaseColor} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${phaseColor} 28%, transparent)` }}>{phase.label}</span>}
      </div>
      <div>Altitude <ValueUnit value={point.altitude} kind="dist" /></div>
      <div>Airspeed <ValueUnit value={point.speed} kind="speed" /></div>
      <div>Mach <ValueUnit value={point.mach} kind="mach" /></div>
      <div>Drift <ValueUnit value={downrangeM} kind="dist" /></div>
      <div>AoA {aoaReadout}</div>
      <div>Dynamic pressure <ValueUnit value={point.dynamicPressure} kind="press" /></div>
      {jumpEvents.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-1" style={{ borderTop: `1px solid ${C.line}` }}>
          {jumpEvents.map((ev) => (
            <button
              key={ev.key}
              type="button"
              onClick={() => jumpToEvent(ev)}
              title={`Jump to ${ev.label.toLowerCase()} (T+${ev.t.toFixed(2)} s)`}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.muted, background: C.sunken }}
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: ev.color }} />
              {ev.label}
            </button>
          ))}
        </div>
      )}
      <p className="text-[10.5px]" style={{ color: C.dim }}>
        {canopyState
          ? 'Parachute hang is drawn; path, altitude, attitude & speed are recorded.'
          : 'Path, altitude & attitude from the 6-DOF trajectory.'}
      </p>
    </div>) : <p className="absolute bottom-3 left-3" role="status">No telemetry in this run.</p>}
    {point && !compactReadout && <div className="absolute right-3 bottom-2 left-3">{scrubber}</div>}
  </div>;
}

const DESCENT_EVENT_KINDS = new Set<FlightEvent['kind']>(['apogee_drogue', 'main', 'touchdown']);

/** Raster scale for the PNG export (920 px wide SVG → 2760 px). */
const PNG_SCALE = 3;

/**
 * Rasterizes a standalone SVG string to PNG bytes on a white background. The
 * SVG is loaded through a `blob:` object URL (allowed by the app's
 * `img-src 'self' data: blob:` CSP in both the web build and Tauri).
 */
export async function rasterizeSvgToPng(svg: string, scale = PNG_SCALE): Promise<Uint8Array> {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const w = m ? Number(m[1]) : 920;
  const h = m ? Number(m[2]) : 600;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render the flight chart for PNG export.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PNG export needs a 2D canvas, which this browser did not provide.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))), 'image/png');
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Chip({ on, onToggle, channel, children, title }: { on: boolean; onToggle: () => void; channel: string; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-channel-toggle={channel}
      onClick={onToggle}
      title={title}
      className="inline-flex h-[22px] items-center rounded-[5px] px-2 text-[11px] leading-none whitespace-nowrap transition-colors"
      style={{
        border: `1px solid ${on ? `color-mix(in srgb, ${C.accent} 55%, transparent)` : C.line}`,
        background: on ? `color-mix(in srgb, ${C.accent} 9%, transparent)` : 'transparent',
        color: on ? C.fg : C.muted,
      }}
    >
      {children}
    </button>
  );
}

function ExportButton({ label, ariaLabel, title, icon, onClick, busy = false, primary = false, dataAttr }: {
  label: string; ariaLabel: string; title: string; icon: ReactNode; onClick: () => void; busy?: boolean; primary?: boolean; dataAttr?: Record<string, string>;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label={ariaLabel}
      title={title}
      {...dataAttr}
      className="inline-flex h-[24px] items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium leading-none whitespace-nowrap transition-colors hover:bg-[var(--c-hover)] disabled:opacity-50"
      style={primary
        ? {
            border: `1px solid color-mix(in srgb, ${C.accent} 42%, transparent)`,
            background: `color-mix(in srgb, ${C.accent} 10%, ${C.sunken})`,
            color: C.fg,
          }
        : {
            border: `1px solid ${C.line}`,
            background: C.sunken,
            color: C.muted,
          }}
    >
      {icon}
      {label}
    </button>
  );
}

export function FlightTimeline({ run, descent = false }: { run: FlightRun; descent?: boolean }) {
  const cursor = useSessionStore((s) => s.scrubT);
  const units = useSessionStore((s) => s.units);
  const theme = useSessionStore((s) => s.theme);
  const set = useSessionStore((s) => s.setConsole);
  const vehicleName = useWS((s) => s.design.vehicle.name);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [hoverEvent, setHoverEvent] = useState<FlightEvent['kind'] | null>(null);
  const [showAccel, setShowAccel] = useState(false);
  const [showQ, setShowQ] = useState(true);
  const [showAoa, setShowAoa] = useState(true);
  const [showBooster, setShowBooster] = useState(true);
  const [showStability, setShowStability] = useState(true);
  const [zoom, setZoom] = useState<TimeDomain | null>(null);
  const [pngBusy, setPngBusy] = useState(false);
  const [exportStatus, setExportStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // A different run (or view) starts unzoomed.
  useEffect(() => { setZoom(null); }, [run, descent]);

  const t = run.series.t;
  const channels = run.series.channels;
  const hasBooster = (run.boosterTrajectory?.points.length ?? 0) > 1;
  const hasAccel = !descent && (channels.accel?.value.length ?? 0) === t.length && t.length > 0;
  const hasQ = !descent && (channels.q?.value.length ?? 0) === t.length && t.length > 0;
  const hasAoa = !descent && (channels.aoa?.value.length ?? 0) === t.length && t.length > 0;
  const stability = useMemo(() => (descent ? null : stabilityMarginSeries(run)), [descent, run]);
  const hasStability = stability !== null;

  const activeChannelIds = useMemo<ExportChannelId[]>(() => [
    'altitude',
    'airspeed',
    ...(!descent ? (['mach'] as const) : []),
    ...(hasAccel && showAccel ? (['accel'] as const) : []),
    ...(hasQ && showQ ? (['q'] as const) : []),
    ...(hasAoa && showAoa ? (['aoa'] as const) : []),
    ...(hasStability && showStability ? (['stability'] as const) : []),
  ], [descent, hasAccel, showAccel, hasQ, showQ, hasAoa, showAoa, hasStability, showStability]);

  const components = useWS((s) => (s.committed?.run === run ? s.committed.design.vehicle.components : undefined));
  const displayEvents = useMemo(() => displayFlightEvents(run.events, components), [run.events, components]);
  const visibleEvents = useMemo(
    () => (descent ? displayEvents.filter((e) => DESCENT_EVENT_KINDS.has(e.kind)) : displayEvents),
    [descent, displayEvents],
  );
  const burnWindows = useMemo(() => (descent ? [] : burnWindowsOf(run.events)), [descent, run.events]);

  const panes = useMemo<Pane[]>(() => {
    const booster = run.boosterTrajectory;
    const boosterOverlay = !descent && hasBooster && showBooster && booster
      ? {
          label: 'Booster',
          color: C.changed,
          t: booster.points.map((p) => p.time),
          values: booster.points.map((p) => p.altitude),
          dashed: true,
        }
      : undefined;
    const out: Pane[] = [
      { id: 'altitude', label: 'Altitude', kind: 'dist', values: channels.altitude.value, color: C.s1, ...(boosterOverlay ? { overlay: boosterOverlay } : {}) },
      { id: 'speed', label: 'Airspeed', kind: 'speed', values: channels.airspeed.value, color: C.s1 },
    ];
    if (!descent) {
      out.push({ id: 'mach', label: 'Mach', kind: 'mach', values: channels.mach.value, color: C.s1 });
      if (hasAccel && showAccel) {
        out.push({
          id: 'accel',
          label: 'Accel',
          kind: 'g',
          values: channels.accel.value.map((a) => a / STANDARD_GRAVITY),
          color: C.s2,
        });
      }
      if (hasQ && showQ) {
        out.push({ id: 'pressure', label: 'Dynamic pressure', kind: 'press', values: channels.q.value, color: C.s2 });
      }
      if (hasAoa && showAoa) {
        out.push({ id: 'aoa', label: 'AoA', kind: 'angle', values: channels.aoa.value, color: C.s3 });
      }
      if (stability && showStability) {
        out.push({
          id: 'stability',
          label: 'Stability Margin(t)',
          kind: 'cal',
          digits: 2,
          t: stability.t,
          values: stability.values,
          color: C.s3,
          refLines: [
            { value: STABILITY_REF_CAL.min, label: '1.0 cal min', color: C.bad },
            { value: STABILITY_REF_CAL.target, label: '1.5 cal', color: C.dim },
          ],
        });
      }
    }
    return out;
  }, [channels, descent, hasAccel, showAccel, hasQ, showQ, hasAoa, showAoa, hasBooster, showBooster, run.boosterTrajectory, stability, showStability]);

  if (t.length === 0) return <p role="status" className="p-4">This run carries no display samples; rerun in the native app.</p>;
  const end = t[t.length - 1];
  const activeT = hoverT ?? cursor;
  const sampleIdx = activeT === null ? null : nearestSample(t, activeT);
  const pressUnit = show(1, 'press', units).unit;
  const includeBooster = !descent && hasBooster && showBooster;

  const exportCsv = async () => {
    setExportStatus(null);
    try {
      const name = flightCsvFilename(vehicleName, run.runNumber);
      const csv = formatFlightCsv(run);
      const res = await saveProjectTo(name, csv, 'text/csv');
      if (res.via !== 'cancelled') {
        setExportStatus({ kind: 'ok', text: `Exported ${t.length} samples to ${res.name ?? name}.` });
      }
    } catch (err) {
      setExportStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const exportSvg = async () => {
    setExportStatus(null);
    try {
      const name = flightSvgFilename(vehicleName, run.runNumber);
      const svg = formatFlightSvg(run, { units, channels: activeChannelIds, theme, vehicleName, includeBooster, domain: zoom });
      const res = await saveProjectTo(name, svg, 'image/svg+xml');
      if (res.via !== 'cancelled') {
        setExportStatus({ kind: 'ok', text: `Exported flight chart to ${res.name ?? name}.` });
      }
    } catch (err) {
      setExportStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const exportPng = async () => {
    setExportStatus(null);
    setPngBusy(true);
    try {
      const name = flightPngFilename(vehicleName, run.runNumber);
      const svg = formatFlightSvg(run, { units, channels: activeChannelIds, theme: 'light', background: '#FFFFFF', vehicleName, includeBooster, domain: zoom });
      const png = await rasterizeSvgToPng(svg, PNG_SCALE);
      const res = await saveProjectTo(name, png, 'image/png', { enforceExt: 'png' });
      if (res.via !== 'cancelled') {
        setExportStatus({ kind: 'ok', text: `Exported ${PNG_SCALE}× PNG to ${res.name ?? name}.` });
      }
    } catch (err) {
      setExportStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setPngBusy(false);
    }
  };

  return (
    <div className="space-y-1.5 p-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 pt-0.5">
        {!descent ? (
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Telemetry channels">
            {hasAccel && <Chip channel="accel" on={showAccel} onToggle={() => setShowAccel((v) => !v)}>Accel (G)</Chip>}
            {hasQ && <Chip channel="q" on={showQ} onToggle={() => setShowQ((v) => !v)}>Dynamic pressure ({pressUnit})</Chip>}
            {hasAoa && <Chip channel="aoa" on={showAoa} onToggle={() => setShowAoa((v) => !v)}>AoA (°)</Chip>}
            {hasStability && (
              <Chip channel="stability" on={showStability} onToggle={() => setShowStability((v) => !v)} title="Static margin from the recorded moment-arm history (normal-force arm, calibers)">
                Stability margin
              </Chip>
            )}
            {hasBooster && <Chip channel="booster" on={showBooster} onToggle={() => setShowBooster((v) => !v)}>Booster altitude</Chip>}
          </div>
        ) : <span />}

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Export flight chart">
          {zoom && (
            <button
              type="button"
              data-reset-zoom=""
              onClick={() => setZoom(null)}
              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] px-2 font-geist-mono text-[10.5px] leading-none whitespace-nowrap transition-colors hover:bg-[var(--c-hover)]"
              style={{
                border: `1px solid color-mix(in srgb, ${C.accent} 45%, transparent)`,
                background: `color-mix(in srgb, ${C.accent} 10%, ${C.sunken})`,
                color: C.accent,
              }}
              title="Reset time-axis zoom (or double-click / Esc)"
            >
              <span>T+{zoom[0].toFixed(1)}–{zoom[1].toFixed(1)} s</span>
              <RotateCcw size={10} aria-hidden="true" />
              <span>Reset zoom</span>
            </button>
          )}
          <ExportButton
            primary
            label="Export PNG"
            ariaLabel="Export flight PNG"
            dataAttr={{ 'data-export-png': '' }}
            title={`Export the stacked telemetry plots (active channels, current zoom) as a ${PNG_SCALE}× white-background PNG for PDR / FRR / IREC reports`}
            icon={<ImageDown size={12} aria-hidden="true" color={C.accent} />}
            onClick={() => void exportPng()}
            busy={pngBusy}
          />
          <ExportButton label="SVG" ariaLabel="Export flight SVG" title="Export the stacked telemetry plots (active channels, current zoom) as a standalone vector SVG" icon={<FileCode size={12} aria-hidden="true" />} onClick={() => void exportSvg()} />
          <ExportButton label="CSV" ariaLabel="Export flight CSV" title="Export sampled flight telemetry as CSV (PDR/DTEG-ready)" icon={<FileSpreadsheet size={12} aria-hidden="true" />} onClick={() => void exportCsv()} />
        </div>
      </div>

      {exportStatus && (
        <p
          role={exportStatus.kind === 'err' ? 'alert' : 'status'}
          className="px-3 text-[11px]"
          style={{ color: exportStatus.kind === 'err' ? C.bad : C.ok }}
        >
          {exportStatus.text}
        </p>
      )}

      <div
        data-flight-readout="true"
        className="mx-3 flex items-center gap-3 rounded-[5px] px-2.5 py-1 font-geist-mono tnum text-[11px]"
        style={{ background: C.sunken, border: `1px solid ${C.line}`, color: sampleIdx !== null ? C.fg : C.dim }}
      >
        <div className="thin-scroll flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5">
          {sampleIdx !== null ? (
            <>
              <span style={{ color: C.accent }}>t = {t[sampleIdx].toFixed(2)} s</span>
              {panes.map((p) => {
                const formatted = show(paneValueAt(p, t, sampleIdx), p.kind, units, p.digits);
                return (
                  <span key={p.id} className="inline-flex items-center gap-1">
                    <span style={{ color: C.muted }}>{p.label}</span>
                    <span>{formatted.text}</span>
                    {formatted.unit && <span style={{ color: C.dim }}>{formatted.unit}</span>}
                  </span>
                );
              })}
            </>
          ) : (
            <span>Drag horizontally to zoom · click or arrow keys to scrub · double-click or Esc to reset · {t.length} samples (0–{end.toFixed(1)} s)</span>
          )}
        </div>
        <span className="shrink-0">
          <InfoPopover label="Telemetry sampling and stability margin notes" title="Telemetry & Stability Margin(t)" side="left">
            <p>Bounded native 6-DOF display samples. Max-Q is the sampled dynamic-pressure peak; drag horizontally to zoom any phase (boost, transonic, coast, deployment), Shift-drag or click to scrub, double-click or Esc to reset.</p>
            <p><strong>Stability Margin(t)</strong> plots the recorded powered-burn moment arm (CP − CG) / D with live propellant depletion against the 1.0 cal floor and 1.5 cal target.</p>
          </InfoPopover>
        </span>
      </div>

      <EventStrip events={visibleEvents} tMax={end} cursor={cursor} onPick={(nextT) => { if (zoom && (nextT < zoom[0] || nextT > zoom[1])) setZoom(null); set({ scrubT: nextT }); }} onHoverEvent={setHoverEvent} />
      <TimeStack
        t={t}
        panes={panes}
        events={visibleEvents}
        cursor={cursor}
        onCursor={(nextT) => set({ scrubT: nextT })}
        onHover={setHoverT}
        highlightEvent={hoverEvent}
        tMax={end}
        paneHeight={74}
        highlights={burnWindows}
        zoomable
        domain={zoom}
        onDomainChange={setZoom}
      />
    </div>
  );
}
