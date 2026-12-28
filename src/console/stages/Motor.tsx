import { Suspense, lazy, useMemo, useState } from 'react';
import { FileUp, FlaskConical } from 'lucide-react';
import type { MotorSpec } from '../../propulsion/motorDatabase';
import { impulseClassFor, normalizeMotorId, validateMotorSpec } from '../../propulsion/motorDatabase';
import { parseRaspEngAll, parseRseXml } from '../../formats/engParser';
import { assessMounts, reasonMotorExcluded, type MountAssessment } from '../../application/caseResolver';
import { motorProvenance, engineIsAvailable, useWS, useSessionStore } from '../store';
import { useProjectStore } from '../../state/project';
import { mergeMotorRecords, planMotorImportKeys } from '../../state/motors';
import { show } from '../kit/units';
import type { Units } from '../../state/session';
import { useChanges } from '../hooks';
import { C } from '../kit/theme';
import { motorConfidence } from '../data/adapter';
import { ValueUnit, ConfidenceGlyph } from '../kit/Value';
import { Button, InspectorSection, Segmented } from '../kit/Fields';
import { DataTable, ImportFlow, Stat, type Parsed } from '../kit/Table';
import { TimeStack } from '../kit/Charts';
import { StageHeader } from './common';
import { useChamberState } from './motor/ChamberNozzlePanel';
import { ChamberNozzlePanel } from './motor/ChamberNozzlePanel';
import type { RecipeThermoFeed } from './motor/BatesPanel';
import { PropellantRecipePanel } from './motor/PropellantRecipePanel';
import { ThrustCurvePanel } from './motor/ThrustCurvePanel';
import { CurveEditorPanel } from './motor/CurveEditorPanel';
import { ClusterPanel } from './motor/ClusterPanel';

const BatesPanel = lazy(() => import('./motor/BatesPanel').then((m) => ({ default: m.BatesPanel })));

type ToolId = 'thrustcurve' | 'editor' | 'cluster' | 'chamber' | 'grain' | 'recipe';

const APCP_REFERENCE_PRESSURE_BAR = 100;

/**
 * Mount fit from the shared assessment, claiming no more than was checked.
 * Astraea checks the motor diameter against the mount bore and that at least
 * half the motor sits inside the mount tube; motor blocks, retention and
 * centering rings are not modeled, so an accepted motor reads "Diameter
 * clears · mount unverified", never "fits". With no flagged mount the motor
 * seats at the aft end (no bore constraint); an ambiguous or solid set of
 * mounts blocks seating; a motor wider than the bore is reported with the
 * exact numbers.
 */
export function fitOf(
  motor: MotorSpec | undefined,
  mounts: MountAssessment,
  units: Units,
  aftBoreM?: number | null,
): { fits: boolean; label: string; detail?: string; title: string } {
  if (motor === undefined) return { fits: false, label: '—', title: 'motor record missing from the catalog' };
  if (mounts.ambiguous) {
    const count = mounts.mounts.length || 2;
    return { fits: false, label: 'Check mount', title: `${count} tubes are flagged as motor mounts — flag exactly one` };
  }
  const length = (value: number) => { const v = show(value, 'len', units); return `${v.text} ${v.unit}`; };
  const mount = mounts.innerMount ?? mounts.mounts[0];
  if (mount === undefined) {
    if (aftBoreM !== undefined && aftBoreM !== null && aftBoreM > 0 && motor.diameter > aftBoreM + 1e-9) {
      return {
        fits: false,
        label: 'Wider than tube',
        detail: 'no mount flagged',
        title: `motor ⌀${length(motor.diameter)} exceeds the aft airframe bore ⌀${length(aftBoreM)}; flag a motor mount tube in Design to enforce mount fit.`,
      };
    }
    return { fits: true, label: 'Tail seat', detail: 'mount unverified', title: `No motor mount is flagged, so ${motor.designation} (⌀${length(motor.diameter)}) seats at the aft end and its diameter is not checked against a bore.` };
  }
  if (mounts.solidMount || mounts.boreM === null) {
    return { fits: false, label: 'No bore', title: `mount '${mount.name}' is a solid tube (no bore) — no motor can be seated` };
  }
  const reason = reasonMotorExcluded(mounts, motor);
  if (reason === null) {
    const gap = mounts.boreM - motor.diameter;
    const loose = gap > 0.002 ? ` The bore is ${length(gap)} wider than the motor, so it needs an adapter or centering rings.` : '';
    return {
      fits: true,
      label: 'Diameter clears',
      detail: 'mount unverified',
      title: `⌀${length(motor.diameter)} in a ⌀${length(mounts.boreM)} bore, with at least half of the ${length(motor.length)} motor inside '${mount.name}'.${loose} Motor block, retention and centering rings are not modeled.`,
    };
  }
  const tooWide = motor.diameter > mounts.boreM;
  const title = tooWide
    ? `motor ⌀${length(motor.diameter)} exceeds mount '${mount.name}' bore ⌀${length(mounts.boreM)}`
    : `motor length ${length(motor.length)} is not retained by mount '${mount.name}' (needs >= 50% of ${length(mount.length)})`;
  return { fits: false, label: tooWide ? 'Too wide' : 'Too long', title };
}

/** The fit label with its qualifier, for table cells and the detail line. */
function FitLabel({ f }: { f: ReturnType<typeof fitOf> }) {
  return (
    <span title={f.title} className="block min-w-0 leading-tight" data-motor-fit={f.label}>
      <span className="block truncate" style={{ color: f.fits ? C.fg : C.bad }}>{f.label}</span>
      {f.detail && <span className="block truncate text-[10.5px]" style={{ color: C.dim }}>{f.detail}</span>}
    </span>
  );
}

export function MotorStage({ embedded = false }: { embedded?: boolean } = {}) {
  const s = useWS();
  const units = useSessionStore((state) => state.units);
  const labsMode = useSessionStore((state) => state.labsMode);
  const setLabsMode = useSessionStore((state) => state.setLabsMode);
  const [importOpen, setImportOpen] = useState(false);
  const [preview, setPreview] = useState<string>(s.design.motorId);
  const [toolState, setTool] = useState<ToolId>('thrustcurve');
  // SRAD calculators are Labs-only: with Labs off they are not offered at all.
  const tool: ToolId = !labsMode && (toolState === 'chamber' || toolState === 'grain' || toolState === 'recipe') ? 'thrustcurve' : toolState;
  const [pcMPa, setPcMPa] = useState(String(APCP_REFERENCE_PRESSURE_BAR / 10));
  const [peKPa, setPeKPa] = useState('101');
  const [paKPa, setPaKPa] = useState('101');
  const [recipeThermo, setRecipeThermo] = useState<RecipeThermoFeed | null>(null);

  const stages = s.design.vehicle.staging?.stages;
  const isStaged = stages !== undefined && stages.length >= 2;
  const boosterIdx = isStaged ? stages.length - 1 : 0;
  // Store the edited stage index (null = booster / lowest stage).
  const [selectedStageIdx, setSelectedStageIdx] = useState<number | null>(null);
  const activeStageIdx = isStaged
    ? (selectedStageIdx !== null && selectedStageIdx >= 0 && selectedStageIdx < stages.length ? selectedStageIdx : boosterIdx)
    : 0;
  const editingBooster = !isStaged || activeStageIdx === boosterIdx;

  const activeMotorId = editingBooster
    ? s.design.motorId
    : (stages![activeStageIdx].motor?.id ?? '');
  const activeStageMotor = editingBooster
    ? s.motor()
    : (s.motors[activeMotorId] ?? stages![activeStageIdx].motor ?? null);

  const motorsById = s.motors;
  const shown = motorsById[preview] ?? activeStageMotor ?? s.motor();
  const mounts = useMemo(() => {
    if (!isStaged || !stages) return assessMounts(s.design.vehicle);
    const idSet = new Set(stages[activeStageIdx].componentIds);
    const scoped = { ...s.design.vehicle, components: s.design.vehicle.components.filter((c) => idSet.has(c.id)) };
    return assessMounts(scoped);
  }, [isStaged, stages, activeStageIdx, s.design.vehicle]);

  const aftBoreM = useMemo(() => {
    const comps = isStaged && stages
      ? s.design.vehicle.components.filter((c) => new Set(stages[activeStageIdx].componentIds).has(c.id))
      : s.design.vehicle.components;
    const aftTube = [...comps].reverse().find((c) => c.type === 'bodytube');
    if (!aftTube || aftTube.type !== 'bodytube') return null;
    const bore = aftTube.innerDiameter > 0 ? aftTube.innerDiameter : Math.max(0, aftTube.outerDiameter - 0.003);
    return bore > 0 ? bore : null;
  }, [isStaged, stages, activeStageIdx, s.design.vehicle]);

  const motors = useMemo(() => Object.values(s.motors).sort((a, b) => a.totalImpulse - b.totalImpulse), [s.motors]);
  const changes = useChanges();
  const motorChanged = changes.some((c) => c.field === 'motorId' || c.field === 'motorCurve' || c.field === 'staging');
  const motorLevel = shown === null ? null : motorConfidence(motorProvenance(shown.id));
  const offline = !engineIsAvailable();
  const chamber = useChamberState(parseFloat(pcMPa) * 1e6, parseFloat(peKPa) * 1e3, parseFloat(paKPa) * 1e3, offline);
  const shownFit = fitOf(shown ?? undefined, mounts, units, aftBoreM);

  const stagePillLabel = (idx: number): string => {
    if (!stages) return 'Motor';
    const stageNum = stages.length - idx;
    const rawName = stages[idx].name;
    if (stages.length === 2) {
      return idx === boosterIdx ? 'Booster (S1)' : 'Sustainer (S2)';
    }
    return `${rawName} (S${stageNum})`;
  };

  const stageMotorDesignation = (idx: number): string => {
    if (!stages) return s.motor()?.designation ?? '—';
    if (idx === boosterIdx) return s.motor()?.designation ?? s.design.motorId;
    return stages[idx].motor?.designation ?? 'Unassigned';
  };

  const assignToActiveStage = (motor: MotorSpec): void => {
    if (editingBooster || !stages) {
      s.setMotor(motor.id);
      return;
    }
    const nextStages = stages.map((st, idx) => (idx === activeStageIdx ? { ...st, motor } : st));
    s.setVehicle({ staging: { stages: nextStages } }, `${stagePillLabel(activeStageIdx)} motor · ${motor.designation}`);
  };

  const selectStage = (idx: number): void => {
    setSelectedStageIdx(idx);
    if (!stages) return;
    const nextId = idx === boosterIdx ? s.design.motorId : (stages[idx].motor?.id ?? s.design.motorId);
    if (nextId) setPreview(nextId);
  };

  // Display order in the stage pill bar: Booster (S1) first, then upper stages ascending (S2, S3...).
  const stageIndicesAscending = isStaged && stages
    ? stages.map((_, idx) => idx).reverse()
    : [];

  return (
    <div className={embedded ? 'thin-scroll h-full min-h-0 overflow-auto' : 'flex min-h-0 flex-1 flex-col'} data-motor-workspace={embedded ? 'embedded' : 'stage'}>
      {!embedded && <StageHeader stage="motor" title="Motor" sub="Pick from the catalog, import a thrust curve, or size a chamber, grain and recipe."
        right={<Button small onClick={() => setImportOpen(true)}><FileUp size={12} />Import .eng / .rse</Button>} />}
      {isStaged && stages && (
        <div
          className="flex flex-wrap items-center gap-2 px-4 py-1.5 text-[11.5px]"
          style={{ background: C.sunken, borderBottom: `1px solid ${C.line}` }}
          role="group"
          aria-label="Stage motor selector"
          data-motor-stage-selector="true"
        >
          <span className="text-[10.5px] font-medium tracking-wide uppercase" style={{ color: C.dim }}>Stage motor</span>
          {stageIndicesAscending.map((idx) => {
            const active = idx === activeStageIdx;
            return (
              <button
                key={idx}
                type="button"
                aria-pressed={active}
                data-motor-stage-pill={idx === boosterIdx ? 'S1' : `S${stages.length - idx}`}
                onClick={() => selectStage(idx)}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium hover:bg-white/5"
                style={{
                  border: `1px solid ${active ? C.accent : C.line}`,
                  background: active ? `color-mix(in srgb, ${C.accent} 12%, ${C.panel})` : C.panel,
                  color: active ? C.fg : C.muted,
                }}
              >
                <span>{stagePillLabel(idx)}</span>
                <span className="font-geist-mono text-[10.5px]" style={{ color: active ? C.accent : C.dim }}>
                  {stageMotorDesignation(idx)}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div className={embedded ? 'grid grid-rows-[auto_auto]' : 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto]'}>
        <div className={embedded ? 'grid h-[300px] min-h-0 grid-cols-[minmax(0,1.4fr)_minmax(280px,1fr)]' : 'grid min-h-0 grid-cols-[minmax(0,1.65fr)_minmax(244px,1fr)]'}>
          <div className="min-h-0 overflow-auto thin-scroll" style={{ borderRight: `1px solid ${C.line}` }}>
            <DataTable rows={motors} rowKey={(m) => m.id} activeKey={preview} onRowClick={setPreview}
              columns={[
                {
                  key: 'd',
                  label: 'Motor',
                  width: 'minmax(76px,1fr)',
                  render: (m) => (
                    <span className="flex min-w-0 items-start gap-1.5" title={`${m.designation} · ${m.manufacturer} · class ${m.impulseClass}`}>
                      <span
                        className="mt-1.5 block h-2 w-2 shrink-0 rounded-full"
                        style={{ background: m.id === activeMotorId ? (motorChanged ? C.changed : C.accent) : 'transparent' }}
                        title={m.id === activeMotorId ? (isStaged ? `In use (${stagePillLabel(activeStageIdx)})` : 'In use') : undefined}
                      />
                      <span className="block min-w-0">
                        {/* The designation wraps rather than truncates: two motors must never read the same (0.12 audit). */}
                        <span className="block font-geist-mono leading-tight break-words text-[12px]">{m.designation}</span>
                        <span className="block truncate text-[10.5px]" style={{ color: C.dim }}>{m.manufacturer} · class {m.impulseClass}</span>
                      </span>
                    </span>
                  ),
                },
                { key: 'fit', label: 'Mount fit', width: '108px', render: (m) => <FitLabel f={fitOf(m, mounts, units, aftBoreM)} /> },
                { key: 'i', label: 'Impulse', align: 'right', width: '56px', render: (m) => <span className="font-geist-mono whitespace-nowrap text-[11px]">{m.totalImpulse.toFixed(0)}<span className="text-[10px]" style={{ color: C.dim }}> N·s</span></span> },
                { key: 'dia', label: 'Diameter', align: 'right', width: '54px', render: (m) => <span className="whitespace-nowrap text-[11px]"><ValueUnit value={m.diameter} kind="len" /></span> },
                { key: 'b', label: 'Burn', align: 'right', width: '44px', render: (m) => <span className="whitespace-nowrap text-[11px]"><ValueUnit value={m.burnTime} kind="time" digits={2} /></span> }
              ]} />
          </div>
          <div className="min-h-0 min-w-0 overflow-auto p-3 thin-scroll">
            {shown === null ? (
              <div className="text-[12.5px]" style={{ color: C.muted }}>No motor in the catalog matches this project's motor reference.</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-geist-mono text-[16px]">{shown.designation}</span>
                  <span className="text-[12px]" style={{ color: C.muted }}>{shown.manufacturer}</span>
                  {shown.massTable && shown.massTable.length > 0 && (
                    <span
                      data-motor-mass-table="true"
                      className="inline-flex items-center rounded-full px-2 py-0.5 font-geist-mono text-[10px]"
                      style={{ color: C.accent, background: `color-mix(in srgb, ${C.accent} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${C.accent} 32%, transparent)` }}
                      title={`Time-varying propellant mass & CG table (${shown.massTable.length} points) — simulated with live moving motor CG in 6-DOF`}
                    >
                      Moving CG · {shown.massTable.length} pts
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-2">
                    {motorLevel !== null && <span className="hidden items-center gap-1.5 text-[11px] sm:inline-flex" style={{ color: C.muted }} title={motorLevel.reason}><ConfidenceGlyph c={motorLevel.confidence} />{motorLevel.confidence === 'measured' ? 'Certified curve' : 'Working curve'}</span>}
                    {shown.id === activeMotorId
                      ? <span className="rounded px-2 py-0.5 text-[11.5px] font-medium" style={{ color: C.ok, background: `color-mix(in srgb, ${C.ok} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${C.ok} 32%, transparent)` }}>In use{isStaged ? ` (${stagePillLabel(activeStageIdx)})` : ''}</span>
                      : <Button primary small disabled={!shownFit.fits} title={shownFit.fits ? `Use ${shown.designation}${isStaged ? ` for ${stagePillLabel(activeStageIdx)}` : ''}` : shownFit.title} onClick={() => assignToActiveStage(shown)}>Use {shown.designation}{isStaged && !editingBooster ? ` (${stagePillLabel(activeStageIdx)})` : ''}</Button>}
                  </span>
                </div>
                <div className="-mx-1 mt-2">
                  <TimeStack t={shown.thrustCurve.map((p) => p.time)} panes={[{ id: 'thrust', label: 'Thrust', kind: 'force', values: shown.thrustCurve.map((p) => p.thrust), color: C.s2 }]} cursor={null} onCursor={() => undefined} paneHeight={150} />
                </div>
                <div className="mt-2 grid grid-cols-3 gap-3">
                  <Stat label="Total impulse"><span className="font-geist-mono">{shown.totalImpulse.toFixed(1)} N·s</span> <span className="text-[10px]" style={{ color: C.muted }}>rated</span></Stat>
                  <Stat label="Max thrust"><ValueUnit value={shown.maxThrust} kind="force" digits={1} /></Stat>
                  <Stat label="Propellant"><ValueUnit value={shown.propellantMass} kind="mass" /></Stat>
                  <Stat label="Loaded mass"><ValueUnit value={shown.totalMass} kind="mass" /></Stat>
                  <Stat label="Length"><ValueUnit value={shown.length} kind="len" /></Stat>
                  <Stat label="Diameter"><ValueUnit value={shown.diameter} kind="len" /></Stat>
                </div>
                <div className="mt-2 text-[11.5px]" style={{ color: shownFit.fits ? C.muted : C.bad }} title={shownFit.title} data-motor-fit-detail>
                  Mount{isStaged ? ` (${stagePillLabel(activeStageIdx)})` : ''}: <strong className="font-medium">{shownFit.label}{shownFit.detail ? ` · ${shownFit.detail}` : ''}</strong> — {shownFit.title}
                </div>
              </>
            )}
          </div>
        </div>
        <div className="flex min-h-0 flex-col" style={{ borderTop: `1px solid ${C.line}` }}>
          <div className="flex flex-wrap items-center gap-2.5 px-3 py-2">
            <Segmented ariaLabel="Commercial motor tools" value={tool} onChange={setTool} size="sm" options={[
              { value: 'thrustcurve', label: 'ThrustCurve' },
              { value: 'editor', label: 'Curve editor' },
              { value: 'cluster', label: 'Cluster' },
            ] satisfies { value: ToolId; label: string }[]} />
            {labsMode ? (
              <>
                <span aria-hidden="true" className="h-4 w-px" style={{ background: C.line }} />
                <div className="flex items-center gap-1.5" data-motor-srad-group="true">
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium tracking-[0.08em] uppercase" style={{ color: C.accent }}><FlaskConical size={11} />Labs · SRAD</span>
                  <Segmented ariaLabel="Experimental SRAD tools" value={tool} onChange={setTool} size="sm" options={[
                    { value: 'chamber', label: 'Chamber & nozzle' },
                    { value: 'grain', label: 'BATES grain' },
                    { value: 'recipe', label: 'Propellant recipe' },
                  ] satisfies { value: ToolId; label: string }[]} />
                </div>
              </>
            ) : (
              <button type="button" data-labs-link onClick={() => setLabsMode(true)} className="inline-flex items-center gap-1 text-[11px] underline decoration-dotted underline-offset-2 hover:text-[var(--c-fg)]" style={{ color: C.dim }} title="Labs adds experimental SRAD calculators: chamber & nozzle, BATES grain and propellant recipe. They never change the selected motor.">
                <FlaskConical size={11} />SRAD tools are in Labs · enable
              </button>
            )}
            <span className="ml-auto" />
            {embedded && <Button small onClick={() => setImportOpen(true)}><FileUp size={12} />Import .eng / .rse</Button>}
          </div>
          <div className={embedded ? 'min-h-0' : 'min-h-0 max-h-[46vh] overflow-auto thin-scroll'}>
            {(tool === 'chamber' || tool === 'grain' || tool === 'recipe') && (
              <p className="px-3 pt-2 text-[11px]" style={{ color: C.muted }}>
                These calculators do not change the selected motor.
                {tool === 'chamber' && ' Chamber & nozzle uses a fixed APCP formulation.'}
                {tool === 'recipe' && ' Recipe results apply only to this panel.'}
              </p>
            )}
            {tool === 'thrustcurve' && <ThrustCurvePanel onImported={setPreview} />}
            {tool === 'editor' && (shown
              ? <CurveEditorPanel key={shown.id} base={shown} />
              : <p className="p-3 text-[12px]" style={{ color: C.muted }}>Select a motor in the catalog to edit a copy of its curve.</p>)}
            {tool === 'cluster' && (shown
              ? <ClusterPanel key={shown.id} base={shown} />
              : <p className="p-3 text-[12px]" style={{ color: C.muted }}>Select a motor in the catalog to cluster copies of it.</p>)}
            {tool === 'chamber' && <ChamberNozzlePanel chamber={chamber} inputs={{ pcMPa, peKPa, paKPa, setPcMPa, setPeKPa, setPaKPa }} />}
            {tool === 'grain' && (
              <Suspense fallback={<div className="p-3 text-[12px]" style={{ color: C.dim }}>Loading grain ballistics…</div>}>
                <BatesPanel chamber={chamber} recipeThermo={recipeThermo} />
              </Suspense>
            )}
            {tool === 'recipe' && (
              <PropellantRecipePanel
                offline={offline}
                onSendToBates={(thermo) => {
                  setRecipeThermo(thermo);
                  setTool('grain');
                }}
              />
            )}
          </div>
        </div>
      </div>
      <ImportFlow<MotorSpec[]> open={importOpen} setOpen={setImportOpen} title="Import a thrust curve" accept=".eng,.rse,.xml" hint="RASP .eng (single or multi-motor) or RockSim .rse files, as published on ThrustCurve.org."
        parse={(text, name): Parsed<MotorSpec[]> => {
          const parsedMotors = /\.rse$|\.xml$/i.test(name) || text.trim().startsWith('<')
            ? [parseRseXml(text)]
            : parseRaspEngAll(text);
          const warnings: string[] = [];
          const { project, motors: overlayMotors } = useProjectStore.getState();
          const existingRecords = mergeMotorRecords(project.motorRecords, overlayMotors);
          const pinnedIds = new Set(project.cases.filter((entry) => entry.inputs !== undefined).map((entry) => entry.motorRecordId));
          const plans = planMotorImportKeys(parsedMotors, existingRecords, pinnedIds);
          for (let i = 0; i < parsedMotors.length; i++) {
            const m = parsedMotors[i];
            const plan = plans[i];
            validateMotorSpec(m);
            const prefix = parsedMotors.length > 1 ? `${m.designation}: ` : '';
            const cls = impulseClassFor(m.totalImpulse);
            if (m.impulseClass && cls !== m.impulseClass) {
              warnings.push(`${prefix}Declared class ${m.impulseClass}, but the curve integrates to ${m.totalImpulse.toFixed(1)} N·s (class ${cls}).`);
            }
            if (mounts.boreM !== null && m.diameter > mounts.boreM + 1e-6) {
              const md = show(m.diameter, 'len', units);
              const bd = show(mounts.boreM, 'len', units);
              warnings.push(`${prefix}At ${md.text} ${md.unit} it is wider than the motor mount (${bd.text} ${bd.unit} inner).`);
            }
            const normId = normalizeMotorId(m.id);
            if (plan.replacesExisting) {
              warnings.push(`${prefix}An imported motor with this designation (${plan.key}) is already loaded; importing updates its curve in place.`);
            } else if (plan.key !== normId) {
              warnings.push(`${prefix}Id '${normId}' is already occupied or pinned; importing registers this curve under '${plan.key}' instead of replacing it.`);
            }
          }
          if (parsedMotors.length === 1) {
            const m = parsedMotors[0];
            const cls = impulseClassFor(m.totalImpulse);
            return {
              value: parsedMotors,
              warnings,
              preview: <div className="grid grid-cols-3 gap-3 p-3 text-[12.5px]">
                <Stat label="Motor"><span className="font-geist-mono">{m.designation}</span></Stat><Stat label="Maker">{m.manufacturer}</Stat><Stat label="Class"><span className="font-geist-mono">{cls}</span></Stat>
                <Stat label="Impulse"><span className="font-geist-mono">{m.totalImpulse.toFixed(1)} N·s</span></Stat><Stat label="Burn"><ValueUnit value={m.burnTime} kind="time" digits={2} /></Stat><Stat label="Curve points"><span className="font-geist-mono">{m.thrustCurve.length}{m.massTable?.length ? ` · ${m.massTable.length} CG pts` : ''}</span></Stat>
              </div>,
            };
          }
          return {
            value: parsedMotors,
            warnings,
            preview: (
              <div className="space-y-2 p-3 text-[12px]" data-multi-motor-preview={parsedMotors.length}>
                <div className="font-medium" style={{ color: C.fg }}>
                  {parsedMotors.length} motors in this file — all will be added to the catalog:
                </div>
                <ul className="max-h-40 space-y-1 overflow-auto thin-scroll">
                  {parsedMotors.map((m, idx) => (
                    <li key={`${m.id}-${idx}`} className="flex items-center justify-between gap-2 rounded px-2 py-1" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
                      <span className="font-geist-mono">{m.designation} <span style={{ color: C.dim }}>({m.manufacturer})</span></span>
                      <span className="font-geist-mono text-[11px]" style={{ color: C.muted }}>
                        Class {impulseClassFor(m.totalImpulse)} · {m.totalImpulse.toFixed(1)} N·s · {m.burnTime.toFixed(2)} s
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ),
          };
        }}
        onConfirm={(imported) => {
          const keys = s.addMotors(imported, { source: 'import' });
          if (keys[0]) setPreview(keys[0]);
        }} confirmLabel="Add to catalog" />
    </div>
  );
}

export function MotorInspector() {
  const s = useWS();
  const m = s.motor();
  const stages = s.design.vehicle.staging?.stages;
  const isStaged = stages !== undefined && stages.length >= 2;
  if (m === null) return <div className="p-4 text-[12.5px]" style={{ color: C.muted }}>No motor in the catalog matches this project's motor reference.</div>;
  if (isStaged && stages) {
    const boosterIdx = stages.length - 1;
    const stageOrder = stages.map((_, idx) => idx).reverse();
    return (
      <div className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }} data-motor-inspector-staged="true">
        <div className="px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}>
          <div className="text-[11px]" style={{ color: C.dim }}>Motors in use ({stages.length}-stage)</div>
          <div className="font-geist-mono text-[13.5px]">{m.designation} + {stages[0].motor?.designation ?? 'Unassigned'}</div>
        </div>
        {stageOrder.map((idx) => {
          const isBooster = idx === boosterIdx;
          const stageMotor = isBooster ? m : (stages[idx].motor ?? null);
          const stageLabel = stages.length === 2
            ? (isBooster ? 'Booster (S1)' : 'Sustainer (S2)')
            : `${stages[idx].name} (S${stages.length - idx})`;
          return (
            <InspectorSection key={idx} title={stageLabel}>
              {stageMotor ? (
                <div className="space-y-2">
                  <div className="font-geist-mono text-[13px]" style={{ color: C.fg }}>{stageMotor.designation}</div>
                  <div className="grid grid-cols-2 gap-3">
                    <Stat label="Loaded"><ValueUnit value={stageMotor.totalMass} kind="mass" /></Stat>
                    <Stat label="Burnout"><ValueUnit value={stageMotor.dryMass} kind="mass" /></Stat>
                  </div>
                </div>
              ) : (
                <div className="text-[12px]" style={{ color: C.muted }}>No motor assigned to this stage.</div>
              )}
            </InspectorSection>
          );
        })}
        <InspectorSection title="Where it sits">
          <div className="text-[12px] leading-relaxed" style={{ color: C.muted }}>Each stage seats its motor in that stage&apos;s flagged motor-mount tube, or at the stage&apos;s aft end when no mount is flagged.</div>
        </InspectorSection>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }}>
      <div className="px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}><div className="text-[11px]" style={{ color: C.dim }}>Motor in use</div><div className="font-geist-mono text-[14px]">{m.designation}</div></div>
      <InspectorSection title="Mass at liftoff">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Loaded"><ValueUnit value={m.totalMass} kind="mass" /></Stat>
          <Stat label="Burnout"><ValueUnit value={m.dryMass} kind="mass" /></Stat>
        </div>
      </InspectorSection>
      <InspectorSection title="Where it sits">
        <div className="text-[12px] leading-relaxed" style={{ color: C.muted }}>Seated in the flagged motor-mount tube; with no mount flagged it seats at the aft end. Mark a different tube as the mount in Airframe.</div>
      </InspectorSection>
    </div>
  );
}
