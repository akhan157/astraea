import { INTERNAL_PART_KINDS, INTERNAL_PART_LABELS, type BodyTubeComponent, type InternalPartKind, type ParachuteComponent, type TransitionShape } from '../../core/types';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { RocketComponent } from '../../core/types';
import { STANDARD_MATERIALS, AIRFOIL_SECTION_NAMES } from '../../core/types';
import { keepTubeWall, minTubeOuterDiameter, nextComponentId } from '../../state/componentOps';
import { useWS } from '../store';
import { useSizingGesture } from './sizingGesture';
import { useChanges, useCommittedStability, useLiftoffStability, useStability, usePreviewDesign, useUnits } from '../hooks';
import { MARGIN_MAX, MARGIN_MIN } from '../data/adapter';
import { C } from '../kit/theme';
import { show, type Kind } from '../kit/units';
import { FieldRow, InspectorSection, NumberField, OptionalNumberField, Segmented, SelectField, SliderField } from '../kit/Fields';
import { captureTubeAnchor, parentAxialBounds, tubeChildEnds, tubeLengthFloor, tubeLengthPatches, type TubeAnchor } from './partBounds';
import { evaluateGeometrySanity, recommendedPartBounds } from '../../core/geometrySanity';
import { ResultValue } from '../kit/Value';
import { PART_ICON } from './Shell';
import { FlutterInspector } from '../stages/FlutterInspector';
import { FreeformPointsEditor } from './FreeformPointsEditor';
import { ParachuteRole } from './ParachuteRole';

type Spec = {
  field: string; label: string; kind: Kind; min?: number; max?: number; digits?: number;
  /** Number-field nudge step, display units (unchanged behaviour). */
  step?: number;
  /** Slider steps in display units; length defaults are 1 mm / 0.05 in. */
  sliderStepMetric?: number;
  sliderStepImperial?: number;
};
const LEN = (field: string, label: string, min = 0.0005, max = 10): Spec => ({ field, label, kind: 'len', min, max });
const FINE = { sliderStepMetric: 0.1, sliderStepImperial: 0.005 };

export const SPECS: Record<RocketComponent['type'], { title: string; fields: Spec[] }[]> = {
  nosecone: [{ title: 'Profile', fields: [LEN('length', 'Length', 0.02, 3), LEN('baseDiameter', 'Base diameter', 0.01, 1), { ...LEN('wallThickness', 'Wall', 0.0003, 0.02), ...FINE }] }],
  bodytube: [{ title: 'Tube', fields: [LEN('length', 'Length', 0.02, 6), LEN('outerDiameter', 'Outer diameter', 0.01, 1), LEN('innerDiameter', 'Inner diameter', 0, 1)] }],
  transition: [{ title: 'Transition', fields: [LEN('length', 'Length', 0.01, 2), LEN('foreDiameter', 'Fore diameter', 0.01, 1), LEN('aftDiameter', 'Aft diameter', 0.01, 1), { ...LEN('wallThickness', 'Wall', 0.0003, 0.02), ...FINE }] }],
  trapezoidfinset: [
    { title: 'Planform', fields: [LEN('rootChord', 'Root chord', 0.01, 1.5), LEN('tipChord', 'Tip chord', 0.001, 1.5), LEN('span', 'Span', 0.01, 1), LEN('sweepLength', 'Leading-edge sweep', 0, 1.5)] },
    { title: 'Construction', fields: [{ ...LEN('thickness', 'Thickness', 0.0005, 0.03), ...FINE }, LEN('axialOffset', 'Position from tube front', 0, 6)] }
  ],
  ellipticalfinset: [
    { title: 'Planform', fields: [LEN('rootChord', 'Root chord', 0.01, 1.5), LEN('span', 'Span', 0.01, 1)] },
    { title: 'Construction', fields: [{ ...LEN('thickness', 'Thickness', 0.0005, 0.03), ...FINE }, LEN('axialOffset', 'Position from tube front', 0, 6)] }
  ],
  freeformfinset: [
    { title: 'Construction', fields: [{ ...LEN('thickness', 'Thickness', 0.0005, 0.03), ...FINE }, LEN('axialOffset', 'Position from tube front', 0, 6)] }
  ],
  masscomponent: [{ title: 'Load', fields: [{ field: 'mass', label: 'Mass', kind: 'mass', min: 0, max: 100, sliderStepMetric: 0.005, sliderStepImperial: 0.01 }, LEN('length', 'Length', 0.005, 3), LEN('axialOffset', 'Position from tube front', 0, 6)] }],
  internal: [{ title: 'Internal part', fields: [LEN('length', 'Length', 0.001, 3), LEN('outerDiameter', 'Outer diameter', 0.001, 1), LEN('innerDiameter', 'Inner diameter', 0, 1), { field: 'mass', label: 'Mass (cord, streamer)', kind: 'mass', min: 0, max: 20, sliderStepMetric: 0.005, sliderStepImperial: 0.01 }, LEN('axialOffset', 'Position from tube front', 0, 6)] }],
  parachute: [{ title: 'Canopy', fields: [LEN('diameter', 'Diameter', 0.1, 10), { field: 'cd', label: 'Drag coefficient', kind: 'raw', min: 0.3, max: 2.5, digits: 2, step: 0.05, sliderStepMetric: 0.01, sliderStepImperial: 0.01 }, { field: 'mass', label: 'Packed mass', kind: 'mass', min: 0, max: 20, sliderStepMetric: 0.005, sliderStepImperial: 0.01 }, LEN('axialOffset', 'Position from tube front', 0, 6)] }]
};

const TYPE_LABEL: Record<RocketComponent['type'], string> = { nosecone: 'Nose cone', bodytube: 'Body tube', transition: 'Transition', trapezoidfinset: 'Trapezoidal fin set', ellipticalfinset: 'Elliptical fin set', freeformfinset: 'Freeform fin set', masscomponent: 'Mass item', parachute: 'Parachute', internal: 'Internal part' };

/**
 * Update a diameter-encoded parachute name (e.g. `12" Parachute`, `650 mm Parachute`,
 * `Main Parachute (60 in)`) when the user resizes its diameter, leaving custom names untouched.
 */
export function renamedChuteForDiameter(
  name: string,
  prevDiameterM: number,
  nextDiameterM: number,
  units: 'metric' | 'imperial',
): string | null {
  const nextLabel = units === 'imperial'
    ? `${Number((nextDiameterM * 39.3701).toFixed(1))}"`
    : `${Math.round(nextDiameterM * 1000)} mm`;
  const nextParenLabel = units === 'imperial'
    ? `${Number((nextDiameterM * 39.3701).toFixed(1))} in`
    : `${Math.round(nextDiameterM * 1000)} mm`;
  const matchesPrev = (value: number, unit: string): boolean => {
    const m = unit === '"' || unit === 'in' ? value / 39.3701 : value / 1000;
    return Math.abs(m - prevDiameterM) <= Math.max(0.015, prevDiameterM * 0.06);
  };
  const prefixMatch = name.match(/^(\d+(?:\.\d+)?)\s*("|in|mm)\s+(Parachute.*)$/i);
  if (prefixMatch && matchesPrev(Number(prefixMatch[1]), prefixMatch[2].toLowerCase())) {
    return `${nextLabel} ${prefixMatch[3]}`;
  }
  const parenMatch = name.match(/^(.*)\((\d+(?:\.\d+)?)\s*("|in|mm)\)(.*)$/i);
  if (parenMatch && matchesPrev(Number(parenMatch[2]), parenMatch[3].toLowerCase())) {
    return `${parenMatch[1]}(${nextParenLabel})${parenMatch[4]}`;
  }
  return null;
}

export function PartInspector({ extra }: { extra?: ReactNode }) {
  const committed = useWS();
  const design = usePreviewDesign();
  const gesture = useSizingGesture(committed.selectedId);
  const preview = gesture.preview ? { ...design, vehicle: gesture.preview } : design;
  const s = {
    ...committed, design: preview,
    setComponent: (id: string, patch: Partial<RocketComponent>, label: string): void => {
      gesture.update(label, `edit:${id}:${Object.keys(patch).sort().join(',')}`, (project) => ({
        ...project,
        vehicle: { ...project.vehicle, components: project.vehicle.components.map((x) => (x.id === id ? ({ ...x, ...keepTubeWall(x, patch) } as RocketComponent) : x)) },
      }));
    },
    clearComponentField: (id: string, field: string, label: string): void => committed.clearComponentField(id, field, label),
  };
  const c = s.design.vehicle.components.find((x) => x.id === s.selectedId);
  const changes = useChanges();
  const stab = useStability();
  const liftoff = useLiftoffStability();
  const committedStab = useCommittedStability();
  const units = useUnits();
  const lengthAnchor = useRef<TubeAnchor | null>(null);
  const [draftName, setDraftName] = useState(c?.name ?? '');
  useEffect(() => { setDraftName(c?.name ?? ''); }, [c?.id, c?.name]);
  useEffect(() => { lengthAnchor.current = null; }, [c?.id]);
  if (!c) return (
    <div className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }}>
      <div className="p-4 text-[12.5px]" style={{ color: C.muted }}>Select a part in the tree or the 3D view.</div>
    </div>
  );
  const committedPart = s.committed?.design.vehicle.components.find((x) => x.id === c.id) as unknown as Record<string, unknown> | undefined;
  const rec = c as unknown as Record<string, unknown>;
  const componentIndex = s.design.vehicle.components.findIndex((x) => x.id === c.id);
  const axialBounds = parentAxialBounds(s.design.vehicle.components, componentIndex, c);
  const offsetViolation = axialBounds !== null && Number(rec.axialOffset) > axialBounds.offsetMax + 1e-9;
  const axialOverrun = axialBounds !== null && offsetViolation ? show(Number(rec.axialOffset) - axialBounds.offsetMax, 'len', units) : null;
  const diameterViolation = c.type === 'bodytube' && c.innerDiameter > 0 && c.innerDiameter >= c.outerDiameter;
  const tipRadiusValue = rec.tipRadius === undefined ? undefined : Number(rec.tipRadius);
  const tipRadiusOutOfRange = c.type === 'nosecone' && tipRadiusValue !== undefined
    && (!(tipRadiusValue >= 0) || tipRadiusValue > c.baseDiameter);
  const tubeChildren = c.type === 'bodytube' ? tubeChildEnds(s.design.vehicle.components, componentIndex) : [];
  const tubeLengthMin = c.type === 'bodytube' ? tubeLengthFloor(s.design.vehicle.components, componentIndex) : 0;
  const tubeOverhang = c.type === 'bodytube' ? tubeChildren.filter((child) => child.end > c.length + 1e-9) : [];
  const softBounds = recommendedPartBounds(c, s.design.vehicle);
  const sanity = evaluateGeometrySanity(s.design.vehicle, s.motor());
  const partSanityFindings = sanity.findings.filter((finding) => (
    finding.componentId === c.id
    || (finding.componentId === undefined && (c.type === 'bodytube' || c.type === 'nosecone' || c.type === 'transition'))
  ));
  const partSanityErrors = partSanityFindings.filter((f) => f.severity === 'error');
  const partSanityWarnings = partSanityFindings.filter((f) => f.severity === 'warning');
  const fieldMin = (f: Spec): number | undefined => {
    if (c.type !== 'bodytube') return f.min;
    if (f.field === 'outerDiameter') return Math.max(f.min ?? 0.01, minTubeOuterDiameter(c));
    if (f.field === 'length') return Math.max(f.min ?? 0.02, tubeLengthMin);
    return f.min;
  };
  const fieldMax = (f: Spec): number | undefined => {
    if (c.type === 'bodytube' && f.field === 'length') return Math.max(f.max ?? 6, tubeLengthMin);
    if (c.type === 'bodytube' && f.field === 'innerDiameter') return Math.min(f.max ?? 1, Math.max(0, c.outerDiameter - 0.0005));
    if (f.field === 'axialOffset' && axialBounds !== null) return Math.min(f.max ?? axialBounds.offsetMax, axialBounds.offsetMax);
    return f.max;
  };
  const len = (v: number): string => { const d = show(v, 'len', units); return `${d.text} ${d.unit}`; };
  /** Why a bound exists, said beside the field when a typed value is limited. */
  const minReasonFor = (f: Spec): string | undefined => {
    if (c.type === 'bodytube' && f.field === 'outerDiameter' && c.innerDiameter > 0) return `the ${len((c.outerDiameter - c.innerDiameter) / 2)} wall leaves no room inside a smaller tube; make the wall thinner with the inner diameter`;
    if (c.type === 'bodytube' && f.field === 'length' && tubeLengthMin > (f.min ?? 0)) return `parts attached to this tube reach ${len(tubeLengthMin)} from its front`;
    return f.min === undefined ? undefined : `the smallest allowed is ${f.kind === 'len' ? len(f.min) : String(f.min)}`;
  };
  const maxReasonFor = (f: Spec): string | undefined => {
    if (c.type === 'bodytube' && f.field === 'innerDiameter') return `the inner diameter must be smaller than the outer diameter (${len(c.outerDiameter)})`;
    if (f.field === 'axialOffset' && axialBounds !== null) return `further aft, the part would stick out past the end of ${axialBounds.parent.name}`;
    return f.max === undefined ? undefined : `the largest allowed is ${f.kind === 'len' ? len(f.max) : String(f.max)}`;
  };
  /**
   * Values that are allowed but probably a units slip (mm vs in, g vs kg):
   * said beside the field, never changed.
   */
  const radius = c.type === 'nosecone' ? c.baseDiameter / 2 : c.type === 'transition' ? Math.max(c.foreDiameter, c.aftDiameter) / 2 : c.type === 'bodytube' ? c.outerDiameter / 2 : 0;
  const wall = c.type === 'nosecone' || c.type === 'transition' ? c.wallThickness : c.type === 'bodytube' && c.innerDiameter > 0 ? (c.outerDiameter - c.innerDiameter) / 2 : undefined;
  const thickWall = wall !== undefined && radius > 0 && wall > 0.25 * radius;
  const sliderStepFor = (f: Spec): number => {
    const metric = f.sliderStepMetric ?? (f.kind === 'len' ? 1 : f.kind === 'mass' ? 0.005 : 0.01);
    const imperial = f.sliderStepImperial ?? (f.kind === 'len' ? 0.05 : f.kind === 'mass' ? 0.01 : 0.01);
    return units === 'metric' ? metric : imperial;
  };
  const warning = (text: string) => (
    <p role="status" data-invalid-geometry="true" className="mt-1 text-[11px]" style={{ color: C.changed }}>{text}</p>
  );
  const isChanged = (f: string) => changes.some((ch) => ch.partId === c.id && ch.field === f);
  /**
   * Every body-tube length edit (typed, scrub, nudge, slider) goes through
   * here: the length and every attached fin set are written in one undoable edit, with
   * the fin offsets measured from the gesture-start anchor so steps cannot
   * drift.
   */
  const stageTubeLength = (
    next: number,
    anchor: TubeAnchor | null = lengthAnchor.current ?? captureTubeAnchor(s.design.vehicle.components, componentIndex),
  ): void => {
    if (anchor === null) return;
    gesture.update(`${c.name} · Length`, `edit:${c.id}:length`, (project) => {
      const idx = project.vehicle.components.findIndex((x) => x.id === c.id);
      if (idx < 0) return project;
      const patches = tubeLengthPatches(project.vehicle.components, idx, anchor, next);
      const byId = new Map(patches.map((entry) => [entry.id, entry.patch]));
      return {
        ...project,
        vehicle: { ...project.vehicle, components: project.vehicle.components.map((x) => (byId.has(x.id) ? ({ ...x, ...byId.get(x.id) } as RocketComponent) : x)) },
      };
    });
  };
  /** Gesture boundaries keep the length row's anchor stable for a whole drag. */
  const lengthGesture = {
    onGestureStart: (): void => {
      if (lengthAnchor.current === null) {
        lengthAnchor.current = captureTubeAnchor(s.design.vehicle.components, componentIndex);
      }
    },
    onGestureEnd: (): void => {
      lengthAnchor.current = null;
    },
  };
  const revert = (f: string) => {
    if (!committedPart) return;
    if (c.type === 'bodytube' && f === 'length') {
      const committedLength = committedPart.length;
      if (typeof committedLength === 'number') {
        // The length edit moved the fins, so reverting it restores both.
        stageTubeLength(committedLength, captureTubeAnchor(s.design.vehicle.components, componentIndex));
      }
      return;
    }
    const source = f === 'massOverride' ? { massOverrideSource: committedPart.massOverrideSource } : {};
    s.setComponent(c.id, { [f]: committedPart[f], ...source } as Partial<RocketComponent>, `Revert ${f}`);
  };
  const optionalNumber = (
    field: string,
    label: string,
    kind: Kind,
    seed: number,
    min: number,
    max: number,
    hint: string,
    extra?: { digits?: number; step?: number },
  ) => {
    const value = rec[field] === undefined ? undefined : Number(rec[field]);
    const sliderStep = kind === 'len' ? (units === 'metric' ? 0.1 : 0.005) : 0.0001;
    return (
      <FieldRow
        key={field}
        label={label}
        changed={isChanged(field)}
        onRevert={() => revert(field)}
        hint={hint}
        below={value === undefined ? undefined : (
          <SliderField
            value={value}
            kind={kind}
            min={min}
            max={max}
            step={sliderStep}
            digits={extra?.digits}
            ariaLabel={`${label} slider`}
            onChange={(v) => s.setComponent(c.id, { [field]: v } as Partial<RocketComponent>, `${c.name} · ${label}`)}
          />
        )}
      >
        {value === undefined
          ? <button
              aria-label={`Add ${label}`}
              onClick={() => s.setComponent(c.id, { [field]: seed } as Partial<RocketComponent>, `${c.name} · ${label}`)}
              className="rounded px-2 py-1 text-[11.5px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.muted }}
            >Add</button>
          : <span className="flex items-center gap-1">
              <NumberField
                value={value}
                kind={kind}
                min={min}
                max={max}
                digits={extra?.digits}
                step={extra?.step}
                onChange={(v) => s.setComponent(c.id, { [field]: v } as Partial<RocketComponent>, `${c.name} · ${label}`)}
              />
              <button
                aria-label={`Clear ${label}`}
                onClick={() => s.clearComponentField(c.id, field, `${c.name} · Clear ${label}`)}
                className="text-[11px]"
                style={{ color: C.dim }}
                title="None"
              >×</button>
            </span>}
      </FieldRow>
    );
  };
  const row = stab?.rows.find((r) => r.partId === c.id);
  // The material-and-size mass, from the committed run's stability when the part had no override there.
  const committedRow = committedStab?.rows.find((r) => r.partId === c.id);
  const modeledMass = committedRow && committedRow.mass.confidence !== 'measured' ? committedRow.mass.value : null;
  const I = PART_ICON[c.type];
  const staging = s.design.vehicle.staging && s.design.vehicle.staging.stages.length >= 2 ? s.design.vehicle.staging : null;
  const isBoosterPart = staging !== null && staging.stages.findIndex((st) => st.componentIds.includes(c.id)) > 0;
  const hasLaunchHardware = c.type === 'bodytube' && (
    c.railGuideDiameter !== undefined
    || c.railGuideHeight !== undefined
    || c.launchLugDiameter !== undefined
    || c.launchShoeArea !== undefined
  );

  const commitName = () => {
    const trimmed = draftName.trim();
    if (!trimmed) { setDraftName(c.name); return; }
    if (trimmed !== c.name) s.setComponent(c.id, { name: trimmed } as Partial<RocketComponent>, `Rename ${c.name} → ${trimmed}`);
  };
  const DEFAULT_NOSE_LABELS: Record<string, string> = {
    ogive: 'Ogive Nosecone',
    secantogive: 'Secant Ogive Nosecone',
    vonkarman: 'Von Kármán Nosecone',
    lvhaack: 'LV-Haack Nosecone',
    powerlaw: 'Power Law Nosecone',
    conical: 'Conical Nosecone',
    parabolic: 'Parabolic Nosecone',
    elliptical: 'Elliptical Nosecone',
  };
  const DEFAULT_INTERNAL_NAMES = new Set<string>([...Object.values(INTERNAL_PART_LABELS), 'Internal part']);

  return (
    <div onPointerDownCapture={gesture.start} className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }}>
      <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md" style={{ background: 'rgba(110,231,247,0.08)' }}><I size={15} color={C.accent} /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[11px]" style={{ color: C.dim }}>{TYPE_LABEL[c.type]}</div>
          <input
            type="text"
            aria-label="Part name"
            title="Click to rename this part"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.currentTarget.blur(); }
              else if (e.key === 'Escape') { setDraftName(c.name); e.currentTarget.blur(); }
            }}
            className="w-full truncate rounded bg-transparent px-1 -ml-1 text-[14px] font-medium outline-none hover:bg-[var(--c-hover)] focus:bg-[var(--c-sunken)] focus:ring-1 focus:ring-[var(--c-accent)]"
            style={{ color: C.fg }}
          />
        </div>
      </div>
      {isBoosterPart && <StagingInspectorSection componentId={c.id} />}

      {(c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset' || c.type === 'freeformfinset') && (
        <InspectorSection title="Count">
          <FieldRow label="Fins" changed={isChanged('finCount')} onRevert={() => revert('finCount')}>
            <Segmented value={c.finCount} onChange={(v) => s.setComponent(c.id, { finCount: v } as Partial<RocketComponent>, `${c.name} · Fin count`)} options={[3, 4, 5, 6].map((n) => ({ value: n, label: String(n) }))} />
          </FieldRow>
        </InspectorSection>
      )}
      {c.type === 'freeformfinset' && (
        <InspectorSection title="Planform outline">
          <FreeformPointsEditor points={c.points} onChange={(points) => s.setComponent(c.id, { points } as Partial<RocketComponent>, `${c.name} · Outline`)} />
        </InspectorSection>
      )}
      {c.type === 'nosecone' && (
        <InspectorSection title="Shape">
          <FieldRow label="Profile" changed={isChanged('shape')} onRevert={() => revert('shape')}>
            <SelectField
              value={c.shape}
              width={150}
              onChange={(v) => {
                const patch: Record<string, unknown> = { shape: v };
                if (v === 'powerlaw' && c.shapeParameter === undefined) patch.shapeParameter = 0.5;
                if (v === 'secantogive' && c.ogiveRadiusRatio === undefined) patch.ogiveRadiusRatio = 1.5;
                if (Object.values(DEFAULT_NOSE_LABELS).includes(c.name) || c.name === 'Tangent Ogive Nosecone') {
                  patch.name = DEFAULT_NOSE_LABELS[v] ?? c.name;
                }
                s.setComponent(c.id, patch as Partial<RocketComponent>, `${c.name} · Profile`);
              }}
              options={[
                { value: 'ogive', label: 'Tangent Ogive' },
                { value: 'secantogive', label: 'Secant Ogive' },
                { value: 'vonkarman', label: 'Von Kármán' },
                { value: 'lvhaack', label: 'LV-Haack' },
                { value: 'powerlaw', label: 'Power Law' },
                { value: 'conical', label: 'Conical' },
                { value: 'parabolic', label: 'Parabolic' },
                { value: 'elliptical', label: 'Elliptical' },
              ]}
            />
          </FieldRow>
          {c.shape === 'powerlaw' && (
            <FieldRow
              label="Power exponent n"
              changed={isChanged('shapeParameter')}
              onRevert={() => revert('shapeParameter')}
              hint="Power Law exponent n in [0, 1] (r(x) = R · (x/L)^n). 0.5 is parabolic, 0.75 minimizes wave drag, 1.0 is conical."
              below={(
                <div className="space-y-1">
                  <SliderField
                    value={c.shapeParameter ?? 0.5}
                    kind="raw"
                    min={0}
                    max={1}
                    step={0.05}
                    digits={2}
                    ariaLabel="Power exponent n slider"
                    onChange={(v) => s.setComponent(c.id, { shapeParameter: v } as Partial<RocketComponent>, `${c.name} · Power exponent n`)}
                  />
                  <div className="flex flex-wrap items-center gap-1">
                    {[{ v: 0.5, label: '0.5 Parabolic' }, { v: 0.75, label: '0.75 Min Drag' }].map((preset) => {
                      const active = Math.abs((c.shapeParameter ?? 0.5) - preset.v) < 1e-6;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => s.setComponent(c.id, { shapeParameter: preset.v } as Partial<RocketComponent>, `${c.name} · Power exponent n`)}
                          className="rounded px-1.5 py-0.5 font-geist-mono text-[10px] hover:bg-[var(--c-hover)]"
                          style={{
                            border: `1px solid ${active ? C.accent : C.line}`,
                            color: active ? C.accent : C.muted,
                            background: active ? `color-mix(in srgb, ${C.accent} 10%, transparent)` : C.sunken,
                          }}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10.5px] leading-snug" style={{ color: C.dim }}>
                    r(x) = R·(x/L)ⁿ — 0.5 parabolic, 0.75 min wave drag, 1.0 conical.
                  </p>
                </div>
              )}
            >
              <NumberField
                value={c.shapeParameter ?? 0.5}
                kind="raw"
                min={0}
                max={1}
                digits={2}
                step={0.05}
                onChange={(v) => s.setComponent(c.id, { shapeParameter: v } as Partial<RocketComponent>, `${c.name} · Power exponent n`)}
              />
            </FieldRow>
          )}
          {c.shape === 'secantogive' && (
            <FieldRow
              label="Ogive radius ratio k"
              changed={isChanged('ogiveRadiusRatio')}
              onRevert={() => revert('ogiveRadiusRatio')}
              hint="Ratio k = R_sec / R_tan >= 1.0. k = 1.0 matches a tangent ogive; larger k approaches conical."
              below={(
                <div className="space-y-1">
                  <SliderField
                    value={Math.min(10, c.ogiveRadiusRatio ?? 1.5)}
                    kind="raw"
                    min={1}
                    max={10}
                    step={0.1}
                    digits={2}
                    ariaLabel="Ogive radius ratio k slider"
                    onChange={(v) => s.setComponent(c.id, { ogiveRadiusRatio: v } as Partial<RocketComponent>, `${c.name} · Ogive radius ratio k`)}
                  />
                  <div className="flex flex-wrap items-center gap-1">
                    {[{ v: 1.0, label: '1.0 Tangent' }, { v: 1.5, label: '1.5' }, { v: 2.0, label: '2.0' }].map((preset) => {
                      const active = Math.abs((c.ogiveRadiusRatio ?? 1.5) - preset.v) < 1e-6;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => s.setComponent(c.id, { ogiveRadiusRatio: preset.v } as Partial<RocketComponent>, `${c.name} · Ogive radius ratio k`)}
                          className="rounded px-1.5 py-0.5 font-geist-mono text-[10px] hover:bg-[var(--c-hover)]"
                          style={{
                            border: `1px solid ${active ? C.accent : C.line}`,
                            color: active ? C.accent : C.muted,
                            background: active ? `color-mix(in srgb, ${C.accent} 10%, transparent)` : C.sunken,
                          }}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10.5px] leading-snug" style={{ color: C.dim }}>
                    k = R_sec / R_tan — 1.0 tangent ogive, larger k approaches conical.
                  </p>
                </div>
              )}
            >
              <NumberField
                value={c.ogiveRadiusRatio ?? 1.5}
                kind="raw"
                min={1}
                max={20}
                digits={2}
                step={0.1}
                onChange={(v) => s.setComponent(c.id, { ogiveRadiusRatio: v } as Partial<RocketComponent>, `${c.name} · Ogive radius ratio k`)}
              />
            </FieldRow>
          )}
          <FieldRow
            label="Nose tip radius"
            changed={isChanged('tipRadius')}
            onRevert={() => revert('tipRadius')}
            hint="Blunt tip radius, used only by the built-up method above about Mach 0.9. It does not change the drawn nose, the mass or the legacy model. Absent is a sharp tip."
          >
            {rec.tipRadius === undefined
              ? <button
                  aria-label="Add Nose tip radius"
                  onClick={() => s.setComponent(c.id, { tipRadius: 0.001 } as Partial<RocketComponent>, `${c.name} · Nose tip radius`)}
                  className="rounded px-2 py-1 text-[11.5px] hover:bg-[var(--c-hover)]"
                  style={{ border: `1px solid ${C.line}`, color: C.muted }}
                >Add</button>
              : <span className="flex items-center gap-1">
                  {/* No min/max: this field never clamps a typed value. */}
                  <NumberField
                    value={Number(rec.tipRadius)}
                    kind="len"
                    onChange={(v) => s.setComponent(c.id, { tipRadius: v } as Partial<RocketComponent>, `${c.name} · Nose tip radius`)}
                  />
                  <button
                    aria-label="Clear Nose tip radius"
                    onClick={() => s.clearComponentField(c.id, 'tipRadius', `${c.name} · Clear Nose tip radius`)}
                    className="text-[11px]"
                    style={{ color: C.dim }}
                    title="None"
                  >×</button>
                </span>}
          </FieldRow>
          {tipRadiusOutOfRange && warning(
            'This nose tip radius is outside what the engine accepts (0 to the nose base diameter). Stability, aero curves and flights are refused until it is corrected or cleared.',
          )}
        </InspectorSection>
      )}
      {c.type === 'transition' && (
        <InspectorSection title="Shape">
          <FieldRow label="Profile" changed={isChanged('shape')} onRevert={() => revert('shape')}>
            <SelectField
              value={c.shape ?? 'conical'}
              width={150}
              onChange={(v) => s.setComponent(c.id, { shape: v as TransitionShape } as Partial<RocketComponent>, `${c.name} · Profile`)}
              options={[
                { value: 'conical', label: 'Conical' },
                { value: 'ogive', label: 'Ogive' },
                { value: 'parabolic', label: 'Parabolic' },
                { value: 'haack', label: 'Haack' },
                { value: 'elliptical', label: 'Elliptical' },
              ]}
            />
          </FieldRow>
          <p className="mt-1 text-[10.5px] leading-snug" style={{ color: C.dim }}>
            Curved boattails use smooth pressure-drag calibration under Astraea 1.1 RANS; conical uses the juncture-aware conical law.
          </p>
        </InspectorSection>
      )}

      {partSanityErrors.length > 0 && (
        <div
          role="alert"
          data-geometry-sanity="error"
          className="mx-3 mt-2 rounded px-2.5 py-2 text-[11.5px] leading-snug"
          style={{ color: C.bad, background: `color-mix(in srgb, ${C.bad} 9%, ${C.panel})`, border: `1px solid color-mix(in srgb, ${C.bad} 35%, transparent)` }}
        >
          <div className="font-medium">Invalid part sizing</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {partSanityErrors.map((f) => <li key={`${f.code}:${f.field ?? ''}:${f.message}`}>{f.message}</li>)}
          </ul>
        </div>
      )}
      {partSanityWarnings.length > 0 && (
        <div
          role="status"
          data-geometry-sanity="warning"
          className="mx-3 mt-2 rounded px-2.5 py-2 text-[11.5px] leading-snug"
          style={{ color: C.warn, background: `color-mix(in srgb, ${C.warn} 8%, ${C.panel})`, border: `1px solid color-mix(in srgb, ${C.warn} 32%, transparent)` }}
        >
          <div className="font-medium">Outside realistic proportions</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {partSanityWarnings.map((f) => <li key={`${f.code}:${f.field ?? ''}:${f.message}`}>{f.message}</li>)}
          </ul>
        </div>
      )}
      {SPECS[c.type].map((sec) => (
        <InspectorSection key={sec.title} title={sec.title}>
          {sec.fields.map((f) => {
            const min = fieldMin(f) ?? 0;
            const max = fieldMax(f) ?? 1;
            const currentVal = Number(rec[f.field] ?? 0);
            const soft = softBounds[f.field];
            const sliderMin = soft
              ? Math.max(min, Math.min(soft.min, Number.isFinite(currentVal) ? currentVal : soft.min))
              : min;
            const sliderMax = soft
              ? Math.min(max, Math.max(soft.max, Number.isFinite(currentVal) ? currentVal : soft.max))
              : max;
            const anchored = c.type === 'bodytube' && f.field === 'length';
            const stage = anchored
              ? stageTubeLength
              : c.type === 'parachute' && f.field === 'diameter'
                ? (v: number) => {
                  const nextName = renamedChuteForDiameter(c.name, c.diameter, v, units);
                  const patch: Partial<ParachuteComponent> = nextName ? { diameter: v, name: nextName } : { diameter: v };
                  s.setComponent(c.id, patch as Partial<RocketComponent>, `${c.name} · ${f.label}`);
                }
                : (v: number) => s.setComponent(c.id, { [f.field]: v } as Partial<RocketComponent>, `${c.name} · ${f.label}`);
            const parentStart = axialBounds ? stab?.parts.find((p) => p.id === axialBounds.parent.id)?.axialStart : undefined;
            const fromNose = parentStart !== undefined && Number.isFinite(parentStart) ? parentStart + currentVal : undefined;
            const liftoffMargin = liftoff?.margin.value;
            const finSpanSensitivityHint = (c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset')
              && f.field === 'span'
              && liftoffMargin !== undefined
              && Number.isFinite(liftoffMargin)
              && (liftoffMargin < MARGIN_MIN + 0.3 || liftoffMargin > MARGIN_MAX - 0.3)
              ? 'Fin span strongly shifts CP — small changes move static margin quickly.'
              : undefined;
            const fieldHint = f.field === 'axialOffset' && axialBounds !== null
              ? `Measured aft from the front edge of ${axialBounds.parent.name} (length ${len(axialBounds.parent.length)}).`
              : finSpanSensitivityHint;
            const axialContext = f.field === 'axialOffset' && axialBounds !== null ? (
              <p className="mt-0.5 text-[10.5px] leading-snug" style={{ color: C.dim }} data-axial-context="true">
                In <span style={{ color: C.muted }}>{axialBounds.parent.name}</span> (0–{len(axialBounds.parent.length)}){fromNose !== undefined ? ` · ${len(fromNose)} from nose tip` : ''}
              </p>
            ) : null;
            return (
              <FieldRow
                key={f.field}
                label={f.label}
                hint={fieldHint}
                changed={isChanged(f.field)}
                onRevert={() => revert(f.field)}
                below={(
                  <>
                    <SliderField value={currentVal} kind={f.kind} min={sliderMin} max={sliderMax} step={sliderStepFor(f)} digits={f.digits} ariaLabel={`${f.label} slider`} onChange={stage} {...(anchored ? lengthGesture : {})} />
                    {axialContext}
                  </>
                )}
              >
                <NumberField value={currentVal} kind={f.kind} min={min} max={max} digits={f.digits} step={f.step} onChange={stage} minReason={minReasonFor(f)} maxReason={maxReasonFor(f)} {...(anchored ? lengthGesture : {})} />
              </FieldRow>
            );
          })}
          {thickWall && sec.fields.some((f) => f.field === 'wallThickness' || f.field === 'innerDiameter') && warning(
            `The wall is ${len(wall!)} thick, over a quarter of the ${len(radius)} radius. That is unusual for a rocket; check the units.`,
          )}
          {sec.fields.some((f) => f.field === 'axialOffset') && axialBounds && axialOverrun && warning(
            `The part extends ${axialOverrun.text} ${axialOverrun.unit} past the end of ${axialBounds.parent.name}. Move it forward or lengthen the tube.`,
          )}
          {sec.fields.some((f) => f.field === 'innerDiameter') && diameterViolation && warning('Inner diameter must be smaller than the outer diameter.')}
          {c.type === 'bodytube' && sec.fields.some((f) => f.field === 'length') && tubeOverhang.length > 0 && warning(
            `These parts extend past this tube's end: ${tubeOverhang.map((child) => child.component.name).join(', ')}. Increase the length.`,
          )}
        </InspectorSection>
      ))}

      {c.type === 'internal' && (
        <div className="px-4 py-2 text-[12px]" data-internal-kind>
          <label className="flex items-center justify-between gap-2">
            <span style={{ color: C.muted }}>Part kind</span>
            <SelectField ariaLabel="Internal part kind" width={170} value={c.part} options={INTERNAL_PART_KINDS.map((k) => ({ value: k, label: INTERNAL_PART_LABELS[k] }))} onChange={(v) => {
              const part = v as InternalPartKind;
              const annular = part !== 'shockcord' && part !== 'streamer';
              s.setComponent(c.id, {
                part,
                ...(DEFAULT_INTERNAL_NAMES.has(c.name) ? { name: INTERNAL_PART_LABELS[part] } : {}),
                ...(part !== 'innertube' && c.isMotorMount ? { isMotorMount: false } : {}),
                ...(annular ? { outerDiameter: c.outerDiameter ?? 0.05, innerDiameter: part === 'bulkhead' ? 0 : (c.innerDiameter ?? 0) } : { mass: c.mass ?? 0.05 }),
              } as Partial<RocketComponent>, `${c.name} · Kind`);
            }} />
          </label>
          <p className="mt-1 text-[11px] leading-relaxed" style={{ color: C.dim }}>
            {c.part === 'shockcord' || c.part === 'streamer'
              ? 'Carries its declared mass. Internal parts move the CG and inertia; they never change drag or CP.'
              : 'Mass comes from the material and the annulus (outer and inner diameter, length) in the engine. Internal parts move the CG; they never change drag or CP.'}
          </p>
        </div>
      )}
      {c.type === 'parachute' && <ParachuteRole chute={c} components={s.design.vehicle.components} staging={s.design.vehicle.staging} mainDeployAltitudeM={s.design.options.mainDeployAltitudeAGL} units={units} changed={isChanged('deployRole')} onRevert={() => revert('deployRole')} onRoleChange={(role) => s.setComponent(c.id, { deployRole: role } as Partial<RocketComponent>, `${c.name} · Role`)} />}
      {c.type === 'parachute' && (
        <InspectorSection title="Packing">
          <FieldRow label="Packed length" changed={isChanged('packedLengthM')} onRevert={() => revert('packedLengthM')} hint="Length of the folded, packed chute. Recovery uses it to check that everything fits in the bay; without it the fit is unknown.">
            <OptionalNumberField value={c.packedLengthM} kind="len" min={0.001} max={3} ariaLabel="Packed length" onChange={(v) => s.setComponent(c.id, { packedLengthM: v } as Partial<RocketComponent>, `${c.name} · Packed length`)} onClear={() => s.clearComponentField(c.id, 'packedLengthM', `${c.name} · Clear packed length`)} />
          </FieldRow>
          <FieldRow label="Packed diameter" changed={isChanged('packedDiameterM')} onRevert={() => revert('packedDiameterM')} hint="Diameter of the packed chute; used for the bay drawing.">
            <OptionalNumberField value={c.packedDiameterM} kind="len" min={0.001} max={1} ariaLabel="Packed diameter" onChange={(v) => s.setComponent(c.id, { packedDiameterM: v } as Partial<RocketComponent>, `${c.name} · Packed diameter`)} onClear={() => s.clearComponentField(c.id, 'packedDiameterM', `${c.name} · Clear packed diameter`)} />
          </FieldRow>
          {c.packedLengthM === undefined && <p className="mt-1 text-[11px]" style={{ color: C.muted }}>Measure the packed chute and enter its length; until then Recovery cannot say whether the bay fits.</p>}
        </InspectorSection>
      )}

      {(c.type === 'bodytube' || (c.type === 'internal' && c.part === 'innertube')) && (
        <InspectorSection title="Motor mount">
          <FieldRow label="Holds the motor" changed={isChanged('isMotorMount')} onRevert={() => revert('isMotorMount')}>
            <Segmented size="sm" value={c.isMotorMount ? 'yes' : 'no'} onChange={(v) => s.setComponent(c.id, { isMotorMount: v === 'yes' } as Partial<RocketComponent>, `${c.name} · Motor mount`)} options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]} />
          </FieldRow>
          {c.type === 'internal' && c.part === 'innertube' && (
            <p className="mt-1 text-[11px] leading-relaxed" style={{ color: C.dim }}>
              Mark this inner tube as the motor mount so Motor fit checks against its bore instead of the outer airframe tube.
            </p>
          )}
        </InspectorSection>
      )}

      {c.type === 'bodytube' && (
        <InspectorSection key={`launch-hw-${c.id}`} title="Launch hardware" defaultOpen={hasLaunchHardware}>
          {optionalNumber('railGuideDiameter', 'Rail guide diameter', 'len', 0.006, 0.0001, 0.1, 'Rail-guide button diameter; absent = no rail guide.')}
          {optionalNumber('railGuideHeight', 'Rail guide height', 'len', 0.004, 0.0001, 0.1, 'Rail-guide button height above the tube surface; absent = none.')}
          {optionalNumber('launchLugDiameter', 'Launch lug diameter', 'len', 0.008, 0.0001, 0.2, 'Launch-lug diameter; absent = no launch lug.')}
          {optionalNumber('launchShoeArea', 'Launch shoe area', 'raw', 0.0009, 0.000001, 0.1, 'Launch-shoe frontal area in square metres (m²); absent = no launch shoe.', { digits: 6, step: 0.0001 })}
        </InspectorSection>
      )}

      {c.type === 'trapezoidfinset' && (
        <InspectorSection title="Airfoil">
          <FieldRow label="Airfoil section" changed={isChanged('airfoilSection')} onRevert={() => revert('airfoilSection')} hint="Section used by the calibrated drag method; absent derives it from the cross-section (airfoil maps to Subsonic NACA).">
            <SelectField
              value={c.airfoilSection ?? ''}
              width={170}
              ariaLabel="Airfoil section"
              onChange={(v) => s.setComponent(c.id, { airfoilSection: v === '' ? undefined : v } as Partial<RocketComponent>, `${c.name} · Airfoil section`)}
              options={[
                { value: '', label: 'From cross-section' },
                ...AIRFOIL_SECTION_NAMES.map((name) => ({ value: name, label: name })),
              ]}
            />
          </FieldRow>
          {optionalNumber('leadingEdgeBevel', 'Leading-edge bevel', 'len', 0.001, 0, 0.05, 'Leading-edge bevel depth; absent = 0.')}
          {optionalNumber('trailingEdgeBevel', 'Trailing-edge bevel', 'len', 0.001, 0, 0.05, 'Trailing-edge bevel depth, applied above Mach 1; absent = 0.')}
          {optionalNumber('leadingEdgeRadius', 'Leading-edge radius', 'len', 0.001, 0, 0.05, 'Leading-edge rounding radius; absent = 0.')}
        </InspectorSection>
      )}

      <InspectorSection title="Material and mass">
        {c.type !== 'masscomponent' && c.type !== 'parachute' && (
          <FieldRow label="Material" changed={isChanged('materialId')} onRevert={() => revert('materialId')}>
            <SelectField value={c.materialId} width={150} onChange={(v) => s.setComponent(c.id, { materialId: v } as Partial<RocketComponent>, `${c.name} · Material`)} options={Object.values(STANDARD_MATERIALS).map((m) => ({ value: m.id, label: m.name }))} />
          </FieldRow>
        )}
        <FieldRow
          label={c.massOverrideSource ? 'Mass from imported file' : 'Weighed mass'}
          changed={isChanged('massOverride')}
          onRevert={() => revert('massOverride')}
          hint={c.massOverrideSource ? "Worked out from the density in the imported file, so it does not follow size changes. Type a weighed mass, or clear it to use the catalog material." : "Enter a weighed mass to replace the computed one. Weighed masses count as measured."}
          below={c.massOverride === undefined ? undefined : (
            <SliderField
              value={c.massOverride}
              kind="mass"
              min={0}
              max={200}
              step={units === 'metric' ? 0.005 : 0.01}
              ariaLabel="Weighed mass slider"
              onChange={(v) => s.setComponent(c.id, { massOverride: v } as Partial<RocketComponent>, `${c.name} · Weighed mass`)}
            />
          )}
        >
          {c.massOverride === undefined
            ? <button onClick={() => s.setComponent(c.id, { massOverride: row?.mass.value ?? 0.1 } as Partial<RocketComponent>, `${c.name} · Weighed mass`)} className="rounded px-2 py-1 text-[11.5px] hover:bg-[var(--c-hover)]" style={{ border: `1px solid ${C.line}`, color: C.muted }}>Enter weighed</button>
            : <span className="flex items-center gap-1"><NumberField value={c.massOverride} kind="mass" min={0} max={200} onChange={(v) => s.setComponent(c.id, { massOverride: v } as Partial<RocketComponent>, `${c.name} · Weighed mass`)} /><button onClick={() => s.clearComponentField(c.id, 'massOverride', `${c.name} · Clear weighed mass`)} className="text-[11px]" style={{ color: C.dim }} title="Use computed mass">×</button></span>}
        </FieldRow>
        {row && c.massOverride !== undefined && row.mass.confidence === 'measured' && modeledMass !== null && modeledMass > 0 && (c.massOverride > 5 * modeledMass || c.massOverride < 0.2 * modeledMass) && warning(
          `The weighed mass is ${(c.massOverride / modeledMass).toFixed(1)}× what the material and size give (${show(modeledMass, 'mass', units).text} ${show(modeledMass, 'mass', units).unit}). Check the units (${units === 'imperial' ? 'oz vs lb' : 'g vs kg'}).`,
        )}
        {row && (
          <div className="mt-2 grid grid-cols-2 gap-3 rounded-md p-2.5" style={{ background: C.sunken }}>
            <div><div className="text-[10.5px]" style={{ color: C.dim }}>Mass</div><ResultValue r={row.mass} label={`${c.name} mass`} /></div>
            <div><div className="text-[10.5px]" style={{ color: C.dim }}>CG from nose</div><ResultValue r={row.cg} kind="len" label={`${c.name} CG`} /></div>
            {row.cp && <div><div className="text-[10.5px]" style={{ color: C.dim }}>CP from nose</div><ResultValue r={row.cp} kind="len" label={`${c.name} CP`} /></div>}
            {row.cnAlpha.value > 0 && <div><div className="text-[10.5px]" style={{ color: C.dim }}>CNα share</div><span className="font-geist-mono text-[13px]">{row.contributionPct.toFixed(1)}%</span></div>}
          </div>
        )}
      </InspectorSection>

      {(c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset') && <FlutterInspector />}
      {c.type === 'freeformfinset' && (
        <InspectorSection title="Fin flutter">
          <div className="text-[11.5px] leading-relaxed" style={{ color: C.muted }}>Not computed. NACA TN-4197 flutter speed is defined for a trapezoidal planform and Astraea does not substitute an equivalent one for a freeform outline.</div>
        </InspectorSection>
      )}
      {staging !== null && !isBoosterPart && (
        <StagingInspectorSection componentId={c.id} />
      )}
      {extra}
    </div>
  );
}

function StagingInspectorSection({ componentId }: { componentId: string }) {
  const s = useWS();
  const units = useUnits();
  const staging = s.design.vehicle.staging;
  if (!staging || staging.stages.length < 2) return null;
  const sustainer = staging.stages[0];
  const booster = staging.stages[staging.stages.length - 1];
  const currentStageIdx = staging.stages.findIndex((st) => st.componentIds.includes(componentId));
  const motorList = Object.values(s.motors);

  const committedStaging = s.committed?.design.vehicle.staging;
  const sameStageCount = committedStaging !== undefined && committedStaging.stages.length === staging.stages.length;
  const committedSustainer = sameStageCount ? committedStaging.stages[0] : undefined;
  const committedBooster = sameStageCount ? committedStaging.stages[committedStaging.stages.length - 1] : undefined;
  const stageChanged = sameStageCount
    && committedStaging.stages.findIndex((st) => st.componentIds.includes(componentId)) !== currentStageIdx;
  const motorChanged = committedSustainer !== undefined && (sustainer.motor?.id ?? '') !== (committedSustainer.motor?.id ?? '');
  const sepChanged = committedBooster !== undefined && Math.abs(booster.separationDelayS - committedBooster.separationDelayS) > 1e-9;
  const ignChanged = committedSustainer !== undefined && Math.abs(sustainer.ignitionDelayS - committedSustainer.ignitionDelayS) > 1e-9;
  const tiltChanged = committedSustainer !== undefined && sustainer.maxIgnitionTiltDeg !== committedSustainer.maxIgnitionTiltDeg;

  const boosterIds = new Set(booster.componentIds);
  const boosterChutes = s.design.vehicle.components.filter(
    (c): c is ParachuteComponent => c.type === 'parachute' && boosterIds.has(c.id),
  );
  const boosterTube = [...s.design.vehicle.components]
    .reverse()
    .find((c): c is BodyTubeComponent => c.type === 'bodytube' && boosterIds.has(c.id));

  const patchStages = (
    updater: (stages: NonNullable<typeof staging>['stages']) => NonNullable<typeof staging>['stages'],
    label: string,
  ) => {
    s.setVehicle({ staging: { ...staging, stages: updater(staging.stages) } }, label);
  };

  const addBoosterParachute = () => {
    const comps = s.design.vehicle.components;
    const id = nextComponentId(comps, 'parachute');
    const tubeLen = boosterTube?.length ?? 0.3;
    const newChute: ParachuteComponent = {
      id,
      name: 'Booster Parachute',
      type: 'parachute',
      diameter: 0.45,
      cd: 0.8,
      mass: 0.025,
      axialOffset: Math.min(0.05, Math.max(0, tubeLen - 0.05)),
      materialId: 'cardboard',
    };
    let lastBoosterIdx = -1;
    for (let i = comps.length - 1; i >= 0; i -= 1) {
      if (boosterIds.has(comps[i].id)) {
        lastBoosterIdx = i;
        break;
      }
    }
    const insertAt = lastBoosterIdx >= 0 ? lastBoosterIdx + 1 : comps.length;
    const nextComponents = [...comps.slice(0, insertAt), newChute, ...comps.slice(insertAt)];
    const nextStages = staging.stages.map((st, idx) =>
      idx === staging.stages.length - 1 ? { ...st, componentIds: [...st.componentIds, id] } : st,
    );
    s.setVehicle({ components: nextComponents, staging: { ...staging, stages: nextStages } }, 'Add booster parachute');
    s.set({ selectedId: id });
  };

  const switchBoosterToBallistic = () => {
    const removeIds = new Set(boosterChutes.map((ch) => ch.id));
    if (removeIds.size === 0) return;
    const nextComponents = s.design.vehicle.components.filter((c) => !removeIds.has(c.id));
    const nextStages = staging.stages.map((st, idx) =>
      idx === staging.stages.length - 1
        ? { ...st, componentIds: st.componentIds.filter((id) => !removeIds.has(id)) }
        : st,
    );
    s.setVehicle({ components: nextComponents, staging: { ...staging, stages: nextStages } }, 'Switch booster to ballistic');
    if (s.selectedId && removeIds.has(s.selectedId)) {
      const fallback = boosterTube?.id ?? nextStages.at(-1)?.componentIds[0] ?? nextComponents[0]?.id ?? null;
      s.set({ selectedId: fallback });
    }
  };

  const stageCount = staging.stages.length;
  const stageLabel = (idx: number, name: string) => {
    const stageNum = stageCount - idx;
    if (stageCount === 2) return name;
    return name.toLowerCase().includes(`stage ${stageNum}`) ? name : `Stage ${stageNum} · ${name}`;
  };

  return (
    <InspectorSection title={stageCount === 2 ? 'Two-stage staging' : `${stageCount}-stage staging`}>
      <FieldRow
        label="Part stage"
        changed={stageChanged}
        hint={
          stageCount === 2
            ? 'Assign this part to the Sustainer (upper stage) or Booster (Stage 1).'
            : `Assign this part to one of the ${stageCount} contiguous stages (Stage ${stageCount} at top down to Stage 1 booster).`
        }
      >
        <Segmented
          size="sm"
          value={String(currentStageIdx < 0 ? 0 : currentStageIdx)}
          onChange={(v) => s.assignComponentStage(componentId, Number(v))}
          options={staging.stages.map((st, idx) => ({ value: String(idx), label: stageLabel(idx, st.name) }))}
        />
      </FieldRow>
      <FieldRow
        label={stageCount === 2 ? 'Sustainer motor' : `Stage ${stageCount} motor`}
        changed={motorChanged}
        onRevert={committedSustainer?.motor ? () => patchStages(
          (stages) => stages.map((st, idx) => (idx === 0 ? { ...st, motor: committedSustainer.motor } : st)),
          'Revert sustainer motor',
        ) : undefined}
        hint="Upper-stage motor. The workspace Motor stage selects the Booster (Stage 1) motor."
      >
        <SelectField
          value={sustainer.motor?.id ?? ''}
          width={185}
          ariaLabel="Sustainer motor"
          onChange={(id) => {
            const m = s.motors[id];
            if (!m) return;
            patchStages(
              (stages) => stages.map((st, idx) => (idx === 0 ? { ...st, motor: m } : st)),
              `Sustainer motor · ${m.designation}`,
            );
          }}
          options={motorList.map((m) => ({ value: m.id, label: m.designation }))}
        />
      </FieldRow>
      <FieldRow
        label="Separation delay"
        changed={sepChanged}
        onRevert={committedBooster ? () => patchStages(
          (stages) => stages.map((st, idx) => (idx === stages.length - 1 ? { ...st, separationDelayS: committedBooster.separationDelayS } : st)),
          'Revert separation delay',
        ) : undefined}
        hint="Seconds from Booster burnout to stage separation."
      >
        <NumberField
          value={booster.separationDelayS}
          kind="time"
          min={0}
          max={30}
          digits={2}
          step={0.1}
          onChange={(v) =>
            patchStages(
              (stages) => stages.map((st, idx) => (idx === stages.length - 1 ? { ...st, separationDelayS: Math.max(0, v) } : st)),
              'Booster separation delay',
            )
          }
        />
      </FieldRow>
      <FieldRow
        label="Ignition delay"
        changed={ignChanged}
        onRevert={committedSustainer ? () => patchStages(
          (stages) => stages.map((st, idx) => (idx === 0 ? { ...st, ignitionDelayS: committedSustainer.ignitionDelayS } : st)),
          'Revert ignition delay',
        ) : undefined}
        hint="Seconds from stage separation to Sustainer motor ignition."
      >
        <NumberField
          value={sustainer.ignitionDelayS}
          kind="time"
          min={0}
          max={30}
          digits={2}
          step={0.1}
          onChange={(v) =>
            patchStages(
              (stages) => stages.map((st, idx) => (idx === 0 ? { ...st, ignitionDelayS: Math.max(0, v) } : st)),
              'Sustainer ignition delay',
            )
          }
        />
      </FieldRow>
      <FieldRow
        label="Max ignition tilt lockout"
        changed={tiltChanged}
        onRevert={committedSustainer ? () => patchStages(
          (stages) => stages.map((st, idx) => {
            if (idx !== 0) return st;
            if (committedSustainer.maxIgnitionTiltDeg === undefined) {
              const { maxIgnitionTiltDeg: _drop, ...rest } = st;
              return rest;
            }
            return { ...st, maxIgnitionTiltDeg: committedSustainer.maxIgnitionTiltDeg };
          }),
          'Revert max ignition tilt lockout',
        ) : undefined}
        hint="Locks out upper-stage ignition if zenith tilt exceeds this angle at scheduled ignition. Clear to disable."
      >
        {sustainer.maxIgnitionTiltDeg === undefined ? (
          <button
            type="button"
            aria-label="Enable max ignition tilt lockout"
            onClick={() =>
              patchStages(
                (stages) => stages.map((st, idx) => (idx === 0 ? { ...st, maxIgnitionTiltDeg: 20 } : st)),
                'Enable max ignition tilt lockout',
              )
            }
            className="rounded px-2 py-1 text-[11.5px] hover:bg-[var(--c-hover)]"
            style={{ border: `1px solid ${C.line}`, color: C.muted }}
          >
            Set limit
          </button>
        ) : (
          <span className="flex items-center gap-1">
            <NumberField
              value={sustainer.maxIgnitionTiltDeg}
              kind="angle"
              min={0}
              max={90}
              digits={1}
              step={1}
              onChange={(v) =>
                patchStages(
                  (stages) => stages.map((st, idx) => (idx === 0 ? { ...st, maxIgnitionTiltDeg: Math.max(0, Math.min(90, v)) } : st)),
                  'Max ignition tilt lockout',
                )
              }
            />
            <button
              type="button"
              aria-label="Clear max ignition tilt lockout"
              onClick={() =>
                patchStages(
                  (stages) =>
                    stages.map((st, idx) => {
                      if (idx !== 0) return st;
                      const { maxIgnitionTiltDeg: _drop, ...rest } = st;
                      return rest;
                    }),
                  'Disable max ignition tilt lockout',
                )
              }
              className="text-[11px]"
              style={{ color: C.dim }}
              title="Disable tilt lockout"
            >
              ×
            </button>
          </span>
        )}
      </FieldRow>
      <div className="mt-1.5 rounded-md p-2" data-booster-recovery="" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <span style={{ color: C.muted }}>Booster recovery</span>
          <span
            className="rounded px-1.5 py-0.5 font-geist-mono text-[10px]"
            style={{
              background: boosterChutes.length > 0 ? 'rgba(61,214,140,0.14)' : 'rgba(245,158,11,0.14)',
              color: boosterChutes.length > 0 ? C.ok : C.changed,
            }}
          >
            {boosterChutes.length > 0 ? `${boosterChutes.length} S1 chute${boosterChutes.length === 1 ? '' : 's'}` : 'Ballistic'}
          </span>
        </div>
        {boosterChutes.length === 0 ? (
          <div className="mt-1.5 space-y-1.5">
            <p className="text-[11px]" style={{ color: C.dim }}>Ballistic (no S1 parachute)</p>
            <button
              type="button"
              onClick={addBoosterParachute}
              className="w-full rounded px-2 py-1 text-[11.5px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.accent }}
            >
              Add booster parachute
            </button>
          </div>
        ) : (
          <div className="mt-1.5 space-y-1.5">
            <div className="space-y-0.5 text-[11px]" style={{ color: C.fg }}>
              {boosterChutes.map((ch) => {
                const diam = show(ch.diameter, 'len', units);
                return (
                  <div key={ch.id} className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => s.set({ selectedId: ch.id })}
                      className="min-w-0 truncate text-left underline-offset-2 hover:underline"
                      style={{ color: ch.id === componentId ? C.accent : C.fg }}
                    >
                      {ch.name}
                    </button>
                    <span className="shrink-0 font-geist-mono text-[10.5px]" style={{ color: C.dim }}>
                      ⌀{diam.text} {diam.unit} · Cd {ch.cd.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              onClick={switchBoosterToBallistic}
              className="w-full rounded px-2 py-1 text-[11.5px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.muted }}
            >
              Switch to ballistic
            </button>
          </div>
        )}
      </div>
      <div className="pt-1.5">
        <button
          type="button"
          onClick={() => s.removeBoosterStage()}
          className="w-full rounded px-2 py-1 text-[11.5px] hover:bg-[var(--c-hover)]"
          style={{ border: `1px solid ${C.line}`, color: C.muted }}
        >
          Remove {stageCount === 2 ? 'booster stage' : 'Stage 1 (booster)'}
        </button>
      </div>
    </InspectorSection>
  );
}
