/**
 * Revision-linked flight history (roadmap: "Flight history by revision").
 *
 * A link ties one imported flight log to the saved revision that flew and to
 * an existing, already-displayed prediction (an archived flight run). The
 * prediction is frozen into the link at link time — a display-grid copy of
 * the run's telemetry and event timeline — so later design edits, new runs,
 * run-history eviction, or deleting the revision never change what the log
 * is compared against. Nothing here runs the solver or writes the design.
 *
 * Links ride inside the overlay flight archive (FlightLog.link), so they are
 * saved and restored with the working session. `parseFlightLink` is the
 * fail-closed reader for restored data: anything malformed is reported as
 * unreadable rather than repaired.
 */

import { DISPLAY_DT_S } from './overlay';

const MAX_POINTS = 250_000;
export const FLIGHT_LINK_VERSION = 1 as const;

/** One display-grid point of the frozen prediction. */
export interface FrozenPredictionPoint {
  /** Seconds, prediction time base. */
  t: number;
  /** Metres AGL. */
  alt: number;
  /** Vertical (Up) ground velocity, m/s; null when the run lacked it. */
  vz: number | null;
}

export interface FrozenPredictionEvent {
  kind: string;
  t: number;
  altitudeM: number;
}

export interface FrozenPrediction {
  runToken: number;
  runKey: string;
  runLabel: string;
  /** Validity recorded with the run at link time (PASS/FAIL/UNKNOWN). */
  validity: string;
  runFinishedAt: string | null;
  /** Human-readable calibration description when the run was drag-calibrated. */
  dragCalibration: string | null;
  points: FrozenPredictionPoint[];
  events: FrozenPredictionEvent[];
  apogeeM: number;
  apogeeS: number;
}

export interface LinkedRevisionRef {
  revisionId: string;
  label: string;
  createdAt: string;
  contentHash: string;
  variantId: string;
  variantName: string | null;
  vehicleName: string;
  /** Run key the revision itself recorded when it was saved (null if none). */
  linkedRunKey: string | null;
  /** Apogee the revision recorded when saved, for reference only. */
  revisionApogeeM: number | null;
}

export interface LinkedLogProvenance {
  source: 'csv' | 'gpx';
  logName: string;
  /** SHA-256 of the exact imported text, or 'unavailable'. */
  sourceSha256: string;
  sampleCount: number;
  firstS: number;
  lastS: number;
}

/**
 * Whether the prediction shares the recorded input key.
 * `mismatch` and `revision-has-no-run` are allowed but always displayed.
 */
export type PredictionKeyMatch = 'matched' | 'mismatch' | 'revision-has-no-run';

export interface PreviousLinkSummary {
  linkedAt: string;
  replacedAt: string;
  revisionId: string;
  revisionLabel: string;
  runToken: number;
  runKey: string;
  apogeeM: number;
}

export interface FlightRevisionLink {
  version: typeof FLIGHT_LINK_VERSION;
  linkedAt: string;
  revision: LinkedRevisionRef;
  prediction: FrozenPrediction;
  log: LinkedLogProvenance;
  keyMatch: PredictionKeyMatch;
  /** Earlier links for this log, oldest first; never rewritten. */
  previous: PreviousLinkSummary[];
}

/** Minimal shape of a revision snapshot this module needs (public revision API). */
export interface RevisionLike {
  id: string;
  label: string;
  createdAt: string;
  contentHash: string;
  variantId: string;
  vehicleName: string;
  metrics: { apogeeM: number | null };
  evidence: { linkedRunKey: string | null };
}

export interface TelemetryLike {
  time: number;
  altitude: number;
  velocity?: { z: number } | null;
}

export interface EventLike {
  t: number;
  kind: string;
  altitude: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Freeze run telemetry onto the 0.1 s display grid (linear interpolation, no
 * extrapolation). Throws on empty or non-finite input — a prediction is
 * never repaired.
 */
export function freezePrediction(params: {
  runToken: number;
  runKey: string;
  runLabel: string;
  validity: string;
  runFinishedAt: string | null;
  dragCalibration: string | null;
  telemetry: readonly TelemetryLike[];
  events: readonly EventLike[];
}): FrozenPrediction {
  const raw = [...params.telemetry].sort((a, b) => a.time - b.time);
  if (raw.length === 0) throw new Error('freezePrediction: the run has no telemetry to freeze');
  for (const p of raw) {
    if (!finite(p.time) || !finite(p.altitude)) throw new Error('freezePrediction: telemetry must be finite');
  }
  const hasVz = raw.every((p) => p.velocity && finite(p.velocity.z));
  const t0 = raw[0].time;
  const t1 = raw[raw.length - 1].time;
  const n = Math.max(1, Math.round((t1 - t0) / DISPLAY_DT_S) + 1);
  if (n > MAX_POINTS) throw new Error('Prediction exceeds the display grid limit');
  const points: FrozenPredictionPoint[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = i === n - 1 ? t1 : t0 + i * DISPLAY_DT_S;
    while (j < raw.length - 2 && raw[j + 1].time <= t) j++;
    const a = raw[j];
    const b = raw[Math.min(j + 1, raw.length - 1)];
    const f = b.time === a.time ? 0 : Math.min(1, Math.max(0, (t - a.time) / (b.time - a.time)));
    const alt = a.altitude + f * (b.altitude - a.altitude);
    const vz = hasVz ? a.velocity!.z + f * (b.velocity!.z - a.velocity!.z) : null;
    points.push({ t: round(t, 4), alt, vz });
  }
  let apex = points[0];
  for (const p of points) if (p.alt > apex.alt) apex = p;
  const events = params.events
    .filter((e) => finite(e.t) && finite(e.altitude) && typeof e.kind === 'string')
    .map((e) => ({ kind: e.kind, t: e.t, altitudeM: e.altitude }))
    .sort((a, b) => a.t - b.t);
  return {
    runToken: params.runToken,
    runKey: params.runKey,
    runLabel: params.runLabel,
    validity: params.validity,
    runFinishedAt: params.runFinishedAt,
    dragCalibration: params.dragCalibration,
    points,
    events,
    apogeeM: apex.alt,
    apogeeS: apex.t,
  };
}

function round(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

export function predictionKeyMatch(revision: Pick<RevisionLike, 'evidence'>, runKey: string): PredictionKeyMatch {
  const key = revision.evidence.linkedRunKey;
  if (!key) return 'revision-has-no-run';
  return key === runKey ? 'matched' : 'mismatch';
}

export function buildFlightLink(params: {
  revision: RevisionLike;
  variantName: string | null;
  prediction: FrozenPrediction;
  log: { name: string; source: 'csv' | 'gpx'; samples: ReadonlyArray<{ timeS: number }> };
  sourceSha256: string;
  now: string;
  /** Existing link being replaced; its summary is appended to `previous`. */
  replacing?: FlightRevisionLink | null;
}): FlightRevisionLink {
  const { revision, prediction, log } = params;
  const previous = params.replacing
    ? [...params.replacing.previous, summarizeLink(params.replacing, params.now)]
    : [];
  return {
    version: FLIGHT_LINK_VERSION,
    linkedAt: params.now,
    revision: {
      revisionId: revision.id,
      label: revision.label,
      createdAt: revision.createdAt,
      contentHash: revision.contentHash,
      variantId: revision.variantId,
      variantName: params.variantName,
      vehicleName: revision.vehicleName,
      linkedRunKey: revision.evidence.linkedRunKey,
      revisionApogeeM: finite(revision.metrics.apogeeM) ? revision.metrics.apogeeM : null,
    },
    prediction,
    log: {
      source: log.source,
      logName: log.name,
      sourceSha256: params.sourceSha256,
      sampleCount: log.samples.length,
      firstS: log.samples.length ? log.samples[0].timeS : 0,
      lastS: log.samples.length ? log.samples[log.samples.length - 1].timeS : 0,
    },
    keyMatch: predictionKeyMatch(revision, prediction.runKey),
    previous,
  };
}

function summarizeLink(link: FlightRevisionLink, replacedAt: string): PreviousLinkSummary {
  return {
    linkedAt: link.linkedAt,
    replacedAt,
    revisionId: link.revision.revisionId,
    revisionLabel: link.revision.label,
    runToken: link.prediction.runToken,
    runKey: link.prediction.runKey,
    apogeeM: link.prediction.apogeeM,
  };
}

/** Where the linked revision stands in the current revision history. */
export type LinkedRevisionState = 'present' | 'missing' | 'changed';

export function linkedRevisionState(
  link: FlightRevisionLink,
  revisions: ReadonlyArray<Pick<RevisionLike, 'id' | 'contentHash'>>,
): LinkedRevisionState {
  const found = revisions.find((r) => r.id === link.revision.revisionId);
  if (!found) return 'missing';
  return found.contentHash === link.revision.contentHash ? 'present' : 'changed';
}

/** Fail-closed reader for a restored link: null when anything is malformed. */
export function parseFlightLink(value: unknown): FlightRevisionLink | null {
  try {
    const v = value as FlightRevisionLink;
    if (!v || typeof v !== 'object' || v.version !== FLIGHT_LINK_VERSION || typeof v.linkedAt !== 'string') return null;
    const r = v.revision;
    if (!r || typeof r.revisionId !== 'string' || typeof r.label !== 'string' || typeof r.createdAt !== 'string'
      || typeof r.contentHash !== 'string' || typeof r.variantId !== 'string' || typeof r.vehicleName !== 'string'
      || !(r.variantName === null || typeof r.variantName === 'string')
      || !(r.linkedRunKey === null || typeof r.linkedRunKey === 'string')
      || !(r.revisionApogeeM === null || finite(r.revisionApogeeM))) return null;
    const p = v.prediction;
    if (!p || !finite(p.runToken) || typeof p.runKey !== 'string' || typeof p.runLabel !== 'string'
      || typeof p.validity !== 'string' || !(p.runFinishedAt === null || typeof p.runFinishedAt === 'string')
      || !(p.dragCalibration === null || typeof p.dragCalibration === 'string')
      || !finite(p.apogeeM) || !finite(p.apogeeS)
      || !Array.isArray(p.points) || p.points.length === 0 || !Array.isArray(p.events)) return null;
    if (p.points.length > MAX_POINTS || !['PASS', 'FAIL', 'UNKNOWN'].includes(p.validity)
      || !p.runKey || !Number.isSafeInteger(p.runToken)) return null;
    let last = -Infinity;
    let peak = p.points[0];
    for (const pt of p.points) {
      if (!pt || pt.t <= last) return null;
      last = pt.t;
      if (pt.alt > peak.alt) peak = pt;
      if (!pt || !finite(pt.t) || !finite(pt.alt) || !(pt.vz === null || finite(pt.vz))) return null;
    }
    if (peak.alt !== p.apogeeM || peak.t !== p.apogeeS) return null;
    for (const e of p.events) {
      if (!e || typeof e.kind !== 'string' || !finite(e.t) || !finite(e.altitudeM)) return null;
    }
    const l = v.log;
    if (!l || (l.source !== 'csv' && l.source !== 'gpx') || typeof l.logName !== 'string' || typeof l.sourceSha256 !== 'string'
      || !finite(l.sampleCount) || !finite(l.firstS) || !finite(l.lastS)) return null;
    if (v.keyMatch !== predictionKeyMatch({ evidence: r }, p.runKey)) return null;
    if (!/^(unavailable|[a-f0-9]{64})$/.test(l.sourceSha256)) return null;
    if (!Array.isArray(v.previous)) return null;
    for (const s of v.previous) {
      if (!s || typeof s.linkedAt !== 'string' || typeof s.replacedAt !== 'string' || typeof s.revisionId !== 'string'
        || typeof s.revisionLabel !== 'string' || !finite(s.runToken) || typeof s.runKey !== 'string' || !finite(s.apogeeM)) return null;
    }
    return v;
  } catch {
    return null;
  }
}

/** Links store altitude only. Original evidence is stored separately in the ledger. */
export interface LinkedFlight {
  id: string;
  samples: { timeS: number; altitudeM: number }[];
  link: FlightRevisionLink;
}

export function readLinkedFlights(value: unknown): LinkedFlight[] {
  if (!Array.isArray(value)) throw new Error('Expected an array of linked flights');
  const ids = new Set<string>();
  return value.map(item => {
    const link = parseFlightLink(item?.link);
    if (!link || typeof item.id !== 'string' || !/^flight-\d+$/.test(item.id) || ids.has(item.id)
      || !Array.isArray(item.samples) || !item.samples.length || item.samples.length !== link.log.sampleCount) {
      throw new Error('Invalid linked flight or duplicate ID');
    }
    ids.add(item.id);
    const samples = item.samples.map((point: LinkedFlight['samples'][number], i: number) => {
      if (!point || !finite(point.timeS) || !finite(point.altitudeM) || (i && point.timeS <= item.samples[i - 1].timeS)) {
        throw new Error('Invalid linked altitude series');
      }
      return { timeS: point.timeS, altitudeM: point.altitudeM };
    });
    if (samples[0].timeS !== link.log.firstS || samples[samples.length - 1].timeS !== link.log.lastS) {
      throw new Error('Inconsistent linked flight timestamps');
    }
    return { id: item.id, link, samples };
  });
}
