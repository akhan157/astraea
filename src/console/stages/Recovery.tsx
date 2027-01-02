import { useEffect, useMemo, useState } from 'react';
import { Umbrella } from 'lucide-react';
import type { ParachuteComponent } from '../../core/types';
import { consoleActions, useWS } from '../store';
import { useFreshness, useUnits } from '../hooks';
import { C } from '../kit/theme';
import { InfoPopover } from '../kit/InfoPopover';
import { ProvenancePill } from '../kit/ProvenancePill';
import { ResultValue, ValueUnit } from '../kit/Value';
import { EmptyState, GateRow } from '../kit/Status';
import { DataTable, Stat } from '../kit/Table';
import { chuteEvents, resolveRecoveryChutes } from '../../sim/parachuteRoles';
import { show, toSI } from '../kit/units';
import { Button } from '../kit/Fields';
import {
  CANOPY_PRESETS,
  CANOPY_PRESET_LIST,
  estimateKnackeFillingTimeS,
  resolveCanopyDragArea,
  type CanopyDiameterBasis,
  type CanopyPresetId,
} from '../../recovery/canopyPresets';
import { StageHeader } from './common';
import { NoParachuteNote } from '../shell/NoParachuteNote';
import { FlightTimeline } from './FlightTimeline';
import { RecoveryCard } from '../evidence/RecoveryCard';
import { recordedDescentInterval } from '../data/recoveryResults';
import { boosterLandingAvailability, landingAvailability } from '../../application/flightLanding';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import { CandidateRefusalNotice } from './CandidateRefusalNotice';

/**
 * Recovery results. `embedded` is the Design dock tab: no workspace header,
 * the same cards in a scrolling column.
 */
export function RecoveryStage({ embedded = false, descentOnly = false }: { embedded?: boolean; /** Leaves out the parachute list and the bay card, for a layout that shows them elsewhere. */ descentOnly?: boolean } = {}) {
  const s = useWS();
  const run = s.committed?.run;
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const fresh = useFreshness('recovery');
  const header = (sub?: string) => embedded ? null : <StageHeader stage="recovery" title="Recovery" sub={sub} right={<ProvenancePill tier="engineering-model" />} />;
  const chutes = s.design.vehicle.components.filter((c): c is ParachuteComponent => c.type === 'parachute');
  // Point the inspector at a parachute when arriving here.
  useEffect(() => {
    const sel = s.design.vehicle.components.find((c) => c.id === s.selectedId);
    if (sel?.type !== 'parachute' && chutes[0]) s.set({ selectedId: chutes[0].id });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (candidateSelected) return <div className={embedded ? "flex min-h-0 flex-col" : "flex min-h-0 flex-1 flex-col"}>{header()}<NoParachuteNote components={s.design.vehicle.components} className="shrink-0 px-4 pt-3" /><div className="min-h-0 flex-1 space-y-3 overflow-auto p-4"><CandidateRefusalNotice title="Legacy recovery readout not evaluated" message={CANDIDATE_REFUSAL.legacyAero} /><p className="text-[11.5px]" style={{ color: C.muted }}>Candidate recorded events and landing availability are presented in Flight. No legacy recovery gate or landing value is substituted.</p>{!descentOnly && <RecoveryCard />}</div></div>;
  if (!run) return <div className={embedded ? "flex min-h-0 flex-col" : "flex min-h-0 flex-1 flex-col"}>{header()}<NoParachuteNote components={s.design.vehicle.components} className="shrink-0 px-4 pt-3" /><div className="min-h-0 flex-1 overflow-auto"><EmptyState icon={<Umbrella size={22} />} title="No flight yet" action={<Button primary onClick={() => void s.run()}>Run simulation</Button>} />{!descentOnly && <RecoveryCard />}</div></div>;
  const descent = recordedDescentInterval(run);
  const landing = landingAvailability(run);
  const boosterAvail = run.boosterTrajectory ? boosterLandingAvailability(run.boosterTrajectory) : null;
  const main = run.events.find((e) => e.kind === 'main');
  const gates = run.gates.filter((g) => g.stage === 'recovery');
  const stale = fresh.state === 'stale';
  return (
    <div className={embedded ? "flex min-h-0 flex-col" : "flex min-h-0 flex-1 flex-col"} data-recovery-workspace={embedded ? 'embedded' : 'stage'}>
      {header('Descent from apogee to touchdown, from the committed 6-DOF run.')}
      <NoParachuteNote components={s.design.vehicle.components} className="shrink-0 px-4 pt-3" />
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 thin-scroll" style={{ opacity: stale ? 0.85 : 1 }}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4 rounded-md p-3.5" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
          {run.summary.descentRate && <Stat label="Descent rate at touchdown">{landing.available ? <ResultValue r={run.summary.descentRate} size="lg" label="Descent rate at touchdown" /> : `N/A — ${landing.reason}`}</Stat>}
          <Stat label="Total touchdown speed" sub={<span className="text-[11px]" style={{ color: C.dim }}>includes sideways drift; sets landing energy</span>}>{landing.available ? <ResultValue r={run.summary.landingSpeed} size="lg" label="Total touchdown speed" /> : `N/A — ${landing.reason}`}</Stat>
          <Stat
            label="Landing energy"
            sub={
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: C.dim }}>whole-vehicle estimate
                  <InfoPopover title="Landing energy">Whole-vehicle kinetic energy from one lumped mass; per-section energy is not computed in the 6-DOF solver and no standard energy threshold is applied. The descent rate is checked against the Tripoli Level 1 certification limit.</InfoPopover>
                </span>
                <button
                  type="button"
                  onClick={() => s.set({ stage: 'verify' })}
                  className="text-left text-[11px] hover:underline"
                  style={{ color: C.accent }}
                >
                  View per-section landing energy in Verify →
                </button>
              </div>
            }
          >
            {landing.available ? <ResultValue r={run.summary.landingEnergy} size="lg" label="Landing energy" /> : `N/A — ${landing.reason}`}
          </Stat>
          <Stat label="Drift from pad">{landing.available ? <ResultValue r={run.summary.drift} size="lg" label="Drift" /> : `N/A — ${landing.reason}`}</Stat>
          <Stat label="Apogee → touchdown" sub={<span className="inline-flex items-center gap-1 text-[11px]" style={{ color: C.dim }}>recorded<InfoPopover title="Apogee → touchdown">Recorded apogee time to recorded touchdown time, not deployment-to-touchdown.</InfoPopover></span>}>{descent.available ? <ValueUnit value={descent.seconds} kind="time" size="lg" /> : `N/A — ${descent.reason}`}</Stat>
          {chutes.length > 1 || (chutes.length === 1 && chutes[0].deployRole === 'main')
            ? <Stat label="Main opens at"><ValueUnit value={main?.altitude ?? NaN} kind="dist" size="lg" /></Stat>
            : chutes.length === 1
              ? <Stat label="Parachute opens at"><span className="font-geist-mono tnum text-[18px]">Apogee</span></Stat>
              : null}
        </div>
        <div className="rounded-md" style={{ background: C.panel, border: `1px solid ${C.line}` }}>{gates.map((g) => <GateRow key={g.id} g={g} stale={stale} />)}</div>
        {run.boosterTrajectory && (
          <div className="rounded-md p-3.5" data-booster-recovery-card="true" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10.5px] tracking-wide uppercase" style={{ color: C.dim }}>Booster recovery</span>
              <span className="text-[11px]" style={{ color: !boosterAvail?.available ? C.warn : run.boosterTrajectory.hasRecovery ? C.ok : C.changed }}>
                {run.boosterTrajectory.hasRecovery ? 'Booster parachute recovery' : 'Ballistic / tumble descent'} · separated at T+{run.boosterTrajectory.separationTime.toFixed(2)} s
                {!boosterAvail?.available ? ` · ${boosterAvail?.reason ?? 'did not reach ground'}` : ''}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Booster apogee"><ValueUnit value={run.boosterTrajectory.apogeeAltitude} kind="dist" /></Stat>
              <Stat label="Landing distance">{boosterAvail?.available ? <ValueUnit value={run.boosterTrajectory.landingDistance} kind="dist" /> : `N/A — ${boosterAvail?.reason ?? 'did not reach ground'}`}</Stat>
              <Stat label="Impact time (T+)">{boosterAvail?.available ? <span className="font-geist-mono tnum" style={{ color: C.fg }}>{run.boosterTrajectory.impactTime.toFixed(1)} s</span> : `N/A — ${boosterAvail?.reason ?? 'did not reach ground'}`}</Stat>
              <Stat label="Impact speed">{boosterAvail?.available ? <ValueUnit value={run.boosterTrajectory.landingVelocity} kind="speed" /> : `N/A — ${boosterAvail?.reason ?? 'did not reach ground'}`}</Stat>
            </div>
          </div>
        )}
        <div className="rounded-md p-3.5" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
          <div className="mb-2 text-[10.5px] tracking-wide uppercase" style={{ color: C.dim }}>Descent events</div>
          <DataTable rows={run.events.filter((e) => e.kind === 'apogee_drogue' || e.kind === 'main' || e.kind === 'touchdown')} rowKey={(e) => e.kind} dense
            columns={[
              { key: 'e', label: 'Event', width: 'minmax(120px,1fr)', render: (e) => e.label },
              { key: 't', label: 'Time', align: 'right', width: '90px', render: (e) => <span className="font-geist-mono">{e.t.toFixed(2)} s</span> },
              { key: 'a', label: 'Altitude', align: 'right', width: '110px', render: (e) => <ValueUnit value={e.altitude} kind="dist" /> },
              { key: 'v', label: 'Speed', align: 'right', width: '110px', render: (e) => <ValueUnit value={e.velocity} kind="speed" /> },
            ]} />
          <FlightTimeline run={run} descent />
        </div>
        {!descentOnly && <><RecoveryChuteList /><RecoveryCard /></>}
      </div>
    </div>
  );
}

/** Every parachute, when it opens, and the canopy size converter. */
export function RecoveryChuteList() {
  const s = useWS();
  const chutes = s.design.vehicle.components.filter((c): c is ParachuteComponent => c.type === 'parachute');
  return (
    <div className="rounded-md" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
      <DataTable rows={chutes} rowKey={(c) => c.id} activeKey={s.selectedId} onRowClick={(k) => s.set({ selectedId: k })}
        columns={[
          { key: 'n', label: 'Parachute', width: '1.4fr', render: (c) => c.name },
          { key: 'role', label: 'Opens', width: '1.1fr', render: (c) => {
            const r = resolveRecoveryChutes(s.design.vehicle.components);
            if (!r.ok) return <span style={{ color: C.bad }} title={r.reason}>role clash</span>;
            const events = chuteEvents(c, { drogue: r.drogue, main: r.main });
            const how = c.deployRole === undefined ? ' (by position)' : '';
            if (events.length === 0) {
              return <span style={{ color: C.changed }} title="Another chute already has each role, so this one is not flown.">not flown</span>;
            }
            if (events.length === 2) {
              return <span title="Only parachute on this vehicle: opens at apogee and stays open to the ground.">apogee (only chute)</span>;
            }
            return <span title={events.includes('main') ? `Main opens at ${show(s.design.options.mainDeployAltitudeAGL, 'dist', s.units).text} ${show(s.design.options.mainDeployAltitudeAGL, 'dist', s.units).unit} on the way down` : 'Opens at apogee'}>{events.map((e) => (e === 'drogue' ? 'apogee' : 'main altitude')).join(' + ')}{how}</span>;
          } },
          { key: 'd', label: 'Diameter', align: 'right', width: '100px', render: (c) => <ValueUnit value={c.diameter} kind="len" /> },
          { key: 'cd', label: 'Cd', align: 'right', width: '60px', render: (c) => <span className="font-geist-mono">{c.cd.toFixed(2)}</span> },
          { key: 'm', label: 'Packed mass', align: 'right', width: '100px', render: (c) => <ValueUnit value={c.mass} kind="mass" /> },
          { key: 'p', label: 'Packed size', align: 'right', width: '110px', render: (c) => c.packedLengthM ? <ValueUnit value={c.packedLengthM} kind="len" /> : <span style={{ color: C.dim }} title="Not entered. Excluded from clearance checks, never guessed.">not entered</span> }
        ]} />
      <p className="px-3 py-2 text-[11px]" data-recovery-cd-note style={{ borderTop: `1px solid ${C.line}`, color: C.dim }}>
        Canopy drag uses D = ½·ρ·v²·Cd·(π/4·D²) on flat circular diameter (matching OpenRocket). Manufacturer ratings above 0.85 are often referenced to projected rather than flat diameter; in flight, porosity, spill holes and swing typically reduce effective Cd to ~0.60–0.80.
      </p>
      {chutes.length > 0 && <CanopyBasisPanel chutes={chutes} selectedId={s.selectedId} />}
    </div>
  );
}

/** Plain digits for a number input; `show().text` groups thousands ("2,400"), which the input rejects. */
const diameterInput = (diameterM: number, units: ReturnType<typeof useUnits>): string =>
  show(diameterM, 'len', units, 2).value.toFixed(2);

/**
 * Explicit canopy diameter-basis & Knacke preset converter (Gate 1).
 * Raw imported `.ork` diameter/Cd values are NEVER rescaled automatically;
 * users inspect the invariant Cd·A conversion and apply explicitly as one undo step.
 */
function CanopyBasisPanel({ chutes, selectedId }: { chutes: ParachuteComponent[]; selectedId: string | null }) {
  const units = useUnits();
  const activeChute = chutes.find((c) => c.id === selectedId) ?? chutes[0];
  const [presetId, setPresetId] = useState<CanopyPresetId>('flat-circular');
  const [basis, setBasis] = useState<CanopyDiameterBasis>('nominal-flat');
  const [vendorDiamStr, setVendorDiamStr] = useState<string>(() => diameterInput(activeChute.diameter, units));
  const [vendorCdStr, setVendorCdStr] = useState<string>(() => activeChute.cd.toFixed(2));

  useEffect(() => {
    setVendorDiamStr(diameterInput(activeChute.diameter, units));
    setVendorCdStr(activeChute.cd.toFixed(2));
  }, [activeChute.id, activeChute.diameter, activeChute.cd, units]);

  const lenUnit = show(activeChute.diameter, 'len', units, 2).unit;
  const preset = CANOPY_PRESETS[presetId];

  const resolved = useMemo(() => {
    const rawD = Number(vendorDiamStr);
    const rawCd = Number(vendorCdStr);
    if (!Number.isFinite(rawD) || rawD <= 0 || !Number.isFinite(rawCd) || rawCd <= 0) return null;
    const diamM = toSI(rawD, 'len', units);
    try {
      const area = resolveCanopyDragArea(diamM, rawCd, basis, presetId);
      const fillS = estimateKnackeFillingTimeS(area.equivalentNominalDiameterM, 25, preset.fillingFactorNf);
      return { ...area, fillS };
    } catch {
      return null;
    }
  }, [vendorDiamStr, vendorCdStr, units, basis, presetId, preset.fillingFactorNf]);

  const applyPresetCd = (nextPresetId: CanopyPresetId, nextBasis: CanopyDiameterBasis) => {
    const p = CANOPY_PRESETS[nextPresetId];
    setVendorCdStr((nextBasis === 'nominal-flat' ? p.nominalCd : p.projectedCd).toFixed(2));
  };

  return (
    <div
      data-canopy-basis-controls="true"
      className="space-y-2 px-3 py-2.5 text-[11.5px]"
      style={{ borderTop: `1px solid ${C.line}`, background: C.sunken }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium" style={{ color: C.fg }}>
          Canopy diameter basis &amp; preset · <span style={{ color: C.accent }}>{activeChute.name}</span>
        </span>
        <span className="text-[10.5px]" style={{ color: C.dim }}>
          Raw .ork values are never rescaled automatically
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="flex flex-col gap-0.5 text-[11px]">
          <span style={{ color: C.muted }}>Canopy preset</span>
          <select
            aria-label="Canopy preset"
            value={presetId}
            onChange={(e) => {
              const id = e.target.value as CanopyPresetId;
              setPresetId(id);
              applyPresetCd(id, basis);
            }}
            className="rounded px-2 py-1"
            style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
          >
            {CANOPY_PRESET_LIST.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-[11px]">
          <span style={{ color: C.muted }}>Vendor diameter basis</span>
          <select
            aria-label="Canopy diameter basis"
            value={basis}
            onChange={(e) => {
              const nextBasis = e.target.value as CanopyDiameterBasis;
              setBasis(nextBasis);
              applyPresetCd(presetId, nextBasis);
            }}
            className="rounded px-2 py-1"
            style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
          >
            <option value="nominal-flat">Laid-flat nominal (D₀)</option>
            <option value="projected-inflated">Projected / inflated (Dₚ)</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-[11px]">
          <span style={{ color: C.muted }}>Vendor diameter ({lenUnit})</span>
          <input
            aria-label="Vendor canopy diameter"
            type="number"
            step="any"
            min={0}
            value={vendorDiamStr}
            onChange={(e) => setVendorDiamStr(e.target.value)}
            className="rounded px-2 py-1 font-geist-mono"
            style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[11px]">
          <span style={{ color: C.muted }}>Vendor Cd ({basis === 'nominal-flat' ? 'Cd₀' : 'Cdₚ'})</span>
          <input
            aria-label="Vendor canopy Cd"
            type="number"
            step="any"
            min={0}
            value={vendorCdStr}
            onChange={(e) => setVendorCdStr(e.target.value)}
            className="rounded px-2 py-1 font-geist-mono"
            style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        {resolved ? (
          <span className="font-geist-mono" data-canopy-basis-preview="true" style={{ color: C.muted }}>
            Cd·A = <b style={{ color: C.fg }}>{units === 'imperial' ? `${(resolved.dragAreaM2 * 10.7639104).toFixed(2)} ft²` : `${resolved.dragAreaM2.toFixed(3)} m²`}</b>
            {' · '}equiv. laid-flat D₀ = <b style={{ color: C.fg }}>{show(resolved.equivalentNominalDiameterM, 'len', units, 2).text} {lenUnit}</b>, Cd₀ = <b style={{ color: C.fg }}>{resolved.equivalentNominalCd.toFixed(2)}</b>
            {' · '}projected Dₚ = {show(resolved.projectedDiameterM, 'len', units, 2).text} {lenUnit}
            {' · '}fill ~{resolved.fillS.toFixed(1)} s @ {show(25, 'speed', units, 0).text} {show(25, 'speed', units, 0).unit}
          </span>
        ) : (
          <span style={{ color: C.warn }}>Enter positive finite diameter and Cd to preview equivalent laid-flat parameters.</span>
        )}
        <Button
          small
          disabled={!resolved}
          onClick={() => {
            if (!resolved) return;
            consoleActions.setComponent(
              activeChute.id,
              {
                diameter: Number(resolved.equivalentNominalDiameterM.toFixed(4)),
                cd: Number(resolved.equivalentNominalCd.toFixed(3)),
              },
              `Apply ${preset.label} (${basis}) to ${activeChute.name}`,
            );
            // The chute now stores laid-flat values; leaving "projected" selected would convert them again.
            setBasis('nominal-flat');
          }}
        >
          Apply laid-flat equivalent
        </Button>
      </div>
      <p className="text-[10.5px]" style={{ color: C.dim }}>{preset.note}</p>
    </div>
  );
}
