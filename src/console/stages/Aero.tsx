import { useMemo, useState } from 'react';
import { Box, Download } from 'lucide-react';
import { useWS } from '../store';
import { useProjectStore } from '../../state/project';
import { useStability, useCommittedStability, useFreshness, usePreviewDesign, useLiftoffStability, useUnits } from '../hooks';
import { FLUTTER_GATE, MARGIN_MAX, MARGIN_MIN, aeroConfidence, allFlutterHistories } from '../data/adapter';
import { Viewport } from '../viewport/Viewport';
import { C } from '../kit/theme';
import { ResultValue, DeltaChip } from '../kit/Value';
import { Segmented } from '../kit/Fields';
import { InfoPopover } from '../kit/InfoPopover';
import { ProvenancePill } from '../kit/ProvenancePill';
import { MachChart } from '../kit/MachChart';
import { saveProjectTo } from '../../io/files';
import { aeroSweepCsvFilename, flightCnaSamples, formatAeroSweepCsv } from './aeroSweep';
import { useAeroSweep } from './useAeroSweep';
import { DataTable, type TableSection } from '../kit/Table';
import { ShareBar } from '../kit/Charts';
import { GateRow, EmptyState } from '../kit/Status';
import { OverflowFold } from '../kit/Caveat';
import { StabilityStrip } from './Airframe';
import { WithDock, StageHeader, Card, Kpi, KpiStrip } from './common';
import { AeroControls } from './AeroControls';
import { AirbrakesPanel } from './AirbrakesPanel';
import { ThermalPanel } from './ThermalPanel';
import { StructuralPanel } from './StructuralPanel';
import { MomentArmHistoryPanel } from '../evidence/MomentArmHistoryPanel';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import { CandidateRefusalNotice } from './CandidateRefusalNotice';
import { classifyBreakdownRows, NON_LIFTING_DIVIDER, NON_LIFTING_FOOTNOTE, unknownRowSentence } from './aeroBreakdownText';
import type { StabilityRow } from '../data/contract';

export { FlutterInspector, useLiveFlutter } from './FlutterInspector';

const AERO_3D_KEY = 'ws.aero.show3d';

function readShow3d(): boolean {
  try { return localStorage.getItem(AERO_3D_KEY) === '1'; } catch { return false; }
}

/** Aero dock: the charts own the room; the dock asks for about a third. */
function aeroDockDefault(available: number): number {
  return Math.round(Math.max(190, Math.min(300, available * 0.28)));
}

/**
 * Aero: a chart-first coefficient workbench. Four Mach charts (CD power
 * on/off, CP, static margin, CNα) share one hover Mach; the KPI strip carries
 * the numbers a design review asks for first. The 3D view is one click away
 * but collapsed by default: geometry is edited in Design.
 */
export function AeroStage({ embedded = false }: { embedded?: boolean } = {}) {
  const s = useWS();
  const preview = usePreviewDesign();
  const vehicle = preview.vehicle;
  const stab = useStability();
  const liftoff = useLiftoffStability();
  const units = useUnits();
  const fresh = useFreshness('flight');
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = candidateSelected ? undefined : s.committed?.run;
  const commitStructural = useProjectStore((st) => st.commitStructural);
  const isClassic = vehicle.transonicBoattailModel === 'classic_oracle';
  const { sweep, stale, error } = useAeroSweep(vehicle, preview.aeroModel, candidateSelected);
  const [show3d, setShow3dState] = useState(readShow3d);
  const setShow3d = (on: boolean) => { setShow3dState(on); try { localStorage.setItem(AERO_3D_KEY, on ? '1' : '0'); } catch { /* preference only */ } };
  const [hoverMach, setHoverMach] = useState<number | null>(null);
  const [csvStatus, setCsvStatus] = useState<string | null>(null);
  const setModel = (classic: boolean) => commitStructural(
    classic ? 'Use Classic Rogers/RASAero transonic & boattail parity' : 'Use Astraea 1.1 RANS-calibrated transonic & boattail model',
    (project) => ({ ...project, vehicle: { ...project.vehicle, transonicBoattailModel: classic ? 'classic_oracle' : undefined } }),
  );
  const pts = sweep?.points ?? [];
  const cpSupported = stab !== null && Number.isFinite(stab.cp.value);
  const lenFactor = units === 'imperial' ? 39.3701 : 1000;
  const lenUnit = units === 'imperial' ? 'in' : 'mm';
  const refD = stab?.refDiameter ?? 0;
  const loadedCg = liftoff?.loadedCg.value;
  const maxMach = run?.summary.maxMach.value;
  const cnaSamples = useMemo(() => flightCnaSamples(run?.momentArmHistory), [run]);
  const [fullRange, setFullRange] = useState(false);
  const cnaSubsonic = stab ? stab.rows.reduce((sum, r) => sum + (r.cnAlpha.confidence !== 'unknown' && Number.isFinite(r.cnAlpha.value) ? r.cnAlpha.value : 0), 0) : NaN;
  const cdAt = (m: number) => { const p = pts.find((x) => Math.abs(x.mach - m) < 1e-6) ?? pts.reduce<typeof pts[number] | undefined>((b, x) => (b === undefined || Math.abs(x.mach - m) < Math.abs(b.mach - m) ? x : b), undefined); return p?.off; };
  const exportCsv = async () => {
    if (!sweep) return;
    const csv = formatAeroSweepCsv(sweep.points, { cpSupported });
    const res = await saveProjectTo(aeroSweepCsvFilename(vehicle.name), csv, 'text/csv');
    if (res.via !== 'cancelled') setCsvStatus(`Exported ${sweep.points.length} Mach rows`);
  };
  const model = (
    <span className="inline-flex items-center gap-1.5">
      <Segmented size="md" ariaLabel="Transonic and boattail model" value={isClassic ? 'classic' : 'rans'} onChange={(v) => setModel(v === 'classic')}
        options={[{ value: 'rans', label: 'RANS-calibrated', title: 'Astraea 1.1: wall-resolved SU2 transonic S-curve (M 0.80–1.05) and juncture-aware Ackeret boattail wave drag (M ≥ 1.05)' }, { value: 'classic', label: 'Classic', title: 'Rogers/RASAero parity: legacy transonic ramp (M 0.90–1.05) and original boattail correlation' }]} />
      <span data-aero-model-pill={isClassic ? 'classic_oracle' : 'rans_matrix_a'} className="sr-only">{isClassic ? 'Classic parity' : 'RANS-calibrated'}</span>
      <InfoPopover title="Transonic & boattail model" side="bottom" align="end">
        <p><strong>RANS-calibrated</strong> (Astraea 1.1, default) uses a Matrix A wall-resolved SU2 C¹ transonic S-curve over M 0.80–1.05 and a juncture-aware Ackeret boattail wave-drag law at M ≥ 1.05.</p>
        <p><strong>Classic</strong> keeps the Rogers/RASAero ramp over M 0.90–1.05 and the original boattail correlation. It carries a known 13–15 % high-apogee bias on transonic designs with large fins near a boattail.</p>
        <p>Steep boattails also differ subsonically (separation drag). Switching is one undo step.</p>
      </InfoPopover>
    </span>
  );
  const mDigits = (v: number | undefined, d = 3) => (v !== undefined && Number.isFinite(v) ? v.toFixed(d) : '—');
  const provenance = <ProvenancePill tier={sweep?.fallbackToLegacy || vehicle.flightDragSource === 'legacy' ? 'engineering-model' : 'benchmarked'} />;
  const csvButton = (
          <button type="button" className="ws-ghost inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] whitespace-nowrap disabled:opacity-40" disabled={!sweep || stale} onClick={() => void exportCsv()} title={csvStatus ?? 'Export the full Mach sweep as a RASAero-style CSV'}>
            <Download size={12} aria-hidden="true" />CSV
          </button>
  );
  const about = <>
          <p>Every curve is recomputed from the part tree as you edit; nothing here needs a flight run except CNα along the ascent and the flown-Mach band.</p>
          <p>Sweep and drag tables extend to Mach 6.0. Blind flight validation reaches <strong>M {BLIND_VALIDATED_MACH_MAX.toFixed(2)}</strong> (dev empirical scope <strong>M {DEV_EMPIRICAL_MACH_MAX.toFixed(2)}</strong>); the hatched region beyond M {DEV_EMPIRICAL_MACH_MAX.toFixed(2)} is extrapolated.</p>
          {s.design.aeroModel !== undefined && <p>Built-up aero model {s.design.aeroModel.modelId} {s.design.aeroModel.modelVersion} (hybrid: legacy drag override M 0.80–1.20).</p>}
  </>;
  const summary = <>
      {candidateSelected && <div className="px-3 py-2"><CandidateRefusalNotice title="Legacy aero preview not evaluated" message={CANDIDATE_REFUSAL.legacyAero} /></div>}
      <KpiStrip aria-label="Aero summary">
        <Kpi label="CD₀ subsonic" sub="power-off, M 0.3" info="Total drag coefficient, power-off, at Mach 0.3 on a sea-level standard day. Referenced to the body cross-section.">{mDigits(cdAt(0.3))}</Kpi>
        <Kpi label="Peak CD" sub={sweep ? (sweep.machAtMaxCd >= 0.75 && sweep.machAtMaxCd <= 1.35 ? `at M ${sweep.machAtMaxCd.toFixed(2)} · transonic` : `at M ${sweep.machAtMaxCd.toFixed(2)}`) : 'transonic'}>{mDigits(sweep?.maxTransonicCd)}</Kpi>
        <Kpi label="CD at M 2" sub="power-off, supersonic">{mDigits(sweep?.supersonicCdMach2)}</Kpi>
        <Kpi label="CP from nose" sub="subsonic, Barrowman">{stab && cpSupported ? <ResultValue r={stab.cp} kind="len" label="CP from nose" /> : '—'}</Kpi>
        <Kpi label="Stability at liftoff" sub={liftoff?.motorDesignation ? `${liftoff.motorDesignation} loaded · target ${MARGIN_MIN}–${MARGIN_MAX} cal` : `target ${MARGIN_MIN}–${MARGIN_MAX} cal`}
          tone={liftoff && Number.isFinite(liftoff.margin.value) ? (liftoff.margin.value < MARGIN_MIN ? C.bad : liftoff.margin.value > MARGIN_MAX ? C.warn : C.ok) : undefined}>
          {liftoff ? <ResultValue r={liftoff.margin} label="Stability margin at liftoff" /> : '—'}
        </Kpi>
        <Kpi label="Peak flight Mach" sub={run ? (fresh.state === 'stale' ? 'last run · out of date' : 'committed run') : 'needs a run'}>{maxMach !== undefined && Number.isFinite(maxMach) ? maxMach.toFixed(2) : '—'}</Kpi>
      </KpiStrip>
  </>;
  const charts = <>
            {error && <p role="alert" className="mb-3 text-[12px]" style={{ color: C.bad }}>Aero preview unavailable: {error}</p>}
            {sweep?.fallbackToLegacy && (
              <p
                role="status"
                data-aero-legacy-fallback="true"
                className="mb-3 rounded px-2.5 py-1.5 text-[11.5px]"
                style={{ color: C.warn, background: `color-mix(in srgb, ${C.warn} 9%, ${C.panel})`, border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)` }}
              >
                Built-up drag refused this shape; showing legacy drag sweep.
              </p>
            )}
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2" data-aero-charts>
              <Card title="CD(M) · power off / on" info={<p>Total drag coefficient across Mach. Power-on removes base drag while the motor burns. Hover any chart to read every chart at the same Mach.</p>}>
                <MachChart height={142} ariaLabel="Drag coefficient CD versus Mach, power-off and power-on" hoverMach={hoverMach} onHoverMach={setHoverMach} stale={stale} flownMach={maxMach} yFloor={0} yDigits={3}
                  empty={sweep ? undefined : 'Computing the Mach sweep…'}
                  series={[
                    { id: 'off', label: 'Power-off', color: C.s1, points: pts.map((p) => ({ x: p.mach, y: p.off })) },
                    { id: 'on', label: 'Power-on', color: C.s2, dash: true, points: pts.filter((p) => Number.isFinite(p.on)).map((p) => ({ x: p.mach, y: p.on })) },
                  ]} />
              </Card>
              <Card title={`CP(M) · ${lenUnit} from nose`} info={<p>Centre of pressure from the nose tip across Mach (power-off). CP moves aft through the transonic rise and forward again supersonically as the nose carries more lift.</p>}>
                <MachChart height={142} ariaLabel={`Centre of pressure CP in ${lenUnit} from nose versus Mach`} hoverMach={hoverMach} onHoverMach={setHoverMach} stale={stale} flownMach={maxMach} yDigits={units === 'imperial' ? 1 : 0} yUnit={lenUnit}
                  empty={!cpSupported ? 'CP unavailable for this geometry' : 'Computing the Mach sweep…'}
                  series={cpSupported ? [
                    { id: 'cp', label: 'CP', color: C.cp, points: pts.map((p) => ({ x: p.mach, y: p.cp * lenFactor })) },
                    ...(loadedCg !== undefined && Number.isFinite(loadedCg) ? [{ id: 'cg', label: 'CG at liftoff', color: C.cg, dash: true, points: [{ x: 0, y: loadedCg * lenFactor }, { x: 6, y: loadedCg * lenFactor }] }] : []),
                  ] : []} />
                <p data-cp-sweep-caption className="mt-1 text-[10.5px]" style={{ color: C.dim }}>
                  Slender-body Barrowman CP sweep; 6-DOF supersonic flight CP can differ.
                </p>
              </Card>
              <Card title="Static margin(M) · cal" info={<p><strong>Airframe</strong> is the engine's static margin without the motor. <strong>With motor at liftoff</strong> uses the loaded CG, so it is the margin the rocket leaves the rail with if it were at that Mach. Powered-flight margin over time is in Flight → <strong>Stability Margin(t)</strong>.</p>}>
                <MachChart height={142} ariaLabel="Static margin in calibers versus Mach" hoverMach={hoverMach} onHoverMach={setHoverMach} stale={stale} flownMach={maxMach} yDigits={2} yUnit="cal"
                  empty={!cpSupported ? 'Static margin unavailable for this geometry' : 'Computing the Mach sweep…'}
                  refLines={[{ y: MARGIN_MIN, label: `${MARGIN_MIN} cal min`, color: C.warn }]}
                  series={cpSupported ? [
                    ...(loadedCg !== undefined && Number.isFinite(loadedCg) && refD > 0 ? [{ id: 'loaded', label: 'With motor at liftoff', color: C.ok, points: pts.map((p) => ({ x: p.mach, y: (p.cp - loadedCg) / refD })) }] : []),
                    { id: 'airframe', label: 'Airframe', color: C.s3, dash: true, points: pts.filter((p) => p.margin !== undefined && Number.isFinite(p.margin)).map((p) => ({ x: p.mach, y: p.margin! })) },
                  ] : []} />
              </Card>
              <Card title={<span className="normal-case">Normal-force slope · CNα (per radian)</span>}
                infoTitle="Reading the chart"
                info={<p>Across the bottom is speed in Mach. Height shows normal-force slope per radian. Dots are samples from the simulated ascent. The dashed Barrowman reference ends at Mach 0.8. Blank space means no samples, not zero.</p>}
                right={<button type="button" className="ws-ghost shrink-0 rounded px-2 py-1 text-xs" onClick={() => setFullRange(!fullRange)}>
                  {fullRange ? 'Fit data' : 'Full range'}
                </button>}>
                <MachChart height={142} ariaLabel="Normal force slope CN alpha per radian versus Mach" hoverMach={hoverMach} onHoverMach={setHoverMach} flownMach={maxMach} yDigits={2} yUnit="/rad"
                  xMax={fullRange ? cnaSamples.reduce((max, p) => Math.max(max, p.mach), 6) : undefined}
                  stale={fresh.state === 'stale' && cnaSamples.length > 0}
                  empty="No samples available. Run a simulation to see ascent data."
                  series={[
                    { id: 'flight', label: 'Simulated ascent', color: C.s1, dots: true, points: cnaSamples.map((p) => ({ x: p.mach, y: p.cna })) },
                    ...(Number.isFinite(cnaSubsonic) && cnaSubsonic > 0 ? [{ id: 'sub', label: 'Barrowman · Mach 0–0.8', color: C.dim, dash: true, points: [{ x: 0, y: cnaSubsonic }, { x: 0.8, y: cnaSubsonic }] }] : []),
                  ]} />
                {cnaSamples.length === 0 && cnaSubsonic > 0 && <p className="mt-1 text-xs" style={{ color: C.muted }}>Reference only · No ascent samples available.</p>}
              </Card>
            </div>
            <p className="mt-2.5 text-[11px]" style={{ color: C.dim }}>
              Hatched: beyond the M {DEV_EMPIRICAL_MACH_MAX.toFixed(2)} dev empirical scope (blind flight validation ≤ M {BLIND_VALIDATED_MACH_MAX.toFixed(2)}; extrapolated above). {maxMach !== undefined && Number.isFinite(maxMach) ? 'Tinted: Mach range flown in the committed run. ' : ''}Pad coefficients on a sea-level standard day.
            </p>
  </>;
  if (embedded) return (
    <div data-aero-workbench="embedded">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="mr-auto text-[12px]" style={{ color: C.muted }}>{stale ? 'Updating coefficients for the current geometry…' : 'Live coefficients across Mach 0–6 from the current design.'}</span>
        {provenance}{model}{csvButton}<InfoPopover title="About these curves">{about}</InfoPopover>
      </div>
      {summary}
      <div className="p-3">{charts}</div>
    </div>
  );
  return (
    <div className="thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto" data-aero-workbench>
      <StageHeader
        stage="aero"
        title="Aero"
        sub={stale ? 'Updating coefficients for the current geometry…' : 'Live coefficients across Mach 0–6 from the current design.'}
        info={about}
        right={<>
          {provenance}
          {model}
          <button type="button" className="ws-ghost inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] whitespace-nowrap" aria-pressed={show3d} onClick={() => setShow3d(!show3d)} data-aero-3d-toggle>
            <Box size={12} aria-hidden="true" />{show3d ? 'Hide 3D view' : 'Show 3D view'}
          </button>
          {csvButton}
        </>}
      />
      {summary}
      <WithDock storageKey="aero" secondaryLabel="aero tools" initial={aeroDockDefault}
        main={
          <div className="thin-scroll absolute inset-0 overflow-auto p-3" style={{ background: C.bg }}>
            {show3d && (
              <div className="ws-card relative mb-3 h-[300px] overflow-hidden" data-aero-3d>
                <Viewport vehicle={vehicle} aeroModel={preview.aeroModel} motor={s.motor() ?? undefined} markers look={{ selected: s.selectedId, hovered: s.hoverId }} onPick={(id) => s.set({ selectedId: id || s.selectedId })} onHover={(id) => s.set({ hoverId: id })} readout={<StabilityStrip />} />
              </div>
            )}
            {charts}
          </div>
        }
        tabs={[
          { id: 'breakdown', label: 'Stability breakdown', body: <Breakdown /> },
          { id: 'flutter', label: 'Fin flutter', body: <FlutterPanel /> },
          { id: 'thermal', label: 'Thermal', body: <ThermalPanel /> },
          { id: 'structures', label: 'Max-Q structures', body: <StructuralPanel /> },
          { id: 'inputs', label: 'Aerodynamic inputs', body: <AeroControls /> },
          { id: 'history', secondary: true, label: 'Flight model history', body: <MomentArmHistoryPanel history={run?.momentArmHistory} engineIdentity={run?.engineIdentity} inputKey={run?.inputKey} stale={!!run && fresh.state !== 'current'} /> },
          { id: 'airbrakes', secondary: !vehicle.airbrakes, label: 'Air brakes', body: <AirbrakesPanel /> }
        ]} />
    </div>
  );
}

type BreakdownEntry = { row: StabilityRow; secondary: boolean; downwash?: boolean };
const DASH = <span style={{ color: C.dim }}>—</span>;
const FIN_TYPES = new Set(['trapezoidfinset', 'ellipticalfinset', 'freeformfinset']);

export function Breakdown() {
  const s = useWS();
  const stab = useStability();
  const cStab = useCommittedStability();
  if (!stab) return <EmptyState title="Stability unavailable" body="No native stability result is available for these inputs. Check the backend status and aerodynamic inputs." />;
  const groups = classifyBreakdownRows(stab.rows, (id) => s.design.vehicle.components.find((component) => component.id === id)?.type);
  const finStations = groups.lifting
    .filter((row) => FIN_TYPES.has(row.type))
    .map((row) => ({
      id: row.partId,
      x: stab.parts.find((p) => p.id === row.partId)?.axialStart ?? row.cp?.value ?? 0,
    }))
    .sort((a, b) => a.x - b.x);
  const hasCanardDownwash = finStations.length >= 2 && finStations[finStations.length - 1].x - finStations[0].x > 1e-4;
  const aftFinIds = hasCanardDownwash
    ? new Set(finStations.filter((f) => f.x > finStations[0].x + 1e-4).map((f) => f.id))
    : new Set<string>();
  const lifting: BreakdownEntry[] = groups.lifting.map((row) => ({ row, secondary: false, downwash: aftFinIds.has(row.partId) }));
  const secondary: BreakdownEntry[] = groups.secondary.map((row) => ({ row, secondary: true }));
  const sections: TableSection<BreakdownEntry>[] = [
    { key: 'lifting', rows: lifting },
    ...(secondary.length > 0 ? [{ key: 'secondary', label: NON_LIFTING_DIVIDER, rows: secondary, quiet: true }] : []),
  ];
  return (
    <div>
      <div className="px-3 pt-2 pb-2" data-aero-plain-words style={{ borderBottom: `1px solid ${C.line}` }}>
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px] tracking-wide uppercase" style={{ color: C.dim }}>
          <span>Airframe only · motor excluded</span>
          <ProvenancePill tier="engineering-model" />
        </div>
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-x-6 gap-y-1.5 text-[12.5px] leading-relaxed">
          {stab.notes.map((note) => note.startsWith('Overstable') ? note.replace(/^Overstable: margin ([\d.]+) calibers.*$/, 'With no motor the margin is $1 calibers. A motor moves the balance point back, so judge the liftoff value above, not this one.') : note).map((n) => <li key={n} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full" style={{ background: n.startsWith('Understable') ? C.warn : C.dim }} />{n}</li>)}
        </ul>
        <p className="mt-1.5 text-[11.5px]" style={{ color: C.dim }}>For stability at liftoff with the motor loaded, see Design or Verify.</p>
      </div>
      <div>
        <OverflowFold
          className="px-3 py-2 text-[12px]"
          style={{ color: C.muted }}
          text="Subsonic component geometry and mass rollup; excludes the selected motor and depletion history. Pad all-up, burnout and powered-flight minimum margins are unavailable here."
        />
        {stab.marginPercentLength && <div className="px-3 pb-2 text-[12px]">Geometry margin as % of length: <ResultValue r={stab.marginPercentLength} label="Geometry margin as percent of length" /> <span style={{ color: C.dim }}>Reference conversion only; no competition assessment.</span></div>}
        {hasCanardDownwash && (
          <div className="mx-3 mb-2 rounded px-2.5 py-1 text-[11.5px]" data-canard-downwash-note="true" style={{ background: `color-mix(in srgb, ${C.accent} 8%, ${C.panel})`, border: `1px solid color-mix(in srgb, ${C.accent} 28%, transparent)`, color: C.muted }}>
            NACA Report 1307 canard downwash applied to aft fins
          </div>
        )}
        <DataTable sections={sections} rowKey={(e) => e.row.partId} activeKey={s.selectedId} onRowHover={(k) => s.set({ hoverId: k })} onRowClick={(k) => s.set({ selectedId: k })}
          columns={[
            {
              key: 'name', label: 'Part', width: 'minmax(170px,1.3fr)',
              render: (e) => (
                <span data-breakdown-name={e.secondary ? 'secondary' : 'lifting'} className="flex min-w-0 items-center gap-1.5 leading-tight" title={e.row.name}>
                  <span className="min-w-0 truncate">{e.row.name}</span>
                  {e.downwash && (
                    <span
                      data-canard-downwash-badge="true"
                      className="shrink-0 rounded px-1 py-0.5 text-[9.5px] font-medium"
                      style={{ background: `color-mix(in srgb, ${C.accent} 12%, ${C.panel})`, border: `1px solid color-mix(in srgb, ${C.accent} 30%, transparent)`, color: C.accent }}
                      title="NACA Report 1307 forward-fin downwash reduces effective angle of attack on this aft fin set"
                    >
                      downwash
                    </span>
                  )}
                </span>
              ),
            },
            { key: 'share', label: 'Share of CNα', width: '1.6fr', render: (e) => e.secondary ? DASH : <span className="flex items-center gap-2"><ShareBar pct={e.row.contributionPct} color={e.row.contributionPct < 0 ? C.s2 : C.s1} /><span className="w-12 text-right font-geist-mono text-[11.5px]">{e.row.contributionPct.toFixed(1)}%</span></span> },
            { key: 'cna', label: 'CNα', align: 'right', width: '90px', render: (e) => e.row.cnAlpha.confidence === 'unknown' ? DASH : <ResultValue r={e.row.cnAlpha} label={`${e.row.name} CNα`} /> },
            { key: 'cp', label: 'CP from nose', align: 'right', width: '120px', render: (e) => e.secondary ? DASH : e.row.cp ? <ResultValue r={e.row.cp} kind="len" label={`${e.row.name} CP`} /> : 'N/A' },
            { key: 'd', label: 'Δ run', align: 'right', width: '80px', render: (e) => { if (e.secondary) return DASH; const was = cStab?.rows.find((x) => x.partId === e.row.partId); return was ? <DeltaChip now={e.row.contributionPct} was={was.contributionPct} kind="raw" digits={1} /> : null; } }
          ]} />
        {secondary.length > 0 && <p data-non-lifting-footnote className="px-3 py-2 text-[11.5px]" style={{ color: C.dim }}>{NON_LIFTING_FOOTNOTE}</p>}
        {groups.warnings.map((row) => <p key={row.partId} data-unknown-row className="px-3 py-1 text-[12px]" style={{ color: C.muted }}>{unknownRowSentence(row)}</p>)}
      </div>
    </div>
  );
}

export function FlutterPanel() {
  const s = useWS();
  const candidateSelected = useProjectStore((state) => isCandidateFlightModel(resolveFlightModel(state.project.flightModel)));
  const committed = candidateSelected ? undefined : s.committed;
  const run = committed?.run;
  const fresh = useFreshness('flight');
  const fl = run?.flutter;
  const [selectedFinId, setSelectedFinId] = useState<string | null>(null);
  const freeform = useWS((st) => st.design.vehicle.components.some((c) => c.type === 'freeformfinset'));
  const histories = useMemo(() => {
    if (!run || !fl) return [];
    const vehicle = committed?.design.vehicle;
    if (!vehicle) return [fl];
    const pts = run.telemetry.length > 0
      ? run.telemetry.map((p) => ({ t: p.time, speed: p.speed, altitude: p.altitude }))
      : run.series.t.map((t, i) => ({ t, speed: run.series.channels.airspeed.value[i] ?? 0, altitude: run.series.channels.altitude.value[i] ?? 0 }));
    const aero = aeroConfidence(run.dragCalibration, committed?.design.aeroModel);
    const list = allFlutterHistories(vehicle, pts, aero, committed?.design.shearPa, vehicle.launchSite?.altitudeM ?? 0);
    return list.length > 0 ? list : [fl];
  }, [run, fl, committed]);
  if (!fl && freeform) return <EmptyState title="Flutter unavailable for freeform fins" body="NACA TN-4197 flutter speed is defined for a trapezoidal planform. A freeform outline has no honest equivalent trapezoid here, so no flutter margin is reported; check fin flutter another way before flying it." />;
  if (!fl) return <EmptyState title="No fin set, or no run yet" body="Flutter margin over the flight needs a fin set and a committed 6-DOF run." />;
  const active = histories.find((h) => h.finSetId === selectedFinId)
    ?? histories.find((h) => h.finSetId === fl.finSetId)
    ?? fl;
  const gate = run!.gates.find((g) => g.id === 'flutter');
  return (
    <div className="grid min-h-full grid-cols-[minmax(0,1.8fr)_minmax(260px,1fr)]">
      <div className="py-2 pr-2" style={{ borderRight: `1px solid ${C.line}` }}>
        {histories.length > 1 && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5 px-3" role="group" aria-label="Fin set flutter selector" data-flutter-fin-switcher="true">
            {histories.map((h) => {
              const isSelected = h.finSetId === active.finSetId;
              const isWorst = h.finSetId === fl.finSetId;
              const m = h.worst.margin.value;
              return (
                <button
                  key={h.finSetId}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedFinId(h.finSetId)}
                  className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] hover:bg-white/5"
                  style={{
                    border: `1px solid ${isSelected ? C.accent : C.line}`,
                    background: isSelected ? `color-mix(in srgb, ${C.accent} 12%, ${C.panel})` : C.sunken,
                    color: isSelected ? C.fg : C.muted,
                  }}
                >
                  <span>{h.finSetName}</span>
                  <span className="font-geist-mono tnum" style={{ color: Number.isFinite(m) && m < FLUTTER_GATE ? C.bad : C.dim }}>
                    {Number.isFinite(m) ? `${m.toFixed(2)}×` : '—'}
                  </span>
                  {isWorst && (
                    <span className="rounded px-1 text-[9.5px] uppercase" style={{ background: `color-mix(in srgb, ${C.changed} 15%, transparent)`, color: C.changed }}>
                      worst
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex items-center justify-between gap-2 px-3 pb-1 text-[11.5px]" style={{ color: C.muted }}>
          <span>Flutter margin at native display samples, {active.finSetName}</span>
          <ProvenancePill tier="engineering-model" />
        </div>
        <DataTable rows={active.points} rowKey={(p) => String(p.t)} dense
          columns={[
            { key: 't', label: 'Event time', width: '90px', render: (p) => <span className="font-geist-mono">{p.t.toFixed(2)} s</span> },
            { key: 'v', label: 'Airspeed', align: 'right', width: '1fr', render: (p) => <span className="font-geist-mono">{p.airspeed.toFixed(0)} m/s</span> },
            { key: 'vf', label: 'Flutter speed', align: 'right', width: '1fr', render: (p) => <span className="font-geist-mono">{p.flutterSpeed.toFixed(0)} m/s</span> },
            { key: 'm', label: 'Margin', align: 'right', width: '90px', render: (p) => <span className="font-geist-mono" style={{ color: p.margin >= FLUTTER_GATE ? C.ok : C.bad }}>{p.margin.toFixed(2)}×</span> }
          ]} />
        <div className="px-3 pt-2 text-[11.5px]" style={{ color: C.dim }}>{active.provenance}</div>
      </div>
      <div className="space-y-3 p-3 text-[12.5px]">
        {gate && <div className="rounded-md" style={{ border: `1px solid ${C.line}` }}><GateRow g={gate} compact stale={fresh.state === 'stale'} /></div>}
        {histories.length > 1 && active.finSetId !== fl.finSetId && (
          <div className="text-[11px]" style={{ color: C.dim }}>
            Overall gate is governed by <span style={{ color: C.fg }}>{fl.finSetName}</span> ({Number.isFinite(fl.worst.margin.value) ? `${fl.worst.margin.value.toFixed(2)}×` : 'unknown'}).
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div><div className="text-[10.5px]" style={{ color: C.dim }}>Worst margin ({active.finSetName})</div><ResultValue r={active.worst.margin} size="lg" label="Worst flutter margin" /><div className="text-[11px]" style={{ color: C.dim }}>at t = {active.worst.t.toFixed(1)} s</div></div>
          <div><div className="text-[10.5px]" style={{ color: C.dim }}>Shear modulus G</div><ResultValue r={active.shearModulus} kind="modulus" size="lg" label="Fin shear modulus" /></div>
        </div>
        <p className="leading-relaxed" style={{ color: C.muted }}>NACA TN-4197 flutter speed scales with √G, so G drives this result. A tested G for your layup firms it up; set it in the fin inspector.</p>
        <p className="text-[11.5px] leading-relaxed" style={{ color: C.dim }}>{active.disclaimer}</p>
        <p className="text-[11px]" style={{ color: C.dim }}>{active.provenance}</p>
      </div>
    </div>
  );
}
