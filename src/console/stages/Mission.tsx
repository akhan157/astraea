import { PRESETS, presetKeyOf, runName, useWS } from '../store';
import { replaceDesign } from '../shell/StartChooser';
import { useStability, useUnits } from '../hooks';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { ResultValue, ValueUnit } from '../kit/Value';
import { Button, FieldRow, InlineText, InspectorSection } from '../kit/Fields';
import { Stat } from '../kit/Table';
import { LaunchInspector } from './Flight';
import { ApogeeToleranceField, FieldRadiusField, TargetField } from './TargetField';
import { StageHeader } from './common';
import { SiteEditor } from './SiteEditor';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { landingAvailability } from '../../application/flightLanding';
import { apogeeTolerancePctOf } from '../../application/mission';
import { rulesetOf } from '../../application/rulesets';
import { flightWindTable } from '../../application/flightWind';
import { useProjectStore } from '../../state/project';
import { Note } from '../evidence/studioKit';

/** Mission: goal, vehicle and site. `embedded` is Flight's Mission & Weather tab (no header). */
export function MissionStage({ embedded = false }: { embedded?: boolean } = {}) {
  const s = useWS();
  const units = useUnits();
  const workspace = useProjectStore((st) => st.project.workspace);
  const snapshots = useProjectStore((st) => st.project.snapshots);
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = candidateSelected ? undefined : s.committed?.run;
  const candidate = s.committed?.candidate;
  const stab = useStability();
  const site = s.design.vehicle.launchSite;
  const ruleset = rulesetOf(workspace.ruleset, workspace.customRules);
  const windLayers = flightWindTable(workspace, snapshots);
  const profileActive = workspace.windModel === 'profile';
  const focusSite = () => {
    const input = document.querySelector<HTMLInputElement>('[data-site-editor] input[aria-label^="Launch site altitude"]');
    input?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    input?.focus({ preventScroll: true });
  };
  const target = s.design.mission.targetApogeeM;
  const tolPct = apogeeTolerancePctOf(s.design.mission);
  const fieldRadiusM = workspace.waiverRadiusM;
  const landingAvail = run ? landingAvailability(run) : null;
  const nominalDriftM = landingAvail?.available && Number.isFinite(run?.summary.drift.value) ? run!.summary.drift.value : undefined;
  const apo = run?.summary.apogee.value;
  const pct = apo !== undefined && target ? ((apo - target) / target) * 100 : 0;
  const delta = Math.abs(pct) < 0.05 ? 'On target' : pct > 0 ? `+${pct.toFixed(1)}% above target` : `−${Math.abs(pct).toFixed(1)}% below target`;
  const bandMin = ruleset.thresholds.apogeeMinM;
  const bandMax = ruleset.thresholds.apogeeMaxM;
  const bandText = bandMin !== undefined && bandMax !== undefined
    ? `${show(bandMin, 'dist', units, 0).text}–${show(bandMax, 'dist', units, 0).text} ${show(bandMax, 'dist', units, 0).unit}`
    : null;
  return (
    <div className={embedded ? '' : 'flex min-h-0 flex-1 flex-col'}>
      {!embedded && <StageHeader stage="mission" title="Mission" sub="What the rocket has to do, and where it flies." />}
      <div className={embedded ? 'space-y-4 p-4' : 'min-h-0 flex-1 space-y-4 overflow-auto p-4 thin-scroll'}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
          <Card title="Target apogee">
            {target === undefined
              ? <div className="text-[13px]" style={{ color: C.muted }}>No goal set. Add a target apogee in the Goal section to compare flights with it.</div>
              : <ValueUnit value={target} kind="dist" size="xl" />}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-mission-ruleset-chip
                onClick={() => s.set({ stage: 'verify' })}
                title="View or change ruleset in Verify"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-white/5"
                style={{
                  color: C.accent,
                  border: `1px solid color-mix(in srgb, ${C.accent} 35%, transparent)`,
                  background: `color-mix(in srgb, ${C.accent} 8%, transparent)`,
                }}
              >
                {ruleset.label}
                {bandText && <span className="font-geist-mono" style={{ color: C.muted }}>· {bandText}</span>}
              </button>
            </div>
            {run && target === undefined && (
              <div className="mt-3 flex items-baseline justify-between text-[12px]"><span style={{ color: C.muted }}>Predicted, {runName(run)}</span><ResultValue r={run.summary.apogee} label="Predicted apogee" /></div>
            )}
            {run && target !== undefined && (
              <div className="mt-3">
                <div className="relative h-[6px] rounded-full" style={{ background: C.line }}>
                  <span className="absolute -top-[4px] h-[14px] w-[2px]" style={{ left: '50%', background: C.muted }} title="Target" />
                  <span className="absolute -top-[4px] h-[14px] w-[3px] rounded" style={{ left: `${Math.max(0, Math.min(100, 50 + pct))}%`, background: C.accent }} title="Predicted" />
                </div>
                <div className="mt-2 flex items-baseline justify-between text-[12px]"><span style={{ color: C.muted }}>Predicted, {runName(run)}</span><ResultValue r={run.summary.apogee} label="Predicted apogee" /></div>
                <div className="text-right font-geist-mono text-[11.5px]" style={{ color: Math.abs(pct) <= tolPct ? C.ok : C.muted }}>{delta} (±{tolPct}%)</div>
              </div>
            )}
            <div className="mt-3 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
              <FieldRow label="Apogee tolerance" hint="Allowed deviation from target apogee (default 5%).">
                <ApogeeToleranceField />
              </FieldRow>
            </div>
            {(candidateSelected || candidate !== undefined) && !run && (
              <Note tone="warn" role="status">{candidateSelected ? 'The candidate model has no legacy predicted apogee. Use the observed-prefix maximum in Flight; it is not a predicted apogee.' : 'The committed candidate result has no legacy predicted apogee.'}</Note>
            )}
          </Card>
          <Card title="Vehicle">
            <div className="text-[14px]">{s.design.vehicle.name}</div>
            {presetKeyOf(s.design.vehicle) && <div className="text-[11px]" style={{ color: C.dim }}>Editing a copy of the {PRESETS.find((p) => p.id === presetKeyOf(s.design.vehicle))?.label} example</div>}
            <div className="mt-1 text-[12px]" style={{ color: C.muted }}>{s.design.vehicle.notes}</div>
            {stab && <div className="mt-3 grid grid-cols-2 gap-3"><Stat label="Length"><ValueUnit value={stab.length} kind="len" /></Stat><Stat label="Dry mass"><ResultValue r={stab.totalMass} label="Dry mass" /></Stat></div>}
          </Card>
          <Card title="Site" data-site-card>
            <div className="text-[14px]">{s.design.mission.site}</div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {site
                ? <Stat label="Elevation"><ValueUnit value={site.altitudeM} kind="dist" /></Stat>
                : <Stat label="Elevation"><span className="text-[13px]">Not set</span><div className="mt-0.5 text-[10.5px] leading-snug" style={{ color: C.dim }}>sea level standard day assumed</div></Stat>}
              <Stat label="Surface wind"><ValueUnit value={s.design.options.windSpeedSurface} kind="speed" /></Stat>
            </div>
            {profileActive && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2" data-mission-wind-profile>
                <span
                  className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium"
                  style={{
                    color: C.accent,
                    border: `1px solid color-mix(in srgb, ${C.accent} 35%, transparent)`,
                    background: `color-mix(in srgb, ${C.accent} 8%, transparent)`,
                  }}
                >
                  Wind profile ({windLayers?.length ?? 0} layers)
                </span>
                {!embedded && <Button small onClick={() => s.set({ stage: 'mission' })}>Edit in Flight → Mission &amp; Weather</Button>}
              </div>
            )}
            {!site && <div className="mt-2"><Button small onClick={focusSite}>Set launch site</Button></div>}
            <div className="mt-3 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
              <FieldRow label="Field / recovery radius" hint="Optional recovery-area or waiver radius around the pad. Checked in Verify against drift and Monte Carlo landing spread.">
                <FieldRadiusField />
              </FieldRow>
              {fieldRadiusM !== undefined && nominalDriftM !== undefined && (
                <div className="mt-1 flex items-baseline justify-between text-[11.5px]" data-mission-drift-status>
                  <span style={{ color: C.muted }}>Predicted drift</span>
                  <span className="font-geist-mono" style={{ color: nominalDriftM <= fieldRadiusM ? C.ok : C.bad }}>
                    {show(nominalDriftM, 'dist', units, 0).text} {show(nominalDriftM, 'dist', units, 0).unit}
                    {' / '}
                    {show(fieldRadiusM, 'dist', units, 0).text} {show(fieldRadiusM, 'dist', units, 0).unit}
                  </span>
                </div>
              )}
            </div>
          </Card>
        </div>

        <ExampleDesigns />

        <SiteEditor />
      </div>
    </div>
  );
}

/** The bundled example rockets, each loaded as an editable copy. */
export function ExampleDesigns() {
  const s = useWS();
  return (
    <section>
      <div className="mb-2 text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>Start from a popular example</div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
        {PRESETS.map((p) => (
          <button key={p.id} onClick={() => replaceDesign(`the ${p.label} example`, () => s.loadPreset(p.id))} className="rounded-md p-3 text-left hover:bg-white/[0.03]" style={{ border: `1px solid ${presetKeyOf(s.design.vehicle) === p.id ? `color-mix(in srgb, ${C.accent} 45%, transparent)` : C.line}`, background: C.panel }}>
            <div className="text-[13px]">{p.label}</div>
            <div className="mt-1 text-[11.5px] leading-snug" style={{ color: C.muted }}>{p.mission.name}</div>
            <div className="mt-2 font-geist-mono text-[11px]" style={{ color: C.dim }}>{s.motors[p.motorId]?.designation} · {p.mission.site}</div>
            {p.practice && <div className="mt-1 text-[11px]" style={{ color: C.dim }}>{p.practice.tag}</div>}
          </button>
        ))}
      </div>
      <div className="mt-2 text-[11.5px]" style={{ color: C.dim }}>The bundled motor catalog is a small certified set; import a motor file (.eng or .rse) to fly other motors.</div>
      <div className="mt-1 text-[11.5px]" style={{ color: C.dim }}>Loading an example replaces your design with an editable copy; it asks first if you have unsaved edits, and Undo brings your design back. Drop an OpenRocket (.ork), RockSim (.rkt) or Astraea project file anywhere in the window to import it.</div>
    </section>
  );
}

function Card({ title, children, ...rest }: { title: string; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className="rounded-md p-3.5" style={{ background: C.panel, border: `1px solid ${C.line}` }}><div className="mb-2 text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>{title}</div>{children}</div>;
}

export function MissionInspector() {
  const s = useWS();
  const m = s.design.mission;
  const presetKey = presetKeyOf(s.design.vehicle);
  const copyOf = presetKey === null ? null : PRESETS.find((p) => p.id === presetKey)?.label ?? null;
  return (
    <div className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }}>
      <div className="px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}>
        <div className="text-[11px]" style={{ color: C.dim }}>Mission</div>
        <InlineText value={m.name} ariaLabel="Mission name" onCommit={(name) => s.setMission({ name }, 'Rename mission')} className="-mx-1 w-full text-[14px] font-medium" />
        {copyOf && <div className="mt-0.5 text-[11px]" style={{ color: C.dim }}>Editing a copy of the {copyOf} example</div>}
      </div>
      <InspectorSection title="Rocket">
        <FieldRow label="Name"><InlineText value={s.design.vehicle.name} ariaLabel="Rocket name" onCommit={(name) => s.setVehicle({ name }, 'Rename rocket')} className="w-[170px] py-1 text-right text-[12.5px]" style={{ background: C.sunken, border: `1px solid ${C.line}` }} /></FieldRow>
        <label className="mt-1 block text-[12.5px]" style={{ color: C.muted }}>Description
          <textarea aria-label="Rocket description" value={s.design.vehicle.notes ?? ''} rows={3} onChange={(e) => s.setVehicle({ notes: e.target.value }, 'Edit description')}
            className="mt-1 block w-full resize-y rounded px-2 py-1 text-[12.5px] outline-none" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }} placeholder="What is this rocket for?" />
        </label>
      </InspectorSection>
      <InspectorSection title="Goal">
        <FieldRow label="Target apogee"><TargetField /></FieldRow>
        <FieldRow label="Apogee tolerance" hint="Allowed deviation from target apogee (default 5%)."><ApogeeToleranceField /></FieldRow>
        <FieldRow label="Field / recovery radius" hint="Optional recovery-area or waiver radius around the pad. Checked in Verify against drift and Monte Carlo landing spread."><FieldRadiusField /></FieldRow>
        <FieldRow label="Site"><input aria-label="Mission site" value={m.site} onChange={(e) => s.setMission({ site: e.target.value }, 'Site')} className="w-[150px] rounded px-2 py-1 text-[12.5px] outline-none" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }} /></FieldRow>
      </InspectorSection>
      <LaunchInspector />
    </div>
  );
}
