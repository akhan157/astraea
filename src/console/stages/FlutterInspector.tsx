/**
 * Live fin-flutter inspector section, split out of `Aero.tsx` so `PartInspector`
 * does not statically pull the entire Aero stage into the initial bundle.
 */
import { useMemo } from 'react';
import type { TrapezoidFinSetComponent, EllipticalFinSetComponent } from '../../core/types';
import { computeTrapezoidFinFlutter, computeEllipticalFinFlutter, MATERIAL_SHEAR_MODULI } from '../../aero/finFlutter';
import { useWS } from '../store';
import { useProjectStore } from '../../state/project';
import { useChanges } from '../hooks';
import { FLUTTER_GATE, aeroConfidence, shearConfidence } from '../data/adapter';
import { C } from '../kit/theme';
import { ResultValue } from '../kit/Value';
import { FieldRow, InspectorSection, NumberField } from '../kit/Fields';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';

/** Live single-point flutter for the selected design (sea level), straight from the engine. */
export function useLiveFlutter() {
  const vehicle = useWS((s) => s.design.vehicle);
  const shearPa = useWS((s) => s.design.shearPa);
  return useMemo(() => {
    const fin = vehicle.components.find((c): c is TrapezoidFinSetComponent | EllipticalFinSetComponent => c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset');
    if (!fin) return null;
    try {
      const f = fin.type === 'trapezoidfinset' ? computeTrapezoidFinFlutter(fin, shearPa) : computeEllipticalFinFlutter(fin, shearPa);
      return { fin, f };
    } catch { return null; }
  }, [vehicle, shearPa]);
}

/** Fin inspector section: live sea-level flutter, worst-case from the run, and the G override. */
export function FlutterInspector() {
  const s = useWS();
  const live = useLiveFlutter();
  const changes = useChanges();
  const candidateSelected = useProjectStore((state) => isCandidateFlightModel(resolveFlightModel(state.project.flightModel)));
  const run = candidateSelected ? undefined : s.committed?.run;
  if (!live) return null;
  const custom = s.design.shearPa !== undefined;
  const aero = aeroConfidence(undefined, s.design.aeroModel);
  const sc = shearConfidence(custom, live.fin.materialId, aero);
  const tableG = MATERIAL_SHEAR_MODULI[live.fin.materialId] ?? MATERIAL_SHEAR_MODULI.plywood;
  const stale = changes.some((c) => c.partId === live.fin.id || c.field === 'shearPa');
  return (
    <InspectorSection title="Flutter">
      <FieldRow label="Shear modulus G" changed={changes.some((c) => c.field === 'shearPa')} onRevert={() => s.setShear(s.committed?.design.shearPa)} hint="From the material table unless you enter a tested value.">
        {custom
          ? <span className="flex items-center gap-1"><NumberField value={s.design.shearPa!} kind="modulus" min={1e8} max={2e11} digits={1} step={0.5} onChange={(v) => s.setShear(v)} /><button onClick={() => s.setShear(undefined)} className="text-[11px]" style={{ color: C.dim }} title="Use the material table">×</button></span>
          : <button onClick={() => s.setShear(tableG)} className="rounded px-2 py-1 font-geist-mono text-[11.5px] hover:bg-white/5" style={{ border: `1px solid ${C.line}`, color: C.muted }} title="Enter a tested value">{(tableG / 1e9).toFixed(1)} GPa · table</button>}
      </FieldRow>
      <div className="mt-2 grid grid-cols-2 gap-3 rounded-md p-2.5" style={{ background: C.sunken }}>
        <div><div className="text-[10.5px]" style={{ color: C.dim }}>Flutter speed, sea level</div><ResultValue r={{ value: live.f.flutterVelocity, unit: 'm/s', confidence: sc.confidence, reason: sc.reason }} label="Flutter speed (live)" /></div>
        <div><div className="text-[10.5px]" style={{ color: C.dim }}>Worst margin in flight</div>{run?.flutter ? <span className="flex items-baseline gap-1.5" style={{ opacity: stale ? 0.55 : 1 }}><ResultValue r={run.flutter.worst.margin} label="Worst flutter margin" />{stale && <span className="text-[10.5px]" style={{ color: C.changed }}>stale</span>}</span> : <span style={{ color: C.dim }}>run needed</span>}</div>
      </div>
      <div className="mt-1.5 text-[11px] leading-snug" style={{ color: C.dim }}>Gate: worst margin ≥ {FLUTTER_GATE}× flight airspeed.</div>
    </InspectorSection>
  );
}
