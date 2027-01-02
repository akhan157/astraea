/**
 * High-Supersonic Aerothermal Screening Panel (M 0.0–6.0, Engineering Model).
 *
 * Mounts `src/aero/thermalScreening.ts` in the Aero stage dock. Automatically
 * evaluates the committed flight's peak-Mach condition (altitude-matched ISA
 * atmosphere + nose-cone tip radius when present) and lets engineers explore
 * any Mach number within Astraea's civil ceiling (M <= 6.0).
 *
 * Scientific honesty:
 * - Refuses evaluation when an experimental candidate flight model is active.
 * - Explicitly discloses assumed design-point Mach (2.0) when no committed run exists
 *   and assumed 5.0 mm nose tip radius when the nose cone defines no `tipRadius`.
 * - Clearly badges stale committed-telemetry vs live-geometry mixes.
 * - Fails closed on invalid user override inputs instead of reverting to defaults.
 */
import { useMemo, useState } from 'react';
import {
  AERO_THERMAL_DISCLAIMER,
  THERMAL_SCREENING_MACH_CEILING,
  evaluateAeroThermalScreening,
} from '../../aero/thermalScreening';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { getAtmosphereAt } from '../../sim/flightSimulator';
import { useFreshness, usePreviewDesign } from '../hooks';
import { C } from '../kit/theme';
import { ProvenancePill } from '../kit/ProvenancePill';
import { Stat } from '../kit/Table';
import { useWS } from '../store';
import { CandidateRefusalNotice } from './CandidateRefusalNotice';

const ASSUMED_DESIGN_POINT_MACH = 2.0;
const ASSUMED_TIP_RADIUS_M = 0.005;
const MAX_ALTITUDE_ASL_M = 100_000;

function toC(k: number): string {
  return `${(k - 273.15).toFixed(0)} °C`;
}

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

export function ThermalPanel() {
  const s = useWS();
  const preview = usePreviewDesign();
  const fresh = useFreshness('flight');
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = candidateSelected ? undefined : s.committed?.run;
  const vehicle = preview.vehicle;
  const isStaged = Boolean(vehicle.staging && vehicle.staging.stages.length > 1);

  const noseTipInfo = useMemo(() => {
    const nose = vehicle.components.find((c) => c.type === 'nosecone');
    if (nose?.type === 'nosecone' && nose.tipRadius !== undefined && Number.isFinite(nose.tipRadius) && nose.tipRadius > 0) {
      return { radiusM: nose.tipRadius, assumed: false, source: nose.name };
    }
    return {
      radiusM: ASSUMED_TIP_RADIUS_M,
      assumed: true,
      source: nose ? `${nose.name} has no tip radius set` : 'no nose cone in assembly',
    };
  }, [vehicle.components]);

  // Peak-Mach telemetry point from committed run, if available.
  const flightPeak = useMemo(() => {
    if (!run || run.telemetry.length === 0) return null;
    let best = run.telemetry[0];
    for (const pt of run.telemetry) {
      if (Number.isFinite(pt.mach) && pt.mach > best.mach) best = pt;
    }
    if (!Number.isFinite(best.mach) || best.mach <= 0) return null;
    const siteAltM = s.committed?.design.options.launchAltitudeASL ?? vehicle.launchSite?.altitudeM ?? 0;
    return {
      mach: best.mach,
      altitudeAslM: Math.max(0, siteAltM + best.altitude),
      timeS: best.time,
    };
  }, [run, s.committed?.design.options.launchAltitudeASL, vehicle.launchSite?.altitudeM]);

  const summaryPeakMach = useMemo(() => {
    const v = run?.summary.maxMach.value;
    return v !== undefined && Number.isFinite(v) && v > 0 ? v : null;
  }, [run]);

  const [overrideMachStr, setOverrideMachStr] = useState<string>('');
  const [overrideAltM, setOverrideAltM] = useState<string>('');

  const machInput = useMemo(() => parseStrictInput(overrideMachStr), [overrideMachStr]);
  const altInput = useMemo(() => parseStrictInput(overrideAltM), [overrideAltM]);

  const usingFlightMach = machInput.kind === 'empty' && flightPeak !== null;
  const usingFlightAlt = altInput.kind === 'empty' && flightPeak !== null;
  const usingAssumedMach = machInput.kind === 'empty' && flightPeak === null;
  // Keep stale warning visible even while a rerun is running or after it fails,
  // because the panel continues reading the previous committed telemetry.
  const staleFlightTelemetry = (usingFlightMach || usingFlightAlt)
    && (fresh.state === 'stale' || fresh.reasons.length > 0);

  const validationError = useMemo((): string | null => {
    if (machInput.kind === 'invalid' || (machInput.kind === 'valid' && machInput.value < 0)) {
      return `Invalid Mach override ("${overrideMachStr.trim()}"): enter a finite number between 0 and ${THERMAL_SCREENING_MACH_CEILING.toFixed(1)}.`;
    }
    if (
      altInput.kind === 'invalid'
      || (altInput.kind === 'valid' && (altInput.value < 0 || altInput.value > MAX_ALTITUDE_ASL_M))
    ) {
      return `Invalid altitude override ("${overrideAltM.trim()}"): enter a finite altitude between 0 and ${MAX_ALTITUDE_ASL_M.toLocaleString('en-US')} m ASL.`;
    }
    return null;
  }, [machInput, altInput, overrideMachStr, overrideAltM]);

  const activeMach = machInput.kind === 'valid'
    ? machInput.value
    : flightPeak
      ? flightPeak.mach
      : ASSUMED_DESIGN_POINT_MACH;

  const activeAltAslM = altInput.kind === 'valid'
    ? altInput.value
    : flightPeak
      ? flightPeak.altitudeAslM
      : (vehicle.launchSite?.altitudeM ?? 0);

  const assessment = useMemo(() => {
    if (candidateSelected) {
      return { ok: false as const, kind: 'candidate' as const, message: CANDIDATE_REFUSAL.legacyAero };
    }
    if (validationError !== null) {
      return { ok: false as const, kind: 'invalid' as const, message: validationError };
    }
    try {
      const atm = getAtmosphereAt(activeAltAslM);
      return {
        ok: true as const,
        res: evaluateAeroThermalScreening({
          mach: activeMach,
          ambientTempK: atm.temperature,
          ambientDensityKgM3: atm.density,
          speedOfSoundMps: atm.speedOfSound,
          noseTipRadiusM: noseTipInfo.radiusM,
        }),
      };
    } catch (err) {
      return {
        ok: false as const,
        kind: 'out-of-scope' as const,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }, [candidateSelected, validationError, activeMach, activeAltAslM, noseTipInfo.radiusM]);

  return (
    <div
      className="space-y-3 p-3"
      data-thermal-screening-panel="true"
      data-thermal-candidate-refusal={candidateSelected ? 'true' : undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11.5px]" style={{ color: C.muted }}>
          Aerothermal recovery &amp; stagnation screening (civil ceiling M &le; {THERMAL_SCREENING_MACH_CEILING.toFixed(1)})
          {!candidateSelected && usingFlightMach && flightPeak && (
            <span className="ml-1.5 font-geist-mono" style={{ color: C.dim }}>
              · from sampled peak M {flightPeak.mach.toFixed(2)} at {(flightPeak.altitudeAslM / 1000).toFixed(1)} km ASL (t = {flightPeak.timeS.toFixed(1)} s)
              {summaryPeakMach !== null && Math.abs(summaryPeakMach - flightPeak.mach) >= 0.005
                ? ` · run peak M ${summaryPeakMach.toFixed(2)}`
                : ''}
            </span>
          )}
        </div>
        <ProvenancePill tier="engineering-model" />
      </div>

      {candidateSelected ? (
        <CandidateRefusalNotice
          title="Aerothermal screening unavailable for candidate flight model"
          message={CANDIDATE_REFUSAL.legacyAero}
        />
      ) : (
        <>

      {usingAssumedMach && (
        <div
          role="status"
          data-thermal-assumed-condition="true"
          className="rounded px-2.5 py-1.5 text-[11.5px]"
          style={{
            color: C.muted,
            background: C.sunken,
            border: `1px solid ${C.line}`,
          }}
        >
          Assumed parametric design point (no committed flight run): evaluating M = {ASSUMED_DESIGN_POINT_MACH.toFixed(2)} at {Math.round(activeAltAslM)} m ASL. Run Flight for flight-derived peak Mach or enter an explicit override.
        </div>
      )}

      {staleFlightTelemetry && (
        <div
          role="status"
          data-thermal-stale-telemetry="true"
          className="rounded px-2.5 py-1.5 text-[11.5px]"
          style={{
            color: C.warn,
            background: `color-mix(in srgb, ${C.warn} 10%, ${C.panel})`,
            border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`,
          }}
        >
          Stale flight telemetry mixed with live geometry: peak Mach/altitude come from an out-of-date committed run while nose tip geometry reflects current edits. Re-run Flight to refresh.
        </div>
      )}

      {isStaged && (
        <div
          role="status"
          data-thermal-staged-note="true"
          className="rounded px-2.5 py-1.5 text-[11px]"
          style={{ color: C.muted, background: C.sunken, border: `1px solid ${C.line}` }}
        >
          Multi-stage assembly: screening evaluates the upper-stage nose cone against full-stack peak Mach/altitude (inter-stage fins and booster separation heating are not evaluated separately).
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3 text-[11.5px]">
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Mach (0–{THERMAL_SCREENING_MACH_CEILING.toFixed(1)})</span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Thermal screening Mach"
            placeholder={flightPeak ? flightPeak.mach.toFixed(2) : `${ASSUMED_DESIGN_POINT_MACH.toFixed(2)} (assumed)`}
            value={overrideMachStr}
            onChange={(e) => setOverrideMachStr(e.target.value)}
            className="w-[110px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Altitude ASL (m)</span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Thermal screening altitude ASL (m)"
            placeholder={Math.round(flightPeak ? flightPeak.altitudeAslM : (vehicle.launchSite?.altitudeM ?? 0)).toString()}
            value={overrideAltM}
            onChange={(e) => setOverrideAltM(e.target.value)}
            className="w-[104px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <div
          className="pb-1 font-geist-mono text-[11px]"
          style={{ color: noseTipInfo.assumed ? C.warn : C.dim }}
          data-thermal-assumed-tip-radius={noseTipInfo.assumed ? 'true' : 'false'}
        >
          Nose tip radius: {(noseTipInfo.radiusM * 1000).toFixed(1)} mm{' '}
          {noseTipInfo.assumed ? `(assumed default — ${noseTipInfo.source})` : `(from ${noseTipInfo.source})`}
        </div>
        {(overrideMachStr !== '' || overrideAltM !== '') && (
          <button
            type="button"
            className="ws-ghost rounded px-2 py-1 text-[11px]"
            onClick={() => {
              setOverrideMachStr('');
              setOverrideAltM('');
            }}
          >
            {flightPeak ? 'Reset to flight peak' : 'Clear overrides'}
          </button>
        )}
      </div>

      {!assessment.ok ? (
        <div
          role="alert"
          data-thermal-out-of-scope={assessment.kind === 'out-of-scope' ? 'true' : undefined}
          data-thermal-invalid-input={assessment.kind === 'invalid' ? 'true' : undefined}
          className="rounded px-2.5 py-2 text-[12px]"
          style={{
            color: C.bad,
            background: `color-mix(in srgb, ${C.bad} 10%, ${C.panel})`,
            border: `1px solid color-mix(in srgb, ${C.bad} 35%, transparent)`,
          }}
        >
          {assessment.message}
        </div>
      ) : (
        <>
          {assessment.res.highThermalWarning && (
            <div
              role="status"
              data-thermal-high-warning="true"
              className="rounded px-2.5 py-1.5 text-[11.5px]"
              style={{
                color: C.warn,
                background: `color-mix(in srgb, ${C.warn} 10%, ${C.panel})`,
                border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`,
              }}
            >
              High aerodynamic heating regime: turbulent recovery temperature ({toC(assessment.res.turbulentRecoveryTempK)}) exceeds standard G10/epoxy service limits or Mach &ge; 3.5. Verify composite Tg, leading-edge protection, and transient soak before flying.
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Stagnation T₀">{toC(assessment.res.stagnationTempK)}</Stat>
            <Stat label="Turbulent T_aw">{toC(assessment.res.turbulentRecoveryTempK)}</Stat>
            <Stat label="Laminar T_aw">{toC(assessment.res.laminarRecoveryTempK)}</Stat>
            <Stat label="Stagnation q̇ (S-G)">
              {(assessment.res.stagnationHeatFluxWm2 / 1000).toFixed(1)} kW/m²
            </Stat>
          </div>

          <div className="overflow-x-auto rounded" style={{ border: `1px solid ${C.line}` }}>
            <table className="w-full border-collapse text-left text-[11.5px]">
              <thead>
                <tr style={{ background: C.sunken, borderBottom: `1px solid ${C.line}`, color: C.dim }}>
                  <th className="px-2.5 py-1.5 font-medium">Material</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Service limit</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Wall margin (T_aw)</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Tip margin (T₀)</th>
                </tr>
              </thead>
              <tbody>
                {assessment.res.materialAssessments.map((m) => (
                  <tr key={m.materialId} style={{ borderBottom: `1px solid ${C.line}` }}>
                    <td className="px-2.5 py-1.5" style={{ color: C.fg }}>{m.label}</td>
                    <td className="px-2.5 py-1.5 text-right font-geist-mono" style={{ color: C.muted }}>
                      {toC(m.maxServiceTempK)}
                    </td>
                    <td
                      className="px-2.5 py-1.5 text-right font-geist-mono"
                      style={{ color: m.exceedsTurbulentRecoveryTemp ? C.bad : C.ok }}
                    >
                      {m.marginK >= 0 ? '+' : ''}
                      {m.marginK.toFixed(0)} K
                    </td>
                    <td
                      className="px-2.5 py-1.5 text-right font-geist-mono"
                      style={{ color: m.exceedsStagnationTemp ? C.warn : C.ok }}
                    >
                      {m.stagnationMarginK >= 0 ? '+' : ''}
                      {m.stagnationMarginK.toFixed(0)} K
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="text-[11px] leading-relaxed" style={{ color: C.dim }}>
        {AERO_THERMAL_DISCLAIMER}
      </p>
        </>
      )}
    </div>
  );
}
