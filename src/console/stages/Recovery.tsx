import { useEffect } from 'react';
import { Umbrella } from 'lucide-react';
import type { ParachuteComponent } from '../../core/types';
import { useWS } from '../store';
import { useFreshness } from '../hooks';
import { C } from '../kit/theme';
import { InfoPopover } from '../kit/InfoPopover';
import { ProvenancePill } from '../kit/ProvenancePill';
import { ResultValue, ValueUnit } from '../kit/Value';
import { EmptyState, GateRow } from '../kit/Status';
import { DataTable, Stat } from '../kit/Table';
import { chuteEvents, resolveRecoveryChutes } from '../../sim/parachuteRoles';
import { show } from '../kit/units';
import { Button } from '../kit/Fields';
import { StageHeader } from './common';
import { NoParachuteNote } from '../shell/NoParachuteNote';
import { FlightTimeline } from './FlightTimeline';
import { RecoveryCard } from '../evidence/RecoveryCard';
import { recordedDescentInterval } from '../data/recoveryResults';
import { boosterLandingAvailability, landingAvailability } from '../../application/flightLanding';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import { CandidateRefusalNotice } from './Candidate';

/**
 * Recovery results. `embedded` is the Design dock tab: no workspace header,
 * the same cards in a scrolling column.
 */
export function RecoveryStage({ embedded = false }: { embedded?: boolean } = {}) {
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

  if (candidateSelected) return <div className={embedded ? "flex min-h-0 flex-col" : "flex min-h-0 flex-1 flex-col"}>{header()}<NoParachuteNote components={s.design.vehicle.components} className="shrink-0 px-4 pt-3" /><div className="min-h-0 flex-1 space-y-3 overflow-auto p-4"><CandidateRefusalNotice title="Legacy recovery readout not evaluated" message={CANDIDATE_REFUSAL.legacyAero} /><p className="text-[11.5px]" style={{ color: C.muted }}>Candidate recorded events and landing availability are presented in Flight. No legacy recovery gate or landing value is substituted.</p><RecoveryCard /></div></div>;
  if (!run) return <div className={embedded ? "flex min-h-0 flex-col" : "flex min-h-0 flex-1 flex-col"}>{header()}<NoParachuteNote components={s.design.vehicle.components} className="shrink-0 px-4 pt-3" /><div className="min-h-0 flex-1 overflow-auto"><EmptyState icon={<Umbrella size={22} />} title="No flight yet" action={<Button primary onClick={() => void s.run()}>Run simulation</Button>} /><RecoveryCard /></div></div>;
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
          <Stat label="Landing speed">{landing.available ? <ResultValue r={run.summary.landingSpeed} size="lg" label="Landing speed" /> : `N/A — ${landing.reason}`}</Stat>
          <Stat
            label="Landing energy"
            sub={
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: C.dim }}>whole-vehicle estimate
                  <InfoPopover title="Landing energy">Whole-vehicle kinetic energy from one lumped mass; per-section energy is not computed in the 6-DOF solver and no standard energy threshold is applied. Landing speed is checked against the Tripoli Level 1 certification limit.</InfoPopover>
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
          <Stat label="Main opens at"><ValueUnit value={main?.altitude ?? NaN} kind="dist" size="lg" /></Stat>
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
        <div className="rounded-md" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
          <DataTable rows={chutes} rowKey={(c) => c.id} activeKey={s.selectedId} onRowClick={(k) => s.set({ selectedId: k })}
            columns={[
              { key: 'n', label: 'Parachute', width: '1.4fr', render: (c) => c.name },
              { key: 'role', label: 'Opens', width: '1.1fr', render: (c) => {
                const r = resolveRecoveryChutes(s.design.vehicle.components);
                if (!r.ok) return <span style={{ color: C.bad }} title={r.reason}>role clash</span>;
                const events = chuteEvents(c, { drogue: r.drogue, main: r.main });
                const how = c.deployRole === undefined ? ' (by position)' : '';
                return events.length === 0
                  ? <span style={{ color: C.changed }} title="Another chute already has each role, so this one is not flown.">not flown</span>
                  : <span title={events.includes('main') ? `Main opens at ${show(s.design.options.mainDeployAltitudeAGL, 'dist', s.units).text} ${show(s.design.options.mainDeployAltitudeAGL, 'dist', s.units).unit} on the way down` : 'Opens at apogee'}>{events.map((e) => (e === 'drogue' ? 'apogee' : 'main altitude')).join(' + ')}{how}</span>;
              } },
              { key: 'd', label: 'Diameter', align: 'right', width: '100px', render: (c) => <ValueUnit value={c.diameter} kind="len" /> },
              { key: 'cd', label: 'Cd', align: 'right', width: '60px', render: (c) => <span className="font-geist-mono">{c.cd.toFixed(2)}</span> },
              { key: 'm', label: 'Packed mass', align: 'right', width: '100px', render: (c) => <ValueUnit value={c.mass} kind="mass" /> },
              { key: 'p', label: 'Packed size', align: 'right', width: '110px', render: (c) => c.packedLengthM ? <ValueUnit value={c.packedLengthM} kind="len" /> : <span style={{ color: C.dim }} title="Not entered. Excluded from clearance checks, never guessed.">not entered</span> }
            ]} />
          <p className="px-3 py-2 text-[11px]" data-recovery-cd-note style={{ borderTop: `1px solid ${C.line}`, color: C.dim }}>
            Canopy drag uses D = ½·ρ·v²·Cd·(π/4·D²) on flat circular diameter (matching OpenRocket). Manufacturer ratings above 0.85 are often referenced to projected rather than flat diameter; in flight, porosity, spill holes and swing typically reduce effective Cd to ~0.60–0.80.
          </p>
        </div>
        <RecoveryCard />
      </div>
    </div>
  );
}
