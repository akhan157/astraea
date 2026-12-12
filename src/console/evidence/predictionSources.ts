/**
 * Existing predictions a flight log may be linked to: completed flight runs
 * already in the analysis history (the same archive the overlay displays).
 * Read-only — never reruns or repairs a run.
 */

import type { AnalysisRecord } from '../../state/analysis';
import { readRunArchive } from '../../application/runCases';
import { describeDragCalibration } from '../../application/dragCalibration';
import { freezePrediction, type FrozenPrediction } from '../../evidence/flightLink';
import type { FlightPayload } from '../store';
import type { FlightEvent } from '../data/contract';
import type { SixDofTelemetryPoint } from '../../sim/sixDofSimulator';

export interface PredictionSource {
  token: number;
  runKey: string;
  label: string;
  validity: string;
  finishedAt: string | null;
  freeze: () => FrozenPrediction;
}

/** A completed flight record with recorded telemetry, or null when it cannot serve as a prediction. */
export function predictionSourceOf(record: AnalysisRecord): PredictionSource | null {
  if (record.kind !== 'flight' || record.status !== 'completed') return null;
  let telemetry: SixDofTelemetryPoint[] | undefined;
  let events: FlightEvent[] = [];
  let validity = 'UNKNOWN';
  let calibration: string | null = null;
  try {
    if (record.archive) {
      const saved = readRunArchive(record).cases[0];
      if (!saved || saved.candidateResult || !saved.telemetry?.length) return null;
      telemetry = saved.telemetry;
      events = saved.events ?? [];
      validity = record.archive.validity;
      calibration = record.archive.dragCalibration ? describeDragCalibration(record.archive.dragCalibration) : null;
    } else {
      const payload = record.payload as FlightPayload | null;
      if (!payload || payload.model === 'candidate' || !payload.run.telemetry?.length) return null;
      telemetry = payload.run.telemetry;
      events = payload.run.events ?? [];
      validity = payload.run.summary.validity ?? 'UNKNOWN';
      calibration = payload.run.dragCalibration ? describeDragCalibration(payload.run.dragCalibration) : null;
    }
  } catch {
    return null;
  }
  const label = `Flight ${record.token}`;
  const finishedAt = record.finishedAt;
  const runKey = record.inputKey;
  const frozenTelemetry = telemetry;
  const frozenEvents = events;
  return {
    token: record.token,
    runKey,
    label,
    validity,
    finishedAt,
    freeze: () => freezePrediction({
      runToken: record.token,
      runKey,
      runLabel: label,
      validity,
      runFinishedAt: finishedAt,
      dragCalibration: calibration,
      telemetry: frozenTelemetry,
      events: frozenEvents,
    }),
  };
}
