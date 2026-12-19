/**
 * High-Supersonic Aerothermal Screening Panel (M 0.0–6.0, Engineering Model).
 *
 * Mounts `src/aero/thermalScreening.ts` in the Aero stage dock. Automatically
 * evaluates the committed flight's peak-Mach condition (altitude-matched ISA
 * atmosphere + nose-cone tip radius when present) and lets engineers explore
 * any Mach number within Astraea's civil ceiling (M <= 6.0).
 */
import { useMemo, useState } from 'react';
import {
  AERO_THERMAL_DISCLAIMER,
  THERMAL_SCREENING_MACH_CEILING,
  evaluateAeroThermalScreening,
} from '../../aero/thermalScreening';
import { getAtmosphereAt } from '../../sim/flightSimulator';
import { C } from '../kit/theme';
import { ProvenancePill } from '../kit/ProvenancePill';
import { Stat } from '../kit/Table';
import { useWS } from '../store';

function toC(k: number): string {
  return `${(k - 273.15).toFixed(0)} °C`;
}

export function ThermalPanel() {
  const s = useWS();
  const run = s.committed?.run;
  const vehicle = s.design.vehicle;

  const noseTipRadiusM = useMemo(() => {
    const nose = vehicle.components.find((c) => c.type === 'nosecone');
    return nose?.type === 'nosecone' && nose.tipRadius !== undefined && nose.tipRadius > 0
      ? nose.tipRadius
      : 0.005;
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

  const [overrideMachStr, setOverrideMachStr] = useState<string>('');
  const [overrideAltM, setOverrideAltM] = useState<string>('');

  const activeMach = useMemo(() => {
    const parsed = parseFloat(overrideMachStr);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    return flightPeak ? flightPeak.mach : 2.0;
  }, [overrideMachStr, flightPeak]);

  const activeAltAslM = useMemo(() => {
    const parsed = parseFloat(overrideAltM);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    return flightPeak ? flightPeak.altitudeAslM : (vehicle.launchSite?.altitudeM ?? 0);
  }, [overrideAltM, flightPeak, vehicle.launchSite?.altitudeM]);

  const assessment = useMemo(() => {
    try {
      const atm = getAtmosphereAt(activeAltAslM);
      return {
        ok: true as const,
        res: evaluateAeroThermalScreening({
          mach: activeMach,
          ambientTempK: atm.temperature,
          ambientDensityKgM3: atm.density,
          speedOfSoundMps: atm.speedOfSound,
          noseTipRadiusM,
        }),
      };
    } catch (err) {
      return {
        ok: false as const,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }, [activeMach, activeAltAslM, noseTipRadiusM]);

  return (
    <div className="space-y-3 p-3" data-thermal-screening-panel="true">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11.5px]" style={{ color: C.muted }}>
          Aerothermal recovery &amp; stagnation screening (civil ceiling M &le; {THERMAL_SCREENING_MACH_CEILING.toFixed(1)})
          {flightPeak && overrideMachStr === '' && (
            <span className="ml-1.5 font-geist-mono" style={{ color: C.dim }}>
              · from committed peak M {flightPeak.mach.toFixed(2)} at {(flightPeak.altitudeAslM / 1000).toFixed(1)} km ASL (t = {flightPeak.timeS.toFixed(1)} s)
            </span>
          )}
        </div>
        <ProvenancePill tier="engineering-model" />
      </div>

      <div className="flex flex-wrap items-end gap-3 text-[11.5px]">
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Mach (0–{THERMAL_SCREENING_MACH_CEILING.toFixed(1)})</span>
          <input
            type="number"
            step="0.1"
            min="0"
            max="7"
            aria-label="Thermal screening Mach"
            placeholder={flightPeak ? flightPeak.mach.toFixed(2) : '2.00'}
            value={overrideMachStr}
            onChange={(e) => setOverrideMachStr(e.target.value)}
            className="w-[88px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Altitude ASL (m)</span>
          <input
            type="number"
            step="500"
            min="0"
            max="100000"
            aria-label="Thermal screening altitude ASL (m)"
            placeholder={Math.round(activeAltAslM).toString()}
            value={overrideAltM}
            onChange={(e) => setOverrideAltM(e.target.value)}
            className="w-[104px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <div className="pb-1 font-geist-mono text-[11px]" style={{ color: C.dim }}>
          Nose tip radius: {(noseTipRadiusM * 1000).toFixed(1)} mm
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
            Reset to flight peak
          </button>
        )}
      </div>

      {!assessment.ok ? (
        <div
          role="alert"
          data-thermal-out-of-scope="true"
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
    </div>
  );
}
