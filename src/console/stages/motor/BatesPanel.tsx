/**
 * BATES grain geometry regression (Labs).
 *
 * Geometry-only lane in 2.0: computes burn area vs. burned web, full web
 * thickness, and burn-area progressivity (`max / initial Ab`) via
 * `propulsion/grainRegression` (`regressBates`). The unphysical `n = 0` /
 * hardcoded-throat chamber-pressure readout was removed in 2.0; full
 * pressure-coupled Saint-Robert (`r = a·Pc^n`) ballistics is scheduled for 2.1.
 */
import { useMemo, useState } from 'react';
import { regressBates, type GrainRegressionTrace } from '../../../propulsion/grainRegression';
import { C } from '../../kit/theme';
import { ProvenancePill } from '../../kit/ProvenancePill';
import { Stat } from '../../kit/Table';
import type { ChamberState } from './ChamberNozzlePanel';

const MM = 1e-3;
// Time-axis placeholder only; regressBates geometry depends solely on burned web depth.
const GEOMETRY_WEB_RATE_M_S = 0.004;

/** Normalized viewBox points for the burn-area-vs-web sparkline polyline. */
function burnAreaPolyline(trace: GrainRegressionTrace): string {
  const W = 240;
  const H = 48;
  const PAD = 2;
  const maxWeb = Math.max(...trace.webBurned);
  const maxArea = Math.max(...trace.burnArea);
  if (!(maxWeb > 0) || !(maxArea > 0)) return '';
  const x = (web: number): number => PAD + (web / maxWeb) * (W - 2 * PAD);
  const y = (area: number): number => H - PAD - (area / maxArea) * (H - 2 * PAD);
  return trace.webBurned.map((web, i) => `${x(web).toFixed(2)},${y(trace.burnArea[i]).toFixed(2)}`).join(' ');
}

type GrainResult =
  | {
    ok: true;
    trace: GrainRegressionTrace;
    initialBurnArea: number;
    peakBurnArea: number;
    fullWebMm: number;
    progressivity: number;
  }
  | { ok: false; message: string };

const FIELD = 'w-[86px] rounded px-2 py-1 font-geist-mono text-[12.5px] outline-none';
const FIELD_STYLE = { background: C.sunken, border: `1px solid ${C.line}`, color: C.fg } as const;

export function BatesPanel({ chamber: _chamber }: { chamber?: ChamberState } = {}) {
  const [outerDmm, setOuterDmm] = useState('54');
  const [coreDmm, setCoreDmm] = useState('18');
  const [lengthMm, setLengthMm] = useState('300');
  const [webStepMm, setWebStepMm] = useState('1');

  const grain: GrainResult = useMemo(() => {
    try {
      const outer = parseFloat(outerDmm);
      const core = parseFloat(coreDmm);
      const step = parseFloat(webStepMm);
      if (step > 0 && (outer - core) / (2 * step) > 10000) {
        throw new RangeError('Too many grain samples; increase the web step or reduce the grain diameter.');
      }
      const trace = regressBates(
        {
          outerDiameter: outer * MM,
          coreDiameter: core * MM,
          length: parseFloat(lengthMm) * MM,
          inhibitedEnds: false,
        },
        step * MM,
        GEOMETRY_WEB_RATE_M_S,
      );
      const initialBurnArea = trace.burnArea[0] ?? 0;
      const peakBurnArea = Math.max(...trace.burnArea);
      const fullWebMm = (outer - core) / 2;
      const progressivity = initialBurnArea > 0 ? peakBurnArea / initialBurnArea : NaN;
      return { ok: true, trace, initialBurnArea, peakBurnArea, fullWebMm, progressivity };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }, [outerDmm, coreDmm, lengthMm, webStepMm]);

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium" style={{ color: C.muted }}>BATES grain geometry (uninhibited ends)</span>
        <ProvenancePill tier="labs" detail="Geometry-only burn-area regression; coupled pressure ballistics is planned for 2.1." />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Outer diameter (mm)
          <input aria-label="Grain outer diameter (mm)" value={outerDmm} onChange={(e) => setOuterDmm(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Core diameter (mm)
          <input aria-label="Grain core diameter (mm)" value={coreDmm} onChange={(e) => setCoreDmm(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Grain length (mm)
          <input aria-label="Grain length (mm)" value={lengthMm} onChange={(e) => setLengthMm(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Web step (mm)
          <input aria-label="Grain web step (mm)" value={webStepMm} onChange={(e) => setWebStepMm(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
      </div>

      {grain.ok ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Peak burn area">
              <span data-testid="peak-burn-area" className="font-geist-mono">{grain.peakBurnArea.toFixed(4)} m²</span>
            </Stat>
            <Stat label="Full web">
              <span data-testid="full-web" className="font-geist-mono">{grain.fullWebMm.toFixed(1)} mm</span>
            </Stat>
            <Stat label="Progressivity (max/init Ab)">
              <span data-testid="burn-progressivity" className="font-geist-mono">
                {Number.isFinite(grain.progressivity) ? `${grain.progressivity.toFixed(2)}×` : '—'}
              </span>
            </Stat>
            <Stat label="Regression samples"><span className="font-geist-mono">{grain.trace.webBurned.length}</span></Stat>
          </div>
          <div className="rounded p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
            <div className="mb-1 flex items-baseline justify-between text-[10.5px]" style={{ color: C.dim }}>
              <span className="uppercase">Burn area vs web burned</span>
              <span className="font-geist-mono">peak @ {(grain.trace.webBurned[grain.trace.burnArea.indexOf(grain.peakBurnArea)] * 1000).toFixed(1)} mm web</span>
            </div>
            <svg viewBox="0 0 240 48" preserveAspectRatio="none" role="img" aria-label="Burn area versus burned web sparkline" className="h-16 w-full">
              <polyline data-testid="burn-area-sparkline" points={burnAreaPolyline(grain.trace)} fill="none" stroke={C.accent} strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
          </div>
          <div className="text-[10.5px]" style={{ color: C.dim }}>
            Geometry-only trace (burn area and web). Chamber pressure requires pressure-coupled burn rate (r = a·Pc^n), scheduled for 2.1.
          </div>
        </>
      ) : (
        <div role="alert" className="rounded p-2 text-[12px]" style={{ background: 'rgba(248,113,133,.08)', border: '1px solid rgba(248,113,133,.35)', color: C.bad }}>
          Grain trace unavailable: {grain.message}
        </div>
      )}
    </div>
  );
}
