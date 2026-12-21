/**
 * Pressure-coupled Saint-Robert BATES grain ballistics (Labs).
 *
 * Implements quasi-steady equilibrium mass balance coupled to Saint-Robert's
 * burn-rate law `r = a * Pc^n` (0 <= n < 1) across N stacked BATES segments,
 * plus 1D isentropic nozzle expansion (`Cf`, `F(t)`, total impulse, delivered Isp)
 * via `propulsion/grainRegression` (`simulateCoupledBates`).
 */
import { useMemo, useRef, useState } from 'react';
import {
  COUPLED_BATES_PRESETS,
  saintRobertSiFromMmPerSecMpaN,
  simulateCoupledBates,
  simulateCoupledGrainStack,
  type CoupledBatesPropellantPreset,
  type CoupledBatesResult,
  type GrainSegmentSpec,
} from '../../../propulsion/grainRegression';
import { MAX_RIC_BYTES, parseOpenMotorRic, type ParsedOpenMotorRic } from '../../../formats/ricParser';
import { assumedDryCasingMassKg, buildSradMotorSpec, exportSradRaspEng, sradMotorNote } from '../../../propulsion/sradBridge';
import { consoleActions } from '../../store';
import { C } from '../../kit/theme';
import { Button } from '../../kit/Fields';
import { ProvenancePill } from '../../kit/ProvenancePill';
import { Stat } from '../../kit/Table';
import type { ChamberState } from './ChamberNozzlePanel';

export interface RecipeThermoFeed {
  cstar: number; // m/s (equilibrium)
  gamma: number; // chamber specific heat ratio
  density: number; // kg/m^3 (ideal mixture density)
}

const MM = 1e-3;
const MPA = 1e6;

/** Normalized viewBox points for a generic (x, y) sparkline polyline. */
function sparklinePolyline(xs: number[], ys: number[]): string {
  const W = 240;
  const H = 48;
  const PAD = 2;
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  if (!(maxX > 0) || !(maxY > 0)) return '';
  const px = (v: number): number => PAD + (v / maxX) * (W - 2 * PAD);
  const py = (v: number): number => H - PAD - (v / maxY) * (H - 2 * PAD);
  return xs.map((xVal, i) => `${px(xVal).toFixed(2)},${py(ys[i]).toFixed(2)}`).join(' ');
}

type GrainResult = { ok: true; sim: CoupledBatesResult } | { ok: false; message: string };

const FIELD = 'w-[82px] rounded px-2 py-1 font-geist-mono text-[12.5px] outline-none';
const FIELD_STYLE = { background: C.sunken, border: `1px solid ${C.line}`, color: C.fg } as const;

const DEFAULT_PRESET = COUPLED_BATES_PRESETS.apcp_standard;

export function BatesPanel({
  chamber: _chamber,
  recipeThermo,
}: {
  chamber?: ChamberState;
  recipeThermo?: RecipeThermoFeed | null;
} = {}) {
  const [presetId, setPresetId] = useState<CoupledBatesPropellantPreset['id'] | 'custom'>('apcp_standard');
  const [grainMode, setGrainMode] = useState<'bates' | 'finocyl' | 'star' | 'moonburner' | 'cslot' | 'ric'>('bates');
  const [importedRic, setImportedRic] = useState<{ fileName: string; parsed: ParsedOpenMotorRic } | null>(null);
  const [ricError, setRicError] = useState<string | null>(null);
  const [sradBridgeStatus, setSradBridgeStatus] = useState<string | null>(null);
  const [casingDryMassGStr, setCasingDryMassGStr] = useState<string>('');
  const ricInputRef = useRef<HTMLInputElement | null>(null);
  const ricUploadSeq = useRef(0);
  const [outerDmm, setOuterDmm] = useState('54');
  const [coreDmm, setCoreDmm] = useState('18');
  const [lengthMm, setLengthMm] = useState('100');
  const [grainCountStr, setGrainCountStr] = useState('3');
  const [throatDmm, setThroatDmm] = useState('13.5');
  const [expansionRatioStr, setExpansionRatioStr] = useState('8');
  const [webStepMm, setWebStepMm] = useState('0.5');

  const [aMmMpaStr, setAMmMpaStr] = useState(String(DEFAULT_PRESET.burnRateCoeffMmMpa));
  const [nStr, setNStr] = useState(String(DEFAULT_PRESET.burnRateExponent));
  const [cstarStr, setCstarStr] = useState(String(DEFAULT_PRESET.cstar));
  const [gammaStr, setGammaStr] = useState(String(DEFAULT_PRESET.gamma));
  const [rhoStr, setRhoStr] = useState(String(DEFAULT_PRESET.propDensity));

  const isRicActive = grainMode === 'ric' && importedRic !== null;

  const handleRicUpload = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const seq = ++ricUploadSeq.current;
    setRicError(null);
    // Enforce size cap BEFORE reading bytes into memory.
    if (file.size > MAX_RIC_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(2);
      setRicError(
        `File "${file.name}" (${mb} MB) exceeds the ${MAX_RIC_BYTES / (1024 * 1024)} MB OpenMotor .ric size cap and was not read.`,
      );
      return;
    }
    try {
      const text = await file.text();
      if (ricUploadSeq.current !== seq) return;
      const parsed = parseOpenMotorRic(text);
      if (ricUploadSeq.current !== seq) return;
      setImportedRic({ fileName: file.name, parsed });
      setGrainMode('ric');
    } catch (err) {
      if (ricUploadSeq.current !== seq) return;
      setRicError(err instanceof Error ? err.message : String(err));
    }
  };

  const selectManualMode = (mode: 'bates' | 'finocyl' | 'star' | 'moonburner' | 'cslot'): void => {
    ricUploadSeq.current++;
    setGrainMode(mode);
  };

  const applyPreset = (id: CoupledBatesPropellantPreset['id']): void => {
    const p = COUPLED_BATES_PRESETS[id];
    setPresetId(id);
    setAMmMpaStr(String(p.burnRateCoeffMmMpa));
    setNStr(String(p.burnRateExponent));
    setCstarStr(String(p.cstar));
    setGammaStr(String(p.gamma));
    setRhoStr(String(p.propDensity));
  };

  const applyRecipe = (): void => {
    if (!recipeThermo) return;
    setPresetId('custom');
    setCstarStr(recipeThermo.cstar.toFixed(1));
    setGammaStr(recipeThermo.gamma.toFixed(4));
    setRhoStr(recipeThermo.density.toFixed(0));
  };

  const grain: GrainResult = useMemo(() => {
    try {
      if (grainMode === 'ric' && importedRic) {
        return { ok: true, sim: simulateCoupledGrainStack(importedRic.parsed.spec) };
      }
      const outer = parseFloat(outerDmm);
      const core = parseFloat(coreDmm);
      const length = parseFloat(lengthMm);
      const grainCount = Number(grainCountStr);
      const throat = parseFloat(throatDmm);
      const expansionRatio = parseFloat(expansionRatioStr);
      const step = parseFloat(webStepMm);
      const aMmMpa = parseFloat(aMmMpaStr);
      const n = parseFloat(nStr);
      const cstar = parseFloat(cstarStr);
      const gamma = parseFloat(gammaStr);
      const propDensity = parseFloat(rhoStr);

      if (step > 0 && (outer - core) / (2 * step) > 10000) {
        throw new RangeError('Too many grain samples; increase the web step or reduce the grain diameter.');
      }
      const burnRateCoeffSi = saintRobertSiFromMmPerSecMpaN(aMmMpa, n);
      const preset = presetId !== 'custom' ? COUPLED_BATES_PRESETS[presetId] : DEFAULT_PRESET;
      if (grainMode === 'bates') {
        const sim = simulateCoupledBates({
          grain: {
            outerDiameter: outer * MM,
            coreDiameter: core * MM,
            length: length * MM,
            inhibitedEnds: false,
          },
          grainCount,
          webStep: step * MM,
          throatDiameter: throat * MM,
          expansionRatio,
          burnRateCoeffSi,
          burnRateExponent: n,
          propDensity,
          cstar,
          gamma,
          cstarEfficiency: preset.cstarEfficiency,
          cfEfficiency: preset.cfEfficiency,
        });
        return { ok: true, sim };
      }
      const odM = outer * MM;
      const coreM = core * MM;
      const lenM = length * MM;
      const seg: GrainSegmentSpec =
        grainMode === 'finocyl'
          ? {
              kind: 'finocyl',
              outerDiameter: odM,
              coreDiameter: coreM,
              length: lenM,
              numFins: 6,
              finWidth: Math.max(0.002, coreM * 0.25),
              finLength: Math.max(0.002, (odM - coreM) * 0.28),
              inhibitedEnds: false,
              count: grainCount,
            }
          : grainMode === 'star'
            ? {
                kind: 'star',
                outerDiameter: odM,
                length: lenM,
                points: 5,
                valleyRadius: coreM / 2,
                count: grainCount,
              }
            : grainMode === 'moonburner'
              ? {
                  kind: 'moonburner',
                  outerDiameter: odM,
                  length: lenM,
                  coreDiameter: coreM,
                  offset: Math.max(0.001, (odM - coreM) * 0.22),
                  count: grainCount,
                }
              : {
                  kind: 'cslot',
                  outerDiameter: odM,
                  length: lenM,
                  coreDiameter: coreM,
                  slotWidth: Math.max(0.002, coreM * 0.4),
                  count: grainCount,
                };
      const sim = simulateCoupledGrainStack({
        segments: [seg],
        webStep: step * MM,
        throatDiameter: throat * MM,
        expansionRatio,
        burnRateCoeffSi,
        burnRateExponent: n,
        propDensity,
        cstar,
        gamma,
        cstarEfficiency: preset.cstarEfficiency,
        cfEfficiency: preset.cfEfficiency,
      });
      return { ok: true, sim };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }, [
    grainMode,
    importedRic,
    outerDmm,
    coreDmm,
    lengthMm,
    grainCountStr,
    throatDmm,
    expansionRatioStr,
    webStepMm,
    aMmMpaStr,
    nStr,
    cstarStr,
    gammaStr,
    rhoStr,
    presetId,
  ]);

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium" style={{ color: C.muted }}>
          BATES coupled Saint-Robert ballistics (r = a·Pcⁿ, uninhibited ends)
        </span>
        <ProvenancePill
          tier="labs"
          detail="Quasi-steady coupled Saint-Robert (r = a·Pc^n) BATES ballistics with 1D isentropic nozzle expansion; cross-checked against OpenMotor/Nakka benchmarks. Neglects erosive burning, ignition transients, and nozzle erosion."
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px]" style={{ color: C.muted }}>Geometry:</span>
        {(['bates', 'finocyl', 'star', 'moonburner', 'cslot'] as const).map((gId) => (
          <Button
            key={gId}
            small
            primary={grainMode === gId}
            onClick={() => selectManualMode(gId)}
          >
            {gId === 'bates' ? 'BATES' : gId === 'finocyl' ? 'Finocyl' : gId === 'star' ? 'Star' : gId === 'moonburner' ? 'Moon' : 'C-slot'}
          </Button>
        ))}
        <input
          ref={ricInputRef}
          type="file"
          accept=".ric,.yaml,.yml"
          className="hidden"
          aria-label="Import OpenMotor .ric file"
          onChange={(e) => {
            void handleRicUpload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <Button small primary={grainMode === 'ric'} onClick={() => ricInputRef.current?.click()}>
          Import .ric
        </Button>
      </div>
      {isRicActive && importedRic && (
        <div
          data-testid="ric-active-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded px-2.5 py-2 text-[11.5px]"
          style={{
            background: `color-mix(in srgb, ${C.accent} 10%, ${C.sunken})`,
            border: `1px solid color-mix(in srgb, ${C.accent} 35%, transparent)`,
            color: C.fg,
          }}
        >
          <div>
            <span className="font-medium">Imported .ric active:</span>{' '}
            <span className="font-geist-mono">{importedRic.fileName}</span>{' '}
            <span style={{ color: C.muted }}>
              ({importedRic.parsed.grainSummary} · {importedRic.parsed.propellantName}) — manual controls below are locked.
            </span>
          </div>
          <Button small onClick={() => selectManualMode('bates')}>
            Return to manual editor
          </Button>
        </div>
      )}
      {isRicActive && importedRic && importedRic.parsed.warnings.length > 0 && (
        <div
          role="status"
          data-testid="ric-warnings"
          className="rounded px-2.5 py-2 text-[11.5px]"
          style={{
            background: 'rgba(245,158,11,.10)',
            border: '1px solid rgba(245,158,11,.35)',
            color: C.warn,
          }}
        >
          <div className="font-medium">OpenMotor .ric import notes:</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {importedRic.parsed.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {ricError && (
        <div role="alert" className="rounded p-2 text-[11.5px]" style={{ color: C.bad, border: `1px solid ${C.bad}` }}>
          {ricError}
        </div>
      )}

      <fieldset
        disabled={isRicActive}
        data-testid="bates-manual-controls"
        className={`flex flex-col gap-3 border-0 p-0 ${isRicActive ? 'opacity-50' : ''}`}
      >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px]" style={{ color: C.muted }}>Preset:</span>
        {(Object.keys(COUPLED_BATES_PRESETS) as CoupledBatesPropellantPreset['id'][]).map((id) => (
          <Button
            key={id}
            small
            disabled={isRicActive}
            primary={presetId === id}
            onClick={() => applyPreset(id)}
          >
            {COUPLED_BATES_PRESETS[id].label}
          </Button>
        ))}
        {recipeThermo && (
          <Button small disabled={isRicActive} onClick={applyRecipe}>
            Use recipe c*/γ ({recipeThermo.cstar.toFixed(0)} m/s)
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-2.5">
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
          Grains
          <input aria-label="Grain count" value={grainCountStr} onChange={(e) => setGrainCountStr(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Throat dia (mm)
          <input aria-label="Nozzle throat diameter (mm)" value={throatDmm} onChange={(e) => setThroatDmm(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Ae / At
          <input aria-label="Nozzle expansion ratio" value={expansionRatioStr} onChange={(e) => setExpansionRatioStr(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          a (mm/s·MPaⁿ)
          <input aria-label="Burn rate coefficient a (mm/s·MPa^n)" value={aMmMpaStr} onChange={(e) => { setPresetId('custom'); setAMmMpaStr(e.target.value); }} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Exponent n
          <input aria-label="Saint-Robert exponent n" value={nStr} onChange={(e) => { setPresetId('custom'); setNStr(e.target.value); }} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          c* (m/s)
          <input aria-label="Characteristic velocity c* (m/s)" value={cstarStr} onChange={(e) => { setPresetId('custom'); setCstarStr(e.target.value); }} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          γ
          <input aria-label="Specific heat ratio gamma" value={gammaStr} onChange={(e) => { setPresetId('custom'); setGammaStr(e.target.value); }} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Density (kg/m³)
          <input aria-label="Propellant density (kg/m^3)" value={rhoStr} onChange={(e) => { setPresetId('custom'); setRhoStr(e.target.value); }} className={FIELD} style={FIELD_STYLE} />
        </label>
        <label className="flex flex-col gap-1 text-[11px]" style={{ color: C.muted }}>
          Web step (mm)
          <input aria-label="Grain web step (mm)" value={webStepMm} onChange={(e) => setWebStepMm(e.target.value)} className={FIELD} style={FIELD_STYLE} />
        </label>
      </div>
      </fieldset>

      {grain.ok ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Peak Pc">
              <span data-testid="peak-chamber-pressure" className="font-geist-mono">
                {(grain.sim.peakPressurePa / MPA).toFixed(2)} MPa
              </span>
            </Stat>
            <Stat label="Burn time">
              <span data-testid="burn-time" className="font-geist-mono">
                {grain.sim.burnTimeS.toFixed(2)} s
              </span>
            </Stat>
            <Stat label="Total impulse">
              <span data-testid="total-impulse" className="font-geist-mono">
                {grain.sim.totalImpulseNs.toFixed(0)} N·s
              </span>
            </Stat>
            <Stat label="Delivered Isp">
              <span data-testid="delivered-isp" className="font-geist-mono">
                {grain.sim.deliveredIspS.toFixed(1)} s
              </span>
            </Stat>
            <Stat label="Peak Kn">
              <span data-testid="peak-kn" className="font-geist-mono">
                {grain.sim.peakKn.toFixed(0)}
              </span>
            </Stat>
            <Stat label="Peak burn area">
              <span data-testid="peak-burn-area" className="font-geist-mono">
                {Math.max(...grain.sim.burnAreaM2).toFixed(4)} m²
              </span>
            </Stat>
            <Stat label="Full web">
              <span data-testid="full-web" className="font-geist-mono">
                {(grain.sim.fullWebM / MM).toFixed(1)} mm
              </span>
            </Stat>
            <Stat label="Progressivity (max/init Ab)">
              <span data-testid="burn-progressivity" className="font-geist-mono">
                {Number.isFinite(grain.sim.progressivity) ? `${grain.sim.progressivity.toFixed(2)}×` : '—'}
              </span>
            </Stat>
          </div>

          {grain.sim.flowSeparationAtAveragePc && (
            <div
              role="status"
              data-testid="nozzle-separation-warning"
              className="rounded p-2 text-[11.5px]"
              style={{ background: 'rgba(245,158,11,.10)', border: '1px solid rgba(245,158,11,.35)', color: C.warn }}
            >
              Overexpanded nozzle (Pe &lt; 0.4·Pa at average Pc): Summerfield flow separation risk; reduce Ae/At or throat diameter.
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="rounded p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              <div className="mb-1 flex items-baseline justify-between text-[10.5px]" style={{ color: C.dim }}>
                <span className="uppercase">Chamber pressure Pc(t)</span>
                <span className="font-geist-mono">
                  avg {(grain.sim.averagePressurePa / MPA).toFixed(2)} MPa · peak thrust {grain.sim.peakThrustN.toFixed(0)} N
                </span>
              </div>
              <svg viewBox="0 0 240 48" preserveAspectRatio="none" role="img" aria-label="Chamber pressure versus time sparkline" className="h-16 w-full">
                <polyline
                  data-testid="pressure-sparkline"
                  points={sparklinePolyline(grain.sim.timeS, grain.sim.chamberPressurePa)}
                  fill="none"
                  stroke={C.s2}
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            <div className="rounded p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              <div className="mb-1 flex items-baseline justify-between text-[10.5px]" style={{ color: C.dim }}>
                <span className="uppercase">Burn area vs web burned</span>
                <span className="font-geist-mono">
                  prop {(grain.sim.propellantMassKg * 1000).toFixed(0)} g · Me {grain.sim.exitMach.toFixed(2)}
                </span>
              </div>
              <svg viewBox="0 0 240 48" preserveAspectRatio="none" role="img" aria-label="Burn area versus burned web sparkline" className="h-16 w-full">
                <polyline
                  data-testid="burn-area-sparkline"
                  points={sparklinePolyline(grain.sim.webBurnedM, grain.sim.burnAreaM2)}
                  fill="none"
                  stroke={C.accent}
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded p-2 text-[11.5px]" data-srad-flight-bridge="true" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
            <label className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: C.muted }}>
              <span>Dry casing mass (g; assumed 45% of propellant if blank)</span>
              <input
                aria-label="SRAD dry casing mass (g)"
                type="number"
                min={1}
                step="any"
                placeholder={String(Math.round(assumedDryCasingMassKg(grain.sim.propellantMassKg) * 1000))}
                value={casingDryMassGStr}
                onChange={(e) => setCasingDryMassGStr(e.target.value)}
                className="w-[74px] rounded px-1.5 py-0.5 font-geist-mono text-[11.5px]"
                style={FIELD_STYLE}
              />
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                small
                primary
                onClick={() => {
                  try {
                    const odM = isRicActive && importedRic
                      ? Math.max(...importedRic.parsed.spec.segments.map((seg) => seg.outerDiameter))
                      : Number(outerDmm) * MM;
                    const lenM = isRicActive && importedRic
                      ? importedRic.parsed.spec.segments.reduce((acc, seg) => acc + seg.length * (seg.count ?? 1), 0) + 0.04
                      : Number(lengthMm) * MM * Number(grainCountStr) + 0.04;
                    const dryG = casingDryMassGStr.trim().length > 0 ? Number(casingDryMassGStr) : undefined;
                    const spec = buildSradMotorSpec(grain.sim, {
                      designation: isRicActive && importedRic
                        ? importedRic.fileName.replace(/\.ric$/i, '')
                        : `SRAD-${grainMode.toUpperCase()}-${outerDmm}mm`,
                      outerDiameterM: odM,
                      totalLengthM: lenM,
                      dryCasingMassKg: dryG !== undefined ? dryG / 1000 : undefined,
                    });
                    consoleActions.addMotor(spec, {
                      source: 'derived',
                      sourceFile: isRicActive && importedRic ? importedRic.fileName : undefined,
                      importedAt: new Date().toISOString(),
                      note: sradMotorNote(spec, dryG !== undefined),
                    });
                    setSradBridgeStatus(`Loaded "${spec.designation}" (${spec.impulseClass}, ${spec.totalImpulse.toFixed(0)} N·s) into project for 6-DOF flight. ${sradMotorNote(spec, dryG !== undefined)}`);
                  } catch (err) {
                    setSradBridgeStatus(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Fly in 6-DOF (Labs SRAD)
              </Button>
              <Button
                small
                onClick={() => {
                  try {
                    const odM = isRicActive && importedRic
                      ? Math.max(...importedRic.parsed.spec.segments.map((seg) => seg.outerDiameter))
                      : Number(outerDmm) * MM;
                    const lenM = isRicActive && importedRic
                      ? importedRic.parsed.spec.segments.reduce((acc, seg) => acc + seg.length * (seg.count ?? 1), 0) + 0.04
                      : Number(lengthMm) * MM * Number(grainCountStr) + 0.04;
                    const dryG = casingDryMassGStr.trim().length > 0 ? Number(casingDryMassGStr) : undefined;
                    const spec = buildSradMotorSpec(grain.sim, {
                      designation: isRicActive && importedRic
                        ? importedRic.fileName.replace(/\.ric$/i, '')
                        : `SRAD-${grainMode.toUpperCase()}-${outerDmm}mm`,
                      outerDiameterM: odM,
                      totalLengthM: lenM,
                      dryCasingMassKg: dryG !== undefined ? dryG / 1000 : undefined,
                    });
                    const eng = exportSradRaspEng(spec, sradMotorNote(spec, dryG !== undefined));
                    const blob = new Blob([eng], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${spec.designation}.eng`;
                    a.click();
                    URL.revokeObjectURL(url);
                    setSradBridgeStatus(`Exported ${spec.designation}.eng (RASP format). ${sradMotorNote(spec, dryG !== undefined)}`);
                  } catch (err) {
                    setSradBridgeStatus(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Export RASP .eng
              </Button>
            </div>
          </div>

          {sradBridgeStatus && (
            <div role="status" data-srad-bridge-status="true" className="text-[11px]" style={{ color: C.accent }}>
              {sradBridgeStatus}
            </div>
          )}

          <div className="text-[10.5px]" style={{ color: C.dim }}>
            Quasi-steady Saint-Robert coupling (Pc = (a·ρ·Kn·ηc*·c*)^(1/(1−n))), 1D isentropic nozzle expansion. Does not model erosive burning, ignition pressurization, or throat erosion; static-test all SRAD hardware.
          </div>
        </>
      ) : (
        <div role="alert" className="rounded p-2 text-[12px]" style={{ background: 'rgba(248,113,133,.08)', border: '1px solid rgba(248,113,133,.35)', color: C.bad }}>
          Grain ballistics unavailable: {grain.message}
        </div>
      )}
    </div>
  );
}
