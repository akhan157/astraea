/**
 * Max-Q Airframe Bending & NASA SP-8007 Buckling Screening Panel (Engineering Model).
 *
 * Mounted in the Aero stage dock alongside Fin Flutter and Thermal Screening.
 *
 * Scientific honesty:
 * - Refuses evaluation when an experimental candidate flight model is active.
 * - Never fabricates stability defaults (CNα, CP, refDiameter): fails closed when
 *   engine stability is unavailable for the live geometry.
 * - Explicitly discloses assumed design-point Max-Q (25 kPa) when no committed
 *   flight run exists and unknown-material fallback assumptions.
 * - Clearly badges stale committed-telemetry vs live-geometry mixes.
 * - Fails closed on invalid user overrides instead of quietly reverting to defaults.
 */
import { useMemo, useState } from 'react';
import {
  STRUCTURAL_SCREENING_DISCLAIMER,
  evaluateMaxQStructuralScreening,
} from '../../aero/structuralLoads';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { useFreshness, usePreviewDesign, useStability } from '../hooks';
import { ProvenancePill } from '../kit/ProvenancePill';
import { Stat } from '../kit/Table';
import { C } from '../kit/theme';
import { useWS } from '../store';
import { CandidateRefusalNotice } from './CandidateRefusalNotice';

const ASSUMED_DESIGN_POINT_Q_PA = 25_000;

type StrictNumberInput =
  | { kind: 'empty' }
  | { kind: 'valid'; value: number }
  | { kind: 'invalid' };

function parseStrictInput(raw: string): StrictNumberInput {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  const value = Number(trimmed);
  return Number.isFinite(value) ? { kind: 'valid', value } : { kind: 'invalid' };
}

export function StructuralPanel() {
  const s = useWS();
  const preview = usePreviewDesign();
  const stab = useStability();
  const fresh = useFreshness('flight');
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = candidateSelected ? undefined : s.committed?.run;
  const vehicle = preview.vehicle;
  const isStaged = Boolean(vehicle.staging && vehicle.staging.stages.length > 1);

  const flightMaxQPa = useMemo(() => {
    if (!run || run.telemetry.length === 0) return null;
    let maxQ = 0;
    for (const pt of run.telemetry) {
      if (Number.isFinite(pt.dynamicPressure) && pt.dynamicPressure > maxQ) {
        maxQ = pt.dynamicPressure;
      }
    }
    return maxQ > 0 ? maxQ : null;
  }, [run]);

  const [gustDegStr, setGustDegStr] = useState('5');
  const [overrideQKpaStr, setOverrideQKpaStr] = useState('');

  const qInput = useMemo(() => parseStrictInput(overrideQKpaStr), [overrideQKpaStr]);
  const gustInput = useMemo(() => parseStrictInput(gustDegStr), [gustDegStr]);

  const usingFlightQ = qInput.kind === 'empty' && flightMaxQPa !== null;
  const usingAssumedQ = qInput.kind === 'empty' && flightMaxQPa === null;
  // Keep stale warning visible even while a rerun is running or after it fails,
  // because the panel continues reading the previous committed peak q.
  const staleFlightTelemetry = usingFlightQ && (fresh.state === 'stale' || fresh.reasons.length > 0);

  const { cnaTotal, unknownCnaParts } = useMemo(() => {
    if (!stab) return { cnaTotal: null as number | null, unknownCnaParts: [] as string[] };
    const unknown: string[] = [];
    let sum = 0;
    for (const r of stab.rows) {
      if (r.cnAlpha.confidence === 'unknown') {
        unknown.push(r.name);
      } else if (Number.isFinite(r.cnAlpha.value)) {
        sum += r.cnAlpha.value;
      }
    }
    return { cnaTotal: sum > 0 ? sum : null, unknownCnaParts: unknown };
  }, [stab]);

  const stabilityError = useMemo((): string | null => {
    if (!stab) {
      return 'Aerodynamic stability inputs (CNα, CP, reference diameter) are unavailable — wait for the stability engine or repair the geometry.';
    }
    if (!Number.isFinite(stab.cp.value) || stab.cp.value < 0) {
      return 'Center of pressure (CP) is unavailable for this geometry; Max-Q bending moment cannot be evaluated.';
    }
    if (!(stab.refDiameter > 0) || !Number.isFinite(stab.refDiameter)) {
      return 'Reference diameter is unavailable for this geometry; Max-Q normal load cannot be evaluated.';
    }
    if (cnaTotal === null) {
      return 'Total normal-force slope (CNα) is unavailable or non-positive for this geometry; Max-Q normal load cannot be evaluated.';
    }
    return null;
  }, [stab, cnaTotal]);

  const inputError = useMemo((): string | null => {
    if (qInput.kind === 'invalid' || (qInput.kind === 'valid' && qInput.value <= 0)) {
      return `Invalid Max-Q override ("${overrideQKpaStr.trim()}"): enter a positive finite pressure in kPa.`;
    }
    if (gustInput.kind === 'empty' || gustInput.kind === 'invalid' || gustInput.value <= 0 || gustInput.value > 30) {
      return `Invalid gust AoA ("${gustDegStr.trim()}"): enter a finite angle in (0, 30] degrees.`;
    }
    return null;
  }, [qInput, gustInput, overrideQKpaStr, gustDegStr]);

  const activeQPa = qInput.kind === 'valid'
    ? qInput.value * 1000
    : (flightMaxQPa ?? ASSUMED_DESIGN_POINT_Q_PA);

  const result = useMemo(() => {
    if (candidateSelected) {
      return { ok: false as const, kind: 'candidate' as const, message: CANDIDATE_REFUSAL.legacyAero };
    }
    if (inputError !== null) {
      return { ok: false as const, kind: 'invalid' as const, message: inputError };
    }
    if (stabilityError !== null || !stab || cnaTotal === null) {
      return { ok: false as const, kind: 'unavailable' as const, message: stabilityError ?? 'Stability unavailable.' };
    }
    if (gustInput.kind !== 'valid') {
      return { ok: false as const, kind: 'invalid' as const, message: 'Invalid gust AoA.' };
    }
    try {
      return {
        ok: true as const,
        data: evaluateMaxQStructuralScreening({
          vehicle,
          maxDynamicPressurePa: activeQPa,
          cnAlphaPerRad: cnaTotal,
          cpFromNoseM: stab.cp.value,
          referenceDiameterM: stab.refDiameter,
          gustAlphaDeg: gustInput.value,
        }),
      };
    } catch (err) {
      return { ok: false as const, kind: 'error' as const, message: err instanceof Error ? err.message : String(err) };
    }
  }, [candidateSelected, inputError, stabilityError, stab, cnaTotal, gustInput, vehicle, activeQPa]);

  return (
    <div
      className="space-y-3 p-3"
      data-structural-maxq-panel="true"
      data-structural-candidate-refusal={candidateSelected ? 'true' : undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11.5px]" style={{ color: C.muted }}>
          Max-Q airframe bending &amp; NASA SP-8007 thin-shell buckling screen
          {!candidateSelected && usingFlightQ && flightMaxQPa !== null && (
            <span className="ml-1.5 font-geist-mono" style={{ color: C.dim }}>
              · from committed peak q = {(flightMaxQPa / 1000).toFixed(1)} kPa
            </span>
          )}
        </div>
        <ProvenancePill tier="engineering-model" />
      </div>

      {candidateSelected ? (
        <CandidateRefusalNotice
          title="Max-Q structural screening unavailable for candidate flight model"
          message={CANDIDATE_REFUSAL.legacyAero}
        />
      ) : (
        <>

      {usingAssumedQ && (
        <div
          role="status"
          data-structural-assumed-condition="true"
          className="rounded px-2.5 py-1.5 text-[11.5px]"
          style={{ color: C.muted, background: C.sunken, border: `1px solid ${C.line}` }}
        >
          Assumed parametric design-point Max-Q ({(ASSUMED_DESIGN_POINT_Q_PA / 1000).toFixed(1)} kPa — no committed flight run). Run Flight for flight-derived dynamic pressure or enter an explicit override.
        </div>
      )}

      {staleFlightTelemetry && (
        <div
          role="status"
          data-structural-stale-telemetry="true"
          className="rounded px-2.5 py-1.5 text-[11.5px]"
          style={{
            color: C.warn,
            background: `color-mix(in srgb, ${C.warn} 10%, ${C.panel})`,
            border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`,
          }}
        >
          Stale flight telemetry mixed with live geometry: peak dynamic pressure q comes from an out-of-date committed run while tube walls and CNα/CP reflect current edits. Re-run Flight to refresh.
        </div>
      )}

      {isStaged && (
        <div
          role="status"
          data-structural-staged-note="true"
          className="rounded px-2.5 py-1.5 text-[11px]"
          style={{ color: C.muted, background: C.sunken, border: `1px solid ${C.line}` }}
        >
          Multi-stage assembly: screens all stacked body tubes against full-stack CNα/CP and peak q; inter-stage coupler bending concentrations are not modeled.
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3 text-[11.5px]">
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Max-Q (kPa)</span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Structural screening max-Q (kPa)"
            placeholder={
              flightMaxQPa !== null
                ? (flightMaxQPa / 1000).toFixed(1)
                : `${(ASSUMED_DESIGN_POINT_Q_PA / 1000).toFixed(1)} (assumed)`
            }
            value={overrideQKpaStr}
            onChange={(e) => setOverrideQKpaStr(e.target.value)}
            className="w-[116px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Design gust AoA (°)</span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Structural screening gust AoA (deg)"
            value={gustDegStr}
            onChange={(e) => setGustDegStr(e.target.value)}
            className="w-[82px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        {overrideQKpaStr !== '' && (
          <button
            type="button"
            className="ws-ghost rounded px-2 py-1 text-[11px]"
            onClick={() => setOverrideQKpaStr('')}
          >
            {flightMaxQPa !== null ? 'Reset to flight peak' : 'Clear Max-Q override'}
          </button>
        )}
      </div>

      {!result.ok ? (
        <div
          role="alert"
          data-structural-invalid-input={result.kind === 'invalid' ? 'true' : undefined}
          data-structural-unavailable={result.kind === 'unavailable' ? 'true' : undefined}
          className="rounded px-2.5 py-2 text-[12px]"
          style={{
            color: C.bad,
            background: `color-mix(in srgb, ${C.bad} 10%, ${C.panel})`,
            border: `1px solid color-mix(in srgb, ${C.bad} 35%, transparent)`,
          }}
        >
          {result.message}
        </div>
      ) : (
        <>
          {unknownCnaParts.length > 0 && (
            <div
              role="status"
              data-structural-unknown-cna="true"
              className="rounded px-2.5 py-1.5 text-[11.5px]"
              style={{
                color: C.warn,
                background: `color-mix(in srgb, ${C.warn} 10%, ${C.panel})`,
                border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`,
              }}
            >
              Parts with unknown CNα ({unknownCnaParts.join(', ')}) are omitted from the normal-load sum; actual bending load may be higher.
            </div>
          )}

          {result.data.fallbackMaterialTubes.length > 0 && (
            <div
              role="status"
              data-structural-material-fallback="true"
              className="rounded px-2.5 py-1.5 text-[11.5px]"
              style={{
                color: C.warn,
                background: `color-mix(in srgb, ${C.warn} 10%, ${C.panel})`,
                border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`,
              }}
            >
              Unrecognized airframe material on {result.data.fallbackMaterialTubes.join(', ')}: conservative kraft/cardboard modulus and allowable stress were assumed. Assign a known structural material in Design for accurate margins.
            </div>
          )}

          {result.data.caution && (
            <div
              role="status"
              data-structural-caution="true"
              className="rounded px-2.5 py-1.5 text-[11.5px]"
              style={{
                color: C.warn,
                background: `color-mix(in srgb, ${C.warn} 10%, ${C.panel})`,
                border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`,
              }}
            >
              Low structural margin: governing safety factor on {result.data.worstTubeName} is{' '}
              {result.data.worstSafetyFactor?.toFixed(2)}× (&lt; 2.0×). Increase wall thickness, upgrade tube material, or reinforce couplers before flying at this dynamic pressure.
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Normal load F_N">{result.data.normalForceN.toFixed(0)} N</Stat>
            <Stat label="Worst safety factor">
              {result.data.worstSafetyFactor !== null ? `${result.data.worstSafetyFactor.toFixed(2)}×` : '—'}
            </Stat>
            <Stat label="Governing tube">{result.data.worstTubeName ?? '—'}</Stat>
          </div>

          <div className="overflow-x-auto rounded" style={{ border: `1px solid ${C.line}` }}>
            <table className="w-full border-collapse text-left text-[11.5px]">
              <thead>
                <tr style={{ background: C.sunken, borderBottom: `1px solid ${C.line}`, color: C.dim }}>
                  <th className="px-2.5 py-1.5 font-medium">Body tube</th>
                  <th className="px-2.5 py-1.5 font-medium">Material</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Moment</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">σ_bend</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">SP-8007 σ_cr</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Gov. SF</th>
                </tr>
              </thead>
              <tbody>
                {result.data.rows.map((r) => (
                  <tr key={r.componentId} style={{ borderBottom: `1px solid ${C.line}` }}>
                    <td className="px-2.5 py-1.5" style={{ color: C.fg }}>{r.name}</td>
                    <td className="px-2.5 py-1.5" style={{ color: r.usedFallbackMaterial ? C.warn : C.muted }}>
                      {r.materialLabel}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-geist-mono">{r.bendingMomentNm.toFixed(1)} N·m</td>
                    <td className="px-2.5 py-1.5 text-right font-geist-mono">{(r.bendingStressPa / 1e6).toFixed(2)} MPa</td>
                    <td className="px-2.5 py-1.5 text-right font-geist-mono">
                      {r.isSolidWall ? 'N/A (solid)' : `${(r.nasaSp8007BucklingStressPa / 1e6).toFixed(1)} MPa`}
                    </td>
                    <td
                      className="px-2.5 py-1.5 text-right font-geist-mono"
                      style={{ color: r.governingSafetyFactor < 2.0 ? C.bad : C.ok }}
                    >
                      {r.governingSafetyFactor.toFixed(2)}×
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="text-[11px] leading-relaxed" style={{ color: C.dim }}>
        {STRUCTURAL_SCREENING_DISCLAIMER}
      </p>
        </>
      )}
    </div>
  );
}
