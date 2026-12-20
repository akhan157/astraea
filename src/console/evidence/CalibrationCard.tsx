/**
 * Effective vertical-coast drag fit with explicit applicability assumptions
 * and project application provenance.
 *
 *  - Fit: coast points are derived from the log (`deriveCoastPoints`), the
 *    model's own coast Cd comes from the same estimator over the model's
 *    flight of the committed design with no calibration, and the scale is
 *    fitted / model. Any change to the log, design, motor or site marks the
 *    fit stale; a stale fit shows no numbers.
 *  - Apply: stores the scale with its provenance in the project (undoable,
 *    saved with it); every run then carries it and reads Calibrated.
 *  - Manual points (advanced): the old coast table, now empty by default and
 *    analysis-only. It is never applied to a project.
 */
import React, { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Variable } from 'lucide-react';
import { calibrateCd, MIN_VELOCITY_MS, type CalibrationResult, type CoastPoint } from '../../evidence/calibration';
import { WINDOW_HALF_WIDTH_ALTITUDE_S, WINDOW_HALF_WIDTH_VELOCITY_S } from '../../evidence/coastWindow';
import { fitDragScale, refitDragScaleWithinEvents, screenCalibrationAbstention, DRAG_SCALE_MAX, DRAG_SCALE_MIN, type CalibrationAbstentionResult, type DragFit, type ModelTelemetryPoint } from '../../evidence/dragFit';
import type { TrajectorySample } from '../../evidence/altimetry';
import { type LogProvenance, UNAVAILABLE_HASH } from '../../evidence/logProvenance';
import { buildDragCalibration, describeDragCalibration } from '../../application/dragCalibration';
import { calibrationEngineStatus } from '../../application/calibrationApplicability';
import { isCandidateFlightModel, resolveFlightModel, type FlightModelSelection } from '../../application/flightModel';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import { hashHex } from '../../application/caseResolver';
import { modelCalibrationEventEvidence, type CalibrationSideEvidence } from '../../evidence/calibrationEligibility';
import { CalibrationReview, calibrationReviewResult, emptyCalibrationReview, reviewedCalibrationEvents } from './CalibrationReview';
import { getAtmosphereAt } from '../../sim/flightSimulator';
import { simulateFlightRecorded, stabilityOfRecorded } from '../../tauri/bridge';
import { useProjectStore } from '../../state/project';
import { sixDofOptions } from '../data/adapter';
import { consoleActions, contentKeyOf, designOf, engineIsAvailable, motorOfId, uncalibratedRunKey, useDesign } from '../store';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { Disclosure } from '../kit/Disclosure';
import { ProvenancePill } from '../kit/ProvenancePill';
import type { ImportedLog } from './AltimetryCard';
import { DragCalibrationChip, useCurrentEngineIdentity } from './CalibrationChip';
import { compareEngineIdentity, describeEngineIdentity, type EngineIdentity } from '../../engine/identity';
import { Card, KvRow, Note, Notice, PlainNumberField, Well, fmt, toNumber } from './studioKit';
import { effectiveFlightDragSource, withResolvedDragChoice } from '../../application/caseResolver';

const FIT_ASSUMPTIONS =
  'Vertical coast fit in calm air (ISA density, constant mass, no chutes).';

/** A completed fit, with the exact inputs it was made from. */
interface FitState {
  engineIdentity: EngineIdentity;
  /** Selection resolved when the fit ran; the artifact binds to this, not to whatever selection is current at apply time. */
  flightModel: FlightModelSelection;
  key: string;
  fit: DragFit;
  provenance: LogProvenance;
  designMassKg: number;
  motorCasingKg: number;
  refDiameterM: number;
  launchElevationM: number;
  observedLaunchElevationM?: number;
  fitDesign: ReturnType<typeof designOf>;
  fitMotor: NonNullable<ReturnType<typeof motorOfId>>;
  logApogeeM: number;
  modelApogeeM: number;
  modelKey: string;
  modelEvents: CalibrationSideEvidence;
  normalizedLogKey: string;
  modelTelemetry: ReadonlyArray<ModelTelemetryPoint>;
  logSamples: ReadonlyArray<TrajectorySample>;
  abstention: CalibrationAbstentionResult;
}

async function runCalibratedApogeeSelfCheck(
  design: ReturnType<typeof designOf>,
  motor: NonNullable<ReturnType<typeof motorOfId>>,
  scale: number,
  expectedEngineIdentity: EngineIdentity,
): Promise<{ calibratedModelApogeeM: number } | { calibratedApogeeCheckError: string }> {
  try {
    const calCheck = await simulateFlightRecorded(design.vehicle, motor, {
      ...sixDofOptions(design.options),
      dragCdScale: scale,
    });
    if (compareEngineIdentity(calCheck.engineIdentity, expectedEngineIdentity) === 'different') {
      return { calibratedApogeeCheckError: 'calibrated self-check flight used a different engine than the baseline fit' };
    }
    let telPeak = -Infinity;
    for (const pt of calCheck.value.telemetry) {
      if (Number.isFinite(pt.altitude) && pt.altitude > telPeak) telPeak = pt.altitude;
    }
    if (Number.isFinite(telPeak) && telPeak > 0) {
      return { calibratedModelApogeeM: telPeak };
    }
    if (Number.isFinite(calCheck.value.apogeeAltitude) && calCheck.value.apogeeAltitude > 0) {
      return { calibratedModelApogeeM: calCheck.value.apogeeAltitude };
    }
    return { calibratedApogeeCheckError: 'calibrated self-check flight returned no positive finite apogee' };
  } catch (err) {
    return { calibratedApogeeCheckError: err instanceof Error ? err.message : String(err) };
  }
}

const gramsOf = (kg: number): string => `${(kg * 1000).toFixed(1)} g`;
const secondsOf = (s: number): string => `${s.toFixed(2)} s`;

function Subhead({ children }: { children: React.ReactNode }): JSX.Element {
  return <div className="text-[10.5px] font-medium tracking-[0.12em] uppercase" style={{ color: C.dim }}>{children}</div>;
}

/** The calibration the project carries, with its provenance and the way out. */
function AppliedCalibration(): JSX.Element | null {
  const currentEngine = useCurrentEngineIdentity();
  const calibration = useProjectStore((s) => s.project.dragCalibration);
  // The same resolution design/dispatch/archive use: model binding + exact
  // fit-time inputs. Anything else keeps the artifact as history.
  const design = useDesign();
  if (calibration === undefined) return null;
  const applicability = design.calibrationApplicability;
  const active = applicability.status === 'active';
  const state = applicability.status === 'none' ? 'none'
    : applicability.status === 'active' ? `active-${applicability.model}`
      : `inactive-${applicability.reason}`;
  const engine = calibrationEngineStatus(calibration, currentEngine);
  // A recorded engine identity must match exactly before the scale is
  // dispatched; the UI must not call that artifact active on a mismatch.
  const engineBlocked = engine === 'different' || engine === 'unknown';
  const dispatchable = active && !engineBlocked;
  const file = calibration.source.fileName ?? 'pasted log';
  const sha = calibration.source.sha256Hex === UNAVAILABLE_HASH ? 'checksum unavailable' : calibration.source.sha256Hex;
  const isStaged = Boolean(design.vehicle.staging && design.vehicle.staging.stages.length > 1);
  return (
    <Well className="space-y-1.5" >
      <div data-drag-calibration-applied={calibration.scale.toFixed(3)} data-calibration-applicability={state} className="space-y-1.5">
        {isStaged && (
          <Note tone="warn" role="status">Multi-stage rocket: coast-phase drag calibration is single-stage only and should be removed or refit on a single-stage configuration.</Note>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Subhead>{dispatchable ? 'Applied to this project'
            : active ? 'Input-compatible · engine verification required' : 'Retained on this project (inactive)'}</Subhead>
          {dispatchable && <DragCalibrationChip calibration={calibration} />}
          <span className="ml-auto" />
          <Button small onClick={() => consoleActions.setDragCalibration(undefined, 'Remove drag calibration')}>Remove calibration</Button>
        </div>
        <KvRow label={dispatchable ? 'Applied scale' : 'Stored scale (not applied)'} value={calibration.scale.toFixed(3)} unit="× airframe Cd" />
        <KvRow label="Fitted Cd / model Cd" value={`${calibration.fittedCd.toFixed(4)} / ${calibration.modelCd.toFixed(4)}`} />
        <KvRow label="In-sample equivalent-force RMSE" value={`${calibration.rmseN.toFixed(3)} N`} tone="muted" />
        <KvRow label="Log file" value={file} />
        <KvRow label="Log SHA-256" value={sha} />
        <KvRow label="Fit window" value={`${secondsOf(calibration.window.startS)} – ${secondsOf(calibration.window.endS)}`} />
        <KvRow label="Points" value={`${calibration.window.pointsUsed} used · ${calibration.window.pointsExcluded} excluded`} tone="muted" />
        <KvRow label="Recorded fit engine" value={describeEngineIdentity(calibration.fitProvenance?.engineIdentity)} tone="muted" />
        <KvRow label="Current engine" value={currentEngine === undefined ? 'identity unavailable or loading' : describeEngineIdentity(currentEngine)} tone="muted" />
        {engine === 'different' && <Note tone="warn" role="status">Fit engine differs from this engine — runs refuse this scale. Refit or remove.</Note>}
        {engine === 'unknown' && <Note tone="warn" role="status">Fit engine cannot be verified (no SHA-256) — runs refuse this scale. Refit or remove.</Note>}
        <KvRow label="Applied" value={calibration.appliedAt} tone="muted" />
        {applicability.status === 'inactive' && applicability.reason === 'flight-model'
          ? <Note tone="warn" role="status">Inactive — bound to another flight model ({calibration.fitProvenance?.flightModelBinding?.modelId ?? 'unknown'}); retained as history only.</Note>
          : applicability.status === 'inactive'
            ? <Note tone="warn" role="status">
                Inactive — inputs changed since fit; excluded from runs. Restore fit inputs or refit.
                <span className="font-geist-mono" style={{ color: C.dim }}> Fit {applicability.recordedFitInputKey ?? 'unavailable'} · current {applicability.currentFitInputKey ?? 'unkeyable'}.</span>
              </Note>
            : active && applicability.model === 'bound'
              ? <Note>Model binding: {calibration.fitProvenance!.flightModelBinding!.modelId}.</Note>
              : active && <Note>Legacy fit — model binding unverified.</Note>}
        {calibration.fitProvenance !== undefined && <KvRow label="Stored selection policy" value={calibration.fitProvenance.selection?.policy ?? 'heuristic-v1 (original CAL-E1 selection)'} tone="muted" />}
        <Note tone={dispatchable ? undefined : 'warn'}>{calibration.fitProvenance === undefined
          ? 'Legacy adjustment — eligibility and provenance unverified.'
          : dispatchable
            ? 'Conditionally eligible from declared evidence — not independently verified.'
            : active
              ? 'Fit engine unverified for dispatch — scale not sent to runs.'
              : 'Not applied to current runs. Refit for current inputs to apply.'}</Note>
        {calibration.fitProvenance !== undefined && <Disclosure summary="Stored fit support and evidence" summaryClassName="text-[12px]">
          <div className="space-y-1.5 pt-2">
            {(['log', 'model'] as const).map((side) => {
              const p = calibration.fitProvenance!;
              const w = side === 'log' ? p.logWindow : p.modelWindow;
              const e = p.evidence[side];
              return <div key={side}>
                <KvRow label={`${side} selected / raw filter support`} value={`${secondsOf(w.windowStartS)}–${secondsOf(w.windowEndS)} / ${secondsOf(w.supportStartS)}–${secondsOf(w.supportEndS)}`} tone="muted" />
                <KvRow label={`${side} method / half-width / speed`} value={`${w.method} / ±${secondsOf(w.halfWidthS)} / ${fmt(w.minSpeedMs, 2)}–${fmt(w.maxSpeedMs, 2)} m/s`} tone="muted" />
                <KvRow label={`${side} original candidates / low-speed / event excluded / retained`} value={`${w.candidates} / ${w.excluded.lowSpeed} / ${w.excluded.event ?? 0} / ${w.used}`} tone="muted" />
                <Note>{side} burnout: {e.burnout?.earliestS}–{e.burnout?.latestS} s — {e.burnout?.source}. Recovery: {e.recovery?.kind === 'first-event' ? `${e.recovery.event.earliestS}–${e.recovery.event.latestS} s — ${e.recovery.event.source}` : e.recovery?.kind === 'absent-through' ? `absent through ${e.recovery.throughS} s — ${e.recovery.source}` : 'unverified'}.</Note>
                <Note>Motion: {e.verticalMotion?.source}. Constant mass: {e.constantMass?.source}.</Note>
              </div>;
            })}
            <KvRow label="Normalized log identity (FNV-1a32, not a checksum)" value={calibration.fitProvenance.normalizedLogKey} tone="muted" />
          </div>
        </Disclosure>}
        <Note>
          {describeDragCalibration(calibration)}.{' '}
          {dispatchable
            ? '1-flight drag adjustment (not model validation). Run again to refresh, or remove to restore scale 1.'
            : active
              ? 'Not applied — fit engine unverified. Refit on this engine or remove.'
              : 'Not applied — runs use model drag. Restore fit inputs, refit, or remove.'}
        </Note>
      </div>
    </Well>
  );
}

/** Fit from the imported log. */
function LogFit({ log }: { log: ImportedLog | null }): JSX.Element {
  const project = useProjectStore((s) => s.project);
  const motors = useProjectStore((s) => s.motors);
  const mission = useProjectStore((s) => s.mission);
  const shearPa = useProjectStore((s) => s.shearPa);
  const airframeDraft = useProjectStore((s) => s.drafts.airframe);
  const applied = project.dragCalibration;
  // The calibration whose scale actually rides runs now (an inactive artifact is history), which decides
  // whether the legacy tables fly: a fit is only made against them.
  const activeApplied = useMemo(
    () => designOf(project, mission, shearPa, undefined, motors).dragCalibration,
    [project, mission, shearPa, motors],
  );
  const [state, setState] = useState<FitState | null>(null);
  const [busy, setBusy] = useState(false);
  const [refitBusy, setRefitBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState(emptyCalibrationReview);
  const [refit, setRefit] = useState<{ fit: DragFit; abstention: CalibrationAbstentionResult; key: string; eventKey: string } | null>(null);
  const seq = useRef(0);
  const refitSeq = useRef(0);

  // What the fit depends on: the log, and the design/motor/site without any calibration.
  const modelKey = useMemo(() => {
    void project; void motors; void mission; void shearPa;
    return uncalibratedRunKey();
  }, [project, motors, mission, shearPa]);
  const logKey = useMemo(
    () => log === null ? null : contentKeyOf({
      sha: log.provenance.sha256Hex,
      rows: log.provenance.rowCount,
      file: log.provenance.sourceFileName,
      time: log.provenance.timeUnitAssumption,
      altitude: log.provenance.altitudeUnitAssumption,
      padBaroAltAslM: log.padBaroAltAslM ?? null,
      samples: log.samples,
    }),
    [log],
  );
  // The fit depends on the model selection too: switching selection stales the fit,
  // so an A-fitted scale can never be applied under selection B.
  const currentKey = modelKey !== null && logKey !== null
    ? `${modelKey}|${logKey}|${JSON.stringify(resolveFlightModel(project.flightModel))}`
    : null;
  const draftPending = Object.keys(airframeDraft.components).length > 0 || airframeDraft.added.length > 0 || airframeDraft.removed.length > 0;
  const stale = state !== null && state.key !== currentKey;
  const original = state !== null && !stale ? state : null;
  const eventReview = (() => {
    if (original === null) return null;
    try {
      const evidence = reviewedCalibrationEvents(review, original.modelEvents);
      return { evidence, key: JSON.stringify(evidence), error: null };
    } catch (error) {
      return { evidence: null, key: null, error: error instanceof Error ? error.message : String(error) };
    }
  })();
  const currentRefit = original !== null && refit?.key === original.key && refit.eventKey === eventReview?.key ? refit : null;
  const shown = original === null ? null : currentRefit === null ? original : { ...original, fit: currentRefit.fit, abstention: currentRefit.abstention };
  useEffect(() => {
    setReview(emptyCalibrationReview());
    setRefit(null);
    // A successful reimport requires a fresh source review, even for identical samples.
    setState((previous) => previous?.key === currentKey ? null : previous);
    seq.current++;
    refitSeq.current++;
    setBusy(false);
    setRefitBusy(false);
  }, [log]);
  useEffect(() => {
    setReview(emptyCalibrationReview());
    refitSeq.current++;
    setRefitBusy(false);
  }, [currentKey]);
  const eligibility = shown === null ? null : calibrationReviewResult(review, shown.modelEvents, shown.fit);
  const alreadyApplied = shown !== null && applied !== undefined && eligibility?.status === 'conditional' && eligibility.evidence !== null
    && contentKeyOf(applied) === contentKeyOf(buildDragCalibration(shown.fit, shown.provenance, applied.appliedAt, shown.flightModel, eligibility.evidence, shown.modelKey, shown.normalizedLogKey, shown.engineIdentity));

  const isStaged = Boolean(project.vehicle.staging && project.vehicle.staging.stages.length > 1);
  const builtUpBlocked = !isCandidateFlightModel(resolveFlightModel(project.flightModel))
    && !isStaged
    && effectiveFlightDragSource(withResolvedDragChoice(project.vehicle, activeApplied)) !== undefined;
  const explicitlyLegacy = project.vehicle.flightDragSource === 'legacy';

  const blocked = isCandidateFlightModel(resolveFlightModel(project.flightModel))
    ? CANDIDATE_REFUSAL.calibration
    : isStaged
      ? 'Coast-phase drag calibration supports single-stage rockets only; multi-stage vehicles cannot be fitted here.'
      : builtUpBlocked
        ? 'Coast-phase calibration fits the legacy drag model only. Switch to legacy drag below to fit a log (undoable).'
        : !engineIsAvailable()
          ? 'The engine cannot run in this browser.'
          : log === null
            ? 'Import a flight log above to derive coast points from it.'
            : draftPending
              ? 'Apply or discard staged airframe edits first: the fit uses the committed design.'
              : modelKey === null
                ? 'The design fails preflight; repair the motor, mount or launch setup first.'
                : null;

  const handleFit = async () => {
    if (log === null || currentKey === null || modelKey === null || blocked !== null) return;
    const latestProject = useProjectStore.getState().project;
    if (isCandidateFlightModel(resolveFlightModel(latestProject.flightModel))) {
      setError(CANDIDATE_REFUSAL.calibration);
      return;
    }
    if (latestProject.vehicle.staging && latestProject.vehicle.staging.stages.length > 1) {
      setError('Coast-phase drag calibration supports single-stage rockets only; multi-stage vehicles cannot be fitted here.');
      return;
    }
    const mine = ++seq.current;
    refitSeq.current++;
    setBusy(true);
    setRefitBusy(false);
    setError(null);
    setReview(emptyCalibrationReview());
    setRefit(null);
    try {
      const store = useProjectStore.getState();
      const { dragCalibration: _held, ...rest } = store.project;
      // K3: a project whose calibration is ACTIVE and which made no drag choice is on the legacy tables, and
      // the refit must fly them too once the artifact is taken out of the project.
      const active = designOf(store.project, store.mission, store.shearPa, undefined, store.motors).dragCalibration;
      const uncalibrated = { ...rest, vehicle: withResolvedDragChoice(rest.vehicle, active) };
      const design = designOf(uncalibrated, store.mission, store.shearPa, undefined, store.motors);
      const motor = motorOfId(design.motorId);
      if (motor === null) throw new Error(`motor '${design.motorId}' is not in the project catalog`);
      // The model's flight with NO calibration, and the committed design's mass and reference diameter.
      const [recordedFlight, recordedAnalysis] = await Promise.all([
        simulateFlightRecorded(design.vehicle, motor, sixDofOptions(design.options)),
        stabilityOfRecorded(design.vehicle),
      ]);
      if (compareEngineIdentity(recordedFlight.engineIdentity, recordedAnalysis.engineIdentity) === 'different') {
        throw new Error('Calibration model flight and mass analysis used different engines; fit refused.');
      }
      const engineIdentity = recordedAnalysis.engineIdentity.sha256 === null
        ? Object.freeze({ kind: recordedFlight.engineIdentity.kind, sha256: null })
        : recordedFlight.engineIdentity;
      const flight = recordedFlight.value;
      const analysis = recordedAnalysis.value;
      const refDiameterM = analysis.referenceDiameter;
      const coastMassKg = analysis.totalMass + motor.dryMass;
      const fit = fitDragScale({
        log: log.samples,
        coastMassKg,
        refAreaM2: Math.PI * refDiameterM * refDiameterM * 0.25,
        launchElevationM: design.options.launchAltitudeASL,
        modelTelemetry: flight.telemetry,
      });
      const apogeeCheck = await runCalibratedApogeeSelfCheck(design, motor, fit.scale, engineIdentity);
      const abstention = screenCalibrationAbstention(fit, flight.telemetry, log.samples, {
        ...(log.padBaroAltAslM !== undefined ? { observedLaunchElevationM: log.padBaroAltAslM } : {}),
        ...apogeeCheck,
      });
      let logApogeeM = -Infinity;
      for (const sample of log.samples) logApogeeM = Math.max(logApogeeM, sample.altitudeM);
      if (seq.current === mine) {
        setState({
          key: currentKey,
          engineIdentity,
          flightModel: resolveFlightModel(store.project.flightModel),
          fit,
          provenance: log.provenance,
          designMassKg: analysis.totalMass,
          motorCasingKg: motor.dryMass,
          refDiameterM,
          launchElevationM: design.options.launchAltitudeASL,
          observedLaunchElevationM: log.padBaroAltAslM,
          fitDesign: design,
          fitMotor: motor,
          logApogeeM,
          modelApogeeM: flight.apogeeAltitude,
          modelKey,
          modelEvents: modelCalibrationEventEvidence(flight.events),
          normalizedLogKey: `fnv1a32:${hashHex(contentKeyOf(log.samples))}`,
          modelTelemetry: flight.telemetry,
          logSamples: log.samples,
          abstention,
        });
      }
    } catch (err) {
      if (seq.current === mine) {
        setState(null);
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq.current === mine) setBusy(false);
    }
  };

  const canApplyFit = !refitBusy
    && !alreadyApplied
    && shown !== null
    && eligibility?.status === 'conditional'
    && eligibility.evidence !== null
    && shown.abstention.eligible
    && shown.abstention.fitApogeeCheckStatus === 'passed'
    && shown.abstention.elevationCheckStatus !== 'failed';

  const handleApply = () => {
    if (!canApplyFit || shown === null || eligibility?.evidence === null || eligibility === null) return;
    try {
      consoleActions.setDragCalibration(buildDragCalibration(shown.fit, shown.provenance, new Date().toISOString(), shown.flightModel, eligibility.evidence, shown.modelKey, shown.normalizedLogKey, shown.engineIdentity), 'Apply drag calibration');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRefit = async () => {
    if (original === null || eventReview?.evidence === null || eventReview === null || eventReview.key === null) return;
    const mine = ++refitSeq.current;
    const fitKey = original.key;
    const eventKey = eventReview.key;
    setError(null);
    setRefit(null);
    setRefitBusy(true);
    try {
      const fit = refitDragScaleWithinEvents(original.fit, eventReview.evidence);
      const apogeeCheck = await runCalibratedApogeeSelfCheck(original.fitDesign, original.fitMotor, fit.scale, original.engineIdentity);
      const abstention = screenCalibrationAbstention(fit, original.modelTelemetry, original.logSamples, {
        ...(original.observedLaunchElevationM !== undefined ? { observedLaunchElevationM: original.observedLaunchElevationM } : {}),
        ...apogeeCheck,
      });
      if (refitSeq.current === mine) {
        setRefit({ fit, abstention, key: fitKey, eventKey });
      }
    } catch (error) {
      if (refitSeq.current === mine) {
        setError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (refitSeq.current === mine) setRefitBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Subhead>Effective vertical-coast drag fit</Subhead>
        <ProvenancePill tier="engineering-model" />
      </div>
      <Note>{FIT_ASSUMPTIONS}</Note>
      <Disclosure summary="Fit method and limits" summaryClassName="text-[12px] font-medium" summaryStyle={{ color: C.muted }}>
        <ul className="list-disc space-y-1.5 pt-2 pl-4 text-[11px] leading-relaxed" style={{ color: C.dim }}>
          <li>Uses local least-squares deceleration during unpowered coast (points &ge; {MIN_VELOCITY_MS} m/s; &plusmn;{WINDOW_HALF_WIDTH_VELOCITY_S} s velocity or &plusmn;{WINDOW_HALF_WIDTH_ALTITUDE_S} s altitude window) matched against the uncalibrated model run.</li>
          <li>One-flight adjustment only (scale {DRAG_SCALE_MIN}–{DRAG_SCALE_MAX}) — absorbs mass, geometry, wind, and sensor errors and does not validate physical Cd.</li>
          <li>Review burnout/apogee events before applying; transonic baro shocks, pressure glitches, and low-speed quantization degrade fits unless excluded (out-of-sample DOFPro multi-flight checks improved high-bias airframes but did not improve airframe-weighted error overall, so calibration remains Engineering model).</li>
        </ul>
      </Disclosure>
      <div className="flex flex-wrap items-center gap-2">
        <Button primary disabled={blocked !== null || busy} onClick={() => void handleFit()} title={blocked ?? undefined}>
          {busy ? 'Fitting…' : 'Fit drag to this log'}
        </Button>
        {builtUpBlocked && (
          <Button
            small
            data-calibration-switch-legacy
            onClick={() => consoleActions.setVehicle({ flightDragSource: 'legacy' }, 'Switch to legacy drag for fitting')}
          >
            Switch to legacy drag for fitting
          </Button>
        )}
        {explicitlyLegacy && (
          <Button
            small
            data-calibration-restore-builtup
            onClick={() => consoleActions.setVehicle(
              { flightDragSource: activeApplied !== undefined ? 'calibrated' : undefined },
              'Restore built-up drag',
            )}
          >
            Restore built-up drag
          </Button>
        )}
        {blocked !== null && <Note>{blocked}</Note>}
      </div>

      {stale && (
        <Note tone="warn" role="status">▲ The log, design, motor, site or wind changed since the last fit — result is stale, fit again.</Note>
      )}
      {error !== null && <Notice tone="bad" role="alert">{error}</Notice>}

      {shown !== null && (
        <div role="status" aria-live="polite" className="space-y-2.5" data-drag-fit={shown.fit.scale.toFixed(3)} data-coast-selection={shown.fit.selection?.policy ?? 'heuristic-v1'}>
          <Note>{shown.fit.selection === undefined ? 'Original heuristic preview — no event-based point exclusion.' : 'Explicit refit within declared event bounds — original local fits retained; this is a different selection.'}</Note>
          {refit !== null && currentRefit === null && <Notice tone="warn" role="status">Event evidence changed — the previous refit is stale. The original heuristic preview is shown; refit explicitly before applying an event-qualified result.</Notice>}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Well className="space-y-1">
              <Subhead>Logged coast</Subhead>
              <KvRow label="Data window" value={`${secondsOf(shown.fit.logWindow.windowStartS)} – ${secondsOf(shown.fit.logWindow.windowEndS)}`} />
              <KvRow label="Velocity peak → highest recorded altitude" value={`${secondsOf(shown.fit.logWindow.burnoutS)} → ${secondsOf(shown.fit.logWindow.apogeeS)}`} tone="muted" />
              {shown.fit.logWindow.burnoutS === log?.samples[0]?.timeS && <Note>Velocity peak is at the imported log boundary; motor burnout is not established.</Note>}
              {shown.fit.logWindow.apogeeS === log?.samples[log.samples.length - 1]?.timeS && <Note>Highest recorded altitude is at the imported log boundary; an apex is not established.</Note>}
              <KvRow label="Method" value={shown.fit.logWindow.method === 'velocity-column' ? 'velocity column' : 'altitude derivative'} tone="muted" />
              <KvRow label="Smoothing half-width" value={`±${secondsOf(shown.fit.logWindow.halfWidthS)}`} tone="muted" />
              <KvRow label="Raw filter support" value={`${secondsOf(shown.fit.logWindow.supportStartS)} – ${secondsOf(shown.fit.logWindow.supportEndS)}`} tone="muted" />
              <KvRow label="Selected speed range" value={`${fmt(shown.fit.logWindow.minSpeedMs, 2)} – ${fmt(shown.fit.logWindow.maxSpeedMs, 2)} m/s`} tone="muted" />
              <KvRow label="Points used" value={String(shown.fit.logWindow.used)} />
              <KvRow label="Points excluded" value={`${shown.fit.logWindow.excluded.lowSpeed} under ${MIN_VELOCITY_MS} m/s`} tone="muted" />
              {shown.fit.selection !== undefined && <>
                <KvRow label="Log original candidates / event excluded / retained" value={`${shown.fit.logWindow.candidates} / ${shown.fit.logWindow.excluded.event} / ${shown.fit.logWindow.used}`} tone="muted" />
                <KvRow label="Log original selected / raw support" value={`${secondsOf(shown.fit.selection.originalLogWindow.windowStartS)}–${secondsOf(shown.fit.selection.originalLogWindow.windowEndS)} / ${secondsOf(shown.fit.selection.originalLogWindow.supportStartS)}–${secondsOf(shown.fit.selection.originalLogWindow.supportEndS)}`} tone="muted" />
                <KvRow label="Log regression leverage retained" value={`${(100 * shown.fit.selection.logExclusions.retainedLeverageFraction).toFixed(2)}%`} tone="muted" />
              </>}
              <KvRow label="Kept non-positive" value={String(shown.fit.logWindow.nonPositiveKept)} tone="muted" />
              <KvRow label="Fitted effective Cd" value={fmt(shown.fit.fittedCd, 4)} />
              <KvRow label="In-sample equivalent-force RMSE" value={`${fmt(shown.fit.rmseN, 3)} N`} tone="muted" />
            </Well>
            <Well className="space-y-1">
              <Subhead>The model’s own coast, same design and site</Subhead>
              <KvRow label="Model coast window" value={`${secondsOf(shown.fit.modelWindow.windowStartS)} – ${secondsOf(shown.fit.modelWindow.windowEndS)}`} tone="muted" />
              <KvRow label="Model smoothing half-width" value={`±${secondsOf(shown.fit.modelWindow.halfWidthS)}`} tone="muted" />
              <KvRow label="Model raw filter support" value={`${secondsOf(shown.fit.modelWindow.supportStartS)} – ${secondsOf(shown.fit.modelWindow.supportEndS)}`} tone="muted" />
              <KvRow label="Native final burnout bounds" value={shown.modelEvents.burnout === undefined ? 'unverified' : `${secondsOf(shown.modelEvents.burnout.earliestS)} – ${secondsOf(shown.modelEvents.burnout.latestS)}`} tone="muted" />
              <KvRow label="Native first recovery bounds" value={shown.modelEvents.recovery?.kind !== 'first-event' ? 'unverified' : `${secondsOf(shown.modelEvents.recovery.event.earliestS)} – ${secondsOf(shown.modelEvents.recovery.event.latestS)}`} tone="muted" />
              <KvRow label="Model selected speed range" value={`${fmt(shown.fit.modelWindow.minSpeedMs, 2)} – ${fmt(shown.fit.modelWindow.maxSpeedMs, 2)} m/s`} tone="muted" />
              <KvRow label="Model points used" value={String(shown.fit.modelWindow.used)} tone="muted" />
              {shown.fit.selection !== undefined && <>
                <KvRow label="Model original candidates / low-speed / event excluded / retained" value={`${shown.fit.modelWindow.candidates} / ${shown.fit.modelWindow.excluded.lowSpeed} / ${shown.fit.modelWindow.excluded.event} / ${shown.fit.modelWindow.used}`} tone="muted" />
                <KvRow label="Model original selected / raw support" value={`${secondsOf(shown.fit.selection.originalModelWindow.windowStartS)}–${secondsOf(shown.fit.selection.originalModelWindow.windowEndS)} / ${secondsOf(shown.fit.selection.originalModelWindow.supportStartS)}–${secondsOf(shown.fit.selection.originalModelWindow.supportEndS)}`} tone="muted" />
                <KvRow label="Model regression leverage retained" value={`${(100 * shown.fit.selection.modelExclusions.retainedLeverageFraction).toFixed(2)}%`} tone="muted" />
              </>}
              <KvRow label="Model coast Cd" value={fmt(shown.fit.modelCd, 4)} />
              <div className="pt-1" style={{ borderTop: `1px solid ${C.line}` }}>
                <KvRow label="Drag scale" value={fmt(shown.fit.scale, 3)} unit="= fitted ÷ model" tone="accent" />
              </div>
              <KvRow label="Coast mass" value={gramsOf(shown.fit.coastMassKg)} unit={`(${gramsOf(shown.designMassKg)} design + ${gramsOf(shown.motorCasingKg)} casing)`} tone="muted" />
              <KvRow label="Reference diameter" value={`${(shown.refDiameterM * 1000).toFixed(1)} mm`} tone="muted" />
              <KvRow label="Site elevation" value={`${shown.launchElevationM.toFixed(0)} m`} tone="muted" />
              <KvRow label="Highest logged altitude / model apogee" value={`${shown.logApogeeM.toFixed(1)} m / ${shown.modelApogeeM.toFixed(1)} m`} unit="uncalibrated" tone="muted" />
              <div data-calibration-elevation-check={shown.abstention.elevationCheckStatus}>
                <KvRow
                  label="Pad elevation check"
                  value={
                    shown.abstention.elevationCheckStatus === 'passed'
                      ? `Passed (Δ ${Math.round(shown.abstention.elevationMismatchM ?? 0)} m)`
                      : shown.abstention.elevationCheckStatus === 'failed'
                        ? `Blocked (Δ ${Math.round(shown.abstention.elevationMismatchM ?? 0)} m)`
                        : 'Unavailable (log has no ASL column)'
                  }
                  tone={shown.abstention.elevationCheckStatus === 'passed' ? 'ok' : 'muted'}
                />
              </div>
              <div data-calibration-apogee-check={shown.abstention.fitApogeeCheckStatus}>
                <KvRow
                  label="Calibrated apogee self-check"
                  value={
                    shown.abstention.fitApogeeCheckStatus === 'passed'
                      ? `Passed (${(shown.abstention.fitApogeeWorseningPp ?? 0) >= 0 ? '+' : ''}${(shown.abstention.fitApogeeWorseningPp ?? 0).toFixed(1)} pp)`
                      : shown.abstention.fitApogeeCheckStatus === 'failed'
                        ? 'Blocked (failed or inconsistent)'
                        : 'Unavailable (insufficient apogee evidence)'
                  }
                  tone={shown.abstention.fitApogeeCheckStatus === 'passed' ? 'ok' : 'muted'}
                />
              </div>
            </Well>
          </div>
          {shown.fit.warning !== null && <Notice tone="warn" role="status">{shown.fit.warning}</Notice>}
          {!shown.abstention.eligible && (
            <div data-calibration-abstention="true">
              <Notice tone="warn" role="status">
                Fit blocked by regime/sensor abstention gate (peak coast M {shown.abstention.peakCoastMach.toFixed(2)}, {shown.abstention.baroSpikeCount} spikes):{' '}
                {shown.abstention.reasons.map((r) => r.detail).join(' ')}
              </Notice>
            </div>
          )}
          <Note>
            Applies to powered and coast airframe drag (a lower fitted Cd raises apogee). Does not verify whole-flight accuracy.
          </Note>
          <CalibrationReview values={review} onChange={setReview} />
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={refitBusy || eventReview?.evidence === null || eventReview === null} onClick={() => void handleRefit()}>
              {refitBusy ? 'Refitting…' : 'Refit within reviewed events'}
            </Button>
            {eventReview?.error !== null && eventReview?.error !== undefined && <Note>{eventReview.error}</Note>}
          </div>
          <Note>Excludes points overlapping burnout or recovery without altering raw samples or smoothing; motion and mass review is still required to apply.</Note>
          {eligibility !== null && <div data-calibration-eligibility={eligibility.status}><Notice tone="warn" role="status">
            {eligibility.status === 'conditional'
              ? 'Conditionally eligible from declared evidence — not independently verified.'
              : `Analysis-only preview — ${eligibility.status}. ${eligibility.reasons.join('; ')}.`}
          </Notice></div>}
          <div className="flex flex-wrap items-center gap-2">
            <Button primary disabled={!canApplyFit} onClick={handleApply}>Apply to this project</Button>
            {alreadyApplied && <Note>This fit is already applied.</Note>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────── advanced: manual coast points ───────────── */

/** One editable coast-phase row (text-backed for inline editing). */
interface CoastRow {
  velocityMs: string;
  density: string;
  massKg: string;
  refAreaM2: string;
  accelMs2: string;
}

function rowToCoastPoint(row: CoastRow): CoastPoint | null {
  const velocityMs = toNumber(row.velocityMs);
  const density = toNumber(row.density);
  const massKg = toNumber(row.massKg);
  const refAreaM2 = toNumber(row.refAreaM2);
  const accelMs2 = toNumber(row.accelMs2);
  if (velocityMs === null || density === null || massKg === null || refAreaM2 === null || accelMs2 === null) return null;
  return { velocityMs, density, massKg, refAreaM2, accelMs2 };
}

const COLUMNS: Array<{ key: keyof CoastRow; head: string; label: string; step: string; suffix: string }> = [
  { key: 'velocityMs', head: 'v (m/s)', label: 'velocity m s', step: '0.1', suffix: 'm/s' },
  { key: 'density', head: 'ρ (kg/m³)', label: 'density kg m3', step: '0.001', suffix: 'kg/m³' },
  { key: 'massKg', head: 'm (kg)', label: 'mass kg', step: '0.01', suffix: 'kg' },
  { key: 'refAreaM2', head: 'A (m²)', label: 'area m2', step: '0.0001', suffix: 'm²' },
  { key: 'accelMs2', head: 'a (m/s²)', label: 'accel m s2', step: '0.1', suffix: 'm/s²' },
];

/** Hand-entered coast points: analysis only, never applied to the project. */
function ManualPoints(): JSX.Element {
  const [rows, setRows] = useState<CoastRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CalibrationResult | null>(null);
  /** A previous fit was invalidated by an input change — never shown as current. */
  const [resultStale, setResultStale] = useState<boolean>(false);
  const siteElevationM = useProjectStore((s) => s.project.vehicle.launchSite?.altitudeM ?? s.project.workspace.site.altitudeASLM);

  const invalidate = () => {
    if (result !== null) setResultStale(true);
    setResult(null);
  };
  const setCell = (index: number, patch: Partial<CoastRow>) => {
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    invalidate();
  };
  const addRow = () => {
    // Only the air density is known without the user: ISA at the site. Everything else is theirs to enter.
    setRows(rows.concat([{ velocityMs: '', density: getAtmosphereAt(siteElevationM).density.toFixed(4), massKg: '', refAreaM2: '', accelMs2: '' }]));
    invalidate();
  };
  const removeRow = (index: number) => {
    setRows(rows.filter((_, i) => i !== index));
    invalidate();
  };
  const handleCalibrate = () => {
    setResultStale(false);
    const points: CoastPoint[] = [];
    for (const row of rows) {
      const point = rowToCoastPoint(row);
      if (point === null) {
        setError('Every coast point needs finite positive values for v, rho, m, A, and a.');
        setResult(null);
        return;
      }
      points.push(point);
    }
    try {
      setResult(calibrateCd(points));
      setError(null);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Disclosure className="rounded-md" style={{ border: `1px solid ${C.line}` }} summary="Advanced · manual coast points" summaryClassName="px-3 py-2 text-[12px] font-medium" summaryStyle={{ color: C.muted }}>
      <div className="space-y-3 px-3 pt-1 pb-3">
        <Note>
          Enter coast points (v, ρ, m, A, drag deceleration a &gt; 0) for a quick Cd estimate. Analysis only — cannot be applied to the project.
        </Note>
        {rows.length === 0 && <Note>No points yet — add a row.</Note>}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <div className="grid grid-cols-[28px_repeat(5,minmax(96px,1fr))_32px] items-center gap-1.5">
              <span className="text-[9.5px] font-medium uppercase" style={{ color: C.dim }}>#</span>
              {COLUMNS.map((c) => <span key={c.key} className="text-[9.5px] font-medium uppercase" style={{ color: C.dim }}>{c.head}</span>)}
              <span />
              {rows.map((row, index) => (
                <React.Fragment key={index}>
                  <span className="font-geist-mono text-[11px]" style={{ color: C.dim }}>{index + 1}</span>
                  {COLUMNS.map((c) => (
                    <PlainNumberField
                      key={c.key}
                      label={`Row ${index + 1} ${c.label}`}
                      value={row[c.key]}
                      onChange={(v) => setCell(index, { [c.key]: v })}
                      step={c.step}
                      suffix={c.suffix}
                    />
                  ))}
                  <button
                    onClick={() => removeRow(index)}
                    aria-label={`Remove coast point row ${index + 1}`}
                    title="Remove row"
                    className="h-7 w-7 rounded text-[11px] hover:bg-white/5"
                    style={{ border: `1px solid ${C.line}`, color: C.dim }}
                  >
                    ✕
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button small onClick={addRow}>+ Add row</Button>
          <Button small onClick={handleCalibrate}>Calibrate Cd</Button>
          <Note>Points below {MIN_VELOCITY_MS} m/s are rejected by the fitter; at least 3 usable points required.</Note>
        </div>
        {resultStale && <Note tone="warn" role="status">▲ Inputs changed since the last fit — result is stale, recalibrate.</Note>}
        {error !== null && <Notice tone="bad" role="alert">{error}</Notice>}
        {result !== null && (
          <div role="status" aria-live="polite" className="space-y-2">
            <Notice tone="warn">▲ Analysis-only candidate — not tied to a flight log and not applied to the project.</Notice>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Well><KvRow label="Cd candidate" value={fmt(result.cdCalibrated, 4)} /></Well>
              <Well><KvRow label="Fit RMSE" value={`${fmt(result.rmse, 3)} N`} tone="ok" /></Well>
            </div>
          </div>
        )}
      </div>
    </Disclosure>
  );
}

export function CalibrationCard({ log }: { log: ImportedLog | null }): JSX.Element {
  const applied = useProjectStore((s) => s.project.dragCalibration);
  return (
    <Card
      title="Drag calibration"
      kicker="Fit your airframe’s drag to a flight log of this rocket, then apply it to this project"
      icon={<Variable className="h-4 w-4" />}
      right={applied === undefined ? undefined : <DragCalibrationChip calibration={applied} />}
    >
      <AppliedCalibration />
      <LogFit log={log} />
      <ManualPoints />
    </Card>
  );
}
