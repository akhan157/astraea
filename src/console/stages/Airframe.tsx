import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Columns2, Flame, History, Scale, ScanEye, Umbrella } from 'lucide-react';
import { useOnboardingStore } from '../shell/onboardingState';
import { useSizingPreview } from '../shell/sizingGesture';
import { useWS } from '../store';
import { useCommittedStability, useCommittedLiftoffStability, designMotor, usePreviewDesign, useStabilityOf, useChanges, usePreviewVehicle, useUnits } from '../hooks';
import { liftoffStability, stabilityAdvice } from '../data/liftoffStability';
import { MARGIN_MAX, MARGIN_MIN } from '../data/adapter';
import { Viewport } from '../viewport/Viewport';
import { Drawing2D } from '../viewport/Drawing2D';
import { aeroModelKey } from '../../application/aeroModel';
import { C } from '../kit/theme';
import { Segmented } from '../kit/Fields';
import { ResultValue, DeltaChip, ValueUnit } from '../kit/Value';
import { show, toSI } from '../kit/units';
import type { MeasuredMassGroup } from '../../core/types';
import { DataTable } from '../kit/Table';
import { ShareBar } from '../kit/Charts';
import { WithDock, StageHeader, requestDockTab } from './common';
import { InfoPopover } from '../kit/InfoPopover';
import { MotorStage } from './Motor';
import { RecoveryStage } from './Recovery';
import { useProjectStore } from '../../state/project';
import { useRevisionStore } from '../../state/revisionStore';
import { parseSnapshotEnvelope } from '../../application/revisions';
import { ComparePanel } from '../shell/ComparePanel';
import { RevisionPanel } from '../revisions/RevisionPanel';
import { LivePreview } from './LivePreview';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { Note } from '../evidence/studioKit';

// Presentation only. Verification, exports and edits still require exact-key results.
// Keep a solved pair together so a new vehicle is never combined with old mass data.
function useSizingReadout() {
  const design = usePreviewDesign();
  const epoch = useProjectStore(s => s.projectEpoch);
  const sample = useSizingPreview(s => s.sample);
  const { aeroModel } = design;
  const vehicle = sample ?? design.vehicle;
  const motor = designMotor(design);
  const { breakdown, geometry, loading, geometryError } = useStabilityOf(vehicle, aeroModel);
  const waiting = loading || (breakdown?.parts.length === 0 && !geometry && !geometryError);
  const scope = useMemo(() => JSON.stringify([
    epoch, vehicle.id, design.motorId, aeroModel && aeroModelKey(aeroModel),
    vehicle.components.map(c => [c.id, c.type]),
  ]), [epoch, vehicle, design.motorId, aeroModel]);
  const current = useMemo(() => !breakdown || waiting ? null : {
    scope, motor, stab: breakdown, liftoff: liftoffStability(breakdown, vehicle, motor, geometry),
  }, [scope, motor, breakdown, vehicle, geometry, waiting]);
  const previous = useRef<typeof current>(null);
  const compatible = previous.current?.scope === scope && previous.current.motor === motor;
  const display = current ?? (waiting && compatible ? previous.current : null);
  useLayoutEffect(() => { previous.current = display; }, [display]);
  // A fast response between pointer moves must not flash the verdict on and
  // off. Publish numbers immediately and settle the badge after a quiet frame burst.
  const sizing = useSizingPreview(s => s.edit !== null);
  const pending = (waiting || sizing) && display !== null;
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (pending) { setSettling(true); return; }
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), 150);
    return () => clearTimeout(timer);
  }, [pending, settling]);
  return { display, pending, updating: pending || (settling && compatible) };
}

type SizingReadout = ReturnType<typeof useSizingReadout>;

export function StabilityStrip() {
  const readout = useSizingReadout();
  return <StabilityCard readout={readout} />;
}

function StabilityCard({ readout }: { readout: SizingReadout }) {
  const { display, updating } = readout;
  const cLiftoff = useCommittedLiftoffStability();
  const hasFins = usePreviewVehicle().components.some(
    (c) => c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset' || c.type === 'freeformfinset',
  );
  if (!display) return null;
  const { stab, liftoff } = display;
  const m = liftoff.margin.value;
  const known = Number.isFinite(m);
  const nearBound = known && hasFins && ((m >= MARGIN_MIN && m < MARGIN_MIN + 0.3) || (m > MARGIN_MAX - 0.3 && m <= MARGIN_MAX));
  const was = cLiftoff?.margin.value;
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / 5) * 100))}%`;
  const advice = stabilityAdvice(m);
  const verdict = !known ? 'Not checked' : m < MARGIN_MIN ? 'Too little stability' : m > MARGIN_MAX ? 'More stability than needed' : 'Stable';
  const verdictColor = updating ? C.muted : !known ? C.unknown : m < MARGIN_MIN ? C.bad : m > MARGIN_MAX ? C.changed : C.ok;
  return (
    <div role="region" aria-label="Live stability and flight preview" data-stability-strip aria-busy={updating} className="ws-pop rounded-xl p-3 text-[11px]" style={{ background: `color-mix(in srgb, ${C.panel} 94%, transparent)`, border: `1px solid ${C.line}`, backdropFilter: 'blur(8px)' }}>
      <div className="flex items-center justify-between gap-2 pr-5">
        <span className="ws-eyebrow inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">Stability at liftoff
          <InfoPopover title="Stability at liftoff" side="left">
            <p>Static margin at ignition with the {liftoff.motorDesignation ?? 'selected'} motor loaded, before any propellant burns. Powered-flight margins come from a flight run: see <strong>Stability Margin(t)</strong> in Flight → Timeline.</p>
            <p>Target band {MARGIN_MIN}–{MARGIN_MAX} cal. The airframe-only figure excludes the motor.</p>
          </InfoPopover>
        </span>
        <span className="min-w-0 truncate font-geist-mono text-[10px]" style={{ color: C.dim }} title={updating ? 'Showing the last completed calculation' : undefined}>
          {updating ? 'Last result' : `${liftoff.motorDesignation ?? 'no motor'} loaded · live`}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <ResultValue r={liftoff.margin} size="lg" label="Stability margin at liftoff" />
        {was !== undefined && Number.isFinite(was) && <DeltaChip now={m} was={was} kind="cal" />}
        <span
          className="ml-auto max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-medium"
          data-stability-verdict
          style={{
            color: verdictColor,
            background: `color-mix(in srgb, ${verdictColor} 12%, transparent)`,
            border: `1px solid color-mix(in srgb, ${verdictColor} 32%, transparent)`,
          }}
        >
          {updating ? 'Updating…' : verdict}
        </span>
      </div>
      <div className="relative mt-2 h-[5px] rounded-full" style={{ background: C.line }}>
        <span className="absolute inset-y-0 rounded-full" style={{ left: pct(MARGIN_MIN), width: `${((MARGIN_MAX - MARGIN_MIN) / 5) * 100}%`, background: `color-mix(in srgb, ${C.ok} 38%, transparent)` }} />
        {was !== undefined && Number.isFinite(was) && <span className="absolute -top-[3px] h-[11px] w-[2px] rounded" style={{ left: pct(was), background: C.changed, opacity: 0.7 }} title="Last run" />}
        {known && <span className="absolute -top-[4px] motion-safe:transition-[left] motion-safe:duration-100 h-[13px] w-[3px] rounded" style={{ left: pct(m), background: m < MARGIN_MIN ? C.bad : m > MARGIN_MAX ? C.warn : C.fg }} />}
      </div>
      <div className="mt-1 flex justify-between font-geist-mono text-[9.5px]" style={{ color: C.dim }}><span>0</span><span>{MARGIN_MIN}</span><span>{MARGIN_MAX}</span><span>5 cal</span></div>
      {advice && <div className="mt-1 text-[10.5px]" style={{ color: C.fg }} data-stability-advice>{advice}</div>}
      {nearBound && (
        <div className="mt-1 text-[10.5px]" style={{ color: C.muted }} data-fin-span-hint="true">
          Near the {m < MARGIN_MIN + 0.3 ? `${MARGIN_MIN} cal lower` : `${MARGIN_MAX} cal upper`} bound — small fin-span edits shift CP quickly.
        </div>
      )}
      {!known && <div className="mt-1 text-[10.5px]" style={{ color: C.unknown }} data-margin-unavailable="true">Not checked: {liftoff.margin.reason}</div>}
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <span className="flex items-center gap-1.5 rounded-md px-2 py-1" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C.cg }} />
          <span style={{ color: C.muted }}>CG</span>
          <span className="ml-auto"><ResultValue r={liftoff.loadedCg} kind="len" size="sm" label="CG with motor loaded, from nose" /></span>
        </span>
        <span className="flex items-center gap-1.5 rounded-md px-2 py-1" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C.cp }} />
          <span style={{ color: C.muted }}>CP</span>
          <span className="ml-auto"><ResultValue r={stab.cp} kind="len" size="sm" label="CP from nose" /></span>
        </span>
      </div>
      <div className="mt-1 flex items-center justify-between text-[10.5px]" style={{ color: C.dim }}>
        <span>Empty airframe (no motor)</span>
        <ResultValue r={stab.margin} size="sm" label="Empty-airframe stability margin" />
      </div>
      <LivePreview dryMass={stab.totalMass.value} />
    </div>
  );
}

/** Height the Design dock asks for on first use: about two fifths of the workspace. */
function designDockDefault(available: number): number {
  return Math.round(Math.max(220, Math.min(380, available * 0.4)));
}

type DesignTab = 'mass' | 'motor' | 'recovery' | 'history';

/**
 * Design: one authoring surface for the whole rocket. The canvas is the part
 * tree made visible; the dock holds the three things a designer iterates on
 * beside geometry (mass, motor, recovery). Every edit is live and undoable.
 */
/**
 * The design canvas: the live 3D view, the 2D drawing, the last-run outline and
 * the revision comparison. Shared by every shell that shows the rocket.
 */
export function useDesignCanvas({ stabilityCard = true }: { stabilityCard?: boolean } = {}) {
  const s = useWS();
  const vehicle = usePreviewVehicle();
  const past = useProjectStore((state) => state.past);
  const projectEpoch = useProjectStore((state) => state.projectEpoch);
  const revisionLedger = useRevisionStore((state) => state.ledger);
  const syncRevisions = useRevisionStore((state) => state.syncForCurrentProject);
  useEffect(() => {
    syncRevisions();
  }, [projectEpoch, vehicle.id, syncRevisions]);
  const checkpoint = past.at(-1)?.project.vehicle ?? null;
  const [showOutline, setShowOutline] = useState(true);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareRevisionId, setCompareRevisionId] = useState<string | null>(null);
  const [blend, setBlend] = useState(50);
  const sizingParts = useSizingPreview(s => s.geometryPartIds);
  const changes = useChanges();
  const readout = useSizingReadout();
  const [view, setView] = useState<'3d' | 'split' | '2d'>('3d');
  const [xray, setXray] = useState(false);
  const motor = s.motor();
  const variantNames = useMemo(
    () => new Map(revisionLedger.variants.map((v) => [v.id, v.name])),
    [revisionLedger.variants],
  );
  const compareSnapshotVehicle = useMemo(() => {
    if (!compareRevisionId) return null;
    const snap = revisionLedger.revisions.find((r) => r.id === compareRevisionId);
    if (!snap) return null;
    try {
      return parseSnapshotEnvelope(snap).vehicle;
    } catch {
      return null;
    }
  }, [compareRevisionId, revisionLedger.revisions]);
  const activeCompareGhost = compareSnapshotVehicle ?? checkpoint;
  const changedParts = new Set(changes.flatMap(c => c.input === 'geometry' && c.partId ? [c.partId] : []));
  for (const id of sizingParts) changedParts.add(id);
  const previousVehicle = s.committed?.design.vehicle;
  const hasOutline = previousVehicle?.components.some(c => changedParts.has(c.id));
  const ghost = compareOpen ? activeCompareGhost : showOutline && hasOutline ? previousVehicle : null;
  const vp = (
    <Viewport vehicle={vehicle} aeroModel={s.design.aeroModel} ghostAeroModel={compareOpen ? s.design.aeroModel : s.committed?.design.aeroModel} motor={motor ?? undefined} ghost={ghost} markers
      look={{ selected: s.selectedId, hovered: s.hoverId, xray, changedParts: compareOpen ? undefined : changedParts, opacity: compareOpen && activeCompareGhost ? blend / 100 : 1 }}
      ghostOpacity={compareOpen && activeCompareGhost ? (100 - blend) / 100 : undefined} ghostLabel={compareOpen ? (compareSnapshotVehicle ? 'saved revision' : 'prior edit checkpoint') : 'committed run'}
      onPick={(id) => s.set({ selectedId: id || s.selectedId })} onHover={(id) => s.set({ hoverId: id })}
      toolbar={<>
        {hasOutline && !compareOpen && (
          <button type="button" aria-pressed={showOutline} onClick={() => setShowOutline(!showOutline)}
            className="ws-ghost h-7 rounded-md px-2 text-xs" title="Compare the drawing with the last run">
            {showOutline ? 'Hide outline' : 'Show last run'}
          </button>
        )}
        <button type="button" onClick={() => setXray(!xray)} aria-pressed={xray} aria-label="X-ray: show internal parts" title="X-ray: show internal parts" className="grid h-7 w-7 place-items-center rounded-md transition-colors" style={{ background: xray ? `color-mix(in srgb, ${C.accent} 14%, ${C.panel})` : C.panel, border: `1px solid ${xray ? `color-mix(in srgb, ${C.accent} 45%, transparent)` : C.line}` }}><ScanEye size={13} color={xray ? C.accent : C.muted} /></button></>}
      readout={stabilityCard ? <StabilityCard readout={readout} /> : undefined} />
  );
  const comparePanel = compareOpen ? (
        <ComparePanel
          design={{ ...s.design, vehicle }}
          checkpoint={checkpoint}
          checkpointNumber={past.length}
          blend={blend}
          onBlend={setBlend}
          onClose={() => { setCompareOpen(false); setCompareRevisionId(null); }}
          savedRevisions={revisionLedger.revisions}
          variantNames={variantNames}
          selectedRevisionId={compareRevisionId}
          onSelectRevisionId={setCompareRevisionId}
        />
      ) : null;
  const canvas = view === '3d' ? vp
              : view === '2d' ? <div className="h-full p-4" style={{ background: C.bg }}><Drawing2D vehicle={vehicle} aeroModel={s.design.aeroModel} selectedId={s.selectedId} onPick={(id) => s.set({ selectedId: id })} /></div>
                : <div className="grid h-full grid-rows-2"><div className="min-h-0">{vp}</div><div className="min-h-0 p-3" style={{ borderTop: `1px solid ${C.line}`, background: C.bg }}><Drawing2D vehicle={vehicle} aeroModel={s.design.aeroModel} selectedId={s.selectedId} onPick={(id) => s.set({ selectedId: id })} /></div></div>;
  const compareSnapshot = (id: string) => { setCompareRevisionId(id); setCompareOpen(true); };
  return { vehicle, readout, motor, revisionLedger, view, setView, compareOpen, setCompareOpen, comparePanel, canvas, compareSnapshot };
}

export function DesignStage() {
  const s = useWS();
  const essentials = useOnboardingStore((state) => state.interfaceMode === 'essentials');
  const [more, setMore] = useState(false);
  const detailed = !essentials || more;
  const { vehicle, readout, motor, revisionLedger, view, setView, compareOpen, setCompareOpen, comparePanel, canvas, compareSnapshot } = useDesignCanvas();
  const { display, updating } = readout;
  const stab = display?.stab;
  const units = useUnits();
  const [tab, setTab] = useState<DesignTab>('mass');
  const activeVariant = revisionLedger.variants.find((v) => v.id === revisionLedger.activeVariantId);
  const len = stab ? show(stab.length, 'len', units) : null;
  const dia = stab ? show(stab.refDiameter, 'len', units) : null;
  const parts = vehicle.components.length;
  const chuteCount = vehicle.components.filter((c) => c.type === 'parachute').length;
  const stages = vehicle.staging?.stages.length ?? 1;
  const summary = !detailed ? (
    s.selectedId && !s.rightOpen ? (
      <button type="button" className="ws-primary rounded-md px-2.5 py-1 font-medium"
        onClick={() => s.set({ rightOpen: true, leftOpen: false })}>Edit selected part</button>
    ) : <span style={{ color: C.muted }}>{s.selectedId ? 'Edit the selected part in the inspector' : 'Select a part to inspect it'}</span>
  ) : (
    <span className="flex min-w-0 items-center gap-2 font-geist-mono text-[11.5px] tnum" style={{ color: C.dim }}>
      <span>{parts} parts</span>
      {len && <><Dot /><span>L {len.text} {len.unit}</span></>}
      {dia && <><Dot /><span>⌀ {dia.text} {dia.unit}</span></>}
      {stab && <><Dot /><span>{show(stab.totalMass.value, 'mass', units).text} {show(stab.totalMass.value, 'mass', units).unit} dry</span></>}
      {motor && <><Dot /><button type="button" className="hover:underline" style={{ color: C.muted }} onClick={() => requestDockTab('design', 'motor')}>{motor.designation}</button></>}
      {stages > 1 && <><Dot /><span>{stages}-stage</span></>}
    </span>
  );
  return (
    <div className="thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <StageHeader stage="design" title="Design" sub={summary}
        info={<><p>The part tree is the source of truth: the 3D and 2D views are drawn from it, and drag a slider to preview a size and release to apply it as one undo step.</p><p>Mass, motor and recovery live in the dock below the canvas, so a whole iteration happens in one place.</p></>}
        right={<>
          {essentials && <button type="button" aria-expanded={more}
            className="ws-ghost h-7 rounded-md px-2 text-xs" onClick={() => setMore(!more)}>
            {more ? 'Fewer tools' : 'More tools'}
          </button>}
          {detailed && <>
          <button className="ws-ghost h-7 shrink-0 rounded-md px-2.5 text-[11.5px] whitespace-nowrap" aria-pressed={compareOpen} onClick={() => setCompareOpen(!compareOpen)} style={compareOpen ? { color: C.fg, borderColor: C.lineStrong, background: C.hover } : undefined}>Compare revision</button>
          <Segmented size="md" value={view} onChange={setView} ariaLabel="Canvas view" options={[{ value: '3d', label: <Box size={12} />, title: '3D' }, { value: 'split', label: <Columns2 size={12} />, title: '3D + 2D' }, { value: '2d', label: '2D', title: '2D drawing' }]} />
          </>}
        </>} />
      {comparePanel}
      <WithDock storageKey="design" initial={designDockDefault} onTabChange={(id) => setTab(id as DesignTab)}
        main={
          <div className="h-full" data-tour-target="design-viewport">
            {canvas}
          </div>
        }
        tabBarRight={tab === 'mass' && updating ? <span className="mr-2 shrink-0 text-[11px]" style={{ color: C.muted }}>Updating…</span> : tab === 'motor' && motor && !detailed ? <span className="mr-2 hidden max-w-[220px] truncate font-geist-mono text-[11px] xl:inline-block" style={{ color: C.dim }}>In use: <span style={{ color: C.fg }}>{motor.designation}</span></span> : undefined}
        tabs={[
          {
            id: 'mass',
            label: <span className="inline-flex items-center gap-1.5"><Scale size={12} aria-hidden="true" />Mass budget</span>,
            body: <MassBudget readout={readout} />,
          },
          {
            id: 'motor',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Flame size={12} aria-hidden="true" />Motor
                {detailed && motor && <span className="font-geist-mono text-[10.5px]" style={{ color: C.dim }}>{motor.designation}</span>}
              </span>
            ),
            body: <MotorStage embedded />,
          },
          {
            id: 'recovery',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Umbrella size={12} aria-hidden="true" />Recovery
                <span className="font-geist-mono text-[10.5px]" style={{ color: C.dim }}>{chuteCount}</span>
              </span>
            ),
            body: <RecoveryStage embedded />,
          },
          {
            id: 'history',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <History size={12} aria-hidden="true" />Revisions
                {activeVariant && (
                  <span className="font-geist-mono text-[10px]" style={{ color: C.dim }}>
                    {activeVariant.name} · {revisionLedger.revisions.length}
                  </span>
                )}
              </span>
            ),
            body: (
              <RevisionPanel
                onCompareSnapshot={compareSnapshot}
              />
            ),
          },
        ]} />
    </div>
  );
}

function Dot() {
  return <span aria-hidden="true" style={{ color: C.faint }}>·</span>;
}

/** @deprecated Pre-2.0 name; Design is the authoring workspace. */
export const AirframeStage = DesignStage;

/** The mass budget on its own, with its own live readout. */
export function MassBudgetPanel() {
  return <MassBudget readout={useSizingReadout()} />;
}

function MassBudget({ readout }: { readout: SizingReadout }) {
  const s = useWS();
  const units = useUnits();
  const { display, updating, pending } = readout;
  const cStab = useCommittedStability();
  const [massDraft, setMassDraft] = useState('');
  const [cgDraft, setCgDraft] = useState('');
  const [measuredErr, setMeasuredErr] = useState<string | null>(null);
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  if (candidateSelected) return <div className="p-3"><Note role="status">Weight and balance are not worked out while the experimental flight model is selected. Disable it in Flight to see them.</Note></div>;
  if (!display) return null;
  const { stab } = display;
  const motor = display.motor;
  if (motor === null) return <div className="p-3"><Note role="status">Choose a motor to see the weight and balance point at liftoff.</Note></div>;
  const total = stab.totalMass.value;
  const groups = s.design.vehicle.measuredMass ?? [];
  const wholeIdx = groups.findIndex((g) => !g.componentIds || g.componentIds.length === 0);
  const whole = wholeIdx >= 0 ? groups[wholeIdx] : undefined;
  const massUnit = units === 'imperial' ? 'lb' : 'kg';
  const lenUnit = units === 'imperial' ? 'in' : 'mm';

  const applyWholeMeasured = () => {
    setMeasuredErr(null);
    const mTrim = massDraft.trim();
    const cTrim = cgDraft.trim();
    const mVal = mTrim === '' ? whole?.massKg : toSI(Number(mTrim), 'mass', units);
    const cVal = cTrim === '' ? whole?.cgFromFrontM : toSI(Number(cTrim), 'len', units);
    if (mTrim !== '' && (!(mVal !== undefined && Number.isFinite(mVal) && mVal > 0))) {
      setMeasuredErr(`Measured dry mass must be a positive number (${massUnit}).`);
      return;
    }
    if (cTrim !== '' && (!(cVal !== undefined && Number.isFinite(cVal) && cVal >= 0 && cVal <= stab.length + 1e-6))) {
      setMeasuredErr(`Measured CG must be between 0 and ${show(stab.length, 'len', units).text} ${lenUnit}.`);
      return;
    }
    if (mVal === undefined && cVal === undefined) {
      setMeasuredErr('Enter a measured dry mass, a measured CG, or both.');
      return;
    }
    const nextGroup: MeasuredMassGroup = {
      name: s.design.vehicle.name || 'Whole rocket',
      ...(mVal !== undefined ? { massKg: mVal } : {}),
      ...(cVal !== undefined ? { cgFromFrontM: cVal } : {}),
      source: 'measured',
    };
    const next = wholeIdx >= 0
      ? groups.map((g, i) => (i === wholeIdx ? nextGroup : g))
      : [...groups, nextGroup];
    s.setVehicle({ measuredMass: next }, 'Set measured dry mass / CG');
    setMassDraft('');
    setCgDraft('');
  };

  const removeGroup = (idx: number) => {
    setMeasuredErr(null);
    const next = groups.filter((_, i) => i !== idx);
    s.setVehicle({ measuredMass: next.length > 0 ? next : undefined }, 'Clear measured mass / CG');
  };

  return (
    <div aria-busy={updating} data-mass-budget>
      <MassRows stab={stab} cStab={cStab} selectedId={s.selectedId} set={s.set} />
      <div className="flex flex-wrap items-center gap-6 px-3 py-2 text-[12px]" style={{ color: C.muted }}>
        <span>Dry total <ResultValue r={stab.totalMass} /></span>
        <span>Dry CG <ResultValue r={stab.cg} kind="len" /></span>
        <span>Motor at liftoff <ValueUnit value={motor.totalMass} kind="mass" /> <span style={{ color: C.dim }}>({motor.designation}, catalog)</span></span>
        <span>Liftoff mass <ValueUnit value={total + motor.totalMass} kind="mass" /></span>
        <span>Fineness L/D <span className="font-geist-mono tnum" style={{ color: C.fg }}>{stab.refDiameter > 0 ? (stab.length / stab.refDiameter).toFixed(1) : '—'}</span> <span style={{ color: C.dim }}>({show(stab.length, 'len', units).text} {lenUnit} / ⌀{show(stab.refDiameter, 'len', units).text} {lenUnit})</span></span>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[11px]" data-measured-mass-bar style={{ borderTop: `1px solid ${C.line}`, background: C.panel }}>
        <span className="font-medium" style={{ color: C.fg }}>Measured override</span>
        <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'rgba(61,214,140,0.14)', color: C.ok }}>Measured</span>
        <label className="flex items-center gap-1" style={{ color: C.muted }}>
          Dry mass ({massUnit})
          <input
            aria-label={`Measured dry mass (${massUnit})`}
            type="text"
            inputMode="decimal"
            value={massDraft}
            onChange={(e) => setMassDraft(e.target.value)}
            placeholder={whole?.massKg !== undefined ? show(whole.massKg, 'mass', units).text : show(total, 'mass', units).text}
            className="w-20 rounded px-1.5 py-0.5 font-geist-mono text-[11px]"
            style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <label className="flex items-center gap-1" style={{ color: C.muted }}>
          Dry CG ({lenUnit})
          <input
            aria-label={`Measured dry CG (${lenUnit})`}
            type="text"
            inputMode="decimal"
            value={cgDraft}
            onChange={(e) => setCgDraft(e.target.value)}
            placeholder={whole?.cgFromFrontM !== undefined ? show(whole.cgFromFrontM, 'len', units).text : show(stab.cg.value, 'len', units).text}
            className="w-20 rounded px-1.5 py-0.5 font-geist-mono text-[11px]"
            style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <button type="button" disabled={pending} onClick={applyWholeMeasured} className="rounded px-2 py-0.5 text-[11px] font-medium" style={{ background: C.line, color: C.fg }}>Apply</button>
        {groups.map((g, i) => (
          <span key={`${g.name}-${i}`} className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[10.5px]" style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}>
            <span style={{ color: C.ok }}>Measured</span>
            <span>{g.name || 'Vehicle'}</span>
            {g.massKg !== undefined && <span className="font-geist-mono">{show(g.massKg, 'mass', units).text} {massUnit}</span>}
            {g.cgFromFrontM !== undefined && <span className="font-geist-mono">CG {show(g.cgFromFrontM, 'len', units).text} {lenUnit}</span>}
            {g.source === 'openrocket' && <span style={{ color: C.dim }}>(.ork)</span>}
            <button type="button" onClick={() => removeGroup(i)} aria-label={`Clear measured override ${g.name || 'Vehicle'}`} style={{ color: C.dim }}>×</button>
          </span>
        ))}
        {measuredErr && <span style={{ color: C.bad }}>{measuredErr}</span>}
      </div>
    </div>
  );
}

// A stream of input events should not rebuild every unchanged row and tooltip.
const MassRows = memo(function MassRows({ stab, cStab, selectedId, set }: {
  stab: NonNullable<ReturnType<typeof useCommittedStability>>;
  cStab: ReturnType<typeof useCommittedStability>;
  selectedId: string | null;
  set: (patch: { hoverId?: string | null; selectedId?: string | null }) => void;
}) {
  const total = stab.totalMass.value;
  const rows = [...stab.rows].sort((a, b) => b.mass.value - a.mass.value);
  return (
      <DataTable rows={rows} rowKey={(r) => r.partId} activeKey={selectedId} onRowHover={(k) => set({ hoverId: k })} onRowClick={(k) => set({ selectedId: k })} dense
        columns={[
          { key: 'name', label: 'Part', width: 'minmax(190px,1.4fr)', render: (r) => <span data-part-name className="flex min-w-0 items-center gap-2 leading-tight" title={r.name}>{r.name}</span> },
          { key: 'share', label: 'Share of dry mass', width: '2fr', render: (r) => <ShareBar pct={(r.mass.value / total) * 100} color={C.s1} /> },
          { key: 'mass', label: 'Mass', align: 'right', width: '96px', render: (r) => <ResultValue r={r.mass} label={`${r.name} mass`} /> },
          { key: 'cg', label: 'CG from nose', align: 'right', width: '108px', render: (r) => <ResultValue r={r.cg} kind="len" label={`${r.name} CG`} /> },
          { key: 'd', label: 'Δ run', align: 'right', width: '68px', render: (r) => { const was = cStab?.rows.find((x) => x.partId === r.partId); return was ? <DeltaChip now={r.mass.value} was={was.mass.value} kind="mass" /> : null; } }
        ]} />
  );
});
