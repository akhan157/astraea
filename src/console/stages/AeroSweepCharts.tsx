/**
 * RASAero-grade Mach sweep SVG charts for the Aero stage:
 * - CD(Mach): power-off vs power-on across the full computed Mach sweep
 * - CP(Mach): center of pressure from nose tip across Mach
 *
 * Follows Astraea's hand-rolled SVG visual language (Charts.tsx + C tokens):
 * 1.75px strokes, recessive grid, synchronized hover crosshair and Geist Mono
 * axis ticks/readouts.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../../state/session';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import type { AeroSweepPoint } from './aeroSweep';

const PAD = { l: 48, r: 14, t: 28, b: 24 };
const CHART_H = 160;
const DEFAULT_W = 460;
const EMPIRICAL_SCOPE_MACH = DEV_EMPIRICAL_MACH_MAX;
const axisText = { fontSize: 10, fontFamily: "'Geist Mono', ui-monospace, Menlo, monospace", fill: C.dim } as const;

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

function nearestIndex(points: readonly AeroSweepPoint[], mach: number): number {
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].mach < mach) lo = mid;
    else hi = mid;
  }
  return Math.abs(points[lo].mach - mach) <= Math.abs(points[hi].mach - mach) ? lo : hi;
}

function polylinePath(xs: number[], ys: number[]): string {
  let d = '';
  for (let i = 0; i < xs.length; i++) {
    d += `${i === 0 ? 'M' : 'L'}${xs[i].toFixed(1)} ${ys[i].toFixed(1)}`;
  }
  return d;
}

export function AeroSweepCharts({
  points,
  cpSupported,
  stale = false,
}: {
  points: readonly AeroSweepPoint[];
  cpSupported: boolean;
  stale?: boolean;
}) {
  const units = useSessionStore((s) => s.units);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(DEFAULT_W);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 120) setWidth(Math.floor(el.clientWidth));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const sorted = useMemo(
    () => [...points].sort((a, b) => a.mach - b.mach),
    [points],
  );

  const geom = useMemo(() => {
    if (sorted.length === 0) return null;
    const mMin = sorted[0].mach;
    const mMax = Math.max(sorted[sorted.length - 1].mach, mMin + 0.5);
    const cdVals = sorted.flatMap((p) => [p.off, p.on]);
    const cdLo = 0;
    const cdRawHi = Math.max(...cdVals, 0.1);
    const cdHi = cdRawHi * 1.1;

    const lenFactor = show(1, 'len', units).value;
    const lenUnit = show(1, 'len', units).unit;
    const cpVals = sorted.map((p) => p.cp * lenFactor);
    const cpRawLo = Math.min(...cpVals);
    const cpRawHi = Math.max(...cpVals);
    const cpSpan = Math.max(cpRawHi - cpRawLo, Math.abs(cpRawHi) * 0.08, 1);
    const cpLo = Math.max(0, cpRawLo - cpSpan * 0.15);
    const cpHi = cpRawHi + cpSpan * 0.15;

    return {
      mMin,
      mMax,
      cdLo,
      cdHi,
      cpLo,
      cpHi,
      cpVals,
      lenUnit,
      xTicks: niceTicks(mMin, mMax, 6),
      cdTicks: niceTicks(cdLo, cdHi, 4),
      cpTicks: niceTicks(cpLo, cpHi, 4),
    };
  }, [sorted, units]);

  if (!geom || sorted.length < 2) return null;

  // Two side-by-side panes on wide containers, stacked cleanly on narrow docks.
  const twoUp = width >= 660;
  const paneW = twoUp ? Math.floor((width - 12) / 2) : width;
  const innerW = Math.max(100, paneW - PAD.l - PAD.r);
  const innerH = CHART_H - PAD.t - PAD.b;

  const X = (m: number) => PAD.l + ((m - geom.mMin) / (geom.mMax - geom.mMin)) * innerW;
  const Ycd = (cd: number) => PAD.t + innerH - ((cd - geom.cdLo) / (geom.cdHi - geom.cdLo)) * innerH;
  const Ycp = (cp: number) => PAD.t + innerH - ((cp - geom.cpLo) / (geom.cpHi - geom.cpLo)) * innerH;

  const xs = sorted.map((p) => X(p.mach));
  const cdOffPath = polylinePath(xs, sorted.map((p) => Ycd(p.off)));
  const cdOnPath = polylinePath(xs, sorted.map((p) => Ycd(p.on)));
  const cpPath = polylinePath(xs, geom.cpVals.map((v) => Ycp(v)));
  const hasSonic = geom.mMin < 1 && geom.mMax > 1;
  const sonicX = X(1);
  const hasEmpiricalBound = geom.mMin < EMPIRICAL_SCOPE_MACH && geom.mMax > EMPIRICAL_SCOPE_MACH;
  const empiricalX = X(EMPIRICAL_SCOPE_MACH);
  const extrapWidth = Math.max(0, paneW - PAD.r - empiricalX);

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const px = ((e.clientX - rect.left) / rect.width) * paneW;
    const frac = Math.max(0, Math.min(1, (px - PAD.l) / innerW));
    const mach = geom.mMin + frac * (geom.mMax - geom.mMin);
    setHoverIdx(nearestIndex(sorted, mach));
  };

  const hovered = hoverIdx !== null ? sorted[hoverIdx] : null;
  const hoveredX = hovered !== null ? X(hovered.mach) : null;

  return (
    <div ref={boxRef} className="mt-3 space-y-2" data-aero-sweep-charts="true" style={{ opacity: stale ? 0.5 : 1 }}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: C.muted }}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <svg width="14" height="6" aria-hidden><line x1="0" y1="3" x2="14" y2="3" stroke={C.s1} strokeWidth="1.75" /></svg>
            CD power-off
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="14" height="6" aria-hidden><line x1="0" y1="3" x2="14" y2="3" stroke={C.s2} strokeWidth="1.75" strokeDasharray="4 2.5" /></svg>
            CD power-on
          </span>
          {cpSupported && (
            <span className="inline-flex items-center gap-1.5">
              <svg width="14" height="6" aria-hidden><line x1="0" y1="3" x2="14" y2="3" stroke={C.s3} strokeWidth="1.75" /></svg>
              CP from nose ({geom.lenUnit})
            </span>
          )}
        </div>
        <div className="font-geist-mono tnum" data-aero-sweep-readout="true" style={{ color: hovered ? C.fg : C.dim }}>
          {hovered
            ? `M ${hovered.mach.toFixed(2)} · Cd off ${hovered.off.toFixed(3)} · Cd on ${hovered.on.toFixed(3)}${cpSupported ? ` · CP ${show(hovered.cp, 'len', units, 0).text} ${geom.lenUnit}` : ''}`
            : `Full sweep: ${sorted.length} points (Mach ${geom.mMin.toFixed(1)}–${geom.mMax.toFixed(1)}) · hover to inspect`}
        </div>
      </div>

      <div className={twoUp ? 'grid grid-cols-2 gap-3' : 'space-y-3'}>
        <div className="rounded-md p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <svg
            width="100%"
            viewBox={`0 0 ${paneW} ${CHART_H}`}
            role="img"
            aria-label="Drag coefficient CD versus Mach (power-off and power-on)"
            onPointerMove={onPointerMove}
            onPointerLeave={() => setHoverIdx(null)}
            style={{ display: 'block', cursor: 'crosshair' }}
          >
            <text x={PAD.l} y={12} style={{ fontSize: 11, fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif", fill: C.muted }}>
              CD(Mach)
            </text>
            {hasEmpiricalBound && (
              <g data-extrapolated-band="true">
                <rect x={empiricalX} y={PAD.t} width={extrapWidth} height={innerH} fill={C.changed} fillOpacity={0.07} />
                <line x1={empiricalX} x2={empiricalX} y1={PAD.t} y2={CHART_H - PAD.b} stroke={C.changed} strokeOpacity={0.75} strokeDasharray="3 3" />
                <text x={empiricalX + 3} y={PAD.t - 5} style={{ ...axisText, fill: C.changed }}>
                  {extrapWidth >= 132 ? `M ${EMPIRICAL_SCOPE_MACH.toFixed(2)} · extrapolated` : `M ${EMPIRICAL_SCOPE_MACH.toFixed(2)}`}
                </text>
              </g>
            )}
            {geom.cdTicks.map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={paneW - PAD.r} y1={Ycd(v)} y2={Ycd(v)} stroke={C.line} />
                <text x={PAD.l - 6} y={Ycd(v) + 3} textAnchor="end" style={axisText}>{v.toFixed(2)}</text>
              </g>
            ))}
            {hasSonic && (
              <g>
                <line x1={sonicX} x2={sonicX} y1={PAD.t} y2={CHART_H - PAD.b} stroke={C.lineStrong} strokeDasharray="3 3" />
                <text x={sonicX} y={PAD.t - 5} textAnchor="middle" style={axisText}>M 1</text>
              </g>
            )}
            {geom.xTicks.map((m) => (
              <text key={m} x={X(m)} y={CHART_H - 7} textAnchor="middle" style={axisText}>
                {m.toFixed(m % 1 === 0 ? 0 : 1)}
              </text>
            ))}
            <path d={cdOffPath} fill="none" stroke={C.s1} strokeWidth={1.75} strokeLinejoin="round" data-series="cd-power-off" />
            <path d={cdOnPath} fill="none" stroke={C.s2} strokeWidth={1.75} strokeDasharray="5 3" strokeLinejoin="round" data-series="cd-power-on" />
            {hovered && hoveredX !== null && (
              <g>
                <line x1={hoveredX} x2={hoveredX} y1={PAD.t} y2={CHART_H - PAD.b} stroke={C.accent} strokeWidth={1} />
                <circle cx={hoveredX} cy={Ycd(hovered.off)} r={3.25} fill={C.s1} stroke={C.panel} strokeWidth={1.5} />
                <circle cx={hoveredX} cy={Ycd(hovered.on)} r={3.25} fill={C.s2} stroke={C.panel} strokeWidth={1.5} />
              </g>
            )}
          </svg>
        </div>

        <div className="rounded-md p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          {cpSupported ? (
            <svg
              width="100%"
              viewBox={`0 0 ${paneW} ${CHART_H}`}
              role="img"
              aria-label={`Center of pressure CP (${geom.lenUnit}) versus Mach`}
              onPointerMove={onPointerMove}
              onPointerLeave={() => setHoverIdx(null)}
              style={{ display: 'block', cursor: 'crosshair' }}
            >
              <text x={PAD.l} y={12} style={{ fontSize: 11, fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif", fill: C.muted }}>
                CP(Mach) <tspan style={axisText} dx={4}>{geom.lenUnit} from nose</tspan>
              </text>
              {hasEmpiricalBound && (
                <g data-extrapolated-band="true">
                  <rect x={empiricalX} y={PAD.t} width={extrapWidth} height={innerH} fill={C.changed} fillOpacity={0.07} />
                  <line x1={empiricalX} x2={empiricalX} y1={PAD.t} y2={CHART_H - PAD.b} stroke={C.changed} strokeOpacity={0.75} strokeDasharray="3 3" />
                  <text x={empiricalX + 3} y={PAD.t - 5} style={{ ...axisText, fill: C.changed }}>
                    {extrapWidth >= 132 ? `M ${EMPIRICAL_SCOPE_MACH.toFixed(2)} · extrapolated` : `M ${EMPIRICAL_SCOPE_MACH.toFixed(2)}`}
                  </text>
                </g>
              )}
              {geom.cpTicks.map((v) => (
                <g key={v}>
                  <line x1={PAD.l} x2={paneW - PAD.r} y1={Ycp(v)} y2={Ycp(v)} stroke={C.line} />
                  <text x={PAD.l - 6} y={Ycp(v) + 3} textAnchor="end" style={axisText}>
                    {v.toLocaleString('en-US', { maximumFractionDigits: 1 })}
                  </text>
                </g>
              ))}
              {hasSonic && (
                <g>
                  <line x1={sonicX} x2={sonicX} y1={PAD.t} y2={CHART_H - PAD.b} stroke={C.lineStrong} strokeDasharray="3 3" />
                  <text x={sonicX} y={PAD.t - 5} textAnchor="middle" style={axisText}>M 1</text>
                </g>
              )}
              {geom.xTicks.map((m) => (
                <text key={m} x={X(m)} y={CHART_H - 7} textAnchor="middle" style={axisText}>
                  {m.toFixed(m % 1 === 0 ? 0 : 1)}
                </text>
              ))}
              <path d={cpPath} fill="none" stroke={C.s3} strokeWidth={1.75} strokeLinejoin="round" data-series="cp-mach" />
              {hovered && hoveredX !== null && hoverIdx !== null && (
                <g>
                  <line x1={hoveredX} x2={hoveredX} y1={PAD.t} y2={CHART_H - PAD.b} stroke={C.accent} strokeWidth={1} />
                  <circle cx={hoveredX} cy={Ycp(geom.cpVals[hoverIdx])} r={3.25} fill={C.s3} stroke={C.panel} strokeWidth={1.5} />
                </g>
              )}
            </svg>
          ) : (
            <div className="flex h-[160px] items-center justify-center px-3 text-center text-[11.5px]" style={{ color: C.dim }}>
              CP(Mach) plot unavailable for this geometry.
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]" style={{ color: C.dim }} data-atmosphere-note="true">
        <span>US76 atmosphere (0–1000 km; &gt;100 km rarefied)</span>
        {hasEmpiricalBound && <span>Blind flight validation ends at M {BLIND_VALIDATED_MACH_MAX.toFixed(2)}; dev empirical scope ends at M {EMPIRICAL_SCOPE_MACH.toFixed(2)}; shaded region (&gt; M {EMPIRICAL_SCOPE_MACH.toFixed(2)}) is extrapolated.</span>}
      </div>
    </div>
  );
}
