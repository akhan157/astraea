/**
 * Max-Q Airframe Bending & NASA SP-8007 Buckling Screening Panel (Engineering Model).
 *
 * Mounted in the Aero stage dock alongside Fin Flutter and Thermal Screening.
 */
import { useMemo, useState } from 'react';
import {
  STRUCTURAL_SCREENING_DISCLAIMER,
  evaluateMaxQStructuralScreening,
} from '../../aero/structuralLoads';
import { useStability } from '../hooks';
import { ProvenancePill } from '../kit/ProvenancePill';
import { Stat } from '../kit/Table';
import { C } from '../kit/theme';
import { useWS } from '../store';

export function StructuralPanel() {
  const s = useWS();
  const stab = useStability();
  const run = s.committed?.run;
  const vehicle = s.design.vehicle;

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

  const cnaTotal = useMemo(() => {
    if (!stab) return 10;
    const sum = stab.rows.reduce(
      (acc, r) => acc + (r.cnAlpha.confidence !== 'unknown' && Number.isFinite(r.cnAlpha.value) ? r.cnAlpha.value : 0),
      0,
    );
    return sum > 0 ? sum : 10;
  }, [stab]);

  const activeQPa = useMemo(() => {
    const parsedKpa = parseFloat(overrideQKpaStr);
    if (Number.isFinite(parsedKpa) && parsedKpa > 0) return parsedKpa * 1000;
    return flightMaxQPa ?? 25_000;
  }, [overrideQKpaStr, flightMaxQPa]);

  const gustAlphaDeg = useMemo(() => {
    const parsed = parseFloat(gustDegStr);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= 30 ? parsed : 5;
  }, [gustDegStr]);

  const result = useMemo(() => {
    try {
      const cpM = stab && Number.isFinite(stab.cp.value) ? stab.cp.value : 1.0;
      const refD = stab && stab.refDiameter > 0 ? stab.refDiameter : 0.05;
      return {
        ok: true as const,
        data: evaluateMaxQStructuralScreening({
          vehicle,
          maxDynamicPressurePa: activeQPa,
          cnAlphaPerRad: cnaTotal,
          cpFromNoseM: cpM,
          referenceDiameterM: refD,
          gustAlphaDeg,
        }),
      };
    } catch (err) {
      return { ok: false as const, message: err instanceof Error ? err.message : String(err) };
    }
  }, [vehicle, activeQPa, cnaTotal, stab, gustAlphaDeg]);

  return (
    <div className="space-y-3 p-3" data-structural-maxq-panel="true">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11.5px]" style={{ color: C.muted }}>
          Max-Q airframe bending &amp; NASA SP-8007 thin-shell buckling screen
          {flightMaxQPa !== null && overrideQKpaStr === '' && (
            <span className="ml-1.5 font-geist-mono" style={{ color: C.dim }}>
              · from committed peak q = {(flightMaxQPa / 1000).toFixed(1)} kPa
            </span>
          )}
        </div>
        <ProvenancePill tier="engineering-model" />
      </div>

      <div className="flex flex-wrap items-end gap-3 text-[11.5px]">
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Max-Q (kPa)</span>
          <input
            type="number"
            step="5"
            min="1"
            aria-label="Structural screening max-Q (kPa)"
            placeholder={(activeQPa / 1000).toFixed(1)}
            value={overrideQKpaStr}
            onChange={(e) => setOverrideQKpaStr(e.target.value)}
            className="w-[96px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span style={{ color: C.dim }}>Design gust AoA (°)</span>
          <input
            type="number"
            step="1"
            min="1"
            max="30"
            aria-label="Structural screening gust AoA (deg)"
            value={gustDegStr}
            onChange={(e) => setGustDegStr(e.target.value)}
            className="w-[82px] rounded px-2 py-1 font-geist-mono text-[12px] outline-none"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
      </div>

      {!result.ok ? (
        <div role="alert" className="rounded px-2.5 py-2 text-[12px]" style={{ color: C.bad, border: `1px solid ${C.bad}` }}>
          {result.message}
        </div>
      ) : (
        <>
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
                    <td className="px-2.5 py-1.5" style={{ color: C.muted }}>{r.materialLabel}</td>
                    <td className="px-2.5 py-1.5 text-right font-geist-mono">{r.bendingMomentNm.toFixed(1)} N·m</td>
                    <td className="px-2.5 py-1.5 text-right font-geist-mono">{(r.bendingStressPa / 1e6).toFixed(2)} MPa</td>
                    <td className="px-2.5 py-1.5 text-right font-geist-mono">{(r.nasaSp8007BucklingStressPa / 1e6).toFixed(1)} MPa</td>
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
    </div>
  );
}
