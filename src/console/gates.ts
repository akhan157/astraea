/**
 * Every check the console shows (Verify, the stage rail, the status bar and
 * Build's pre-export list): the live stability-at-liftoff check first (it
 * needs no flight, so it is there before any run and never goes stale), then
 * the committed run's flight checks.
 */
import { useMemo } from 'react';
import { currentRunKey, useWS } from './store';
import { useProjectStore } from '../state/project';
import { useAnalysisStore } from '../state/analysis';
import { useLiftoffStability, useUnits } from './hooks';
import { stabilityGate } from './data/liftoffStability';
import type { Dispersion, Gate } from './data/contract';
import { isCandidateFlightModel, resolveFlightModel } from '../application/flightModel';
import { evaluateGeometrySanity, type GeometrySanityReport } from '../core/geometrySanity';
import { driftRadiusGate, effectiveDriftRadiusM, mcLandingRadiusGate } from '../application/driftGates';
import { rulesetOf } from '../application/rulesets';
import { stableStringify } from '../application/caseResolver';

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
  const units = useUnits();
  const workspace = useProjectStore((st) => st.project.workspace);
  const candidateSelected = useProjectStore((st) => isCandidateFlightModel(resolveFlightModel(st.project.flightModel)));
  const ensemble = useAnalysisStore((st) => st.completed.ensemble);
  const liftoff = useLiftoffStability();
  const liveKey = currentRunKey();
  return useMemo(() => {
    if (candidateSelected) return [];
    const geometry = geometrySanityGate(evaluateGeometrySanity(vehicle, motor));
    const stability = liftoff ? [stabilityGate(liftoff)] : [];
    const baseRunGates = run?.gates.filter((g) => g.id !== 'static_margin' && g.id !== 'geometry_sanity' && g.id !== 'drift_radius' && g.id !== 'mc_landing_radius') ?? [];
    const waiverRadiusM = workspace.waiverRadiusM;
    const driftGate = run && waiverRadiusM !== undefined && Number.isFinite(waiverRadiusM) && waiverRadiusM > 0
      ? [driftRadiusGate(run, waiverRadiusM, units)]
      : [];
    const ruleset = rulesetOf(workspace.ruleset, workspace.customRules);
    const mcRadiusM = effectiveDriftRadiusM(waiverRadiusM, ruleset.thresholds.driftMaxM);
    const ensembleKey = `${liveKey ?? 'invalid'}|ensemble:${stableStringify(workspace.ensemble)}`;
    const dispersion = ensemble !== null && ensemble.inputKey === ensembleKey
      ? (ensemble.payload as { dispersion?: Dispersion } | undefined)?.dispersion
      : undefined;
    const mcGate = mcRadiusM !== undefined && dispersion !== undefined
      ? [mcLandingRadiusGate(dispersion, mcRadiusM, units)]
      : [];
    return [
      ...(geometry ? [geometry] : []),
      ...stability,
      ...baseRunGates,
      ...driftGate,
      ...mcGate,
    ];
  }, [candidateSelected, ensemble, liftoff, liveKey, motor, run, units, vehicle, workspace.customRules, workspace.ensemble, workspace.ruleset, workspace.waiverRadiusM]);
}
