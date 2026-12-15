/**
 * Every check the console shows (Verify, the stage rail, the status bar and
 * Build's pre-export list): the live stability-at-liftoff check first (it
 * needs no flight, so it is there before any run and never goes stale), then
 * the committed run's flight checks.
 */
import { useMemo } from 'react';
import { useWS } from './store';
import { useProjectStore } from '../state/project';
import { useLiftoffStability } from './hooks';
import { stabilityGate } from './data/liftoffStability';
import type { Gate } from './data/contract';
import { isCandidateFlightModel, resolveFlightModel } from '../application/flightModel';
import { evaluateGeometrySanity, type GeometrySanityReport } from '../core/geometrySanity';

export function geometrySanityGate(report: GeometrySanityReport): Gate | null {
  if (!report.hasErrors && !report.hasWarnings) return null;
  const errors = report.findings.filter((f) => f.severity === 'error');
  const warnings = report.findings.filter((f) => f.severity === 'warning');
  const lead = (errors.length > 0 ? errors : warnings).slice(0, 2).map((f) => f.message).join(' ');
  const extra = (errors.length > 0 ? errors.length : warnings.length) - 2;
  const reason = extra > 0 ? `${lead} (+${extra} more)` : lead;
  if (errors.length > 0) {
    return {
      id: 'geometry_sanity',
      label: 'Part sizing & geometry',
      stage: 'aero',
      status: 'fail',
      value: { value: errors.length, unit: '', confidence: 'modeled', reason },
      display: `${errors.length} invalid`,
      threshold: 'Physically valid',
      reason,
      advice: 'Fix the flagged part dimensions or motor fit in Design before relying on flight results.',
      fixStage: 'airframe',
    };
  }
  return {
    id: 'geometry_sanity',
    label: 'Part sizing & geometry',
    stage: 'aero',
    status: 'caution',
    value: { value: warnings.length, unit: '', confidence: 'modeled', reason },
    display: `${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`,
    threshold: 'Realistic proportions',
    reason,
    advice: 'Check the flagged dimensions in Design; extreme proportions can leave modeled aero assumptions.',
    fixStage: 'airframe',
  };
}

export function useGates(): Gate[] {
  const s = useWS();
  const run = s.committed?.run;
  const vehicle = s.design.vehicle;
  const motor = s.motor();
  const candidateSelected = useProjectStore((st) => isCandidateFlightModel(resolveFlightModel(st.project.flightModel)));
  const liftoff = useLiftoffStability();
  return useMemo(() => {
    if (candidateSelected) return [];
    const geometry = geometrySanityGate(evaluateGeometrySanity(vehicle, motor));
    const stability = liftoff ? [stabilityGate(liftoff)] : [];
    return [
      ...(geometry ? [geometry] : []),
      ...stability,
      ...(run?.gates.filter((g) => g.id !== 'static_margin' && g.id !== 'geometry_sanity') ?? []),
    ];
  }, [candidateSelected, liftoff, motor, run, vehicle]);
}
