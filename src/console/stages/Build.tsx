import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Download, FileText, Save, PencilRuler, Printer, Box, Rocket, Flame, MapPin } from 'lucide-react';
import { InfoPopover } from '../kit/InfoPopover';
import { printableNoseSolid, describePrintableNose, startingShoulderLengthM } from '../../formats/printableNose';
import type { BlueprintExportOptions } from '../../formats/blueprint';
import { liftoffStability } from '../data/liftoffStability';
import type { RocketVehicle } from '../../core/types';
import type { MotorSpec } from '../../propulsion/motorDatabase';
import { exportRkt } from '../../formats/rktExport';
import { exportStep, tessellateVehicle } from '../../formats/stepExport';
import { exportStlBinary } from '../../formats/stlExport';
import { exportBlueprintSvg } from '../../formats/blueprint';
import { exportToEng, exportToRse } from '../../formats/engParser';
import { writeProject, type ProjectEnvelope } from '../../formats/projectJson';
import { stringifyReportJson } from '../../formats/reportJson';
import {
  describeBlueprintPreview,
  describeEngPreview,
  describeOrkPreview,
  describeRsePreview,
  describeRktPreview,
  describeStepPreview,
  describeStlPreview,
  isInformationalExportNote,
  slugify,
  type OmissionPreview,
} from '../../formats/exportPreview';
import { exportToOrk } from '../../formats/orkParser';
import { renderBlueprintPng } from '../../formats/blueprintPng';
import { exportKml } from '../../sim/waiverContainment';
import { currentRunKey, runName, useWS } from '../store';
import { describeDragCalibration } from '../../application/dragCalibration';
import { stableStringify } from '../../application/caseResolver';
import { exportableProject } from '../../state/project';
import { useChanges, useFlightQualification, useFreshness, useStabilityOf, useUnits } from '../hooks';
import { candidateOutputDictionary } from '../../application/candidateResult';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { useGates } from '../gates';
import { buildReportInputs, RulesetSummaryPill, useVerificationData } from './RulesetPanel';
import { verificationReportHtml, verificationReportMarkdown } from '../../application/verificationReport';
import type { Result, FlightRun } from '../data/contract';
import { C } from '../kit/theme';
import { Button, InspectorSection, NumberField, Segmented } from '../kit/Fields';
import { Disclosure } from '../kit/Disclosure';
import { DetailsToggle, useEssentialsDetails } from './Essentials';
import { StageHeader } from './common';
import { saveExport } from '../../io/bundle';
import { downloadText, projectArchiveBudget, projectFileName } from '../../io/files';
import { shortcutLabel } from '../../lib/platform';
import { SavedRuns } from './SavedRuns';
import { ModelStatusPanel } from '../evidence/ModelStatusPanel';
import { flightOutputDictionary, OUTPUT_DICTIONARY_REVISION } from '../data/recoveryResults';
import { landingAvailability } from '../../application/flightLanding';

/** Per-export inputs captured when the export is reviewed, so Confirm writes exactly what was shown. */
interface ExportInputs {
  /** Shoulder length for the printable nose cone, metres; null when the nose cannot be printed. */
  shoulderLengthM: number | null;
  /** Blueprint label units and CG/CP marks (or the reason they are missing). */
  blueprint: Pick<BlueprintExportOptions, 'units' | 'marks'>;
}
interface ExportSnapshot { vehicle: RocketVehicle; motor: MotorSpec; project: ProjectEnvelope; run: FlightRun | null; trace: string | null; preview: OmissionPreview | null; inputs: ExportInputs }

/** What the user wants to make. The Build stage is organised by these, most common first. */
type Purpose = 'keep' | 'drawing' | 'print' | 'cad' | 'sim' | 'motor' | 'track';
const PURPOSE_ICON: Record<Purpose, typeof Save> = { keep: Save, drawing: PencilRuler, print: Printer, cad: Box, sim: Rocket, motor: Flame, track: MapPin };
const PURPOSES: { id: Purpose; title: string }[] = [
  { id: 'keep', title: 'Keep or share the project' },
  { id: 'drawing', title: 'Drawing' },
  { id: 'print', title: '3D printing' },
  { id: 'cad', title: 'CAD' },
  { id: 'sim', title: 'Other rocket simulators' },
  { id: 'motor', title: 'Motor file' },
  { id: 'track', title: 'Flight track' },
];

const EXTRA_PURPOSES: Purpose[] = ['cad', 'sim', 'motor', 'track'];

interface Format {
  id: string;
  purpose: Purpose;
  label: string;
  ext: string;
  /** Inserted before the extension, e.g. "-nose-cone". */
  suffix?: string;
  what: string;
  /** Compact capability tags rendered beside the format title. */
  badges?: string[];
  preview?: (v: RocketVehicle, m: MotorSpec, inputs: ExportInputs) => OmissionPreview;
  make: (v: RocketVehicle, m: MotorSpec, snapshot: ExportSnapshot) => string | Uint8Array | ArrayBuffer | Promise<string | Uint8Array | ArrayBuffer>;
}

/** The file name an export is offered under (and recorded in its trace). */
function fileNameOf(vehicleName: string, f: Pick<Format, 'ext' | 'suffix'>): string {
  return `${slugify(vehicleName)}${f.suffix ?? ''}.${f.ext}`;
}

const NOMINAL_TOUCHDOWN_REQUIRED = 'A recorded nominal touchdown is required; a final trajectory sample is not a landing.';

/** KML additionally requires explicit terminal metadata; legacy absent metadata is not enough. */
function hasKmlNominalTouchdown(run: FlightRun | null | undefined): run is FlightRun {
  return run?.terminationReason === 'touchdown' && landingAvailability(run).available;
}

const blueprintOf = (v: RocketVehicle, snapshot: ExportSnapshot, theme: 'light' | 'dark'): string =>
  exportBlueprintSvg(v, { theme, ...snapshot.inputs.blueprint, exportedAt: new Date() });

const FORMATS: Format[] = [
  { id: 'project', purpose: 'keep', label: 'Save project file', ext: 'astraea.json', badges: ['2-stage', 'Freeform fins', 'Full state'], what: 'Full design, motors, settings, and saved runs for Astraea.', make: (_v, _m, snapshot) => {
    const text = writeProject(snapshot.project);
    const budget = projectArchiveBudget(text, projectFileName(snapshot.vehicle.name));
    if (!budget.ok) throw new Error(budget.message);
    return text;
  } },
  { id: 'svg', purpose: 'drawing', label: 'Drawing (SVG)', ext: 'svg', badges: ['Freeform fins', 'Schematic'], what: 'Dimensioned side view in your units with CG/CP marks.', preview: (v) => describeBlueprintPreview(v, 'svg'), make: (v, _m, snapshot) => blueprintOf(v, snapshot, 'dark') },
  { id: 'png', purpose: 'drawing', label: 'Drawing for printing (PNG)', ext: 'png', badges: ['Freeform fins', 'Schematic'], what: 'Print-ready drawing on a white background.', preview: (v) => describeBlueprintPreview(v, 'png'), make: async (v, _m, snapshot) => (await renderBlueprintPng(blueprintOf(v, snapshot, 'light'))).arrayBuffer() },
  { id: 'stl-nose', purpose: 'print', label: 'Nose cone to print (STL)', ext: 'stl', suffix: '-nose-cone', badges: ['Exact nosecone', 'Hollow · mm'], what: 'Hollow nose cone with shoulder, scaled in millimetres.',
    preview: (v, _m, inputs) => {
      const notes = describePrintableNose(v, inputs.shoulderLengthM ?? Number.NaN);
      return { title: 'Nose cone (STL)', filename: fileNameOf(v.name, { ext: 'stl', suffix: '-nose-cone' }), refused: notes.refused, omissions: notes.omissions, canExport: notes.refused.length === 0 };
    },
    make: (v, _m, snapshot) => {
      if (snapshot.inputs.shoulderLengthM === null) throw new Error('This design has no nose cone that can be printed.');
      return exportStlBinary([printableNoseSolid(v, { shoulderLengthM: snapshot.inputs.shoulderLengthM }).solid], { units: 'mm' });
    } },
  { id: 'stl', purpose: 'print', label: 'Outer shape (STL)', ext: 'stl', badges: ['OML only', 'Exact nosecone', 'Freeform fins'], what: 'Solid outer shell for previews and renders (not hollow).', preview: (v) => describeStlPreview(v), make: (v) => exportStlBinary(tessellateVehicle(v).solids) },
  { id: 'step', purpose: 'cad', label: 'CAD model (STEP)', ext: 'step', badges: ['OML only', 'Exact nosecone', 'Freeform fins'], what: 'Faceted outer-shape solids for CAD layout and fit checks.', preview: (v) => describeStepPreview(v), make: (v) => exportStep(tessellateVehicle(v).solids) },
  { id: 'ork', purpose: 'sim', label: 'OpenRocket', ext: 'ork', badges: ['Parametric', 'Freeform fins', '1-stage'], what: 'Parametric OpenRocket archive.', preview: (v) => describeOrkPreview(v), make: (v) => exportToOrk(v) },
  { id: 'rkt', purpose: 'sim', label: 'RockSim', ext: 'rkt', badges: ['Parametric', '1-stage'], what: 'RockSim vehicle file (.rkt).', preview: (v) => describeRktPreview(v), make: (v) => exportRkt(v) },
  { id: 'eng', purpose: 'motor', label: 'RASP motor file', ext: 'eng', badges: ['Thrust curve'], what: 'Active motor thrust curve (.eng).', preview: (_v, m) => describeEngPreview(m), make: (_v, m) => exportToEng(m) },
  { id: 'rse', purpose: 'motor', label: 'RockSim motor file', ext: 'rse', badges: ['RockSim XML'], what: 'Active motor in RockSim XML (.rse).', preview: (_v, m) => describeRsePreview(m), make: (_v, m) => exportToRse(m) },
  { id: 'kml', purpose: 'track', label: 'Flight track (KML)', ext: 'kml', badges: ['Local ENU'], what: 'Simulated flight path and touchdown around a local origin.', make: (_v, _m, snapshot) => {
    const run = snapshot.run;
    if (!hasKmlNominalTouchdown(run)) throw new Error(NOMINAL_TOUCHDOWN_REQUIRED);
    const points = run.telemetry;
    if (!points?.length) throw new Error('No reviewed native telemetry to export.');
    const last = points[points.length - 1].position;
    return exportKml([{ x: last.x, y: last.y }], points.map((p) => p.position));
  } },
];

type Check = { label: string; state: 'ok' | 'warn' | 'bad'; detail: string };


function useExportCheck(runKey: string | null) {
  const s = useWS();
  const qualification = useFlightQualification();
  const gates = useGates();
  const changes = useChanges();
  const run = s.committed?.run;
  const candidate = s.committed?.candidate;
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const fresh = useFreshness('flight');
  // The same qualified, combined checks as the Verify verdict and the report.
  const verification = useVerificationData();
  if (candidateSelected || candidate !== undefined) {
    const checks: Check[] = [
      { label: 'Design revision', state: 'ok', detail: `r${s.rev}${candidate ? ' · candidate result recorded' : ' · no candidate run yet'}` },
      { label: 'Candidate selection current', state: candidate === undefined ? 'bad' : fresh.state === 'current' ? 'ok' : 'warn',
        detail: candidate === undefined ? 'No candidate result to export.' : fresh.state === 'current' ? 'Current selection and inputs.' : `Candidate result is ${fresh.state}; run again for a current result.` },
      { label: 'Qualification', state: 'warn', detail: 'Experimental candidate · unqualified; no empirical or numerical qualification.' },
      { label: 'Verify gates', state: 'warn', detail: 'Not applicable: the candidate report has no legacy PASS/FAIL gates.' },
      { label: 'Confidence', state: 'warn', detail: 'Candidate outputs are unqualified observations; observed-prefix peaks are not predicted apogee.' },
    ];
    const trace = (fmt: Format | null) => ({
      astraeaTrace: 1,
      file: fmt ? fileNameOf(s.design.vehicle.name, fmt) : null,
      format: fmt?.label ?? null,
      exportedAt: new Date().toISOString(),
      vehicle: { id: s.design.vehicle.id, name: s.design.vehicle.name, revision: s.rev },
      motor: s.motor()?.designation ?? s.design.motorId,
      flightModel: candidateSelected ? 'native-candidate-static-rate/1.0.0' : null,
      candidate: candidate ? {
        status: candidate.status,
        termination: candidate.termination,
        computationalCompletion: candidate.computationalCompletion,
        empiricalQualification: candidate.empiricalQualification,
        dynamicQualification: candidate.dynamicQualification,
        contentIdentity: candidate.contentIdentity,
        engineIdentity: s.committed?.engineIdentity,
        outputs: candidateOutputDictionary(candidate),
        sampleCount: candidate.sampleCount,
        retainedSampleCount: candidate.retainedSamples.length,
      } : null,
      legacySimulation: null,
      changesSinceRun: changes.map((c) => ({ what: c.label, from: c.from, to: c.to })),
      checks: checks.map((c) => ({ check: c.label, state: c.state, detail: c.detail })),
    });
    return { checks, trace };
  }
  const current = run !== undefined && runKey !== null && run.inputKey === runKey;
  const results: Result[] = run ? Object.values(run.summary).filter((v): v is Result => typeof v === 'object') : [];
  const ex = results.filter((r) => r.confidence === 'extrapolated').length, un = results.filter((r) => r.confidence === 'unknown').length;
  const entries = verification.entries;
  const fails = entries.filter((e) => e.status === 'fail' || e.status === 'invalid'), unknowns = entries.filter((e) => e.status === 'unknown'), pending = entries.filter((e) => e.status === 'needs-run'), cautions = entries.filter((e) => e.status === 'caution');
  const checks: Check[] = [
    { label: 'Design revision', state: 'ok', detail: `Saved revision ${s.rev}${run ? ` · last run ${runName(run)} flew revision ${run.rev}` : ''}` },
    {
      label: 'Simulation matches the design',
      state: !run ? 'bad' : current ? 'ok' : qualification.status === 'offline' || qualification.status === 'invalid' ? 'bad' : 'warn',
      detail: !run ? 'No run yet.' : current ? 'Current.' : `${qualification.label}${changes.length > 0 ? ` (${changes.length} change${changes.length > 1 ? 's' : ''} since ${runName(run)})` : ''} Re-run with ${shortcutLabel('run')}.`,
    },
    { label: 'Flight qualification', state: qualification.isPass ? 'ok' : qualification.status === 'fail' || qualification.status === 'invalid' || qualification.status === 'offline' ? 'bad' : 'warn', detail: qualification.label },
    { label: 'Verify checks', state: !entries.length ? 'warn' : fails.length ? 'bad' : unknowns.length || pending.length || cautions.length ? 'warn' : 'ok', detail: !entries.length ? 'No checks evaluated.' : fails.length ? `${fails.length} failed: ${fails.map((e) => e.label).join(', ')}` : pending.length ? `${pending.length} need a current run: ${pending.map((e) => e.label).join(', ')}` : unknowns.length ? `${unknowns.length} unknown: ${unknowns.map((e) => e.label).join(', ')}` : cautions.length ? `None failed; ${cautions.length} caution: ${cautions.map((e) => e.label).join(', ')}` : `All ${entries.length} passed.` },
    { label: 'Confidence', state: !run || un || ex ? 'warn' : 'ok', detail: !run ? 'No flight results to qualify.' : ex || un ? `${ex} extrapolated, ${un} unknown flight results.` : `All results modeled or better${run.dragCalibration ? `; drag calibrated (${describeDragCalibration(run.dragCalibration)}), not a validation of the model` : ''}.` }
  ];
  const trace = (fmt: Format | null) => ({
    astraeaTrace: 1,
    file: fmt ? fileNameOf(s.design.vehicle.name, fmt) : null,
    format: fmt?.label ?? null,
    exportedAt: new Date().toISOString(),
    vehicle: { id: s.design.vehicle.id, name: s.design.vehicle.name, revision: s.rev },
    motor: s.motor()?.designation ?? s.design.motorId,
    simulation: run ? { run: run.rev, current, qualification: qualification.label, validity: run.summary.validity, enveloped: run.summary.enveloped,
      offNominalExcursion: run.summary.offNominalExcursion, engine: run.manifest,
      inputKey: run.inputKey, engineIdentity: run.engineIdentity,
      events: run.events, terminationReason: run.terminationReason ?? null, landingNominal: run.summary.landingNominal,
      sampledMaxQ: run.sampledMaxQ ?? null,
      outputDictionary: { revision: OUTPUT_DICTIONARY_REVISION, document: 'docs/internal/output-dictionary.md', units: 'canonical SI; null when unavailable; no display rounding' },
      outputs: flightOutputDictionary(run),
      ...(run.momentArmHistory ? { momentArmHistory: run.momentArmHistory } : {}) } : null,
    // What the reported numbers were calibrated against, and whether the project still carries it.
    dragCalibration: run?.dragCalibration
      ? { appliedToResults: { scale: run.dragCalibration.scale, fittedCd: run.dragCalibration.fittedCd, modelCd: run.dragCalibration.modelCd, rmseN: run.dragCalibration.rmseN, logFile: run.dragCalibration.source.fileName, logSha256: run.dragCalibration.source.sha256Hex, window: run.dragCalibration.window, appliedAt: run.dragCalibration.appliedAt }, stillApplied: s.design.dragCalibration !== undefined && stableStringify(s.design.dragCalibration) === stableStringify(run.dragCalibration), note: 'Fitted to one flight of this rocket; not a validation of the model.' }
      : null,
    changesSinceRun: changes.map((c) => ({ what: c.label, from: c.from, to: c.to })),
    gates: gates.map((g) => ({ id: g.id, status: g.status, value: Number.isFinite(g.value.value) ? g.value.value : null,
      unit: g.value.unit, confidence: g.value.confidence, reason: g.reason,
      ...(g.value.reason === undefined ? {} : { valueReason: g.value.reason }), threshold: g.threshold })),
    verification: {
      ruleset: verification.ruleset.id,
      verdict: verification.verdict.title,
      counts: verification.counts,
      entries: verification.entries,
      rulesetChecks: verification.qualifiedChecks.map((c) => ({ id: c.id, status: c.status, rawStatus: c.rawStatus, value: c.value, threshold: c.threshold, ...(c.qualifier ? { qualifier: c.qualifier } : {}) })),
      runIncluded: verification.run !== undefined,
    },
    confidence: { extrapolated: ex, unknown: un, note: 'Levels are derived from the resolved aero model, the run validity/envelope flags, mass overrides and the shear-modulus source (see the Console adapter).' },
    checks: checks.map((c) => ({ check: c.label, state: c.state, detail: c.detail }))
  });
  return { checks, trace };
}

/** How an export ended: written, handed to the browser as a download, cancelled, or failed. */
type ExportOutcome = { kind: 'ok' | 'cancelled' | 'error'; message: string };

const OUTCOME_COLOR: Record<ExportOutcome['kind'], string> = { ok: C.ok, cancelled: C.muted, error: C.bad };

/**
 * CG (with the motor loaded) and CP for the drawing, from the stability
 * estimate of the design being exported, or the reason they are missing. The
 * drawing never shows a mark the estimate did not produce.
 */
function useBlueprintMarks(vehicle: RocketVehicle, aeroModel: Parameters<typeof useStabilityOf>[1], motor: MotorSpec | null): NonNullable<BlueprintExportOptions['marks']> {
  const { breakdown, geometry, error, loading } = useStabilityOf(vehicle, aeroModel);
  return useMemo(() => {
    if (breakdown === null) {
      return { cg: null, cp: null, unavailable: loading ? 'the stability estimate had not finished when the export was reviewed' : error ?? 'no stability estimate is available for this design' };
    }
    const lift = liftoffStability(breakdown, vehicle, motor, geometry);
    const cgOk = Number.isFinite(lift.loadedCg.value) && lift.loadedCg.confidence !== 'unknown';
    const cpOk = Number.isFinite(breakdown.cp.value) && breakdown.cp.confidence !== 'unknown';
    const reasons = [
      cgOk ? null : lift.loadedCg.reason ?? 'the loaded CG is unknown',
      cpOk ? null : breakdown.cp.reason ?? 'the CP is unknown',
    ].filter((r): r is string => r !== null);
    return {
      cg: cgOk ? { xM: lift.loadedCg.value, detail: lift.motorDesignation ? `with ${lift.motorDesignation} loaded` : 'no motor loaded' } : null,
      cp: cpOk ? { xM: breakdown.cp.value } : null,
      ...(reasons.length > 0 ? { unavailable: reasons.join('; ') } : {}),
    };
  }, [breakdown, geometry, error, loading, vehicle, motor]);
}

/**
 * Build: the files you came for come first, grouped by what you want to do,
 * each a plain file unless you ask for the evidence bundle. The pre-export
 * check, the model status and the saved runs follow, one click from the
 * summary at the top.
 */
export function BuildStage() {
  const s = useWS();
  const motor = s.motor();
  const units = useUnits();
  // The current case key, read in render so the export refusals re-evaluate
  // when any run input moves (an option edit leaves `vehicle` and the
  // committed record identical, so a memo keyed on those would go stale).
  const runKey = currentRunKey();
  const { checks, trace } = useExportCheck(runKey);
  // A plain file is the default; the file + trace .zip is the option.
  const [packaging, setPackaging] = useState<'plain' | 'bundle'>('plain');
  const [done, setDone] = useState<ExportOutcome | null>(null);
  const reviewRef = useRef<HTMLElement>(null);
  const [review, setReview] = useState<{ format: Format; snapshot: ExportSnapshot } | null>(null);
  const { essentials, detailed, setOpen } = useEssentialsDetails();
  const startingShoulder = useMemo(() => startingShoulderLengthM(s.design.vehicle), [s.design.vehicle]);
  const [shoulderChoice, setShoulderChoice] = useState<number | null>(null);
  const shoulderLengthM = startingShoulder === null ? null : shoulderChoice ?? startingShoulder;
  const marks = useBlueprintMarks(s.design.vehicle, s.design.aeroModel, motor);
  const inputs = useMemo<ExportInputs>(() => ({ shoulderLengthM, blueprint: { units, marks } }), [shoulderLengthM, units, marks]);
  const blocked = checks.some((c) => c.state === 'bad');
  const warned = checks.some((c) => c.state !== 'ok');
  const activeIssues = checks.filter((c) => c.state === 'bad');
  const activeWarnings = checks.filter((c) => c.state === 'warn');
  const warningSummary = activeIssues.length > 0
    ? activeIssues.map((c) => c.label).join(', ')
    : activeWarnings.map((c) => c.label).join(', ');
  const safetyIssues = checks.filter((c) => c.state !== 'ok' && c.label !== 'Confidence');
  useEffect(() => {
    if (review && reviewRef.current) {
      reviewRef.current.scrollIntoView?.({ block: 'nearest' });
      reviewRef.current.focus();
    }
  }, [review]);
  const previews = useMemo(
    () => Object.fromEntries(FORMATS.map((f) => {
      const refused = (reason: string): OmissionPreview => ({
        title: f.label,
        filename: fileNameOf(s.design.vehicle.name, f),
        refused: [reason],
        omissions: [],
        canExport: false,
      });
      if (motor === null) return [f.id, refused('No motor resolves for this project.')];
      if (f.id === 'kml' && isCandidateFlightModel(resolveFlightModel(s.design.flightModel))) {
        return [f.id, refused('KML export needs a current legacy telemetry run; candidate cases have no such record.')];
      }
      const kmlRun = s.committed?.run;
      if (f.id === 'kml' && (!kmlRun || !kmlRun.telemetry.length || kmlRun.inputKey !== runKey || kmlRun.summary.validity !== 'PASS')) return [f.id, refused('A current, valid native flight with telemetry is required.')];
      if (f.id === 'kml' && !hasKmlNominalTouchdown(kmlRun)) return [f.id, refused(NOMINAL_TOUCHDOWN_REQUIRED)];
      try { return [f.id, f.preview?.(s.design.vehicle, motor, inputs) ?? null]; }
      catch (e) { return [f.id, refused((e as Error).message)]; }
    })),
    [s.design.vehicle, s.design.flightModel, motor, s.committed, runKey, inputs],
  );

  // Place the toggle directly before the formats it reveals, even on short screens.
  const groups = essentials
    ? [...PURPOSES.filter((g) => !EXTRA_PURPOSES.includes(g.id)), null, ...PURPOSES.filter((g) => EXTRA_PURPOSES.includes(g.id))]
    : PURPOSES;
  const extraFormats = FORMATS.filter((f) => EXTRA_PURPOSES.includes(f.purpose));
  const unavailable = extraFormats.filter((f) => previews[f.id]?.refused.length).length;
  const withNotes = extraFormats.filter((f) => previews[f.id]?.omissions.some((note) => !isInformationalExportNote(note))).length;

  const go = async () => {
    if (!review) return;
    const { format: f, snapshot } = review;
    try {
      const name = fileNameOf(snapshot.vehicle.name, f);
      const data = await f.make(snapshot.vehicle, snapshot.motor, snapshot);
      const result = await saveExport(name, data, snapshot.trace);
      // A dismissed dialog is not a save; a download is only handed to the
      // browser, so it never claims the file was written.
      setDone(result.via === 'cancelled'
        ? { kind: 'cancelled', message: `Save cancelled — no file was written for ${name}.` }
        : result.via === 'browser'
          ? { kind: 'ok', message: `Downloaded ${result.offered}: check your browser’s downloads folder.` }
          : { kind: 'ok', message: `Saved ${result.offered}.` });
      setReview(null);
    } catch (e) { setDone({ kind: 'error', message: `Export failed: ${(e as Error).message}` }); }
  };

  const startReview = (f: Format, p: OmissionPreview | null) => {
    if (!motor) return;
    setDone(null);
    setReview({ format: f, snapshot: {
      vehicle: structuredClone(s.design.vehicle), motor: structuredClone(motor), project: structuredClone(exportableProject()),
      run: s.committed?.run ?? null, preview: p, trace: packaging === 'bundle' ? stringifyReportJson(trace(f)) : null,
      inputs: structuredClone(inputs),
    } });
  };

  const verification = useVerificationData();
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const exportVerificationReport = (kind: 'html' | 'md') => {
    const reportInputs = buildReportInputs(verification);
    const base = projectFileName(reportInputs.vehicleName).replace(/\.astraea\.json$/, '');
    if (kind === 'html') downloadText(`${base}-verification.html`, verificationReportHtml(reportInputs), 'text/html');
    else downloadText(`${base}-verification.md`, verificationReportMarkdown(reportInputs), 'text/markdown');
  };
  const Icon = ({ st }: { st: Check['state'] }) => st === 'ok' ? <CheckCircle2 size={14} color={C.ok} /> : st === 'warn' ? <AlertTriangle size={14} color={C.warn} /> : <XCircle size={14} color={C.bad} />;
  const showInlineReviewError = review !== null && done?.kind === 'error';
  const reviewPanel = review && (
    <section ref={reviewRef} tabIndex={-1} aria-label="Reviewed export" className="ws-card col-span-full space-y-2 px-4 py-3 outline-none" style={{ borderColor: `color-mix(in srgb, ${C.accent} 45%, transparent)` }}>
      <h2 className="text-[13px] font-medium">{review.format.label} · {review.snapshot.vehicle.name}</h2>
      <p className="text-[12px]" style={{ color: C.muted }}>
        Writes this reviewed snapshot as {review.snapshot.trace ? 'a .zip with its evidence trace' : 'a plain file'}, even if you edit the design first.
      </p>
      {review.snapshot.preview?.omissions.map((note) => <p key={note} className="text-[11px]" style={{ color: C.muted }}>{note}</p>)}
      {(activeIssues.length > 0 || activeWarnings.length > 0) && (
        <div className="rounded-md px-2.5 py-2 text-[11px]" data-review-preexport-warnings="true" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.muted }}>
          <span className="font-medium" style={{ color: activeIssues.length > 0 ? C.bad : C.warn }}>
            {activeIssues.length > 0 ? 'Pre-export issues: ' : 'Pre-export warnings: '}
          </span>
          {[...activeIssues, ...activeWarnings].map((c) => `${c.label} (${c.detail})`).join(' · ')}
        </div>
      )}
      {showInlineReviewError && done && (
        <div role="alert" data-export-outcome={done.kind} className="rounded-md px-2.5 py-2 text-[12px]" style={{ color: C.bad, border: `1px solid color-mix(in srgb, ${C.bad} 40%, transparent)`, background: `color-mix(in srgb, ${C.bad} 8%, transparent)` }}>
          {done.message}
        </div>
      )}
      <div className="flex gap-2"><Button primary onClick={() => void go()}>Confirm export</Button><Button onClick={() => setReview(null)}>Cancel export</Button></div>
    </section>
  );
  const statusColor = blocked ? C.bad : warned ? C.warn : C.ok;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <StageHeader stage="build" title="Build" sub="Export gallery"
        info={<><p>Every export works from the current design. Review shows exactly what a format keeps and what it leaves out before anything is written.</p><p><strong>File + evidence</strong> adds a trace of the pre-export check, the run and its gates to a .zip.</p></>}
        right={<>
          <span className="text-[11.5px]" style={{ color: C.dim }}>Save as</span>
          <Segmented size="sm" ariaLabel="Save as" value={packaging} onChange={setPackaging} options={[{ value: 'plain', label: 'Plain file' }, { value: 'bundle', label: 'File + evidence (.zip)' }]} />
        </>} />
      <div className="thin-scroll min-h-0 flex-1 overflow-auto" style={{ background: C.bg }}>
        <div className="mx-auto max-w-[1240px] space-y-5 p-4">
          {!candidateSelected && (
            <section
              aria-label="Verification summary"
              data-verification-export
              className="ws-card flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              style={{
                borderColor: `color-mix(in srgb, ${C.accent} 32%, ${C.line})`,
                background: `linear-gradient(135deg, color-mix(in srgb, ${C.accent} 8%, ${C.panel}) 0%, ${C.panel} 62%)`,
              }}
            >
              <div className="flex min-w-0 flex-1 items-start gap-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${C.accent} 14%, transparent)`, color: C.accent }}>
                  <FileText size={19} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                    <span>PDR / FRR Verification Package</span>
                    <RulesetSummaryPill ruleset={verification.ruleset} checks={verification.qualifiedChecks} />
                    <a
                      href="#pre-export-check"
                      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors hover:opacity-90"
                      style={{
                        color: statusColor,
                        background: `color-mix(in srgb, ${statusColor} 12%, transparent)`,
                        border: `1px solid color-mix(in srgb, ${statusColor} 30%, transparent)`,
                      }}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: statusColor }} />
                      {blocked ? 'Pre-export: issues to look at' : warned ? 'Pre-export: warnings' : 'Pre-export: ready'}
                    </a>
                  </div>
                  <div className="mt-1 text-[12px]" style={{ color: C.muted }}>
                    Self-contained design-review package: ruleset checks, recovery section energies, model limits, and run provenance.
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button primary onClick={() => exportVerificationReport('html')}><Download size={12} /> Export PDR/FRR summary (HTML)</Button>
                <Button onClick={() => exportVerificationReport('md')}><Download size={12} /> Markdown</Button>
              </div>
            </section>
          )}

          <section aria-label="Export files" className="space-y-4" data-export-gallery>
            {done && !showInlineReviewError && <div role="status" data-export-outcome={done.kind} className="ws-card px-4 py-2 text-[12px]" style={{ color: OUTCOME_COLOR[done.kind] }}>{done.message}</div>}
            {groups.map((group) => {
              if (group === null) return <div key="more-formats" className="flex flex-wrap items-center gap-2">
                <DetailsToggle open={detailed} label="CAD, simulator, motor and flight track exports" onToggle={() => setOpen(!detailed)} />
                {!detailed && (unavailable > 0 || withNotes > 0) && (
                  <span className="text-[11.5px]" style={{ color: C.warn }}>{unavailable} unavailable · {withNotes} with notes</span>
                )}
              </div>;
              // A pending review must always keep its confirmation and cancellation controls.
              if (!detailed && EXTRA_PURPOSES.includes(group.id) && review?.format.purpose !== group.id) return null;
              const GroupIcon = PURPOSE_ICON[group.id];
              const formats = FORMATS.filter((f) => f.purpose === group.id);
              return (
                <div key={group.id} role="group" aria-label={group.title}>
                  <div className="ws-eyebrow mb-2 flex items-center gap-1.5"><GroupIcon size={12} aria-hidden="true" />{group.title}</div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {formats.map((f) => {
                      const p = previews[f.id] as OmissionPreview | null;
                      const refused = p?.refused ?? [];
                      const notes = p?.omissions ?? [];
                      const warnNotes = notes.filter((o) => !isInformationalExportNote(o));
                      return (
                        <Fragment key={f.id}>
                          <article data-format={f.id} className="ws-card flex flex-col gap-2 px-3.5 py-3 transition-colors" style={review?.format.id === f.id ? { borderColor: `color-mix(in srgb, ${C.accent} 55%, transparent)` } : undefined}>
                            <div className="flex items-start gap-2.5">
                              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: refused.length ? C.faint : C.muted }}><GroupIcon size={15} aria-hidden="true" /></span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 text-[13px] font-medium">
                                  <span className="leading-snug">{f.label}</span>
                                  {notes.length > 0 && (
                                    <InfoPopover title={`${f.label}: what to know`} label={`${f.label} export notes`}>
                                      {notes.map((o) => <p key={o}>{o}</p>)}
                                    </InfoPopover>
                                  )}
                                </div>
                                <div className="truncate font-geist-mono text-[10.5px]" style={{ color: C.dim }} title={fileNameOf(s.design.vehicle.name, f)}>{fileNameOf(s.design.vehicle.name, f)}</div>
                              </div>
                              <span className="shrink-0 rounded px-1.5 py-px font-geist-mono text-[10px] uppercase" style={{ color: C.muted, border: `1px solid ${C.line}` }}>.{f.ext.split('.').pop()}</span>
                            </div>
                            <div className="line-clamp-2 min-h-[32px] text-[11.5px] leading-snug" style={{ color: C.muted }}>{f.what}</div>
                            {f.badges && <div className="flex flex-wrap gap-1">{f.badges.map((badge) => <span key={badge} className="rounded px-1.5 py-px text-[10px]" style={{ color: C.dim, background: C.sunken }}>{badge}</span>)}</div>}
                            {f.id === 'stl-nose' && shoulderLengthM !== null && (
                              <div className="flex flex-wrap items-center gap-2 text-[11.5px]" style={{ color: C.muted }}>
                                <span>Shoulder</span>
                                <NumberField ariaLabel="Shoulder length" value={shoulderLengthM} kind="len" min={0.001} onChange={setShoulderChoice} width={84} />
                                {shoulderChoice === null
                                  ? <InfoPopover title="Shoulder length">Starts at one tube inner diameter, a common rule of thumb, not a strength check.</InfoPopover>
                                  : <button type="button" className="underline" style={{ color: C.dim }} onClick={() => setShoulderChoice(null)}>Reset</button>}
                              </div>
                            )}
                            <div className="mt-auto flex items-center gap-2 pt-1">
                              {refused.length > 0
                                ? <span className="min-w-0 flex-1 truncate text-[11px]" style={{ color: C.bad }} title={refused.join(' ')}>{refused[0]}</span>
                                : warnNotes.length > 0
                                  ? <span className="inline-flex min-w-0 flex-1 items-center gap-1 text-[11px]" style={{ color: C.warn }}><AlertTriangle size={11} aria-hidden="true" />{warnNotes.length} note{warnNotes.length === 1 ? '' : 's'}</span>
                                  : <span className="inline-flex min-w-0 flex-1 items-center gap-1 text-[11px]" style={{ color: C.ok }}><CheckCircle2 size={11} aria-hidden="true" />Ready</span>}
                              <Button small disabled={refused.length > 0 || motor === null} onClick={() => startReview(f, p)} title={refused.length ? 'The exporter refuses this design' : undefined}><Download size={12} />Review export</Button>
                            </div>
                          </article>
                          {review?.format.id === f.id && reviewPanel}
                        </Fragment>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>

          <section id="pre-export-check" aria-label="Pre-export check" className="ws-card">
            <div className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2" style={{ borderBottom: `1px solid ${C.line}` }}>
              <span className="ws-eyebrow">Pre-export check</span>
              <InfoPopover title="Pre-export check">None of these stops an export. With File + evidence, each check and its detail is written into the trace.</InfoPopover>
              <span className="ml-auto inline-flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: statusColor }} data-pre-export-summary="true">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: statusColor }} />
                {blocked
                  ? `Issues to look at · ${warningSummary}`
                  : warned
                    ? `Exportable, with warnings · ${warningSummary}`
                    : 'Ready'}
              </span>
            </div>
            {warned && (
              <p className="px-4 pt-2 text-[11.5px]" style={{ color: C.muted }} data-pre-export-priority="true">
                {safetyIssues.length > 0
                  ? `Matters most before building or flying: ${safetyIssues.map((c) => `${c.label} (${c.detail})`).join('; ')}.`
                  : 'Informational only: flight checks passed, but some modeled outputs are extrapolated (see Confidence below).'}
              </p>
            )}
            <div className="px-2 py-1.5">
              {checks.map((c) => (
                <div key={c.label} className="grid grid-cols-[18px_minmax(140px,200px)_minmax(0,1fr)] items-start gap-2 rounded px-2 py-1.5 text-[12px]">
                  <span className="mt-0.5"><Icon st={c.state} /></span><span>{c.label}</span><span className="break-words" style={{ color: C.muted }}>{c.detail}</span>
                </div>
              ))}
            </div>
          </section>

          <ModelStatusPanel />
          <SavedRuns />
        </div>
      </div>
    </div>
  );
}

export function BuildInspector() {
  const recordedRun = useWS(s => s.committed?.run);
  const { trace } = useExportCheck(currentRunKey());
  const preview = trace(null);
  const summary = preview as unknown as {
    file?: string | null;
    format?: string | null;
    vehicle?: { name?: string; revision?: number };
    motor?: string;
    simulation?: { run?: number; current?: boolean; validity?: string } | null;
    candidate?: { status?: string; computationalCompletion?: string } | null;
    gates?: Array<{ status?: string }>;
    checks?: Array<{ check?: string; state?: string }>;
  };
  const gates = summary.gates ?? [];
  const pass = gates.filter((gate) => gate.status === 'pass').length;
  const fails = gates.filter((gate) => gate.status === 'fail').length;
  const unknown = gates.filter((gate) => gate.status === 'unknown').length;
  const caution = gates.filter((gate) => gate.status === 'caution').length;
  const current = summary.simulation
    ? summary.simulation.current === true
    : summary.checks?.find((check) => check.check === 'Candidate selection current')?.state === 'ok';
  const rows: Array<[string, ReactNode]> = [
    ['File', summary.file ?? 'named from the vehicle at export'],
    ['Format', summary.format ?? 'chosen when you review an export'],
    ['Vehicle', <>{summary.vehicle?.name ?? 'unknown'} · r{summary.vehicle?.revision ?? '?'}</>],
    ['Motor', summary.motor ?? 'not recorded'],
    ['Run', summary.simulation && recordedRun
      ? runName(recordedRun)
      : summary.candidate ? `candidate · ${summary.candidate.status ?? 'recorded'}` : 'not recorded'],
    ['Current', current ? 'Yes' : 'No'],
    ['Validity', summary.simulation?.validity ?? (summary.candidate ? `candidate · ${summary.candidate.computationalCompletion ?? 'completion not recorded'}` : 'not recorded')],
    ['Checks', gates.length === 0 ? 'no checks recorded' : `${pass} passed${caution ? ` · ${caution} caution` : ''} · ${fails} failed${unknown ? ` · ${unknown} unknown` : ''}`],
  ];
  return (
    <div className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }}>
      <div className="flex items-center gap-2 px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}><FileText size={14} color={C.accent} /><div><div className="text-[11px]" style={{ color: C.dim }}>Packed into the .zip with File + evidence</div><div className="text-[14px] font-medium">Trace file</div></div></div>
      <InspectorSection title="Preview">
        <div className="grid grid-cols-[64px_1fr] gap-x-2 gap-y-0.5 text-[11.5px]" data-trace-summary>
          {rows.map(([label, value]) => <Fragment key={label}>
            <span style={{ color: C.muted }}>{label}</span>
            <span className="min-w-0 break-words">{value}</span>
          </Fragment>)}
        </div>
        <Disclosure className="mt-2" summaryClassName="text-[11px]" summaryStyle={{ color: C.muted }} summary="Show trace JSON">
          <pre className="mt-2 overflow-auto rounded-md p-2.5 font-geist-mono text-[10.5px] leading-[1.5] whitespace-pre-wrap" style={{ background: C.sunken, color: C.muted }}>{stringifyReportJson(preview)}</pre>
        </Disclosure>
      </InspectorSection>
    </div>
  );
}
