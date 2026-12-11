/**
 * One coefficient-versus-Mach chart for the Aero workbench (RASAero-style):
 * a fixed Mach 0–6 axis so every chart lines up column-for-column, the
 * empirical-validation boundary at M 3.11 drawn as a hatched band, an
 * optional flown-Mach band, and a synchronized hover crosshair whose Mach is
 * shared across every chart in the workbench (`hoverMach` / `onHoverMach`).
 *
 * Hand-rolled SVG in the console's chart language (1.6 px strokes, recessive
 * grid, Geist Mono ticks) so it themes through the C tokens.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { C } from './theme';

export interface MachSeries {
  id: string;
  label: string;
  color: string;
  points: readonly { x: number; y: number }[];
  /** Dashed stroke (a secondary or reference curve). */
  dash?: boolean;
  /** Draw markers only (recorded samples rather than a computed sweep). */
  dots?: boolean;
}

export interface MachRefLine { y: number; label: string; color?: string }

const PAD = { l: 44, r: 12, t: 10, b: 22 };
const EMPIRICAL_MACH = 3.11;
const mono = "'Geist Mono', ui-monospace, Menlo, monospace";

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

function nearest(points: readonly { x: number; y: number }[], x: number): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  for (const p of points) if (best === null || Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
  return best;
}

export function MachChart({
  series, refLines = [], height = 168, xMax = 6, yDigits = 2, yUnit, flownMach, hoverMach, onHoverMach, ariaLabel, empty, stale = false, yFloor,
}: {
  series: readonly MachSeries[];
  refLines?: readonly MachRefLine[];
  height?: number;
  xMax?: number;
  yDigits?: number;
  yUnit?: string;
  /** The committed flight's peak Mach: the flown envelope is tinted. */
  flownMach?: number;
  hoverMach: number | null;
  onHoverMach: (m: number | null) => void;
  ariaLabel: string;
  /** Shown in place of the plot when no series has points. */
  empty?: string;
  stale?: boolean;
  /** Clamp the lower bound of the y axis (CD never below 0). */
  yFloor?: number;
}) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(480);
  const clip = useId();
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const apply = () => setW(Math.max(220, el.clientWidth));
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const plotted = series.filter((s) => s.points.length > 0);
  const geom = useMemo(() => {
    const ys = plotted.flatMap((s) => s.points.filter((p) => p.x <= xMax + 1e-9).map((p) => p.y)).concat(refLines.map((r) => r.y)).filter(Number.isFinite);
    let lo = ys.length ? Math.min(...ys) : 0;
    let hi = ys.length ? Math.max(...ys) : 1;
    if (yFloor !== undefined) lo = Math.max(yFloor, lo);
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.1;
    lo -= pad; hi += pad;
    if (yFloor !== undefined) lo = Math.max(yFloor, lo);
    const ticks = niceTicks(lo, hi, 4);
    const iw = w - PAD.l - PAD.r;
    const ih = height - PAD.t - PAD.b;
    const X = (m: number) => PAD.l + (m / xMax) * iw;
    const Y = (v: number) => PAD.t + ih - ((v - lo) / (hi - lo || 1)) * ih;
    return { lo, hi, ticks, iw, ih, X, Y };
  }, [plotted, refLines, w, height, xMax, yFloor]);
  const { X, Y, iw, ih } = geom;
  const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(yDigits) : '—');
  const machAt = (clientX: number, rect: DOMRect) => Math.max(0, Math.min(xMax, ((clientX - rect.left - PAD.l) / iw) * xMax));
  const hover = hoverMach !== null && hoverMach >= 0 && hoverMach <= xMax ? hoverMach : null;
  const readouts = hover === null ? [] : plotted.map((s) => ({ s, p: nearest(s.points, hover) })).filter((r) => r.p && Math.abs(r.p.x - hover) < (r.s.dots ? 0.25 : 0.2));
  return (
    <div ref={wrap} className="relative w-full" style={{ opacity: stale ? 0.55 : 1 }}>
      {plotted.length === 0 ? (
        <div className="grid place-items-center rounded text-[11.5px]" style={{ height, color: C.dim, background: C.sunken }}>{empty ?? 'No data'}</div>
      ) : (
        <svg role="img" aria-label={ariaLabel} width={w} height={height} className="block select-none" style={{ touchAction: 'none' }}
          onPointerMove={(e) => onHoverMach(machAt(e.clientX, e.currentTarget.getBoundingClientRect()))}
          onPointerLeave={() => onHoverMach(null)}>
          <defs>
            <clipPath id={clip}><rect x={PAD.l} y={PAD.t} width={iw} height={ih} /></clipPath>
            <pattern id={`${clip}-hatch`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke={C.lineStrong} strokeWidth="1" />
            </pattern>
          </defs>
          {/* Flown envelope, then the extrapolated region beyond the empirical corpus. */}
          {flownMach !== undefined && Number.isFinite(flownMach) && flownMach > 0 && (
            <rect x={PAD.l} y={PAD.t} width={Math.max(0, X(Math.min(flownMach, xMax)) - PAD.l)} height={ih} fill={`color-mix(in srgb, ${C.accent} 6%, transparent)`} />
          )}
          <rect x={X(EMPIRICAL_MACH)} y={PAD.t} width={X(xMax) - X(EMPIRICAL_MACH)} height={ih} fill={`url(#${clip}-hatch)`} opacity={0.55} />
          <line x1={X(EMPIRICAL_MACH)} x2={X(EMPIRICAL_MACH)} y1={PAD.t} y2={PAD.t + ih} stroke={C.warn} strokeOpacity={0.55} strokeDasharray="3 3" />
          {(() => {
            const step = geom.ticks.length >= 2 ? Math.abs(geom.ticks[1] - geom.ticks[0]) : 1;
            const autoDigits = step < 0.005 ? 3 : step < 0.05 ? Math.max(2, yDigits) : Math.min(3, yDigits);
            const seen = new Set<string>();
            return geom.ticks.map((t) => {
              const label = Math.abs(t) >= 100 ? t.toFixed(0) : t.toFixed(Math.min(3, autoDigits));
              const showLabel = !seen.has(label);
              seen.add(label);
              return (
                <g key={t}>
                  <line x1={PAD.l} x2={PAD.l + iw} y1={Y(t)} y2={Y(t)} stroke={C.line} />
                  {showLabel && <text x={PAD.l - 6} y={Y(t) + 3} textAnchor="end" style={{ fontSize: 9.5, fontFamily: mono, fill: C.dim }}>{label}</text>}
                </g>
              );
            });
          })()}
          {[0, 1, 2, 3, 4, 5, 6].filter((m) => m <= xMax).map((m) => (
            <text key={m} x={X(m)} y={height - 6} textAnchor="middle" style={{ fontSize: 9.5, fontFamily: mono, fill: C.dim }}>{m}</text>
          ))}
          <text x={X(EMPIRICAL_MACH) + 4} y={PAD.t + 10} style={{ fontSize: 9, fontFamily: mono, fill: C.warn }} opacity={0.85}>M 3.11</text>
          <g clipPath={`url(#${clip})`}>
            {refLines.map((r) => (
              <g key={r.label}>
                <line x1={PAD.l} x2={PAD.l + iw} y1={Y(r.y)} y2={Y(r.y)} stroke={r.color ?? C.dim} strokeDasharray="4 3" strokeOpacity={0.8} />
                <text x={PAD.l + iw - 4} y={Y(r.y) - 3} textAnchor="end" style={{ fontSize: 9, fontFamily: mono, fill: r.color ?? C.dim }}>{r.label}</text>
              </g>
            ))}
            {plotted.map((s) => s.dots
              ? <g key={s.id}>{s.points.map((p, i) => <circle key={i} cx={X(p.x)} cy={Y(p.y)} r={2} fill={s.color} fillOpacity={0.8} />)}</g>
              : <path key={s.id} d={s.points.filter((p) => Number.isFinite(p.y)).map((p, i) => `${i === 0 ? 'M' : 'L'}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join('')}
                  fill="none" stroke={s.color} strokeWidth={1.6} strokeDasharray={s.dash ? '5 3' : undefined} strokeLinejoin="round" />)}
          </g>
          {hover !== null && (
            <g pointerEvents="none">
              <line x1={X(hover)} x2={X(hover)} y1={PAD.t} y2={PAD.t + ih} stroke={C.lineStrong} />
              {readouts.map(({ s, p }) => <circle key={s.id} cx={X(p!.x)} cy={Y(p!.y)} r={3} fill={C.panel} stroke={s.color} strokeWidth={1.5} />)}
            </g>
          )}
        </svg>
      )}
      {/* Legend + hover readout share one quiet line under the plot. */}
      <div className="mt-1 flex min-h-[18px] flex-wrap items-center gap-x-3 gap-y-0.5 pl-[44px] font-geist-mono text-[10.5px] tnum" style={{ color: C.dim }}>
        {hover !== null && <span style={{ color: C.muted }}>M {hover.toFixed(2)}</span>}
        {plotted.map((s) => {
          const r = readouts.find((x) => x.s.id === s.id);
          return (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-[2px] w-3 rounded" style={{ background: s.color, opacity: s.dash ? 0.7 : 1 }} />
              <span>{s.label}</span>
              {r && <span style={{ color: C.fg }}>{fmt(r.p!.y)}{yUnit ? ` ${yUnit}` : ''}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}
