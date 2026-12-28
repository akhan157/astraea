/**
 * Recovery card: derived-bay packing strip and shear-pin / black-powder charge
 * sizing. It belongs to the Recovery stage; the flight-evidence studio no
 * longer mounts it.
 *
 * The bulkhead diameter for the charge sizing comes from the bay inner
 * diameter — the bay diameter is the natural top-level input for both the
 * packing and the charge sections.
 */
import React, { useMemo, useState } from 'react';
import { Package } from 'lucide-react';
import { useProjectStore } from '../../state/project';
import { setConsoleState, useUnits } from '../hooks';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { ProvenancePill } from '../kit/ProvenancePill';
import { Select } from '../kit/Controls';
import {
  bayVolume,
  packedChutesVolume,
  packedDensity,
  packAdvisory,
  PackAdvisory,
  clearanceCheck,
  deriveBays,
  DerivedBay,
  DerivedDim,
  DerivedProvenance,
  PackItem,
} from '../../recovery/packing';
import {
  BP_4F_COMBUSTION_TEMP_K,
  BP_4F_GAS_CONSTANT,
  CHARGE_MASS_MARGIN,
  MAX_SIZED_PRESSURE_PA,
  PIN_2_56,
  PIN_4_40,
  targetPressure,
  bpMass,
} from '../../recovery/charges';
import { Card, FIELD_STYLE, KvRow, Note, PlainNumberField, Well, fmt, toNumber, toneColor, type Tone } from './studioKit';

const ADVISORY_META: Record<PackAdvisory, { label: string; tone: Tone; hint: string }> = {
  loose: { label: 'LOOSE', tone: 'warn', hint: 'loosely packed (below 0.25 g/cm³)' },
  ok: { label: 'OK', tone: 'ok', hint: 'recommended 0.25–0.35 g/cm³ band' },
  tight: { label: 'TIGHT', tone: 'warn', hint: 'over-packed but stowable' },
  jammed: { label: 'JAMMED', tone: 'bad', hint: 'at/above physical packing limit' },
};

/** Provenance badge for one derived dimension: entered, assumed, or missing. */
const PROVENANCE_META: Record<DerivedProvenance, { label: string; tone: Tone }> = {
  entered: { label: 'ENTERED', tone: 'muted' },
  assumed: { label: 'ASSUMED', tone: 'warn' },
  missing: { label: 'MISSING', tone: 'bad' },
};

function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }): React.JSX.Element {
  const color = toneColor(tone);
  return (
    <span className="rounded px-1.5 py-px text-[9.5px] font-semibold" style={{ color, border: `1px solid color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
      {children}
    </span>
  );
}

function ProvTag({ provenance }: { provenance: DerivedProvenance }): React.JSX.Element {
  const meta = PROVENANCE_META[provenance];
  return <Pill tone={meta.tone}>{meta.label}</Pill>;
}

/** Numerical-list row: preformatted dimension text plus its provenance tag. */
function DimRow({ label, text, provenance }: { label: string; text: string; provenance: DerivedProvenance }): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2 text-[12px]">
      <span className="text-[10.5px] tracking-wide uppercase" style={{ color: C.dim }}>{label}</span>
      <span className="inline-flex items-center gap-1.5 font-geist-mono tnum" data-value={text}>
        {text}
        <ProvTag provenance={provenance} />
      </span>
    </div>
  );
}

/** Derived-bay packing strip + shear-pin/BP charge sizing (C9). */
export function RecoveryCard(): React.JSX.Element {
  const vehicle = useProjectStore((s) => s.project.vehicle);
  const units = useUnits();
  const imp = units === 'imperial';
  const fmtLen = (m: number, metricDigits = 1): string => {
    if (imp) {
      const s = show(m, 'len', 'imperial', 2);
      return `${s.text} ${s.unit}`;
    }
    return `${(m * 1000).toFixed(metricDigits)} mm`;
  };
  const fmtMassG = (grams: number): string => (
    imp ? `${(grams / 28.349523125).toFixed(1)} oz` : `${grams.toFixed(1)} g`
  );
  const derived = useMemo(() => deriveBays(vehicle), [vehicle]);
  const [baySel, setBaySel] = useState<string>(() => derived.bays[0]?.tubeId ?? 'manual');
  const [bayLengthText, setBayLengthText] = useState<string>('0.900');
  const [bayDiameterText, setBayDiameterText] = useState<string>('0.100');
  const [chuteMassText, setChuteMassText] = useState<string>('320');
  const [pinPreset, setPinPreset] = useState<'2-56' | '4-40'>('4-40');
  const [pinCountText, setPinCountText] = useState<string>('');

  const selectedBay: DerivedBay | null = baySel === 'manual'
    ? null
    : (derived.bays.find((b) => b.tubeId === baySel) ?? derived.bays[0] ?? null);
  const effectiveSel = selectedBay ? selectedBay.tubeId : 'manual';

  const manualLengthM = toNumber(bayLengthText);
  const manualBoreM = toNumber(bayDiameterText);
  const manualChuteG = toNumber(chuteMassText);
  const pinCount = toNumber(pinCountText);

  const bayLength: DerivedDim = selectedBay
    ? selectedBay.lengthM
    : manualLengthM !== null && manualLengthM > 0
      ? { value: manualLengthM, provenance: 'entered' }
      : { value: null, provenance: 'missing' };
  const bore: DerivedDim = selectedBay
    ? selectedBay.innerDiameterM
    : manualBoreM !== null && manualBoreM > 0
      ? { value: manualBoreM, provenance: 'entered' }
      : { value: null, provenance: 'missing' };
  const items = selectedBay ? selectedBay.items : [];

  let chuteMass: DerivedDim = { value: null, provenance: 'missing' };
  if (selectedBay === null) {
    if (manualChuteG !== null && manualChuteG > 0) chuteMass = { value: manualChuteG, provenance: 'entered' };
  } else {
    let sum = 0;
    let complete = false;
    for (const item of selectedBay.items) {
      if (item.kind !== 'chute') continue;
      complete = true;
      if (item.massG === null || item.massG.value === null) {
        complete = false;
        break;
      }
      sum += item.massG.value;
    }
    if (complete) chuteMass = { value: sum, provenance: 'entered' };
  }

  // Engine binding only: volume, density, advisory, and clearance all come
  // from src/recovery/packing.ts — never recomputed here.
  const bayLenV = bayLength.value !== null && bayLength.value > 0 ? bayLength.value : null;
  const boreV = bore.value !== null && bore.value > 0 ? bore.value : null;
  const volumeM3 = bayLenV !== null && boreV !== null ? bayVolume(bayLenV, boreV) : null;
  // For a derived bay (where bulkheads are unknown and bayVolume is the full body tube),
  // compute packed density from the chutes' own packed volume rather than the whole tube.
  // If any chute lacks a packed length, both fit and packed density are unknown.
  const packedChutesVolM3 = selectedBay !== null ? packedChutesVolume(items) : null;
  const densityVolumeM3 = selectedBay !== null ? packedChutesVolM3 : volumeM3;
  const densityGcm3 = chuteMass.value !== null && chuteMass.value > 0 && densityVolumeM3 !== null
    ? packedDensity(chuteMass.value, densityVolumeM3)
    : null;
  const advisory = densityGcm3 !== null ? packAdvisory(densityGcm3) : null;
  const stack: PackItem[] = [];
  for (const item of items) {
    if (item.lengthM.value !== null && item.lengthM.value > 0) {
      stack.push({ name: item.name, length: item.lengthM.value });
    }
  }
  const excluded = items.filter((item) => !(item.lengthM.value !== null && item.lengthM.value > 0));
  const excludedCount = excluded.length;
  const clearance = bayLenV !== null ? clearanceCheck(bayLenV, stack) : null;
  // A missing packed length leaves the fit unknown, unless the parts that do
  // have one already overrun the bay: that failure is proven either way.
  const clearanceState: 'fits' | 'overrun' | 'unknown' | null = clearance === null
    ? null
    : !clearance.fits ? 'overrun' : excludedCount > 0 || selectedBay === null ? 'unknown' : 'fits';

  const pinForceN = pinPreset === '2-56' ? PIN_2_56.shearForceN : PIN_4_40.shearForceN;
  const targetPressurePa = pinCount !== null && pinCount > 0 && boreV !== null
    ? targetPressure(pinCount, pinForceN, boreV)
    : null;
  const tooStrong = targetPressurePa !== null && targetPressurePa > MAX_SIZED_PRESSURE_PA;
  const bpMassG = targetPressurePa !== null && !tooStrong && volumeM3 !== null
    ? bpMass(targetPressurePa, volumeM3)
    : null;

  const advisoryMeta = advisory !== null ? ADVISORY_META[advisory] : null;

  // Strip geometry: axial length to scale; bore exaggerated fit-to-height.
  const showStrip = bayLenV !== null && boreV !== null;
  const borePx = showStrip ? Math.max(6, Math.min(56, (boreV! / bayLenV!) * 350)) : 0;
  const stripBlocks: Array<{ key: string; kind: string; name: string; x: number; w: number; over: number; h: number; dashed: boolean }> = [];
  if (showStrip) {
    let cursor = 0;
    for (const item of items) {
      const len = item.lengthM.value;
      if (len === null || len <= 0) continue;
      const dia = item.diameterM.value;
      const h = dia !== null && dia > 0 && boreV! > 0 ? Math.max(4, Math.min(borePx, (dia / boreV!) * borePx)) : borePx * 0.5;
      const x = 40 + (cursor / bayLenV!) * 350;
      const endX = 40 + ((cursor + len) / bayLenV!) * 350;
      stripBlocks.push({
        key: item.id,
        kind: item.kind,
        name: item.name,
        x,
        w: endX - x,
        over: Math.max(0, endX - 390),
        h,
        dashed: dia === null,
      });
      cursor += len;
    }
  }
  const stripLabel = selectedBay !== null && bayLenV !== null
    ? `Bay strip: ${selectedBay.tubeName}, length ${fmtLen(bayLenV, 1)}, ${stack.length} placed, ${clearanceState === 'unknown' ? 'fit unknown' : clearanceState === 'fits' ? 'fits' : 'overruns'}`
    : 'Bay strip: manual entry';

  return (
    <Card
      heading="h2"
      title="Recovery"
      kicker="Derived-bay packing strip + shear-pin / black-powder charge sizing"
      icon={<Package className="h-4 w-4" />}
    >
      {derived.bays.length > 0 && (
        <div className="flex items-center gap-1.5">
          <label className="w-20 text-[9.5px] leading-tight font-medium uppercase" style={{ color: C.dim }} htmlFor="recovery-bay-select">
            Bay
          </label>
          <Select
            id="recovery-bay-select"
            value={effectiveSel}
            ariaLabel="Recovery bay"
            onChange={setBaySel}
            className="min-w-20 font-geist-mono text-[11px]"
            style={FIELD_STYLE}
          >
            {derived.bays.map((b) => (
              <option key={b.tubeId} value={b.tubeId}>{b.tubeName} (derived)</option>
            ))}
            <option value="manual">Manual entry</option>
          </Select>
        </div>
      )}
      {selectedBay?.ambiguityNote && (
        <p role="status" className="rounded-md px-2.5 py-1.5 text-[11px]" style={{ color: C.warn, border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`, background: `color-mix(in srgb, ${C.warn} 8%, transparent)` }}>
          {selectedBay.ambiguityNote}
        </p>
      )}
      {derived.unplacedChutes.length > 0 && (
        <p role="status" className="text-[11px]" style={{ color: C.muted }}>
          Unplaced: {derived.unplacedChutes.join(', ')} — outside every tube span, excluded from every bay.
        </p>
      )}
      {showStrip && (
        <div className="relative flex h-44 w-full items-center justify-center rounded-md p-2" style={{ background: C.sunken }}>
          <svg className="h-full w-full overflow-visible" viewBox="0 0 400 170" role="img" aria-label={stripLabel}>
            <rect x="40" y={70 - borePx / 2} width="350" height={borePx} fill="none" stroke={C.dim} strokeWidth="1.5" />
            <line x1="390" y1="30" x2="390" y2="110" stroke={C.muted} strokeDasharray="3" />
            {stripBlocks.map((b) => (
              <g key={b.key}>
                <rect
                  x={b.x}
                  y={70 - b.h / 2}
                  width={Math.max(0, b.w - b.over)}
                  height={b.h}
                  fill={b.kind === 'chute' ? C.s3 : C.faint}
                  fillOpacity={b.kind === 'chute' ? 0.7 : 0.9}
                  stroke={b.kind === 'chute' ? C.s3 : C.muted}
                  strokeDasharray={b.dashed ? '3' : undefined}
                />
                {b.over > 0 && (
                  <rect x={390} y={70 - b.h / 2} width={b.over} height={b.h} fill={C.bad} fillOpacity="0.8" />
                )}
              </g>
            ))}
            <text x="215" y="150" fill={C.muted} fontSize="9" fontFamily="monospace" textAnchor="middle">
              {fmtLen(bayLenV!, 1)}
            </text>
            <text x="40" y="22" fill={C.muted} fontSize="9" fontFamily="monospace">
              ⌀{fmtLen(boreV!, 1)}
            </text>
          </svg>
        </div>
      )}
      <Note>Length to scale · diameter exaggerated · bay bounds are the full tube interval (bulkhead stations unknown in v1).</Note>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Bay packing */}
        <Well className="space-y-2.5 p-3">
          <div className="text-[10.5px] font-medium tracking-[0.12em] uppercase" style={{ color: C.dim }}>Bay packing</div>
          {selectedBay === null && (
            <>
              <PlainNumberField label="Bay length m" value={bayLengthText} onChange={setBayLengthText} step="0.01" min="0.01" suffix="m" />
              <PlainNumberField label="Bay inner diameter m" value={bayDiameterText} onChange={setBayDiameterText} step="0.01" min="0.01" suffix="m" />
              <PlainNumberField label="Chute mass g" value={chuteMassText} onChange={setChuteMassText} step="1" min="0.1" suffix="g" />
            </>
          )}
          {selectedBay !== null && (
            <div className="space-y-1">
              <DimRow label="Bay length" text={bayLength.value === null ? '—' : fmtLen(bayLength.value, 1)} provenance={bayLength.provenance} />
              <DimRow label="Bay bore" text={bore.value === null ? '—' : `⌀${fmtLen(bore.value, 1)}`} provenance={bore.provenance} />
              {items.map((item) => (
                <div key={item.id} className="space-y-1 pt-1" style={{ borderTop: `1px solid ${C.line}` }}>
                  <div className="font-geist-mono text-[11px]" style={{ color: C.muted }}>{item.name} · {item.kind}</div>
                  <DimRow
                    label="Axial length"
                    text={item.lengthM.value === null ? '—' : fmtLen(item.lengthM.value, 1)}
                    provenance={item.lengthM.provenance}
                  />
                  <DimRow
                    label="Diameter"
                    text={item.diameterM.value === null ? '—' : `⌀${fmtLen(item.diameterM.value, 1)}`}
                    provenance={item.diameterM.provenance}
                  />
                  {item.massG !== null && (
                    <DimRow
                      label="Mass"
                      text={item.massG.value === null ? '—' : fmtMassG(item.massG.value)}
                      provenance={item.massG.provenance}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="space-y-1 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
            <KvRow label="Bay volume" value={volumeM3 === null ? '—' : imp ? fmt(volumeM3 * 61023.744, 1) : fmt(volumeM3, 4)} unit={imp ? 'in³' : 'm³'} />
            <KvRow label="Packed density" value={fmt(densityGcm3, 3)} unit="g/cm³" />
            <KvRow
              label="Clearance"
              value={clearance === null ? '—' : clearanceState === 'overrun'
                ? `OVERRUN · ${fmtLen(-clearance.remaining, 0)} past aft`
                : clearanceState === 'unknown'
                  ? selectedBay === null ? 'NOT CHECKED · pick a bay' : `UNKNOWN · ${excludedCount} packed length${excludedCount === 1 ? '' : 's'} missing`
                  : `FITS · ${fmtLen(clearance.remaining, 0)} spare`}
              tone={clearance === null ? 'dim' : clearanceState === 'overrun' ? 'bad' : clearanceState === 'unknown' ? 'muted' : 'ok'}
            />
            {selectedBay === null && (
              <p role="status" className="text-[10.5px]" style={{ color: C.muted }}>Typed-in bays only size the density and charge. To check that everything fits, choose a tube as the bay and give each parachute a packed length.</p>
            )}
            {excludedCount > 0 && (
              <p role="status" className="text-[10.5px]" style={{ color: C.muted }}>
                {clearanceState === 'overrun'
                  ? <>The parts with a packed length already overrun the bay; {excludedCount} more item{excludedCount === 1 ? ' has' : 's have'} no packed length yet.</>
                  : <>Not checked: {excluded.map((item) => item.name).join(', ')} {excludedCount === 1 ? 'has' : 'have'} no packed length, so whether everything fits is unknown.</>}
                {' '}
                {excluded.filter((item) => item.kind === 'chute').slice(0, 1).map((item) => (
                  <button key={item.id} type="button" className="underline" onClick={() => setConsoleState({ selectedId: item.id, rightOpen: true })}>
                    Enter packed length for {item.name}
                  </button>
                ))}
              </p>
            )}
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] tracking-wide uppercase" style={{ color: C.dim }}>Advisory</span>
              {selectedBay !== null && items.every((i) => i.kind !== 'chute')
                ? <><Pill tone="muted">EMPTY</Pill><span className="text-[10.5px]" style={{ color: C.muted }}>no parachute placed in this bay</span></>
                : selectedBay !== null && packedChutesVolM3 === null
                  ? <><Pill tone="muted">NOT CHECKED</Pill><span className="text-[10.5px]" style={{ color: C.muted }}>enter packed length to check packing density and fit</span></>
                  : <>{advisoryMeta ? <Pill tone={advisoryMeta.tone}>{advisoryMeta.label}</Pill> : <Pill tone="dim">—</Pill>}<span className="text-[10.5px]" style={{ color: C.muted }}>{advisoryMeta ? advisoryMeta.hint : 'enter bay + chute values'}</span></>}
            </div>
            <Note>Fit + density describe packing geometry only — not part of Verify flight checks or deployment reliability.</Note>
          </div>
        </Well>

        {/* Separation charge */}
        <Well className="space-y-2.5 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-medium tracking-[0.12em] uppercase" style={{ color: C.dim }}>Separation charge</span>
            <ProvenancePill tier="engineering-model" />
          </div>
          {selectedBay === null && <Note>Bulkhead ⌀ = manual bay ⌀.</Note>}
          {selectedBay !== null && (
            <DimRow label="Bulkhead bore" text={bore.value === null ? '—' : `⌀${fmtLen(bore.value, 1)}`} provenance={bore.provenance} />
          )}
          <div className="flex items-center gap-1.5">
            <label className="w-20 text-[9.5px] leading-tight font-medium uppercase" style={{ color: C.dim }} htmlFor="shear-pin-preset">
              Shear pin
            </label>
            <Select
              id="shear-pin-preset"
              value={pinPreset}
              ariaLabel="Shear pin preset"
              onChange={(value) => setPinPreset(value === '2-56' ? '2-56' : '4-40')}
              className="min-w-20 font-geist-mono text-[11px]"
              style={FIELD_STYLE}
            >
              <option value="2-56">2-56 (~{PIN_2_56.shearForceN} N)</option>
              <option value="4-40">4-40 (~{PIN_4_40.shearForceN} N)</option>
            </Select>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-20 text-[9.5px] leading-tight font-medium uppercase" style={{ color: C.dim }}>Pin count</span>
            <input
              type="number"
              inputMode="numeric"
              value={pinCountText}
              min="1"
              step="1"
              placeholder="how many"
              aria-label="Shear pin count"
              onChange={(e) => setPinCountText(e.target.value)}
              className="min-w-16 rounded px-1.5 py-1 font-geist-mono text-[11px] outline-none focus-visible:ring-1"
              style={FIELD_STYLE}
            />
            <span className="text-[10.5px]" style={{ color: C.muted }}>pins · bulkhead ⌀ = bay ⌀</span>
          </div>
          <div className="space-y-1 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
            <KvRow label="Target pressure" value={targetPressurePa === null ? '—' : imp ? fmt(targetPressurePa * 0.000145038, 1) : fmt(targetPressurePa / 1000, 1)} unit={imp ? 'psi' : 'kPa'} />
            <KvRow label="BP mass" value={fmt(bpMassG, 2)} unit="g" />
            {targetPressurePa === null && <Note>Enter how many shear pins hold this joint. No pins, or a small motor that pushes the parachute out itself? Then you do not need this.</Note>}
            {tooStrong && (
              <p role="alert" className="text-[11.5px]" style={{ color: C.bad }}>
                These pins are too strong for this tube, so no charge is given. Breaking them would take{' '}
                {imp ? `${fmt(targetPressurePa! * 0.000145038, 0)} psi; most teams stay between 8 and 20 psi` : `${fmt(targetPressurePa! / 1000, 0)} kPa; most teams stay between 55 and 140 kPa`}. Use fewer or smaller pins.
              </p>
            )}
            <Note>
              2× shear safety · 4F BP +{Math.round((CHARGE_MASS_MARGIN - 1) * 100)}% charge margin · R {BP_4F_GAS_CONSTANT} J/kg·K · {BP_4F_COMBUSTION_TEMP_K} K
            </Note>
            {selectedBay !== null && (
              <Note>Derived bay volume uses the full body-tube length (bulkheads not modeled); enter actual pressurized bay length in Manual entry if shorter.</Note>
            )}
            <Note>Ground-test every ejection charge before flight; verify actual shear-pin break force and bay volume.</Note>
          </div>
        </Well>
      </div>
    </Card>
  );
}
