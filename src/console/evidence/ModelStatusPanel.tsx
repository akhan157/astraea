/**
 * Read-only model & evidence status: which model/engine produced results and
 * what is (and is not) established about them. Restates existing documented
 * facts only — never a qualification claim, never a green pass for unvalidated
 * quantities. Serves teammate reproducibility without developer help.
 */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { isDesktop } from '../../desktop/external';
import { useProjectStore } from '../../state/project';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { calibrationEngineStatus } from '../../application/calibrationApplicability';
import { compareEngineIdentity, describeEngineIdentity, type EngineIdentity } from '../../engine/identity';
import { ACCURACY_URL } from '../../lib/links';
import { ACCURACY_CLAIM, BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import { boosterLandingAvailability } from '../../application/flightLanding';
import { useAnalysisStore } from '../../state/analysis';
import type { Dispersion, FlightRun } from '../data/contract';
import { BUILT_UP_DRAG_REFUSED, axialDragText, builtUpDragWasRefused } from '../data/builtUpDrag';
import { useDesign, useWS } from '../store';
import { useUnits } from '../hooks';
import { show } from '../kit/units';
import { useCurrentEngineIdentity } from './CalibrationChip';
import { C } from '../kit/theme';
import { Disclosure } from '../kit/Disclosure';
import { AeroModelProvenanceButton } from './AeroModelProvenance';
import { transonicModelLabel } from '../stages/RulesetPanel';

/** The honest attribution sentence for a result/current engine comparison. */
export function engineAttribution(match: 'same' | 'different' | 'unknown', hasRun: boolean): string {
  if (!hasRun) return 'Run a simulation to compare engine identity.';
  if (match === 'same') return 'Matches the current engine bytes.';
  return match === 'different'
    ? 'Different engine — differences may not be from the design alone.'
    : 'Engine match unknown — differences may not be from the design alone.';
}

function Row({ label, children, ...rest }: { label: string; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <div {...rest} className="flex flex-wrap gap-1 text-[11.5px]">
    <span className="w-40 shrink-0" style={{ color: C.muted }}>{label}</span>
    <span className="min-w-0 flex-1 break-words">{children}</span>
  </div>;
}

/** The engine SHA-256 is a reference, not reading matter: short form here, full hash on demand. */
function EngineIdentityLine({ identity }: { identity: EngineIdentity | undefined }): JSX.Element {
  if (identity?.kind === 'production-rust-wasm' && identity.sha256 !== null) {
    return <>production WASM SHA-256{' '}
      <span className="font-geist-mono" title={identity.sha256}>{identity.sha256.slice(0, 12)}…</span>
    </>;
  }
  return <>{describeEngineIdentity(identity)}</>;
}

/**
 * One engine manifest line, or a factual absence note. The panel adds no
 * interpretation; a refused drag source is named by the caller.
 */
function manifestOf(run: FlightRun, key: 'atmosphere' | 'thrustPressure' | 'axialDrag'): string {
  const value = run.manifest[key];
  return typeof value === 'string' && value.length > 0 ? value : 'not reported by this engine';
}

function ThirdPartyNoticesLink(): JSX.Element {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  const close = useCallback((): void => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previousFocus.current?.focus?.();
    };
  }, [open, close]);

  useEffect(() => {
    if (!open || text !== null) return;
    let cancelled = false;
    setError(null);
    fetch('../third-party-notices.txt')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((body) => { if (!cancelled) setText(body); })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => { cancelled = true; };
  }, [open, text]);

  if (!isDesktop()) {
    return <a href="../third-party-notices.txt" target="_blank" rel="noreferrer" className="underline">Third-party notices</a>;
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="cursor-pointer underline">
        Third-party notices
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.65)' }}
          onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="third-party-notices-title"
            data-third-party-notices-dialog
            className="flex max-h-[88vh] w-full max-w-[820px] flex-col overflow-hidden rounded-lg"
            style={{ background: C.panel, color: C.fg, border: `1px solid ${C.line}` }}
          >
            <div className="flex items-center justify-between gap-4 border-b p-4" style={{ borderColor: C.line }}>
              <h2 id="third-party-notices-title" className="text-[15px] font-medium">Third-party notices</h2>
              <button
                ref={closeRef}
                type="button"
                onClick={close}
                aria-label="Close third-party notices"
                className="rounded px-2 py-1 text-[11px]"
                style={{ border: `1px solid ${C.line}` }}
              >
                Close
              </button>
            </div>
            <div className="overflow-y-auto p-4 text-[11.5px]">
              {error !== null ? (
                <p role="alert" style={{ color: C.bad }}>Could not load third-party notices ({error}).</p>
              ) : text === null ? (
                <p style={{ color: C.muted }}>Loading third-party notices…</p>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-geist-mono text-[11px] leading-relaxed">{text}</pre>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function ModelStatusPanel(): JSX.Element {
  const project = useProjectStore((s) => s.project);
  const committed = useWS().committed;
  const currentEngine = useCurrentEngineIdentity();
  const model = resolveFlightModel(project.flightModel);
  const candidateSelected = isCandidateFlightModel(model);
  // Ordinary status reports the recorded result only when it belongs to the
  // currently selected model; mismatched history stays in Saved Runs.
  const run = candidateSelected ? undefined : committed?.run;
  const candidate = candidateSelected ? committed?.candidate : undefined;
  const design = useDesign();
  const applicability = design.calibrationApplicability;
  const calibrationEngine = project.dragCalibration === undefined
    ? null : calibrationEngineStatus(project.dragCalibration, currentEngine);
  const ensembleRecord = useAnalysisStore((s) => s.completed.ensemble);
  const dispersion = ensembleRecord?.payload !== null && typeof ensembleRecord?.payload === 'object'
    && 'dispersion' in (ensembleRecord.payload as Record<string, unknown>)
    ? (ensembleRecord.payload as { dispersion?: Dispersion }).dispersion
    : undefined;
  const resultIdentity = committed?.engineIdentity;
  const engineMatch = compareEngineIdentity(resultIdentity, currentEngine);
  const hasResult = run !== undefined || candidate !== undefined;
  const units = useUnits();
  const maxMach = run?.summary.maxMach.value;
  const aboveMachScope = maxMach !== undefined && Number.isFinite(maxMach) && maxMach > DEV_EMPIRICAL_MACH_MAX;
  const isStaged = (project.vehicle.staging?.stages.length ?? 0) > 1;
  const booster = run?.boosterTrajectory;
  const boosterAvail = booster ? boosterLandingAvailability(booster) : null;
  return (
    <section aria-label="Model and evidence status" data-model-status-panel className="space-y-1.5 rounded-md p-3.5"
      style={{ background: C.panel, border: `1px solid ${C.line}` }}>
      <h2 className="text-[13px] font-medium">Model &amp; evidence status</h2>
      <p className="text-[11px]" style={{ color: C.dim }}>Read-only provenance for the active model, engine, and calibration.</p>
      <Row label="Flight model">
        <span data-model-id>{model.modelId}</span> · {model.environmentId} · {model.mechanicalModelId} · {model.calibrationPolicyId}
        <div style={{ color: candidateSelected ? C.warn : C.muted }}>
          {candidateSelected
            ? 'Opt-in experimental candidate (unqualified).'
            : 'Legacy model contract (contract ID only — not an executable checksum or accuracy claim).'}
        </div>
      </Row>
      {design.aeroModel === undefined ? null : (
        <Row label="Aero model">
          <span data-aero-model-id>{design.aeroModel.modelId} {design.aeroModel.modelVersion}</span> · hybrid
          <div className="mt-1"><AeroModelProvenanceButton /></div>
        </Row>
      )}
      <Row label="Engine">
        <div>Result: {!hasResult ? (candidateSelected ? 'no completed candidate run recorded' : 'no completed run recorded') : <EngineIdentityLine identity={resultIdentity} />}</div>
        <div>Current: {currentEngine === undefined ? 'identity unavailable or loading' : <EngineIdentityLine identity={currentEngine} />}</div>
        <div data-engine-attribution data-engine-tone={hasResult && engineMatch !== 'same' ? 'warn' : 'muted'} style={{ color: hasResult && engineMatch !== 'same' ? C.warn : C.muted }}>
          {engineAttribution(engineMatch, hasResult)}
        </div>
        {((resultIdentity?.kind === 'production-rust-wasm' && resultIdentity.sha256 !== null)
          || (currentEngine?.kind === 'production-rust-wasm' && currentEngine.sha256 !== null)) && (
          <Disclosure className="mt-1" summary="Show full hashes">
            <div className="mt-1 break-all font-geist-mono text-[10px]" style={{ color: C.dim }}>
              <div>Result: {hasResult ? describeEngineIdentity(resultIdentity) : (candidateSelected ? 'no completed candidate run recorded' : 'no completed run recorded')}</div>
              <div>Current: {currentEngine === undefined ? 'identity unavailable or loading' : describeEngineIdentity(currentEngine)}</div>
            </div>
          </Disclosure>
        )}
      </Row>
      <Row label="Drag calibration">
        {applicability.status === 'none'
          ? <span>None (using model drag).</span>
          : applicability.status === 'inactive'
            ? applicability.reason === 'flight-model'
              ? <span data-calibration-binding="incompatible" style={{ color: C.warn }}>Inactive — bound to another flight model; does not affect runs.</span>
              : <span data-calibration-binding="fit-inputs-changed" style={{ color: C.warn }}>Inactive — inputs changed since fit; does not affect runs.</span>
            : calibrationEngine === 'different' || calibrationEngine === 'unknown'
              ? <span data-calibration-binding={`${applicability.model}-engine-${calibrationEngine}`} style={{ color: C.warn }}>
                  {calibrationEngine === 'different'
                    ? 'Refused — fit engine differs from this engine. Refit or remove.'
                    : 'Refused — fit engine cannot be verified (no SHA-256). Refit or remove.'}
                </span>
              : <span data-calibration-binding={applicability.model}>
                  {applicability.model === 'bound'
                    ? `Active (${applicability.calibration.fitProvenance!.flightModelBinding!.modelId})`
                    : 'Active legacy fit (binding unverified)'}
                  {' · '}
                  {calibrationEngine === 'same' ? 'engine verified' : 'engine unverified'}
                  {' · '}
                  1-flight adjustment, not a validation of the model.
                </span>}
      </Row>
      {run !== undefined && run.physicsOptions !== undefined && (
        <>
          <Row label="Atmosphere" data-row="atmosphere">
            {manifestOf(run, 'atmosphere')}
          </Row>
          <Row label="Thrust pressure" data-row="thrust-pressure">
            {manifestOf(run, 'thrustPressure')}
          </Row>
          <Row label="Axial drag" data-row="axial-drag">
            {builtUpDragWasRefused(run.physicsOptions, run.manifest) && (
              <span style={{ color: C.warn }}>{BUILT_UP_DRAG_REFUSED} </span>
            )}
            {manifestOf(run, 'axialDrag')}
          </Row>
        </>
      )}
      {run === undefined && dispersion !== undefined
        && dispersion.physicsOptions?.flightDragSource !== undefined && axialDragText(dispersion.axialDrag) !== undefined && (
        <Row label="Axial drag" data-row="axial-drag">{builtUpDragWasRefused(dispersion.physicsOptions, { axialDrag: axialDragText(dispersion.axialDrag)! }) && <span style={{ color: C.warn }}>{BUILT_UP_DRAG_REFUSED} </span>}{axialDragText(dispersion.axialDrag)}</Row>
      )}
      <Row label="Transonic & scope" data-row="run-provenance">
        <div>
          Transonic / boattail: <strong>{transonicModelLabel(project.vehicle)}</strong> · US76 atmosphere (0–1000 km; &gt;100 km rarefied) · blind validation M ≤ {BLIND_VALIDATED_MACH_MAX.toFixed(2)} · dev empirical scope M ≤ {DEV_EMPIRICAL_MACH_MAX.toFixed(2)}
        </div>
        {aboveMachScope && (
          <div style={{ color: C.warn }}>
            Caution: peak Mach {maxMach.toFixed(2)} exceeds the M ≤ {DEV_EMPIRICAL_MACH_MAX.toFixed(2)} dev empirical scope (blind validation ≤ M {BLIND_VALIDATED_MACH_MAX.toFixed(2)}); higher-Mach drag is extrapolated.
          </div>
        )}
        {isStaged && (
          <div style={{ color: run?.ignitionLockedOut ? C.warn : C.muted }}>
            2-stage ignition lockout:{' '}
            {run === undefined
              ? 'pending run'
              : run.ignitionLockedOut
                ? `locked out (${run.ignitionTiltDeg?.toFixed(1) ?? '?'}°${run.lockoutReason ? ` · ${run.lockoutReason}` : ''})`
                : `armed${run.ignitionTiltDeg !== undefined ? ` (${run.ignitionTiltDeg.toFixed(1)}°)` : ''}`}
            {booster && (
              boosterAvail?.available ? (
                <>
                  {' · '}Jettisoned booster landing:{' '}
                  {show(booster.landingVelocity, 'speed', units, 1).text} {show(booster.landingVelocity, 'speed', units, 1).unit}
                  {' · drift '}
                  {show(booster.landingDistance, 'dist', units, 0).text} {show(booster.landingDistance, 'dist', units, 0).unit}
                  {!booster.hasRecovery ? ' (ballistic)' : ''}
                </>
              ) : (
                <>
                  {' · '}Jettisoned booster landing: unavailable ({boosterAvail?.reason ?? 'did not reach ground'})
                  {!booster.hasRecovery ? ' (ballistic)' : ''}
                </>
              )
            )}
          </div>
        )}
      </Row>
      <Row label="Validation scope">
        <div data-validation-claim>{ACCURACY_CLAIM}</div>
        <p className="text-[11px]" style={{ color: C.dim }}>Software checks are separate from physical qualification.</p>
        <span className="flex flex-wrap gap-x-4">
          <a href={ACCURACY_URL} target="_blank" rel="noreferrer" className="underline">How accurate is it?</a>
          <ThirdPartyNoticesLink />
        </span>
      </Row>
    </section>
  );
}
