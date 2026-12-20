/**
 * Flight telemetry CSV and standalone PDR/FRR-ready SVG export helpers.
 *
 * Pure and DOM-free so formatting, filenames and XML escaping can be unit-tested
 * independently of React or browser download APIs.
 */
import type { FlightEvent, FlightRun } from '../data/contract';
import { burnWindowsOf, displayFlightEvents } from '../data/adapter';
import { slugify } from '../../formats/exportPreview';
import type { ThemeMode, Units } from '../../state/session';
import { PALETTE } from '../kit/theme';
import { show, type Kind } from '../kit/units';

/** Standard gravity for m/s² → G conversion. */
export const STANDARD_GRAVITY = 9.80665;

export type ExportChannelId = 'altitude' | 'airspeed' | 'mach' | 'accel' | 'q' | 'aoa' | 'stability';

/** Dashed stability-margin references (calibers): 1.0 cal minimum, 1.5 cal customary target. */
export const STABILITY_REF_CAL = { min: 1.0, target: 1.5 } as const;

/**
 * Static-margin (normal-force arm in calibers) history on its own time base,
 * from the run's recorded moment-arm history. Points without an applicable
 * normal arm (live canopy, missing) are skipped. `null` when fewer than two
 * usable samples exist.
 */
export function stabilityMarginSeries(run: FlightRun): { t: number[]; values: number[] } | null {
  const pts = run.momentArmHistory?.points ?? [];
  const pairs: Array<[number, number]> = [];
  for (const p of pts) {
    const cal = p.normal?.armCalibers;
    if (cal !== undefined && Number.isFinite(cal) && Number.isFinite(p.timeS)) pairs.push([p.timeS, cal]);
  }
  if (pairs.length < 2) return null;
  for (let i = 1; i < pairs.length; i++) {
    if (pairs[i][0] < pairs[i - 1][0]) { pairs.sort((a, b) => a[0] - b[0]); break; }
  }
  return { t: pairs.map((p) => p[0]), values: pairs.map((p) => p[1]) };
}

export function flightCsvFilename(vehicleName: string, runNumber?: number): string {
  const slug = slugify(vehicleName || 'vehicle') || 'vehicle';
  return runNumber !== undefined ? `${slug}-flight-run${runNumber}.csv` : `${slug}-flight.csv`;
}

export function flightSvgFilename(vehicleName: string, runNumber?: number): string {
  const slug = slugify(vehicleName || 'vehicle') || 'vehicle';
  return runNumber !== undefined ? `${slug}-flight-run${runNumber}.svg` : `${slug}-flight.svg`;
}

export function flightPngFilename(vehicleName: string, runNumber?: number): string {
  const slug = slugify(vehicleName || 'vehicle') || 'vehicle';
  return runNumber !== undefined ? `${slug}-flight-run${runNumber}.png` : `${slug}-flight.png`;
}

function fmtCell(value: number | undefined, digits: number): string {
  return value !== undefined && Number.isFinite(value) ? value.toFixed(digits) : '';
}

/**
 * Formats a FlightRun's sampled telemetry series into a clean CSV table ready
 * for Excel, Python, MATLAB, or DTEG/PDR appendices.
 */
export function formatFlightCsv(run: FlightRun): string {
  const t = run.series.t;
  const ch = run.series.channels;
  const hasThrust = ch.thrust?.value.length === t.length;
  const hasDrag = ch.drag?.value.length === t.length;
  const hasMass = ch.mass?.value.length === t.length;

  const headers = [
    'time_s',
    'altitude_m',
    'airspeed_m_s',
    'mach',
    'accel_g',
    'dynamic_pressure_pa',
    'aoa_deg',
    ...(hasThrust ? ['thrust_n'] : []),
    ...(hasDrag ? ['drag_n'] : []),
    ...(hasMass ? ['mass_kg'] : []),
  ];

  const lines = [headers.join(',')];
  for (let i = 0; i < t.length; i++) {
    const accelSi = ch.accel?.value[i];
    const accelG = accelSi !== undefined && Number.isFinite(accelSi) ? accelSi / STANDARD_GRAVITY : undefined;
    const cols = [
      fmtCell(t[i], 4),
      fmtCell(ch.altitude?.value[i], 3),
      fmtCell(ch.airspeed?.value[i], 3),
      fmtCell(ch.mach?.value[i], 4),
      fmtCell(accelG, 3),
      fmtCell(ch.q?.value[i], 2),
      fmtCell(ch.aoa?.value[i], 3),
    ];
    if (hasThrust) cols.push(fmtCell(ch.thrust.value[i], 2));
    if (hasDrag) cols.push(fmtCell(ch.drag.value[i], 2));
    if (hasMass) cols.push(fmtCell(ch.mass.value[i], 4));
    lines.push(cols.join(','));
  }
  return `${lines.join('\n')}\n`;
}

function escXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

interface SvgPaneSpec {
  id: ExportChannelId;
  label: string;
  kind: Kind;
  values: number[];
  colorKey: 's1' | 's2' | 's3';
  /** Own time base (otherwise run.series.t). */
  t?: number[];
  refLines?: Array<{ value: number; label: string; colorKey: 'bad' | 'dim' }>;
}

function resolvePanes(run: FlightRun, channels: readonly ExportChannelId[]): SvgPaneSpec[] {
  const tLen = run.series.t.length;
  const ch = run.series.channels;
  const out: SvgPaneSpec[] = [];
  for (const id of channels) {
    if (id === 'altitude' && ch.altitude?.value.length === tLen) {
      out.push({ id, label: 'Altitude', kind: 'dist', values: ch.altitude.value, colorKey: 's1' });
    } else if (id === 'airspeed' && ch.airspeed?.value.length === tLen) {
      out.push({ id, label: 'Airspeed', kind: 'speed', values: ch.airspeed.value, colorKey: 's1' });
    } else if (id === 'mach' && ch.mach?.value.length === tLen) {
      out.push({ id, label: 'Mach', kind: 'mach', values: ch.mach.value, colorKey: 's1' });
    } else if (id === 'accel' && ch.accel?.value.length === tLen) {
      out.push({ id, label: 'Acceleration', kind: 'g', values: ch.accel.value.map((a) => a / STANDARD_GRAVITY), colorKey: 's2' });
    } else if (id === 'q' && ch.q?.value.length === tLen) {
      out.push({ id, label: 'Dynamic pressure', kind: 'press', values: ch.q.value, colorKey: 's2' });
    } else if (id === 'aoa' && ch.aoa?.value.length === tLen) {
      out.push({ id, label: 'Angle of attack', kind: 'angle', values: ch.aoa.value, colorKey: 's3' });
    } else if (id === 'stability') {
      const sm = stabilityMarginSeries(run);
      if (sm) {
        out.push({
          id, label: 'Stability margin', kind: 'cal', values: sm.values, t: sm.t, colorKey: 's3',
          refLines: [
            { value: STABILITY_REF_CAL.min, label: '1.0 cal min', colorKey: 'bad' },
            { value: STABILITY_REF_CAL.target, label: '1.5 cal', colorKey: 'dim' },
          ],
        });
      }
    }
  }
  return out;
}

function eventColor(kind: FlightEvent['kind'], palette: (typeof PALETTE)[ThemeMode]): string {
  switch (kind) {
    case 'ignition':
    case 'burnout':
    case 'stage_ignition':
      return palette.s2;
    case 'rail_exit':
    case 'max_q':
    case 'stage_separation':
    case 'stage_lockout':
      return palette.s3;
    case 'apogee_drogue':
      return palette.accent;
    case 'main':
      return palette.s1;
    case 'touchdown':
      return palette.ok;
    default:
      return palette.muted;
  }
}

/**
 * Generates a standalone, self-contained vector SVG of the flight telemetry
 * profile using resolved hex colors (no CSS variables), suitable for PDR/FRR
 * reports, LaTeX, Word, or browser viewing. `domain` restricts the time axis
 * (seconds) to a zoom window; y-ranges are re-fitted to the visible samples.
 */
export function formatFlightSvg(
  run: FlightRun,
  opts: {
    units?: Units;
    channels?: readonly ExportChannelId[];
    theme?: ThemeMode;
    vehicleName?: string;
    includeBooster?: boolean;
    /** Visible time window [t0, t1] in seconds; omit for the full run. */
    domain?: readonly [number, number] | null;
    /** Overrides the page background (e.g. '#FFFFFF' for raster exports). */
    background?: string;
  } = {},
): string {
  const units: Units = opts.units ?? 'metric';
  const theme: ThemeMode = opts.theme ?? 'light';
  const palette = PALETTE[theme];
  const requested = opts.channels ?? ['altitude', 'airspeed', 'mach'];
  const panes = resolvePanes(run, requested);
  const t = run.series.t;
  const tEnd = t[t.length - 1] ?? 1;
  const dom = opts.domain;
  const zoomed = !!dom && dom[1] > dom[0] && (dom[0] > 0 || dom[1] < tEnd);
  const tMin = zoomed ? Math.max(0, dom[0]) : 0;
  const tMax = zoomed ? Math.min(tEnd, dom[1]) : tEnd;
  const tSpan = Math.max(tMax - tMin, 1e-6);
  const inDomain = (time: number) => time >= tMin - 1e-9 && time <= tMax + 1e-9;
  const booster = run.boosterTrajectory;
  const showBoosterCurve = opts.includeBooster !== false && (booster?.points.length ?? 0) > 1;

  const width = 920;
  const padL = 64;
  const padR = 24;
  const headerH = 62;
  const paneH = 108;
  const footerH = 34;
  const innerW = width - padL - padR;
  const totalH = headerH + Math.max(1, panes.length) * paneH + footerH;
  const X = (time: number) => padL + ((time - tMin) / tSpan) * innerW;

  const title = `${opts.vehicleName ? `${opts.vehicleName} — ` : ''}Flight telemetry${run.runNumber !== undefined ? ` (Run #${run.runNumber})` : ''}`;
  const apogee = show(run.summary.apogee.value, 'dist', units);
  const maxMach = show(run.summary.maxMach.value, 'mach', units);
  const maxAccel = show(run.summary.maxAccelG.value, 'g', units);
  const tDigits = tSpan < 2 ? 2 : tSpan < 20 ? 1 : 0;
  const windowLabel = zoomed ? ` · T+${tMin.toFixed(tDigits)}–${tMax.toFixed(tDigits)} s` : '';
  const subtitle = `Apogee ${apogee.text} ${apogee.unit} · Max Mach ${maxMach.text} ${maxMach.unit} · Max Accel ${maxAccel.text} ${maxAccel.unit}${windowLabel}`;

  const sortedEvents = displayFlightEvents(run.events).filter((e) => inDomain(e.t)).sort((a, b) => a.t - b.t);
  const xTicks = niceTicks(tMin, tMax, 8);
  const gridColor = theme === 'light' ? '#E2E8F0' : '#1F242B';
  const borderColor = theme === 'light' ? '#CBD5E1' : '#2C323B';
  const burnWindows = burnWindowsOf(run.events);

  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalH}" width="${width}" height="${totalH}">`);
  parts.push(`<rect x="0" y="0" width="${width}" height="${totalH}" fill="${opts.background ?? palette.panel}" />`);
  parts.push(`<text x="${padL}" y="22" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="600" fill="${palette.fg}">${escXml(title)}</text>`);
  parts.push(`<text x="${padL}" y="39" font-family="ui-monospace, Menlo, monospace" font-size="11" fill="${palette.muted}">${escXml(subtitle)}</text>`);

  // Non-overlapping inline event strip across the top
  if (sortedEvents.length > 0) {
    let cursorX = padL;
    const stripY = 54;
    for (const ev of sortedEvents) {
      const text = `${ev.label} ${ev.t.toFixed(1)}s`;
      const estW = text.length * 6.2 + 18;
      if (cursorX + estW > width - padR) break;
      const ec = eventColor(ev.kind, palette);
      parts.push(`<circle cx="${(cursorX + 4).toFixed(1)}" cy="${(stripY - 3.5).toFixed(1)}" r="3" fill="${ec}" />`);
      parts.push(`<text x="${(cursorX + 11).toFixed(1)}" y="${stripY}" font-family="ui-monospace, Menlo, monospace" font-size="10" fill="${palette.muted}">${escXml(text)}</text>`);
      cursorX += estW + 8;
    }
  }

  const plotTop = headerH;
  const plotBottom = headerH + Math.max(1, panes.length) * paneH;
  parts.push(`<defs><clipPath id="flight-plot-clip"><rect x="${padL}" y="${plotTop}" width="${innerW}" height="${plotBottom - plotTop}" /></clipPath></defs>`);

  // Burn phase highlights (single-stage or multi-stage), clipped to the visible window
  for (const [bStart, bEnd] of burnWindows) {
    const a = Math.max(bStart, tMin);
    const b = Math.min(bEnd, tMax);
    if (bEnd > bStart && b >= a) {
      const bw = Math.max(1, X(b) - X(a));
      parts.push(`<rect data-burn-highlight="true" x="${X(a).toFixed(1)}" y="${plotTop}" width="${bw.toFixed(1)}" height="${plotBottom - plotTop}" fill="${palette.s2}" fill-opacity="0.06" />`);
    }
  }

  // Event vertical marker lines
  for (const ev of sortedEvents) {
    const ex = X(ev.t).toFixed(1);
    const ec = eventColor(ev.kind, palette);
    parts.push(`<line x1="${ex}" y1="${plotTop}" x2="${ex}" y2="${plotBottom}" stroke="${ec}" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 3" />`);
  }

  /** Path over the visible window (plus one neighbour each side); non-finite samples break the line. */
  const pathOf = (ts: readonly number[], vs: readonly number[], Y: (v: number) => number): string => {
    let d = '';
    let pen = false;
    const n = Math.min(ts.length, vs.length);
    let start = 0;
    while (start + 1 < n && ts[start + 1] < tMin) start++;
    for (let i = start; i < n; i++) {
      const x = ts[i];
      const v = vs[i];
      if (!Number.isFinite(x) || !Number.isFinite(v)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(v).toFixed(1)}`;
      pen = true;
      if (x > tMax) break;
    }
    return d;
  };

  // Stacked telemetry panes
  panes.forEach((pane, idx) => {
    const y0 = headerH + idx * paneH;
    const top = y0 + 20;
    const h = paneH - 30;
    const scale = show(1, pane.kind, units);
    const paneT = pane.t ?? t;
    const vals = pane.values.map((v) => v * scale.value);
    const hasBoosterOnPane = pane.id === 'altitude' && showBoosterCurve && booster !== undefined;
    const boosterT = hasBoosterOnPane ? booster.points.map((p) => p.time) : [];
    const boosterVals = hasBoosterOnPane ? booster.points.map((p) => p.altitude * scale.value) : [];
    const finite: number[] = [];
    paneT.forEach((time, i) => { if (inDomain(time) && Number.isFinite(vals[i])) finite.push(vals[i]); });
    boosterT.forEach((time, i) => { if (inDomain(time) && Number.isFinite(boosterVals[i])) finite.push(boosterVals[i]); });
    for (const r of pane.refLines ?? []) finite.push(r.value * scale.value);
    let lo = finite.length > 0 ? Math.min(0, ...finite) : 0;
    let hi = finite.length > 0 ? Math.max(...finite) : 1;
    if (hi <= lo) hi = lo + 1;
    hi = hi + (hi - lo) * 0.08;
    const Y = (v: number) => top + h - ((v - lo) / (hi - lo)) * h;
    const yTicks = niceTicks(lo, hi, 3);
    const stroke = palette[pane.colorKey];

    parts.push(`<line x1="${padL}" y1="${y0}" x2="${width - padR}" y2="${y0}" stroke="${borderColor}" stroke-width="1" />`);
    for (const v of yTicks) {
      const py = Y(v).toFixed(1);
      parts.push(`<line x1="${padL}" y1="${py}" x2="${width - padR}" y2="${py}" stroke="${gridColor}" stroke-width="1" />`);
      parts.push(`<text x="${padL - 8}" y="${(Number(py) + 3).toFixed(1)}" text-anchor="end" font-family="ui-monospace, Menlo, monospace" font-size="10" fill="${palette.dim}">${escXml(v.toLocaleString('en-US', { maximumFractionDigits: 2 }))}</text>`);
    }
    const sortedRefs = [...(pane.refLines ?? [])].sort((a, b) => b.value - a.value);
    let prevRefLabelY = -Infinity;
    for (const r of sortedRefs) {
      const yNum = Y(r.value * scale.value);
      const py = yNum.toFixed(1);
      const rc = palette[r.colorKey];
      let labelY = yNum - 3;
      if (labelY - prevRefLabelY < 11) labelY = Math.min(top + h + 9, yNum + 9);
      prevRefLabelY = labelY;
      parts.push(`<line data-ref-line="${r.value}" x1="${padL}" y1="${py}" x2="${width - padR}" y2="${py}" stroke="${rc}" stroke-opacity="0.7" stroke-width="1" stroke-dasharray="4 3" />`);
      parts.push(`<text x="${width - padR - 2}" y="${labelY.toFixed(1)}" text-anchor="end" font-family="ui-monospace, Menlo, monospace" font-size="9.5" fill="${rc}">${escXml(r.label)}</text>`);
    }

    if (hasBoosterOnPane) {
      const bd = pathOf(boosterT, boosterVals, Y);
      if (bd !== '') {
        parts.push(`<path data-series="booster-altitude" clip-path="url(#flight-plot-clip)" d="${bd}" fill="none" stroke="${palette.changed}" stroke-width="1.5" stroke-dasharray="4 3" stroke-linejoin="round" />`);
      }
    }

    const d = pathOf(paneT, vals, Y);
    if (d !== '') {
      parts.push(`<path data-series="${pane.id}" clip-path="url(#flight-plot-clip)" d="${d}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" />`);
    }
    const boosterLegend = hasBoosterOnPane
      ? ` <tspan font-family="ui-monospace, Menlo, monospace" font-size="10" fill="${palette.changed}" dx="8">-- Booster</tspan>`
      : '';
    parts.push(`<text x="${padL + 6}" y="${y0 + 14}" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="500" fill="${palette.fg}">${escXml(pane.label)} <tspan font-family="ui-monospace, Menlo, monospace" font-size="10" fill="${palette.dim}">${escXml(scale.unit)}</tspan>${boosterLegend}</text>`);
  });

  // X-axis baseline & ticks
  parts.push(`<line x1="${padL}" y1="${plotBottom}" x2="${width - padR}" y2="${plotBottom}" stroke="${borderColor}" stroke-width="1" />`);
  for (const v of xTicks) {
    parts.push(`<text x="${X(v).toFixed(1)}" y="${plotBottom + 16}" text-anchor="middle" font-family="ui-monospace, Menlo, monospace" font-size="10" fill="${palette.dim}">${+v.toFixed(3)}s</text>`);
  }
  parts.push(`<text x="${width - padR}" y="${totalH - 6}" text-anchor="end" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="${palette.dim}">Generated by Astraea 6-DOF</text>`);
  parts.push(`</svg>`);
  return `${parts.join('\n')}\n`;
}
