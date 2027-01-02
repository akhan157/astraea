/**
 * Hand-rolled SVG charts. One y-axis per pane (stack panes instead of dual
 * axes), 1.75px lines, recessive grid, shared time cursor, direct labels.
 * Series colors are the validated s1/s2/s3; text stays in ink colors.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FlightEvent, FlutterPoint } from '../data/contract';
import { useSessionStore } from '../../state/session';
import { C } from './theme';
import { show, type Kind } from './units';

function ticks(min: number, max: number, count = 4) {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
const nearest = (arr: number[], x: number) => {
  let lo = 0, hi = arr.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid; else hi = mid; }
  return Math.abs(arr[lo] - x) <= Math.abs(arr[hi] - x) ? lo : hi;
};
/** First index whose time is >= x (arr sorted ascending). */
const lowerBound = (arr: number[], x: number) => {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
};

/**
 * Linear interpolation of a sampled series at time `x`. Returns NaN outside
 * the sampled range or when a bracketing sample is non-finite, so a series
 * with its own (shorter) time base reads "—" instead of a made-up value.
 */
export function sampleAt(ts: readonly number[], vs: readonly number[], x: number): number {
  const n = Math.min(ts.length, vs.length);
  if (n === 0 || !Number.isFinite(x) || x < ts[0] || x > ts[n - 1]) return Number.NaN;
  const hi = Math.min(n - 1, lowerBound(ts as number[], x));
  if (ts[hi] === x || hi === 0) return vs[hi];
  const lo = hi - 1;
  const a = vs[lo], b = vs[hi];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
  const span = ts[hi] - ts[lo];
  return span > 0 ? a + ((x - ts[lo]) / span) * (b - a) : a;
}

/** A pane's SI value at main-time-base sample `idx` (interpolated when the pane has its own time base). */
export function paneValueAt(pane: Pick<Pane, 'values' | 't'>, t: readonly number[], idx: number): number {
  return pane.t ? sampleAt(pane.t, pane.values, t[idx]) : pane.values[idx];
}

const PAD = { l: 48, r: 14 };
const AXIS_H = 24;
const axisText = { fontSize: 10, fontFamily: "'Geist Mono', ui-monospace, Menlo, monospace", fill: C.dim } as const;
/** A horizontal pointer travel beyond this many pixels turns a click into a zoom selection. */
const DRAG_ZOOM_PX = 6;

export const EVENT_COLOR: Record<FlightEvent['kind'], string> = {
  ignition: C.s2,
  rail_exit: C.s3,
  burnout: C.s2,
  stage_separation: C.changed,
  stage_ignition: C.s2,
  stage_lockout: C.bad,
  max_q: C.s3,
  apogee_drogue: C.accent,
  main: C.s1,
  touchdown: C.ok,
};

/* ───────────── stacked time panes ───────────── */

export interface PaneOverlay {
  label: string;
  color: string;
  t: number[];
  values: number[];
  dashed?: boolean;
}

/** Dashed horizontal reference (in SI units of the pane), e.g. a minimum stability margin. */
export interface PaneRefLine { value: number; label?: string; color?: string }

export interface Pane {
  id: string; label: string; kind: Kind; values: number[]; color: string; digits?: number; note?: ReactNode;
  threshold?: { value: number; label: string }; overlay?: PaneOverlay;
  /** Optional own time base for `values` (otherwise the stack's `t`). Hover/readout interpolate onto the stack time. */
  t?: number[];
  /** Dashed reference lines drawn across the pane and kept inside its fitted y-range. */
  refLines?: PaneRefLine[];
}

export type TimeDomain = [number, number];

/** Builds an SVG path for samples inside [d0, d1] (plus one neighbour each side); non-finite values break the line. */
function linePath(ts: readonly number[], vs: readonly number[], d0: number, d1: number, X: (x: number) => number, Y: (v: number) => number): string {
  const n = Math.min(ts.length, vs.length);
  let d = '';
  let pen = false;
  for (let k = Math.max(0, lowerBound(ts as number[], d0) - 1); k < n; k++) {
    const x = ts[k], v = vs[k];
    if (!Number.isFinite(x) || !Number.isFinite(v)) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(v).toFixed(1)}`;
    pen = true;
    if (x > d1) break;
  }
  return d;
}

function visibleRange(ts: readonly number[], vs: readonly number[], d0: number, d1: number, acc: { lo: number; hi: number; any: boolean }) {
  const n = Math.min(ts.length, vs.length);
  for (let k = lowerBound(ts as number[], d0); k < n && ts[k] <= d1; k++) {
    const v = vs[k];
    if (!Number.isFinite(v)) continue;
    if (v < acc.lo) acc.lo = v;
    if (v > acc.hi) acc.hi = v;
    acc.any = true;
  }
}

const fmtT = (v: number, span: number) => v.toFixed(span < 2 ? 2 : span < 20 ? 1 : 0);

export function TimeStack({ t, panes, events = [], cursor, onCursor, onHover, highlightEvent = null, paneHeight = 74, tMax, highlight, highlights, zoomable = false, domain, onDomainChange }: {
  t: number[]; panes: Pane[]; events?: FlightEvent[]; cursor: number | null; onCursor: (t: number | null) => void;
  onHover?: (t: number | null) => void; highlightEvent?: FlightEvent['kind'] | null;
  paneHeight?: number; tMax?: number; highlight?: [number, number]; highlights?: Array<[number, number]>;
  /** Drag horizontally (> 6 px) to zoom the time axis; double-click, Escape or the pill resets. Shift-drag still scrubs. */
  zoomable?: boolean;
  /** Controlled zoom window in seconds (`null` = full range). Leave undefined for internal state. */
  domain?: TimeDomain | null;
  onDomainChange?: (domain: TimeDomain | null) => void;
}) {
  const units = useSessionStore((s) => s.units);
  const ref = useRef<HTMLDivElement>(null);
  const clipId = `ts-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [w, setW] = useState(720);
  const [hover, setHover] = useState<number | null>(null);
  const [ownDomain, setOwnDomain] = useState<TimeDomain | null>(null);
  const [selection, setSelection] = useState<TimeDomain | null>(null);
  const selectionRef = useRef<TimeDomain | null>(null);
  const drag = useRef<{ x0: number; t0: number; prevCursor: number | null; mode: 'pending' | 'scrub' | 'select' } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 60) setW((prev) => (Math.abs(el.clientWidth - prev) > 2 ? el.clientWidth : prev));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const t1 = tMax ?? t[t.length - 1] ?? 1;
  const requested = domain === undefined ? ownDomain : domain;
  const zoom: TimeDomain | null = zoomable && requested && requested[1] > requested[0]
    ? [Math.max(0, requested[0]), Math.min(t1, requested[1])]
    : null;
  const zoomed = zoom !== null && zoom[1] > zoom[0] && (zoom[0] > 0 || zoom[1] < t1);
  const d0 = zoomed ? zoom[0] : 0;
  const d1 = zoomed ? zoom[1] : t1;
  const span = Math.max(d1 - d0, 1e-6);
  const inner = Math.max(100, w - PAD.l - PAD.r);
  const X = (x: number) => PAD.l + ((x - d0) / span) * inner;
  const tFromPx = (px: number) => Math.max(d0, Math.min(d1, d0 + ((px - PAD.l) / inner) * span));
  const inView = (x: number | null): x is number => x !== null && x >= d0 - 1e-9 && x <= d1 + 1e-9;
  const shownT = hover ?? (inView(cursor) ? cursor : null);
  const idx = shownT === null || t.length === 0 ? null : nearest(t, shownT);

  const setZoom = (next: TimeDomain | null) => {
    if (domain === undefined) setOwnDomain(next);
    onDomainChange?.(next);
  };

  const conv = useMemo(() => panes.map((p) => {
    const f = show(1, p.kind, units).value; // linear scale factor for display (all kinds here are linear)
    const vals = p.values.map((v) => v * f);
    const overlayVals = p.overlay ? p.overlay.values.map((v) => v * f) : undefined;
    const acc = { lo: 0, hi: Number.NEGATIVE_INFINITY, any: false };
    visibleRange(p.t ?? t, vals, d0, d1, acc);
    if (p.overlay && overlayVals) visibleRange(p.overlay.t, overlayVals, d0, d1, acc);
    let lo = acc.lo, hi = acc.any ? acc.hi : 1;
    if (p.threshold) hi = Math.max(hi, p.threshold.value * f);
    for (const r of p.refLines ?? []) { lo = Math.min(lo, r.value * f); hi = Math.max(hi, r.value * f); }
    if (!(hi > lo)) hi = lo + 1;
    return { ...p, f, vals, overlayVals, lo, hi: hi + (hi - lo) * 0.06, unit: show(1, p.kind, units).unit };
  }), [panes, units, t, d0, d1]);

  const xt = ticks(d0, d1, Math.max(3, Math.min(8, Math.floor(inner / 72))));
  const plotH = panes.length * paneHeight;
  const totalH = plotH + AXIS_H;
  /* Pane geometry: label line, then the plot band, then a little air before the next pane. */
  const geom = (i: number) => { const y0 = i * paneHeight + 4; return { y0, top: y0 + 14, h: paneHeight - 24 }; };

  // Everything drawn from the samples alone. The cursor moves on every playback
  // frame, and rebuilding these paths each time dominated that frame.
  const paneLayer = useMemo(() => conv.map((p, i) => {
    const { y0, top, h } = geom(i);
    const Y = (v: number) => top + h - ((v - p.lo) / (p.hi - p.lo)) * h;
    const yt = ticks(p.lo, p.hi, 2);
    const d = linePath(p.t ?? t, p.vals, d0, d1, X, Y);
    const overlayD = p.overlay && p.overlayVals ? linePath(p.overlay.t, p.overlayVals, d0, d1, X, Y) : '';
    return (
      <g key={p.id} data-pane-id={p.id}>
        {yt.map((v) => <g key={v}><line x1={PAD.l} x2={w - PAD.r} y1={Y(v)} y2={Y(v)} stroke={C.line} strokeOpacity={0.65} /><text x={PAD.l - 6} y={Y(v) + 3} textAnchor="end" style={axisText}>{v.toLocaleString('en-US', { maximumFractionDigits: 2 })}</text></g>)}
        {p.threshold && <g><line x1={PAD.l} x2={w - PAD.r} y1={Y(p.threshold.value * p.f)} y2={Y(p.threshold.value * p.f)} stroke={C.bad} strokeDasharray="4 3" strokeWidth={1} /><text x={w - PAD.r - 2} y={Y(p.threshold.value * p.f) - 3} textAnchor="end" style={{ ...axisText, fill: C.bad }}>{p.threshold.label}</text></g>}
        {(() => {
          const sortedRefs = [...(p.refLines ?? [])].sort((a, b) => b.value - a.value);
          let prevLabelY = -Infinity;
          return sortedRefs.map((r) => {
            const y = Y(r.value * p.f);
            const color = r.color ?? C.dim;
            let labelY = y - 3;
            if (labelY - prevLabelY < 11) labelY = Math.min(top + h, y + 9);
            prevLabelY = labelY;
            return (
              <g key={`ref-${r.value}`} data-pane-ref={r.value}>
                <line x1={PAD.l} x2={w - PAD.r} y1={y} y2={y} stroke={color} strokeOpacity={0.6} strokeDasharray="3 3" strokeWidth={1} />
                {r.label && <text x={w - PAD.r - 2} y={labelY} textAnchor="end" style={{ ...axisText, fill: color, fillOpacity: 0.85 }}>{r.label}</text>}
              </g>
            );
          });
        })()}
        <g clipPath={`url(#${clipId})`}>
          {overlayD && p.overlay && <path data-pane-overlay={p.id} d={overlayD} fill="none" stroke={p.overlay.color} strokeWidth={1.5} strokeDasharray={p.overlay.dashed === false ? undefined : '4 3'} strokeLinejoin="round" />}
          <path d={d} fill="none" stroke={p.color} strokeWidth={1.75} strokeLinejoin="round" />
        </g>
        <text x={PAD.l + 6} y={y0 + 9} style={{ fontSize: 11, fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif", fill: C.muted }}>{p.label}<tspan style={{ ...axisText }} dx={6}>{p.unit}</tspan>{p.overlay && <tspan style={{ ...axisText, fill: p.overlay.color }} dx={10}>-- {p.overlay.label}</tspan>}</text>
      </g>
    );
  }), [conv, t, d0, d1, w, paneHeight, clipId]);

  const updateHover = (next: number | null) => {
    setHover(next);
    onHover?.(next);
  };
  const pxOf = (clientX: number) => clientX - ref.current!.getBoundingClientRect().left;
  const setSel = (next: TimeDomain | null) => { selectionRef.current = next; setSelection(next); };

  return (
    <div ref={ref}
      className="relative select-none"
      data-zoomed={zoomed ? 'true' : undefined}
      onPointerMove={(e) => {
        const px = pxOf(e.clientX);
        const tt = tFromPx(px);
        updateHover(tt);
        const d = drag.current;
        if (!d) return;
        if (d.mode === 'scrub') { onCursor(tt); return; }
        if (d.mode === 'pending' && Math.abs(px - d.x0) > DRAG_ZOOM_PX) {
          d.mode = 'select';
          onCursor(d.prevCursor); // a zoom drag does not move the scrub cursor
        }
        if (d.mode === 'select') setSel([d.t0, tt]);
      }}
      onPointerLeave={() => updateHover(null)}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        const px = pxOf(e.clientX);
        const tt = tFromPx(px);
        drag.current = { x0: px, t0: tt, prevCursor: cursor, mode: zoomable && !e.shiftKey && e.button === 0 ? 'pending' : 'scrub' };
        updateHover(tt);
        onCursor(tt);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        const sel = selectionRef.current;
        if (d?.mode === 'select' && sel) {
          const a = Math.min(sel[0], sel[1]), b = Math.max(sel[0], sel[1]);
          if (b - a >= Math.max(t1 / 2000, 1e-3)) setZoom([a, b]);
        }
        setSel(null);
      }}
      onPointerCancel={() => { drag.current = null; setSel(null); }}
      onDoubleClick={() => { if (zoomed) setZoom(null); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); onCursor(Math.max(0, Math.min(t1, (cursor ?? 0) + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 0.1)))); }
        else if (e.key === 'Escape' && zoomed) { e.preventDefault(); e.stopPropagation(); setZoom(null); }
      }}
      tabIndex={0} role="slider" aria-label="Flight time" aria-valuemin={0} aria-valuemax={t1} aria-valuenow={cursor ?? 0}
      aria-description={zoomable ? 'Drag to zoom the time axis; double-click or Escape resets the zoom.' : undefined}
      style={{ cursor: 'crosshair', outline: 'none' }}>
      <svg width={w} height={totalH} style={{ display: 'block' }}>
        <defs><clipPath id={clipId}><rect x={PAD.l} y={0} width={inner} height={plotH} /></clipPath></defs>
        <g clipPath={`url(#${clipId})`}>
          {(highlights ?? (highlight ? [highlight] : []))
            .filter(([s, e]) => e > s && e >= d0 && s <= d1)
            .map(([s, e], i) => {
              const a = Math.max(s, d0), b = Math.min(e, d1);
              return <rect key={`${s}-${e}-${i}`} data-burn-highlight="true" x={X(a)} y={0} width={Math.max(1, X(b) - X(a))} height={plotH} fill={C.hover} />;
            })}
        </g>
        {paneLayer}
        {events.filter((e) => e.t >= d0 - 1e-9 && e.t <= d1 + 1e-9).map((e, eIdx) => {
          const emphasized = highlightEvent === e.kind || (cursor !== null && Math.abs(cursor - e.t) < span / 400);
          const color = EVENT_COLOR[e.kind] ?? C.lineStrong;
          return (
            <g key={`${e.kind}-${e.t}-${eIdx}`} data-event-marker={e.kind}>
              <line
                x1={X(e.t)}
                x2={X(e.t)}
                y1={0}
                y2={plotH}
                stroke={emphasized ? color : C.lineStrong}
                strokeWidth={emphasized ? 1.5 : 1}
                strokeDasharray={emphasized ? undefined : '3 3'}
                strokeOpacity={emphasized ? 0.95 : 0.6}
              />
              <circle cx={X(e.t)} cy={3} r={emphasized ? 3 : 2} fill={color} />
            </g>
          );
        })}
        {xt.map((v) => <text key={v} x={X(v)} y={totalH - 8} textAnchor="middle" style={axisText}>{+v.toFixed(3)}s</text>)}
        {selection && (
          <rect data-zoom-selection="true"
            x={X(Math.min(selection[0], selection[1]))} y={0}
            width={Math.max(1, Math.abs(X(selection[1]) - X(selection[0])))} height={plotH}
            fill={C.accent} fillOpacity={0.1} stroke={C.accent} strokeOpacity={0.45} strokeWidth={1} />
        )}
        {inView(cursor) && <line x1={X(cursor)} x2={X(cursor)} y1={0} y2={plotH} stroke={C.accent} strokeWidth={1.25} />}
        {hover !== null && hover !== cursor && <line x1={X(hover)} x2={X(hover)} y1={0} y2={plotH} stroke={C.muted} strokeWidth={1} strokeDasharray="2 2" />}
        {idx !== null && !selection && conv.map((p, i) => {
          const { top, h } = geom(i);
          const v = p.t ? sampleAt(p.t, p.vals, t[idx]) : p.vals[idx];
          if (!Number.isFinite(v)) return null;
          const Y = top + h - ((v - p.lo) / (p.hi - p.lo)) * h;
          return <circle key={p.id} cx={X(t[idx])} cy={Y} r={3.5} fill={p.color} stroke={C.panel} strokeWidth={2} />;
        })}
      </svg>
      {idx !== null && !selection && (
        <div data-time-stack-tooltip="true" className="pointer-events-none absolute top-1 rounded px-2 py-1.5 text-[11px] shadow-lg" style={{ left: Math.max(PAD.l + 4, Math.min(X(t[idx]) + 10, w - 196)), background: C.raised, border: `1px solid ${C.lineStrong}` }}>
          <div className="mb-0.5 font-geist-mono" style={{ color: C.muted }}>t = {t[idx].toFixed(2)} s</div>
          {conv.map((p) => (
            <div key={p.id} className="flex items-center gap-2 font-geist-mono tnum">
              <span className="h-[2px] w-2.5" style={{ background: p.color }} /><span style={{ color: C.muted }}>{p.label}</span>
              <span className="ml-auto pl-3" style={{ color: C.fg }}>{show(paneValueAt(p, t, idx), p.kind, units, p.digits).text} <span style={{ color: C.dim }}>{p.unit}</span></span>
            </div>
          ))}
        </div>
      )}
      {zoomed && (
        <div
          data-zoom-pill="true"
          className="absolute top-0.5 z-10 inline-flex items-center gap-1.5 rounded-full px-2 py-[1px] font-geist-mono text-[10.5px] leading-[18px]"
          style={{ right: PAD.r, background: C.raised, border: `1px solid ${C.line}`, color: C.muted }}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <span>Zoomed T+{fmtT(d0, span)}–{fmtT(d1, span)} s</span>
          <span aria-hidden="true" style={{ color: C.faint }}>·</span>
          <button type="button" className="cursor-pointer font-sans hover:underline" style={{ color: C.accent }} onClick={() => setZoom(null)}>Reset zoom</button>
        </div>
      )}
    </div>
  );
}


/* ───────────── events strip (non-overlapping inline chips synced with TimeStack markers) ───────────── */

export function EventStrip({ events, tMax, cursor, onPick, onHoverEvent }: {
  events: FlightEvent[]; tMax: number; cursor: number | null; onPick: (t: number) => void;
  width?: number; onHoverEvent?: (kind: FlightEvent['kind'] | null) => void;
}) {
  const shown = useMemo(
    () => [...events].filter((e) => e.t <= tMax).sort((a, b) => a.t - b.t),
    [events, tMax],
  );
  if (shown.length === 0) return null;
  return (
    <div
      role="group"
      aria-label="Flight events"
      data-event-strip="inline"
      className="flex flex-wrap items-center gap-1.5 px-3 py-1"
    >
      {shown.map((e, idx) => {
        const active = cursor !== null && Math.abs(cursor - e.t) < tMax / 400;
        const dotColor = EVENT_COLOR[e.kind] ?? C.muted;
        return (
          <button
            key={`${e.kind}-${e.t}-${idx}`}
            type="button"
            onClick={() => onPick(e.t)}
            onPointerEnter={() => onHoverEvent?.(e.kind)}
            onPointerLeave={() => onHoverEvent?.(null)}
            onFocus={() => onHoverEvent?.(e.kind)}
            onBlur={() => onHoverEvent?.(null)}
            className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10.5px] leading-tight whitespace-nowrap hover:bg-white/5"
            style={{
              color: active ? C.fg : C.muted,
              border: `1px solid ${active ? C.accent : C.line}`,
              background: active ? `color-mix(in srgb, ${C.accent} 10%, ${C.panel})` : C.sunken,
            }}
            title={`${e.label} · t = ${e.t.toFixed(2)} s`}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: dotColor }} />
            <span>{e.label}</span>
            <span className="font-geist-mono tnum" style={{ color: C.dim }}>{e.t.toFixed(1)}s</span>
          </button>
        );
      })}
    </div>
  );
}

/* ───────────── flutter: speeds and margin vs time ───────────── */

export function FlutterChart({ points, gate, cursor, onCursor, worstT }: { points: FlutterPoint[]; gate: number; cursor: number | null; onCursor: (t: number | null) => void; worstT: number }) {
  const t = points.map((p) => p.t);
  const panes: Pane[] = [
    { id: 'air', label: 'Airspeed', kind: 'speed', values: points.map((p) => p.airspeed), color: C.s1 },
    { id: 'vf', label: 'Flutter speed', kind: 'speed', values: points.map((p) => p.flutterSpeed), color: C.s2 },
    { id: 'margin', label: 'Margin', kind: 'ratio', values: points.map((p) => Math.min(p.margin, 12)), color: C.s3, threshold: { value: gate, label: `${gate}× gate` } }
  ];
  return <TimeStack t={t} panes={panes} cursor={cursor ?? worstT} onCursor={onCursor} paneHeight={70} />;
}

/* ───────────── landing scatter with containment rings ───────────── */

/** Smallest square the scatter may shrink to; below this the rings and labels stop being readable. */
export const LANDING_SCATTER_MIN = 80;
/** Largest square: a tall dock keeps the chart it always had. */
export const LANDING_SCATTER_MAX = 340;

/**
 * The square chart edge for the box the stage gives it. Every ring, point, tick
 * and the N / radius labels are placed from this one number, so a shorter dock
 * rescales the plotted geometry and never the text.
 */
export function landingScatterSize(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return LANDING_SCATTER_MIN;
  return Math.max(LANDING_SCATTER_MIN, Math.min(LANDING_SCATTER_MAX, Math.floor(Math.min(width, height))));
}

export function LandingScatter({ landings, mean, rings, boundaryM }: { landings: { x: number; y: number }[]; mean: { x: number; y: number }; rings: { r: number; label: string }[]; boundaryM?: number }) {
  const units = useSessionStore((s) => s.units);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState(LANDING_SCATTER_MIN);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const next = landingScatterSize(el.clientWidth, el.clientHeight);
      setSize((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const ext = Math.max(50, ...landings.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))), ...rings.map((r) => Math.hypot(mean.x, mean.y) + r.r), boundaryM ?? 0) * 1.1;
  const S = size, half = S / 2;
  const P = (x: number, y: number) => [half + (x / ext) * (half - 14), half - (y / ext) * (half - 14)] as const;
  const tk = ticks(0, ext, 3).filter((v) => v > 0);
  const f = show(1, 'dist', units);
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div ref={box} className="relative flex min-h-0 w-full flex-1 items-center justify-center">
        <div className="relative" style={{ width: S, height: S }}>
          <svg width={S} height={S} role="img" aria-label={`${landings.length} simulated landing points`}>
            {tk.map((v) => {
              const rPx = (v / ext) * (half - 14);
              const labelY = Math.max(12, half - rPx - 2);
              return (
                <g key={v}>
                  <circle cx={half} cy={half} r={rPx} fill="none" stroke={C.line} />
                  <text
                    x={half - 6}
                    textAnchor="end"
                    y={labelY}
                    paintOrder="stroke"
                    stroke={C.panel}
                    strokeWidth={3}
                    strokeLinejoin="round"
                    style={axisText}
                  >
                    {(v * f.value).toFixed(0)} {f.unit}
                  </text>
                </g>
              );
            })}
            <line x1={half} x2={half} y1={8} y2={S - 8} stroke={C.line} /><line x1={8} x2={S - 8} y1={half} y2={half} stroke={C.line} />
            <text x={half + 4} y={14} paintOrder="stroke" stroke={C.panel} strokeWidth={3} strokeLinejoin="round" style={axisText}>N</text>
            {rings.map((r, i) => { const [cx, cy] = P(mean.x, mean.y); return <circle key={r.label} cx={cx} cy={cy} r={(r.r / ext) * (half - 14)} fill="none" stroke={[C.s1, C.s2, C.s3][i]} strokeWidth={1.5} strokeDasharray={i === 2 ? '4 3' : undefined} />; })}
            {boundaryM !== undefined && <circle data-waiver-boundary cx={half} cy={half} r={(boundaryM / ext) * (half - 14)} fill="none" stroke={C.bad} strokeWidth={1.5} strokeDasharray="6 3" />}
            {landings.map((p, i) => { const [x, y] = P(p.x, p.y); return <circle key={i} cx={x} cy={y} r={hover === i ? 4 : 2.5} fill={C.fg} fillOpacity={0.55} stroke={C.panel} strokeWidth={1} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} />; })}
            <g><rect x={half - 4} y={half - 4} width={8} height={8} fill={C.accent} transform={`rotate(45 ${half} ${half})`} /></g>
          </svg>
          {hover !== null && (() => { const [x, y] = P(landings[hover].x, landings[hover].y); return <div className="pointer-events-none absolute rounded px-2 py-1 font-geist-mono text-[11px]" style={{ left: x + 8, top: y - 30, background: C.raised, border: `1px solid ${C.lineStrong}` }}>{(landings[hover].x * f.value).toFixed(0)} E, {(landings[hover].y * f.value).toFixed(0)} N {f.unit}</div>; })()}
        </div>
      </div>
      <div className="mt-1 flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10.5px] leading-tight" style={{ color: C.muted }}>
        {rings.map((r, i) => <span key={r.label} className="inline-flex items-center gap-1 whitespace-nowrap"><svg width="12" height="6" aria-hidden><line x1="0" y1="3" x2="12" y2="3" stroke={[C.s1, C.s2, C.s3][i]} strokeWidth="1.5" strokeDasharray={i === 2 ? '4 3' : undefined} /></svg>{r.label} within {(r.r * f.value).toFixed(0)} {f.unit}</span>)}{rings.length > 0 && <span className="whitespace-nowrap">measured from the average landing point, not the pad</span>}
        <span className="inline-flex items-center gap-1 whitespace-nowrap"><span className="h-2 w-2 rotate-45" style={{ background: C.accent }} />Pad</span>
        {boundaryM !== undefined && <span className="inline-flex items-center gap-1 whitespace-nowrap"><svg width="12" height="6" aria-hidden><line x1="0" y1="3" x2="12" y2="3" stroke={C.bad} strokeWidth="1.5" strokeDasharray="6 3" /></svg>Boundary {(boundaryM * f.value).toFixed(0)} {f.unit}</span>}
      </div>
    </div>
  );
}

/* ───────────── horizontal share bar (used in lists) ───────────── */

export function ShareBar({ pct, color = C.s1, max = 100 }: { pct: number; color?: string; max?: number }) {
  return (
    <span className="relative block h-[6px] w-full overflow-hidden rounded-full" style={{ background: C.hover }}>
      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(0, Math.min(100, (Math.abs(pct) / max) * 100))}%`, background: color }} />
    </span>
  );
}
