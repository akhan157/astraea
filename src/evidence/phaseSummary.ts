/**
 * Prediction vs flight phase summary (roadmap: "Prediction vs. flight
 * summaries", "Time to apogee and descent rates").
 *
 * Pure and deterministic. Inputs are a frozen prediction (display-grid
 * telemetry plus event timeline) and a recorded altitude log. Phase
 * boundaries come from the prediction's own events; recorded boundaries are
 * detected only where an altitude-only log can support them and every
 * boundary carries its basis (detected / estimated / assumed / missing).
 *
 * Missing data is reported, never filled: coverage is the fraction of each
 * predicted phase window that has recorded samples no further apart than
 * the gap threshold, and every dropout, late start and early end is listed.
 * Nothing here scores a pass/fail or feeds calibration.
 */

import type { AltitudeSample } from './altimetry';
import type { FrozenPrediction } from './flightLink';

export type PhaseId = 'boost' | 'coast' | 'ascent' | 'drogue' | 'main' | 'descent';
export type BoundaryBasis = 'detected' | 'estimated' | 'assumed' | 'missing';
export type PhaseStatus = 'complete' | 'partial' | 'missing';

export interface PhaseGap {
  /** Prediction time base (seconds). */
  startS: number;
  endS: number;
  durationS: number;
  kind: 'before-log' | 'dropout' | 'after-log';
}

export interface PhaseBoundary {
  t: number | null;
  basis: BoundaryBasis;
}

export interface PhaseRow {
  id: PhaseId;
  label: string;
  predicted: { startS: number; endS: number; durationS: number };
  recorded: { start: PhaseBoundary; end: PhaseBoundary; durationS: number | null };
  /** Predicted − recorded; null unless both recorded boundaries are detected or estimated. */
  durationErrS: number | null;
  /** Altitude at the end of the phase. */
  endAltitude: { predictedM: number; recordedM: number | null; errM: number | null };
  /** Mean vertical rate across the predicted window (negative = descending). */
  meanRate: { predictedMs: number; recordedMs: number | null; errMs: number | null };
  /** Predicted − recorded altitude at recorded samples inside the window. */
  residual: { n: number; meanM: number | null; rmsM: number | null; maxAbsM: number | null };
  /** 0..1 of the predicted window covered by recorded samples. */
  coverage: number;
  gaps: PhaseGap[];
  status: PhaseStatus;
  notes: string[];
}

export interface PhaseSummary {
  alignment: {
    method: 'liftoff' | 'apogee';
    /** Added to recorded times to place them on the prediction time base. */
    offsetS: number;
    /** Recorded ground level subtracted from logged altitudes (m). */
    groundM: number;
    note: string;
  };
  apogee: { predictedM: number; recordedM: number | null; errM: number | null; errPct: number | null };
  timeToApogee: { predictedS: number; recordedS: number | null; errS: number | null };
  phases: PhaseRow[];
  gaps: PhaseGap[];
  logStartsLate: boolean;
  logEndsEarly: boolean;
  medianDtS: number;
  gapThresholdS: number;
  sampleCount: number;
}

/** Above this AGL height the log is treated as already airborne / not yet landed. */
const LIFTOFF_RISE_M = 5;
const LANDED_M = 3;

function interp(points: ReadonlyArray<{ t: number; v: number }>, t: number): number | null {
  if (points.length === 0 || t < points[0].t || t > points[points.length - 1].t) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  if (b.t === a.t) return a.v;
  return a.v + ((t - a.t) / (b.t - a.t)) * (b.v - a.v);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function firstEvent(prediction: FrozenPrediction, kinds: string[]): number | null {
  const e = prediction.events.find((ev) => kinds.includes(ev.kind));
  return e ? e.t : null;
}

/** Recorded peak climb rate time (burnout proxy), over a ≥0.5 s difference window. */
function peakClimbTime(rec: ReadonlyArray<{ t: number; v: number }>, untilT: number, gapThresholdS: number): number | null {
  let best: { t: number; rate: number } | null = null;
  let j = 0;
  for (let i = 0; i < rec.length && rec[i].t <= untilT; i++) {
    while (j < i && rec[i].t - rec[j + 1].t >= 0.5) j++;
    const dt = rec[i].t - rec[j].t;
    if (dt < 0.5 || dt > Math.max(gapThresholdS, 0.5) * 2) continue;
    const rate = (rec[i].v - rec[j].v) / dt;
    if (!best || rate > best.rate) best = { t: (rec[i].t + rec[j].t) / 2, rate };
  }
  return best ? best.t : null;
}

/**
 * Covered sub-intervals of the recorded series: consecutive samples no
 * further apart than the gap threshold. A lone sample covers nothing.
 */
function coveredSpans(rec: ReadonlyArray<{ t: number }>, gapThresholdS: number): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let start: number | null = null;
  for (let i = 1; i < rec.length; i++) {
    const ok = rec[i].t - rec[i - 1].t <= gapThresholdS;
    if (ok && start === null) start = rec[i - 1].t;
    if (!ok && start !== null) {
      spans.push([start, rec[i - 1].t]);
      start = null;
    }
  }
  if (start !== null) spans.push([start, rec[rec.length - 1].t]);
  return spans;
}

function gapsWithin(spans: Array<[number, number]>, a: number, b: number, logStart: number, logEnd: number): PhaseGap[] {
  const gaps: PhaseGap[] = [];
  let cursor = a;
  for (const [s, e] of spans) {
    if (e < a) continue;
    if (s > b) break;
    if (s > cursor) gaps.push({ startS: cursor, endS: Math.min(s, b), durationS: Math.min(s, b) - cursor, kind: cursor < logStart ? 'before-log' : 'dropout' });
    cursor = Math.max(cursor, e);
  }
  if (cursor < b) gaps.push({ startS: cursor, endS: b, durationS: b - cursor, kind: cursor >= logEnd ? 'after-log' : 'dropout' });
  return gaps.filter((g) => g.durationS > 1e-9);
}

/** Phase-by-phase recorded vs predicted summary. Throws on an empty prediction or log. */
export function summarizeFlightPhases(prediction: FrozenPrediction, recorded: readonly AltitudeSample[]): PhaseSummary {
  if (prediction.points.length === 0) throw new Error('summarizeFlightPhases: prediction has no points');
  const raw = [...recorded].filter((s) => Number.isFinite(s.timeS) && Number.isFinite(s.altitudeM)).sort((a, b) => a.timeS - b.timeS);
  if (raw.length === 0) throw new Error('summarizeFlightPhases: the log has no usable samples');

  const pred = prediction.points.map((p) => ({ t: p.t, v: p.alt }));
  const dts: number[] = [];
  for (let i = 1; i < raw.length; i++) dts.push(raw[i].timeS - raw[i - 1].timeS);
  const medianDtS = median(dts);
  const gapThresholdS = Math.max(0.5, 5 * medianDtS);

  // ---- predicted boundaries (prediction's own events, falling back to its curve) ----
  const pStart = firstEvent(prediction, ['ignition', 'rail_exit']) ?? pred[0].t;
  const pApogee = firstEvent(prediction, ['apogee_drogue']) ?? prediction.apogeeS;
  const pBurnoutRaw = firstEvent(prediction, ['burnout']);
  const pBurnout = pBurnoutRaw !== null && pBurnoutRaw > pStart && pBurnoutRaw < pApogee ? pBurnoutRaw : null;
  const pMainRaw = firstEvent(prediction, ['main']);
  const pTouch = firstEvent(prediction, ['touchdown']) ?? pred[pred.length - 1].t;
  const pMain = pMainRaw !== null && pMainRaw > pApogee && pMainRaw < pTouch ? pMainRaw : null;

  // ---- recorded alignment: liftoff when the log starts on the pad, else apogee ----
  const peak = raw.reduce((best, s) => (s.altitudeM > best.altitudeM ? s : best), raw[0]);
  const peakIndex = raw.indexOf(peak);
  const peakObserved = peakIndex > 0 && peakIndex < raw.length - 1
    && dts[peakIndex - 1] <= gapThresholdS && dts[peakIndex] <= gapThresholdS;
  const ground0 = raw[0].altitudeM;
  const riseThreshold = Math.max(LIFTOFF_RISE_M, 0.02 * Math.abs(peak.altitudeM - ground0));
  const startsOnPad = peak.altitudeM - ground0 > riseThreshold && raw[0].timeS < peak.timeS;
  let recLiftoff: number | null = null;
  let groundM = 0;
  if (startsOnPad) {
    // Ground = median of the samples before the first clear rise.
    const riseIdx = raw.findIndex((s) => s.altitudeM - ground0 > riseThreshold);
    const pad = raw.slice(0, Math.max(1, riseIdx));
    groundM = median(pad.map((s) => s.altitudeM));
    // Liftoff = last sample still within 1 m of ground before the rise.
    let k = Math.max(0, riseIdx - 1);
    while (k > 0 && raw[k].altitudeM - groundM > 1) k--;
    recLiftoff = raw[k].timeS;
    // A first sample already well above the median pad level means no pad data.
    if (riseIdx <= 0) recLiftoff = null;
  }
  const logStartsLate = recLiftoff === null;
  const offsetS = recLiftoff !== null ? pStart - recLiftoff : pApogee - peak.timeS;
  const rec = raw.map((s) => ({ t: s.timeS + offsetS, v: s.altitudeM - groundM }));
  const logStart = rec[0].t;
  const logEnd = rec[rec.length - 1].t;
  const recApogeeT = peak.timeS + offsetS;
  const recApogeeM = peak.altitudeM - groundM;

  // Touchdown: first sample after apogee back within LANDED_M of ground.
  const landedIdx = startsOnPad ? rec.findIndex((s) => s.t > recApogeeT && s.v <= LANDED_M) : -1;
  const recTouch = landedIdx >= 0 ? rec[landedIdx].t : null;
  const logEndsEarly = recTouch === null;

  const spans = coveredSpans(rec, gapThresholdS);
  const recBurnout = pBurnout !== null && !logStartsLate ? peakClimbTime(rec, recApogeeT, gapThresholdS) : null;

  const boundary = (t: number | null, basis: BoundaryBasis): PhaseBoundary => (t === null ? { t: null, basis: 'missing' } : { t, basis });
  const startB = boundary(recLiftoff !== null ? recLiftoff + offsetS : null, 'detected');
  const apogeeB = boundary(peakObserved ? recApogeeT : null, logStartsLate ? 'assumed' : 'detected');
  const burnoutB = boundary(recBurnout, 'estimated');
  const touchB = boundary(recTouch, 'detected');
  const mainB: PhaseBoundary = pMain === null ? { t: null, basis: 'missing' } : { t: pMain, basis: 'assumed' };

  const defs: Array<{ id: PhaseId; label: string; a: number; b: number; ra: PhaseBoundary; rb: PhaseBoundary; notes: string[] }> = [];
  if (pBurnout !== null) {
    defs.push({ id: 'boost', label: 'Boost', a: pStart, b: pBurnout, ra: startB, rb: burnoutB, notes: recBurnout !== null ? ['Recorded burnout estimated from the peak climb rate of the altitude log.'] : [] });
    defs.push({ id: 'coast', label: 'Coast', a: pBurnout, b: pApogee, ra: burnoutB, rb: apogeeB, notes: [] });
  } else {
    defs.push({ id: 'ascent', label: 'Ascent', a: pStart, b: pApogee, ra: startB, rb: apogeeB, notes: ['The prediction has no burnout event inside the ascent; boost and coast are combined.'] });
  }
  if (pMain !== null) {
    const mainNote = 'Main deployment is not identified in an altitude-only log; the recorded window is split at the predicted deployment time.';
    defs.push({ id: 'drogue', label: 'Drogue descent', a: pApogee, b: pMain, ra: apogeeB, rb: mainB, notes: [mainNote] });
    defs.push({ id: 'main', label: 'Main descent', a: pMain, b: pTouch, ra: mainB, rb: touchB, notes: [mainNote] });
  } else {
    defs.push({ id: 'descent', label: 'Descent', a: pApogee, b: pTouch, ra: apogeeB, rb: touchB, notes: [] });
  }

  const allGaps: PhaseGap[] = [];
  const phases: PhaseRow[] = defs.map((d) => {
    const window = Math.max(0, d.b - d.a);
    let covered = 0;
    for (const [s, e] of spans) covered += Math.max(0, Math.min(e, d.b) - Math.max(s, d.a));
    const coverage = window > 0 ? Math.min(1, covered / window) : 0;
    const gaps = window > 0 ? gapsWithin(spans, d.a, d.b, logStart, logEnd) : [];
    allGaps.push(...gaps);

    const inside = rec.filter((s) => s.t >= d.a && s.t <= d.b);
    const residuals: number[] = [];
    for (const s of inside) {
      const p = interp(pred, s.t);
      if (p !== null) residuals.push(p - s.v);
    }
    const residual = residuals.length
      ? {
        n: residuals.length,
        meanM: residuals.reduce((x, y) => x + y, 0) / residuals.length,
        rmsM: Math.sqrt(residuals.reduce((x, y) => x + y * y, 0) / residuals.length),
        maxAbsM: residuals.reduce((max, v) => Math.max(max, Math.abs(v)), 0),
      }
      : { n: 0, meanM: null, rmsM: null, maxAbsM: null };

    const scorable = (b: PhaseBoundary) => b.t !== null && (b.basis === 'detected' || b.basis === 'estimated');
    const recDuration = scorable(d.ra) && scorable(d.rb) ? d.rb.t! - d.ra.t! : null;
    const durationErrS = recDuration === null ? null : window - recDuration;

    const predEnd = interp(pred, d.b) ?? pred[pred.length - 1].v;
    const recEndT = d.rb.t;
    const recEnd = recEndT === null ? null : covers(spans, recEndT) ? interp(rec, recEndT) : null;

    const predStart = interp(pred, d.a) ?? pred[0].v;
    const predRate = window > 0 ? (predEnd - predStart) / window : 0;
    const recA = covers(spans, d.a) ? interp(rec, d.a) : null;
    const recB = covers(spans, d.b) ? interp(rec, d.b) : null;
    const recRate = window > 0 && recA !== null && recB !== null ? (recB - recA) / window : null;

    const notes = [...d.notes];
    if (d.ra.basis === 'missing') notes.push('Phase start is not in the log.');
    if (d.rb.basis === 'missing') notes.push(d.rb === touchB ? 'Touchdown is not in the log.' : 'Phase end is not in the log.');
    if (d.ra.basis === 'assumed' && d.ra === apogeeB) notes.push('Log starts in flight; times are apogee-aligned.');
    const status: PhaseStatus = coverage <= 0 ? 'missing' : coverage >= 0.95 && d.ra.basis !== 'missing' && d.rb.basis !== 'missing' ? 'complete' : 'partial';
    return {
      id: d.id,
      label: d.label,
      predicted: { startS: d.a, endS: d.b, durationS: window },
      recorded: { start: d.ra, end: d.rb, durationS: recDuration },
      durationErrS,
      endAltitude: { predictedM: predEnd, recordedM: recEnd, errM: recEnd === null ? null : predEnd - recEnd },
      meanRate: { predictedMs: predRate, recordedMs: recRate, errMs: recRate === null ? null : predRate - recRate },
      residual,
      coverage,
      gaps,
      status,
      notes,
    };
  });

  const timeToApogeePred = pApogee - pStart;
  const timeToApogeeRec = peakObserved && recLiftoff !== null ? recApogeeT - (recLiftoff + offsetS) : null;
  return {
    alignment: {
      method: recLiftoff !== null ? 'liftoff' : 'apogee',
      offsetS,
      groundM,
      note: recLiftoff !== null
        ? `Liftoff-aligned: log liftoff at ${recLiftoff.toFixed(1)} s matched to predicted liftoff; ground ${groundM.toFixed(1)} m removed.`
        : 'No pad data before liftoff: the log is apogee-aligned and its altitudes are used as logged, so time to apogee and boost are not scored.',
    },
    apogee: {
      predictedM: prediction.apogeeM,
      recordedM: peakObserved ? recApogeeM : null,
      errM: peakObserved ? prediction.apogeeM - recApogeeM : null,
      errPct: peakObserved && recApogeeM > 0 ? ((prediction.apogeeM - recApogeeM) / recApogeeM) * 100 : null,
    },
    timeToApogee: {
      predictedS: timeToApogeePred,
      recordedS: timeToApogeeRec,
      errS: timeToApogeeRec === null ? null : timeToApogeePred - timeToApogeeRec,
    },
    phases,
    gaps: dedupeGaps(allGaps),
    logStartsLate,
    logEndsEarly,
    medianDtS,
    gapThresholdS,
    sampleCount: raw.length,
  };
}

function covers(spans: Array<[number, number]>, t: number): boolean {
  return spans.some(([s, e]) => t >= s - 1e-9 && t <= e + 1e-9);
}

function dedupeGaps(gaps: PhaseGap[]): PhaseGap[] {
  const sorted = [...gaps].sort((a, b) => a.startS - b.startS);
  const out: PhaseGap[] = [];
  for (const g of sorted) {
    const last = out[out.length - 1];
    if (last && last.kind === g.kind && g.startS <= last.endS + 1e-9) {
      last.endS = Math.max(last.endS, g.endS);
      last.durationS = last.endS - last.startS;
    } else out.push({ ...g });
  }
  return out;
}
