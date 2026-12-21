/**
 * Persistent revision history, named design variants, snapshot comparison, and
 * evidence/provenance capture for Astraea 1.2 project organization.
 *
 * Pure domain logic: validates and serializes snapshots through the canonical
 * `writeProject` / `readProject` envelope pipeline, never mixes stale or
 * in-flight simulation outputs into a snapshot, and reuses `diffDesigns` and
 * `compareEngineIdentity` for side-by-side comparison.
 */

import { hashHex, stableStringify } from './caseResolver';
import { describeDragCalibration } from './dragCalibration';
import { boosterLandingAvailability, landingAvailability } from './flightLanding';
import { isCandidateFlightModel, resolveFlightModel } from './flightModel';
import {
  evaluateRuleset,
  recoverySections,
  rulesetOf,
  type RulesetId,
} from './rulesets';
import {
  combineChecks,
  countVerdict,
  overallVerdict,
  qualifyGates,
  qualifyRuleChecks,
  type VerdictCounts,
  type VerdictKind,
  type VerdictStatus,
} from './verificationVerdict';
import {
  PROJECT_SCHEMA_VERSION,
  readProject,
  writeProject,
  type MotorRecord,
  type ProjectEnvelope,
} from '../formats/projectJson';
import { compareEngineIdentity, parseEngineIdentity, type EngineIdentity } from '../engine/identity';
import { designOf, type Design } from '../console/design';
import { diffDesigns, type Change } from '../console/diff';
import type { FlightRun, Gate, StabilityBreakdown } from '../console/data/contract';
import { stabilityGate, type LiftoffStability } from '../console/data/liftoffStability';
import { CERTIFIED_MOTORS, normalizeMotorId } from '../propulsion/motorDatabase';

export const REVISION_LEDGER_VERSION = 1 as const;
export const REVISION_BUNDLE_SCHEMA = 'astraea.revisions.v1' as const;
export const MAX_VARIANT_NAME_LENGTH = 80;
export const MAX_SNAPSHOT_LABEL_LENGTH = 120;
export const MAX_SNAPSHOT_NOTE_LENGTH = 1000;

export type SnapshotKind = 'checkpoint' | 'variant-branch' | 'auto-backup';
export type RunFreshnessState = 'current' | 'stale' | 'running' | 'none';

export interface SnapshotEvidenceRef {
  id: string;
  kind: string;
  createdAt: string;
  sourceFile?: string;
  checksumSha256?: string;
}

export interface SnapshotEvidence {
  engineIdentity?: EngineIdentity;
  flightModelId: string;
  aeroModelId: string;
  calibrationSummary: string | null;
  calibrationActive: boolean;
  evidenceRefs: SnapshotEvidenceRef[];
  ledgerCount: number;
  savedCaseCount: number;
  linkedRunKey: string | null;
  runFreshness: RunFreshnessState;
}

export interface SnapshotVerificationCheck {
  key: string;
  label: string;
  status: VerdictStatus;
  sources: string[];
}

export interface SnapshotVerification {
  rulesetId: RulesetId;
  rulesetLabel: string;
  rulesetSource?: string;
  /** Deterministic hash of custom thresholds when rulesetId === 'custom'. */
  customRulesHash?: string;
  /** False when the flight model (e.g. experimental candidate) does not evaluate verification checks. */
  evaluated: boolean;
  verdictKind: VerdictKind;
  verdictTitle: string;
  counts: VerdictCounts;
  checks: SnapshotVerificationCheck[];
}

export interface SnapshotMetrics {
  partCount: number;
  motorId: string;
  motorDesignation: string | null;
  stageCount: number;
  apogeeM: number | null;
  maxMach: number | null;
  railExitSpeedMps: number | null;
  /** Total touchdown speed, drift included. */
  landingSpeedMps: number | null;
  /** Descent rate at touchdown; absent on snapshots from before it was recorded. */
  descentRateMps?: number | null;
  landingNominal: boolean | null;
  /** Liftoff static margin with motor loaded (calibers), when available. */
  staticMarginCal: number | null;
  /** Descent duration from apogee to touchdown (s), when available from a current run. */
  descentTimeS: number | null;
  /** Landing drift distance from pad (m), when available from a current run. */
  driftM: number | null;
  /** Largest recovery section landing kinetic energy (J), when available from a current run and stability breakdown. */
  maxSectionEnergyJ: number | null;
  validity: string | null;
  /** True only when recorded flight metrics came from a run matching these exact inputs. */
  resultsFresh: boolean;
}

export interface RevisionSnapshot {
  id: string;
  projectKey: string;
  variantId: string;
  parentId: string | null;
  label: string;
  note: string;
  kind: SnapshotKind;
  createdAt: string;
  projectJson: string;
  contentHash: string;
  vehicleName: string;
  metrics: SnapshotMetrics;
  evidence: SnapshotEvidence;
  /** Qualified verification checks & ruleset identity captured at save time; absent on older v1 snapshots. */
  verification?: SnapshotVerification;
}

export interface DesignVariant {
  id: string;
  projectKey: string;
  name: string;
  normalizedName: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  parentVariantId: string | null;
  branchedFromRevisionId: string | null;
  headRevisionId: string | null;
}

export interface ProjectRevisionLedger {
  version: typeof REVISION_LEDGER_VERSION;
  projectKey: string;
  activeVariantId: string;
  variants: DesignVariant[];
  revisions: RevisionSnapshot[];
}

export interface LiveRunContext {
  freshness: RunFreshnessState;
  inputKey?: string | null;
  run?: FlightRun | null;
  engineIdentity?: EngineIdentity;
  /** Live liftoff stability for the current design, when available. */
  liftoffStability?: LiftoffStability | null;
  /** Live airframe stability breakdown (for per-section recovery energy), when available. */
  stabilityBreakdown?: StabilityBreakdown | null;
}

export interface MetricDeltaRow {
  id: string;
  label: string;
  unit: string;
  baseline: number | null;
  variant: number | null;
  delta: number | null;
  status: 'compared' | 'unavailable';
  unavailableReason?: string;
}

export interface VerificationCheckDeltaRow {
  key: string;
  label: string;
  baselineStatus: VerdictStatus | null;
  variantStatus: VerdictStatus | null;
  change: 'unchanged' | 'changed' | 'added' | 'removed' | 'unavailable';
}

export interface VerificationComparison {
  baselineRulesetId: RulesetId;
  baselineRulesetLabel: string;
  variantRulesetId: RulesetId;
  variantRulesetLabel: string;
  rulesetChanged: boolean;
  baselineRecorded: boolean;
  variantRecorded: boolean;
  baselineEvaluated: boolean;
  variantEvaluated: boolean;
  baselineVerdictTitle: string | null;
  variantVerdictTitle: string | null;
  baselineCounts: VerdictCounts | null;
  variantCounts: VerdictCounts | null;
  checkRows: VerificationCheckDeltaRow[];
  changedCount: number;
  note: string | null;
}

export interface SnapshotComparison {
  baselineSavedAt: string | null;
  variantSavedAt: string | null;
  baselineLabel: string;
  variantLabel: string;
  inputChanges: Change[];
  partCounts: { added: number; removed: number; modified: number };
  metricDeltas: MetricDeltaRow[];
  verification: VerificationComparison;
  engineComparison: 'same' | 'different' | 'unknown';
  freshnessWarning: string | null;
  baselineEvidence: SnapshotEvidence;
  variantEvidence: SnapshotEvidence;
  baselineMetrics: SnapshotMetrics;
  variantMetrics: SnapshotMetrics;
}

export interface RevisionExportBundle {
  schema: typeof REVISION_BUNDLE_SCHEMA;
  exportedAt: string;
  ledger: ProjectRevisionLedger;
}

/** Normalize and validate a variant name for case-insensitive uniqueness. */
export function normalizeVariantName(raw: string): { name: string; normalizedName: string } {
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) {
    throw new Error('Enter a name for the design variant.');
  }
  const name = cleaned.length > MAX_VARIANT_NAME_LENGTH ? cleaned.slice(0, MAX_VARIANT_NAME_LENGTH).trim() : cleaned;
  return { name, normalizedName: name.toLowerCase() };
}

/** Normalize a snapshot label, falling back to a default when empty. */
export function normalizeSnapshotLabel(raw: string, fallback = 'Saved checkpoint'): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const text = cleaned.length > 0 ? cleaned : fallback;
  return text.length > MAX_SNAPSHOT_LABEL_LENGTH ? text.slice(0, MAX_SNAPSHOT_LABEL_LENGTH).trim() : text;
}

/** Stable project key scoping variants and revisions to one vehicle identity. */
export function projectKeyOf(project: Pick<ProjectEnvelope, 'vehicle' | 'historySlotId'>): string {
  if (project.historySlotId) return 'library:' + project.historySlotId;
  const id = project.vehicle.id?.trim();
  if (id && id.length > 0) return id;
  const name = project.vehicle.name?.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'untitled';
  return `vehicle:${name}`;
}

/** Deterministic content hash of all engineering inputs in a project envelope. */
export function projectContentHash(project: ProjectEnvelope): string {
  return hashHex(stableStringify({
    vehicle: project.vehicle,
    workspace: project.workspace,
    mission: project.mission,
    finShearModulusPa: project.finShearModulusPa ?? null,
    dragCalibration: project.dragCalibration ?? null,
    flightModel: project.flightModel ?? null,
    aeroModel: project.aeroModel ?? null,
    motorRecords: project.motorRecords,
  }));
}

/** Build a Console `Design` view directly from a parsed `ProjectEnvelope`. */
export function designFromEnvelope(envelope: ProjectEnvelope): Design {
  const motors: Record<string, MotorRecord> = {};
  for (const rec of envelope.motorRecords) {
    motors[normalizeMotorId(rec.id)] = rec;
  }
  return designOf(envelope, envelope.mission, envelope.finShearModulusPa, undefined, motors);
}

function motorDesignationOf(project: ProjectEnvelope): string | null {
  const key = normalizeMotorId(project.workspace.motorId);
  const record = project.motorRecords.find((r) => normalizeMotorId(r.id) === key);
  if (record) return record.motor.designation;
  return CERTIFIED_MOTORS[key]?.designation ?? null;
}

function finiteOrNull(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const VALID_RULESET_IDS: ReadonlySet<string> = new Set<RulesetId>([
  'generic',
  'nasa-sl',
  'irec-10k',
  'irec-30k',
  'tripoli-l1',
  'tripoli-l2',
  'tripoli-l3',
  'custom',
]);

const VALID_VERDICT_STATUSES: ReadonlySet<string> = new Set<VerdictStatus>([
  'pass',
  'fail',
  'caution',
  'unknown',
  'info',
  'invalid',
  'n/a',
  'needs-run',
]);

const VALID_VERDICT_KINDS: ReadonlySet<string> = new Set<VerdictKind>([
  'fail',
  'stale',
  'needs-run',
  'unknown',
  'pending',
  'caution',
  'pass',
  'empty',
]);

function computeMaxSectionEnergyJ(
  project: ProjectEnvelope,
  design: Design,
  run: FlightRun | undefined,
  stab: StabilityBreakdown | null,
): number | null {
  if (!run || !stab || stab.rows.length === 0) return null;
  const joins = new Set(project.workspace.sectionJoins ?? []);
  const parts = stab.rows.map((r) => ({
    id: r.partId,
    name: r.name,
    type: project.vehicle.components.find((c) => c.id === r.partId)?.type ?? r.type,
    mass: Number.isFinite(r.mass.value) ? r.mass.value : 0,
  }));
  const findMountIn = (ids?: ReadonlySet<string>): string | undefined => {
    const inStage = ids
      ? project.vehicle.components.filter((c) => ids.has(c.id))
      : project.vehicle.components;
    const mountComp = inStage.find((c) => c.type === 'bodytube' && c.isMotorMount)
      ?? inStage.find((c) => c.type === 'internal' && c.part === 'innertube' && c.isMotorMount);
    return mountComp?.id;
  };
  const motor = design.motors?.[normalizeMotorId(design.motorId)] ?? null;
  const landingAvail = landingAvailability(run);
  const landing = landingAvail.available ? run.summary.landingSpeed.value : undefined;
  const boosterAvail = boosterLandingAvailability(run.boosterTrajectory);
  const boosterLanding = boosterAvail.available ? run.boosterTrajectory?.landingVelocity : undefined;
  const stages = project.vehicle.staging?.stages;
  const isStaged = stages !== undefined && stages.length > 1;
  let sections: { energyJ: number | null }[] = [];
  if (isStaged) {
    stages.forEach((st, idx) => {
      const isTop = idx === 0;
      const isBottom = idx === stages.length - 1;
      const idSet = new Set(st.componentIds);
      const stageParts = parts.filter((p) => idSet.has(p.id));
      const stageMotorDry = isBottom ? (motor?.dryMass ?? 0) : (st.motor?.dryMass ?? 0);
      const stageLanding = isTop ? landing : isBottom ? boosterLanding : undefined;
      sections.push(...recoverySections(stageParts, joins, stageMotorDry, findMountIn(idSet), stageLanding));
    });
  } else {
    sections = recoverySections(parts, joins, motor?.dryMass ?? 0, findMountIn(), landing);
  }
  const finiteEnergies = sections
    .map((x) => x.energyJ)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (finiteEnergies.length > 0 && finiteEnergies.length === sections.length) {
    return Math.max(...finiteEnergies);
  }
  return null;
}

function captureVerification(params: {
  project: ProjectEnvelope;
  candidateSelected: boolean;
  run: FlightRun | undefined;
  freshness: RunFreshnessState;
  liftoffStability: LiftoffStability | null;
  descentTimeS: number | null;
  maxSectionEnergyJ: number | null;
}): SnapshotVerification {
  const {
    project,
    candidateSelected,
    run,
    freshness,
    liftoffStability,
    descentTimeS,
    maxSectionEnergyJ,
  } = params;
  const ruleset = rulesetOf(project.workspace.ruleset, project.workspace.customRules);
  const customRulesHash = ruleset.id === 'custom'
    ? hashHex(stableStringify(project.workspace.customRules ?? {}))
    : undefined;

  if (candidateSelected) {
    const counts = countVerdict([]);
    return {
      rulesetId: ruleset.id,
      rulesetLabel: ruleset.label,
      rulesetSource: ruleset.source,
      ...(customRulesHash !== undefined ? { customRulesHash } : {}),
      evaluated: false,
      verdictKind: 'empty',
      verdictTitle: 'Checks not evaluated',
      counts,
      checks: [],
    };
  }

  const hasRun = run !== undefined;
  const outdated = freshness === 'stale';
  const summary = run?.summary;
  const landingAvail = run ? landingAvailability(run) : null;

  const rawRuleChecks = evaluateRuleset(ruleset, {
    railExitMps: summary?.railExitSpeed.value,
    marginAtRailExitCal: liftoffStability?.margin.value,
    driftM: landingAvail?.available ? summary?.drift.value : undefined,
    descentTimeS: landingAvail?.available ? (descentTimeS ?? undefined) : undefined,
    landingSpeedMps: landingAvail?.available ? (summary?.descentRate ?? summary?.landingSpeed)?.value : undefined,
    maxSectionEnergyJ: maxSectionEnergyJ ?? undefined,
    apogeeM: summary?.apogee.value,
  });

  const qualifiedRules = qualifyRuleChecks(rawRuleChecks, {
    hasRun,
    validity: summary?.validity,
    rulesetId: ruleset.id,
  });

  const rawGates: Gate[] = [
    ...(liftoffStability ? [stabilityGate(liftoffStability)] : []),
    ...(Array.isArray(run?.gates)
      ? run.gates.filter((g) => g.id !== 'static_margin')
      : []),
  ];
  const qualifiedGates = qualifyGates(rawGates, { outdated });

  const entries = combineChecks(
    qualifiedGates.map((q) => ({ id: q.gate.id, label: q.gate.label, status: q.status })),
    qualifiedRules,
  );
  const counts = countVerdict(entries);
  const apogeeOutOfBand = qualifiedRules.some((c) => c.id === 'apogee' && c.status === 'info');
  const verdict = overallVerdict(counts, { hasRun, outdated, apogeeOutOfBand });

  return {
    rulesetId: ruleset.id,
    rulesetLabel: ruleset.label,
    rulesetSource: ruleset.source,
    ...(customRulesHash !== undefined ? { customRulesHash } : {}),
    evaluated: true,
    verdictKind: verdict.kind,
    verdictTitle: verdict.title,
    counts,
    checks: entries.map((e) => ({
      key: e.key,
      label: e.label,
      status: e.status,
      sources: [...e.sources],
    })),
  };
}

/**
 * Extract metrics, provenance/evidence, and qualified verification checks from
 * a project envelope and optional live run context. Never attaches stale or
 * in-flight flight results as current.
 */
export function captureMetricsAndEvidence(
  project: ProjectEnvelope,
  liveRun?: LiveRunContext,
): { metrics: SnapshotMetrics; evidence: SnapshotEvidence; verification: SnapshotVerification } {
  const design = designFromEnvelope(project);
  const flightModel = resolveFlightModel(project.flightModel);
  const candidateSelected = isCandidateFlightModel(flightModel);
  const flightModelId = candidateSelected ? flightModel.modelId : 'legacy';
  const aeroModelId = project.aeroModel ? project.aeroModel.modelId : 'legacy';
  const calibrationActive = design.calibrationApplicability.status === 'active';
  const calibrationSummary = project.dragCalibration
    ? describeDragCalibration(project.dragCalibration)
    : null;

  const canAttachLiveRun = liveRun?.freshness === 'current' && liveRun.run != null && !!liveRun.inputKey?.trim();
  const freshness = liveRun?.freshness === 'current' && !canAttachLiveRun ? 'none' : liveRun?.freshness ?? 'none';
  const currentRun = canAttachLiveRun ? (liveRun.run ?? undefined) : undefined;
  const runSummary = currentRun?.summary;
  const liftoffStability = liveRun?.liftoffStability ?? null;
  const stabilityBreakdown = liveRun?.stabilityBreakdown ?? null;

  const gateMargin = Array.isArray(currentRun?.gates)
    ? currentRun.gates.find((g) => g.id === 'static_margin')?.value?.value
    : undefined;
  const staticMarginCal = liftoffStability
    ? finiteOrNull(liftoffStability.margin.value)
    : finiteOrNull(gateMargin);

  const landingAvail = currentRun ? landingAvailability(currentRun) : null;
  const rawDescentTime = landingAvail?.available && runSummary && Number.isFinite(runSummary.flightTime.value) && Number.isFinite(runSummary.apogeeTime.value)
    ? runSummary.flightTime.value - runSummary.apogeeTime.value
    : undefined;
  const descentTimeS = rawDescentTime !== undefined && Number.isFinite(rawDescentTime) && rawDescentTime >= 0
    ? rawDescentTime
    : null;
  const driftM = landingAvail?.available && runSummary ? finiteOrNull(runSummary.drift.value) : null;
  const maxSectionEnergyJ = computeMaxSectionEnergyJ(project, design, currentRun, stabilityBreakdown);

  const metrics: SnapshotMetrics = {
    partCount: project.vehicle.components.length,
    motorId: project.workspace.motorId,
    motorDesignation: motorDesignationOf(project),
    stageCount: project.vehicle.staging?.stages.length ?? 1,
    apogeeM: runSummary ? finiteOrNull(runSummary.apogee.value) : null,
    maxMach: runSummary ? finiteOrNull(runSummary.maxMach.value) : null,
    railExitSpeedMps: runSummary ? finiteOrNull(runSummary.railExitSpeed.value) : null,
    landingSpeedMps: landingAvail?.available && runSummary ? finiteOrNull(runSummary.landingSpeed.value) : null,
    descentRateMps: landingAvail?.available && runSummary?.descentRate ? finiteOrNull(runSummary.descentRate.value) : null,
    landingNominal: runSummary ? runSummary.landingNominal : null,
    staticMarginCal,
    descentTimeS,
    driftM,
    maxSectionEnergyJ,
    validity: runSummary ? runSummary.validity : null,
    resultsFresh: canAttachLiveRun,
  };

  const evidence: SnapshotEvidence = {
    ...(canAttachLiveRun && liveRun?.engineIdentity ? { engineIdentity: liveRun.engineIdentity } : {}),
    flightModelId,
    aeroModelId,
    calibrationSummary,
    calibrationActive,
    evidenceRefs: project.evidenceRefs.map((ref) => ({
      id: ref.id,
      kind: ref.kind,
      createdAt: ref.createdAt,
      ...(ref.sourceFile !== undefined ? { sourceFile: ref.sourceFile } : {}),
      ...(ref.checksumSha256 !== undefined ? { checksumSha256: ref.checksumSha256 } : {}),
    })),
    ledgerCount: project.ledger.length,
    savedCaseCount: project.cases.length,
    linkedRunKey: canAttachLiveRun ? (liveRun?.inputKey ?? null) : null,
    runFreshness: freshness,
  };

  const verification = captureVerification({
    project,
    candidateSelected,
    run: currentRun,
    freshness,
    liftoffStability,
    descentTimeS,
    maxSectionEnergyJ,
  });

  return { metrics, evidence, verification };
}

let idCounter = 0;

export function makeRevisionId(prefix = 'rev'): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Create a validated, immutable revision snapshot from a project envelope.
 * Throws `InvalidProjectError` if the envelope fails canonical validation.
 */
export function createRevisionSnapshot(params: {
  project: ProjectEnvelope;
  variantId: string;
  parentId: string | null;
  label: string;
  note?: string;
  kind?: SnapshotKind;
  liveRun?: LiveRunContext;
  createdAt?: string;
  id?: string;
}): RevisionSnapshot {
  // Experiment notes belong to the project and survive restores. Keeping a
  // hidden copy here would also export deleted notes with revision history.
  const projectJson = writeProject({ ...params.project, experimentNotes: undefined, team: undefined });
  const { metrics, evidence, verification } = captureMetricsAndEvidence(params.project, params.liveRun);
  const note = (params.note ?? '').trim().slice(0, MAX_SNAPSHOT_NOTE_LENGTH);
  return {
    id: params.id ?? makeRevisionId('rev'),
    projectKey: projectKeyOf(params.project),
    variantId: params.variantId,
    parentId: params.parentId,
    label: normalizeSnapshotLabel(params.label),
    note,
    kind: params.kind ?? 'checkpoint',
    createdAt: params.createdAt ?? new Date().toISOString(),
    projectJson,
    contentHash: projectContentHash(readProject(projectJson)),
    vehicleName: params.project.vehicle.name || 'Untitled rocket',
    metrics,
    evidence,
    verification,
  };
}

/**
 * Create an initial `variant-branch` snapshot from an existing saved revision,
 * preserving the checkpoint's original recorded results, provenance, and
 * qualified verification checks verbatim.
 */
export function createBranchedRevisionSnapshot(params: {
  source: RevisionSnapshot;
  variantId: string;
  label: string;
  note?: string;
  createdAt?: string;
  id?: string;
}): RevisionSnapshot {
  // Fail-closed: ensure the source snapshot's project JSON is still valid.
  parseSnapshotEnvelope(params.source);
  const note = (params.note ?? '').trim().slice(0, MAX_SNAPSHOT_NOTE_LENGTH);
  return {
    id: params.id ?? makeRevisionId('rev'),
    projectKey: params.source.projectKey,
    variantId: params.variantId,
    parentId: params.source.id,
    label: normalizeSnapshotLabel(params.label),
    note,
    kind: 'variant-branch',
    createdAt: params.createdAt ?? new Date().toISOString(),
    projectJson: params.source.projectJson,
    contentHash: params.source.contentHash,
    vehicleName: params.source.vehicleName,
    metrics: structuredClone(params.source.metrics),
    evidence: structuredClone(params.source.evidence),
    ...(params.source.verification !== undefined
      ? { verification: structuredClone(params.source.verification) }
      : {}),
  };
}

/** Fail-closed parse of a saved snapshot's canonical `ProjectEnvelope`. */
export function parseSnapshotEnvelope(snapshot: Pick<RevisionSnapshot, 'projectJson' | 'contentHash'>): ProjectEnvelope {
  const project = readProject(snapshot.projectJson);
  if (projectContentHash(project) !== snapshot.contentHash) throw new Error('Revision content hash mismatch.');
  return project;
}

export function hasVerifiedContent(snapshot: RevisionSnapshot): boolean {
  try {
    parseSnapshotEnvelope(snapshot);
    return true;
  } catch {
    return false;
  }
}

/** Build a virtual (unsaved) snapshot view of the live project for comparison. */
export function buildLiveComparisonSubject(
  project: ProjectEnvelope,
  liveRun?: LiveRunContext,
  label = 'Current working design',
): ComparisonSubject {
  const { metrics, evidence, verification } = captureMetricsAndEvidence(project, liveRun);
  return { label, savedAt: null, envelope: project, metrics, evidence, verification };
}

export interface ComparisonSubject {
  savedAt: string | null;
  label: string;
  envelope: ProjectEnvelope;
  metrics: SnapshotMetrics;
  evidence: SnapshotEvidence;
  verification?: SnapshotVerification | null;
}

export function subjectFromSnapshot(snapshot: RevisionSnapshot): ComparisonSubject {
  return {
    label: snapshot.label,
    savedAt: snapshot.createdAt,
    envelope: parseSnapshotEnvelope(snapshot),
    metrics: snapshot.metrics,
    evidence: snapshot.evidence,
    verification: snapshot.verification ?? null,
  };
}

function metricRow(
  id: string,
  label: string,
  unit: string,
  baseline: number | null,
  variant: number | null,
  unavailableReason = 'needs fresh run',
): MetricDeltaRow {
  if (baseline !== null && variant !== null && Number.isFinite(variant - baseline)) {
    return { id, label, unit, baseline, variant, delta: variant - baseline, status: 'compared' };
  }
  return { id, label, unit, baseline, variant, delta: null, status: 'unavailable', unavailableReason };
}

function resolveRulesetIdentity(subject: ComparisonSubject): {
  id: RulesetId;
  label: string;
  customRulesHash?: string;
} {
  if (subject.verification) {
    return {
      id: subject.verification.rulesetId,
      label: subject.verification.rulesetLabel,
      ...(subject.verification.customRulesHash !== undefined
        ? { customRulesHash: subject.verification.customRulesHash }
        : {}),
    };
  }
  const rs = rulesetOf(subject.envelope.workspace.ruleset, subject.envelope.workspace.customRules);
  return {
    id: rs.id,
    label: rs.label,
    ...(rs.id === 'custom'
      ? { customRulesHash: hashHex(stableStringify(subject.envelope.workspace.customRules ?? {})) }
      : {}),
  };
}

function compareVerification(
  baseline: ComparisonSubject,
  variant: ComparisonSubject,
): VerificationComparison {
  const baseRs = resolveRulesetIdentity(baseline);
  const varRs = resolveRulesetIdentity(variant);
  const rulesetChanged =
    baseRs.id !== varRs.id
    || (baseRs.id === 'custom' && baseRs.customRulesHash !== varRs.customRulesHash);

  const baseVer = baseline.verification ?? null;
  const varVer = variant.verification ?? null;
  const baselineRecorded = baseVer !== null;
  const variantRecorded = varVer !== null;
  const baselineEvaluated = baseVer?.evaluated ?? false;
  const variantEvaluated = varVer?.evaluated ?? false;

  const baseByKey = new Map((baseVer?.checks ?? []).map((c) => [c.key, c]));
  const varByKey = new Map((varVer?.checks ?? []).map((c) => [c.key, c]));
  const orderedKeys: string[] = [];
  for (const c of baseVer?.checks ?? []) orderedKeys.push(c.key);
  for (const c of varVer?.checks ?? []) {
    if (!baseByKey.has(c.key)) orderedKeys.push(c.key);
  }

  const comparable = baselineRecorded && variantRecorded && baselineEvaluated && variantEvaluated;
  const checkRows: VerificationCheckDeltaRow[] = orderedKeys.map((key) => {
    const b = baseByKey.get(key);
    const v = varByKey.get(key);
    const label = v?.label ?? b?.label ?? key;
    const baselineStatus = b?.status ?? null;
    const variantStatus = v?.status ?? null;
    let change: VerificationCheckDeltaRow['change'];
    if (!comparable) {
      change = 'unavailable';
    } else if (baselineStatus !== null && variantStatus !== null) {
      change = baselineStatus === variantStatus ? 'unchanged' : 'changed';
    } else if (baselineStatus === null && variantStatus !== null) {
      change = 'added';
    } else if (baselineStatus !== null && variantStatus === null) {
      change = 'removed';
    } else {
      change = 'unavailable';
    }
    return { key, label, baselineStatus, variantStatus, change };
  });

  const changedCount = checkRows.filter(
    (r) => r.change === 'changed' || r.change === 'added' || r.change === 'removed',
  ).length;

  const notes: string[] = [];
  if (!baselineRecorded || !variantRecorded) {
    const missing: string[] = [];
    if (!baselineRecorded) missing.push(baseline.label);
    if (!variantRecorded) missing.push(variant.label);
    notes.push(`Verification checks were not recorded for: ${missing.join(', ')} (older snapshot).`);
  }
  if ((baselineRecorded && !baselineEvaluated) || (variantRecorded && !variantEvaluated)) {
    const skipped: string[] = [];
    if (baselineRecorded && !baselineEvaluated) skipped.push(baseline.label);
    if (variantRecorded && !variantEvaluated) skipped.push(variant.label);
    notes.push(`Verification checks are not evaluated for the selected flight model on: ${skipped.join(', ')}.`);
  }
  if (rulesetChanged) {
    notes.push(`Ruleset changed (${baseRs.label} → ${varRs.label}); check sets or thresholds differ.`);
  }

  return {
    baselineRulesetId: baseRs.id,
    baselineRulesetLabel: baseRs.label,
    variantRulesetId: varRs.id,
    variantRulesetLabel: varRs.label,
    rulesetChanged,
    baselineRecorded,
    variantRecorded,
    baselineEvaluated,
    variantEvaluated,
    baselineVerdictTitle: baseVer?.verdictTitle ?? null,
    variantVerdictTitle: varVer?.verdictTitle ?? null,
    baselineCounts: baseVer?.counts ?? null,
    variantCounts: varVer?.counts ?? null,
    checkRows,
    changedCount,
    note: notes.length > 0 ? notes.join(' ') : null,
  };
}

export function hasCurrentFlight(metrics: SnapshotMetrics, evidence: SnapshotEvidence): boolean {
  return metrics.resultsFresh === true && evidence.runFreshness === 'current'
    && typeof evidence.linkedRunKey === 'string' && evidence.linkedRunKey.trim().length > 0;
}

// Older snapshots can lack a run key. Keep design-only measurements available.
function qualifyFlight<T extends Pick<ComparisonSubject, 'metrics' | 'evidence' | 'verification'>>(subject: T): T {
  const { metrics, evidence } = subject;
  if (hasCurrentFlight(metrics, evidence)) return subject;
  return {
    ...subject,
    metrics: {
      ...metrics, resultsFresh: false, apogeeM: null, maxMach: null, railExitSpeedMps: null,
      landingSpeedMps: null, descentRateMps: null, landingNominal: null, descentTimeS: null, driftM: null,
      maxSectionEnergyJ: null, validity: null,
    },
    evidence: {
      ...evidence, linkedRunKey: null,
      runFreshness: evidence.runFreshness === 'current' ? 'none' : evidence.runFreshness,
    },
    ...(metrics.resultsFresh || evidence.runFreshness === 'current' ? { verification: undefined } : {}),
  };
}

/**
 * Side-by-side comparison of two snapshots (or a snapshot and the current live
 * design): granular input diffs, recorded metric deltas, qualified verification
 * check changes, ruleset identity, engine identity check, and provenance/evidence
 * comparison.
 */
export function compareSubjects(
  baseline: ComparisonSubject,
  variant: ComparisonSubject,
): SnapshotComparison {
  baseline = qualifyFlight(baseline);
  variant = qualifyFlight(variant);
  const baselineDesign = designFromEnvelope(baseline.envelope);
  const variantDesign = designFromEnvelope(variant.envelope);
  const inputChanges = diffDesigns(baselineDesign, variantDesign);

  const count = (kind: 'added' | 'removed' | 'modified'): number =>
    new Set(
      inputChanges
        .filter((change) => (kind === 'modified' ? change.field !== 'added' && change.field !== 'removed' : change.field === kind))
        .map((change) => change.partId ?? change.id),
    ).size;

  const flightMissingReason = !baseline.metrics.resultsFresh || !variant.metrics.resultsFresh
    ? 'needs fresh run'
    : 'unavailable';

  const metricDeltas: MetricDeltaRow[] = [
    metricRow('apogee', 'Apogee', 'm', baseline.metrics.apogeeM, variant.metrics.apogeeM, flightMissingReason),
    metricRow('maxMach', 'Max Mach', 'M', baseline.metrics.maxMach, variant.metrics.maxMach, flightMissingReason),
    metricRow('railExitSpeed', 'Rail exit speed', 'm/s', baseline.metrics.railExitSpeedMps, variant.metrics.railExitSpeedMps, flightMissingReason),
    metricRow('staticMargin', 'Static margin (liftoff)', 'cal', baseline.metrics.staticMarginCal, variant.metrics.staticMarginCal, 'unavailable'),
    metricRow('descentRate', 'Descent rate at touchdown', 'm/s', baseline.metrics.descentRateMps ?? null, variant.metrics.descentRateMps ?? null, flightMissingReason),
    metricRow('landingSpeed', 'Total touchdown speed', 'm/s', baseline.metrics.landingSpeedMps, variant.metrics.landingSpeedMps, flightMissingReason),
    metricRow('descentTime', 'Descent time', 's', baseline.metrics.descentTimeS, variant.metrics.descentTimeS, flightMissingReason),
    metricRow('drift', 'Drift from pad', 'm', baseline.metrics.driftM, variant.metrics.driftM, flightMissingReason),
    metricRow('maxSectionEnergy', 'Max section energy', 'J', baseline.metrics.maxSectionEnergyJ, variant.metrics.maxSectionEnergyJ, flightMissingReason),
    metricRow('partCount', 'Parts', '', baseline.metrics.partCount, variant.metrics.partCount, 'unavailable'),
  ];

  const verification = compareVerification(baseline, variant);

  const engineComparison = compareEngineIdentity(
    baseline.evidence.engineIdentity,
    variant.evidence.engineIdentity,
  );

  const warnings: string[] = [];
  if (!baseline.metrics.resultsFresh || !variant.metrics.resultsFresh) {
    const missing: string[] = [];
    if (!baseline.metrics.resultsFresh) missing.push(`${baseline.label} (${baseline.evidence.runFreshness})`);
    if (!variant.metrics.resultsFresh) missing.push(`${variant.label} (${variant.evidence.runFreshness})`);
    warnings.push(`Flight results need a fresh run for: ${missing.join(', ')}.`);
  }
  if (baseline.metrics.resultsFresh && variant.metrics.resultsFresh && engineComparison === 'different') {
    warnings.push('Recorded engine identities differ; flight deltas cannot be attributed to design changes alone.');
  }
  if (baseline.evidence.flightModelId !== variant.evidence.flightModelId) {
    warnings.push(`Flight models differ (${baseline.evidence.flightModelId} vs ${variant.evidence.flightModelId}).`);
  }

  return {
    baselineSavedAt: baseline.savedAt,
    variantSavedAt: variant.savedAt,
    baselineLabel: baseline.label,
    variantLabel: variant.label,
    inputChanges,
    partCounts: {
      added: count('added'),
      removed: count('removed'),
      modified: count('modified'),
    },
    metricDeltas,
    verification,
    engineComparison,
    freshnessWarning: warnings.length > 0 ? warnings.join(' ') : null,
    baselineEvidence: baseline.evidence,
    variantEvidence: variant.evidence,
    baselineMetrics: baseline.metrics,
    variantMetrics: variant.metrics,
  };
}

export function compareSnapshots(
  baseline: RevisionSnapshot,
  variant: RevisionSnapshot,
): SnapshotComparison {
  return compareSubjects(subjectFromSnapshot(baseline), subjectFromSnapshot(variant));
}

/** Default initial ledger for a project with a single "Main" variant. */
export function createInitialLedger(projectKey: string, now = new Date().toISOString()): ProjectRevisionLedger {
  const mainId = 'variant-main';
  return {
    version: REVISION_LEDGER_VERSION,
    projectKey,
    activeVariantId: mainId,
    variants: [
      {
        id: mainId,
        projectKey,
        name: 'Main',
        normalizedName: 'main',
        description: 'Primary design line',
        createdAt: now,
        updatedAt: now,
        parentVariantId: null,
        branchedFromRevisionId: null,
        headRevisionId: null,
      },
    ],
    revisions: [],
  };
}

function parseSnapshotVerification(
  value: unknown, revisionId: string, hasRun: boolean, runFreshness: RunFreshnessState,
): SnapshotVerification | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Revision '${revisionId}' has malformed verification metadata.`);
  }
  const v = value as Record<string, unknown>;
  if (typeof v.rulesetId !== 'string' || !VALID_RULESET_IDS.has(v.rulesetId)) {
    throw new Error(`Revision '${revisionId}' has invalid verification rulesetId.`);
  }
  if (typeof v.rulesetLabel !== 'string' || v.rulesetLabel.length === 0) {
    throw new Error(`Revision '${revisionId}' is missing verification rulesetLabel.`);
  }
  if (typeof v.evaluated !== 'boolean') {
    throw new Error(`Revision '${revisionId}' has invalid verification evaluated flag.`);
  }
  if (typeof v.verdictKind !== 'string' || !VALID_VERDICT_KINDS.has(v.verdictKind)) {
    throw new Error(`Revision '${revisionId}' has invalid verification verdictKind.`);
  }
  if (typeof v.verdictTitle !== 'string') {
    throw new Error(`Revision '${revisionId}' is missing verification verdictTitle.`);
  }
  if (typeof v.counts !== 'object' || v.counts === null || Array.isArray(v.counts)) {
    throw new Error(`Revision '${revisionId}' has malformed verification counts.`);
  }
  const rawCounts = v.counts as Record<string, unknown>;
  const countField = (name: keyof VerdictCounts): number => {
    const num = rawCounts[name];
    if (typeof num !== 'number' || !Number.isFinite(num) || num < 0) {
      throw new Error(`Revision '${revisionId}' has invalid verification count '${name}'.`);
    }
    return num;
  };
  const counts: VerdictCounts = {
    total: countField('total'),
    pass: countField('pass'),
    fail: countField('fail'),
    caution: countField('caution'),
    unknown: countField('unknown'),
    needsRun: countField('needsRun'),
    info: countField('info'),
  };
  if (!Array.isArray(v.checks)) {
    throw new Error(`Revision '${revisionId}' has malformed verification checks.`);
  }
  const checks: SnapshotVerificationCheck[] = v.checks.map((item, idx) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`Revision '${revisionId}' verification check #${idx} must be an object.`);
    }
    const c = item as Record<string, unknown>;
    if (typeof c.key !== 'string' || c.key.length === 0 || typeof c.label !== 'string') {
      throw new Error(`Revision '${revisionId}' verification check #${idx} is missing key or label.`);
    }
    if (typeof c.status !== 'string' || !VALID_VERDICT_STATUSES.has(c.status)) {
      throw new Error(`Revision '${revisionId}' verification check '${c.key}' has invalid status.`);
    }
    const sources = Array.isArray(c.sources)
      ? c.sources.filter((s): s is string => typeof s === 'string')
      : [];
    return {
      key: c.key,
      label: c.label,
      status: c.status as VerdictStatus,
      sources,
    };
  });

  const expected = countVerdict(checks);
  const verdict = overallVerdict(expected, { hasRun, outdated: runFreshness === 'stale' });
  if (stableStringify(expected) !== stableStringify(counts)
    || (v.evaluated ? v.verdictKind !== verdict.kind : checks.length !== 0 || v.verdictKind !== 'empty')) {
    throw new Error(`Revision '${revisionId}' has inconsistent verification results.`);
  }

  return {
    rulesetId: v.rulesetId as RulesetId,
    rulesetLabel: v.rulesetLabel,
    ...(typeof v.rulesetSource === 'string' ? { rulesetSource: v.rulesetSource } : {}),
    ...(typeof v.customRulesHash === 'string' ? { customRulesHash: v.customRulesHash } : {}),
    evaluated: v.evaluated,
    verdictKind: v.verdictKind as VerdictKind,
    verdictTitle: v.evaluated ? verdict.title : 'Checks not evaluated',
    counts,
    checks,
  };
}

/** Fail-closed validation of a persisted or imported `ProjectRevisionLedger`. */
export function parseRevisionLedger(value: unknown): ProjectRevisionLedger {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Revision ledger must be an object.');
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== REVISION_LEDGER_VERSION) {
    throw new Error(`Unsupported revision ledger version: ${String(raw.version)}`);
  }
  if (typeof raw.projectKey !== 'string' || raw.projectKey.length === 0) {
    throw new Error('Revision ledger is missing projectKey.');
  }
  if (!Array.isArray(raw.variants) || raw.variants.length === 0) {
    throw new Error('Revision ledger must contain at least one variant.');
  }
  if (!Array.isArray(raw.revisions)) {
    throw new Error('Revision ledger revisions must be an array.');
  }

  const seenVariantIds = new Set<string>();
  const seenNormalizedNames = new Set<string>();
  const variants: DesignVariant[] = raw.variants.map((item, idx) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`Variant #${idx} must be an object.`);
    }
    const v = item as Record<string, unknown>;
    if (typeof v.id !== 'string' || v.id.length === 0) throw new Error(`Variant #${idx} missing id.`);
    if (seenVariantIds.has(v.id)) throw new Error(`Duplicate variant id '${v.id}'.`);
    seenVariantIds.add(v.id);
    if (typeof v.name !== 'string') throw new Error(`Variant '${v.id}' missing name.`);
    const { name, normalizedName } = normalizeVariantName(v.name);
    if (seenNormalizedNames.has(normalizedName)) {
      throw new Error(`Duplicate variant name '${name}'.`);
    }
    seenNormalizedNames.add(normalizedName);
    if (typeof v.createdAt !== 'string' || typeof v.updatedAt !== 'string') {
      throw new Error(`Variant '${v.id}' missing timestamps.`);
    }
    return {
      id: v.id,
      projectKey: typeof v.projectKey === 'string' ? v.projectKey : raw.projectKey as string,
      name,
      normalizedName,
      description: typeof v.description === 'string' ? v.description : '',
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
      parentVariantId: typeof v.parentVariantId === 'string' ? v.parentVariantId : null,
      branchedFromRevisionId: typeof v.branchedFromRevisionId === 'string' ? v.branchedFromRevisionId : null,
      headRevisionId: typeof v.headRevisionId === 'string' ? v.headRevisionId : null,
    };
  });

  if (typeof raw.activeVariantId !== 'string' || !seenVariantIds.has(raw.activeVariantId)) {
    throw new Error('Revision ledger activeVariantId does not resolve to an existing variant.');
  }

  const seenRevIds = new Set<string>();
  const revisions: RevisionSnapshot[] = raw.revisions.map((item, idx) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`Revision #${idx} must be an object.`);
    }
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id.length === 0) throw new Error(`Revision #${idx} missing id.`);
    if (seenRevIds.has(r.id)) throw new Error(`Duplicate revision id '${r.id}'.`);
    seenRevIds.add(r.id);
    if (typeof r.variantId !== 'string' || !seenVariantIds.has(r.variantId)) {
      throw new Error(`Revision '${r.id}' references unknown variant.`);
    }
    if (typeof r.projectJson !== 'string' || r.projectJson.length === 0) {
      throw new Error(`Revision '${r.id}' is missing projectJson.`);
    }
    const project = readProject(r.projectJson);
    if (typeof r.label !== 'string' || typeof r.createdAt !== 'string' || typeof r.contentHash !== 'string') {
      throw new Error(`Revision '${r.id}' is missing required metadata.`);
    }
    const contentHash = projectContentHash(project);
    // A migration can supply defaults absent when the checkpoint was saved.
    // Only rebind if the original inputs verify. Old approvals stay detached.
    if (contentHash !== r.contentHash) {
      const original = JSON.parse(r.projectJson);
      if (typeof original.schemaVersion !== 'string' || original.schemaVersion === PROJECT_SCHEMA_VERSION
        || projectContentHash(original) !== r.contentHash) {
        throw new Error(`Revision '${r.id}' content hash mismatch.`);
      }
    }
    const kind: SnapshotKind =
      r.kind === 'variant-branch' || r.kind === 'auto-backup' ? r.kind : 'checkpoint';
    const rawMetrics = (typeof r.metrics === 'object' && r.metrics !== null ? r.metrics : {}) as Record<string, unknown>;
    const rawEvidence = (typeof r.evidence === 'object' && r.evidence !== null ? r.evidence : {}) as Record<string, unknown>;
    const engineIdentity = rawEvidence.engineIdentity !== undefined
      ? parseEngineIdentity(rawEvidence.engineIdentity)
      : undefined;
    const runFreshness: RunFreshnessState =
      rawEvidence.runFreshness === 'current'
      || rawEvidence.runFreshness === 'stale'
      || rawEvidence.runFreshness === 'running'
        ? rawEvidence.runFreshness
        : 'none';

    const verification = parseSnapshotVerification(r.verification, r.id, rawMetrics.resultsFresh === true, runFreshness);

    const snapshot: RevisionSnapshot = {
      id: r.id,
      projectKey: typeof r.projectKey === 'string' ? r.projectKey : raw.projectKey as string,
      variantId: r.variantId,
      parentId: typeof r.parentId === 'string' ? r.parentId : null,
      label: normalizeSnapshotLabel(r.label),
      note: typeof r.note === 'string' ? r.note : '',
      kind,
      createdAt: r.createdAt,
      projectJson: r.projectJson,
      contentHash,
      vehicleName: typeof r.vehicleName === 'string' ? r.vehicleName : 'Untitled rocket',
      metrics: {
        partCount: typeof rawMetrics.partCount === 'number' ? rawMetrics.partCount : 0,
        motorId: typeof rawMetrics.motorId === 'string' ? rawMetrics.motorId : '',
        motorDesignation: typeof rawMetrics.motorDesignation === 'string' ? rawMetrics.motorDesignation : null,
        stageCount: typeof rawMetrics.stageCount === 'number' ? rawMetrics.stageCount : 1,
        apogeeM: finiteOrNull(rawMetrics.apogeeM as number | null),
        maxMach: finiteOrNull(rawMetrics.maxMach as number | null),
        railExitSpeedMps: finiteOrNull(rawMetrics.railExitSpeedMps as number | null),
        landingSpeedMps: finiteOrNull(rawMetrics.landingSpeedMps as number | null),
        ...(rawMetrics.descentRateMps === undefined ? {} : { descentRateMps: finiteOrNull(rawMetrics.descentRateMps as number | null) }),
        landingNominal: typeof rawMetrics.landingNominal === 'boolean' ? rawMetrics.landingNominal : null,
        staticMarginCal: finiteOrNull(rawMetrics.staticMarginCal as number | null),
        descentTimeS: finiteOrNull(rawMetrics.descentTimeS as number | null),
        driftM: finiteOrNull(rawMetrics.driftM as number | null),
        maxSectionEnergyJ: finiteOrNull(rawMetrics.maxSectionEnergyJ as number | null),
        validity: typeof rawMetrics.validity === 'string' ? rawMetrics.validity : null,
        resultsFresh: rawMetrics.resultsFresh === true,
      },
      evidence: {
        ...(engineIdentity !== undefined ? { engineIdentity } : {}),
        flightModelId: typeof rawEvidence.flightModelId === 'string' ? rawEvidence.flightModelId : 'legacy',
        aeroModelId: typeof rawEvidence.aeroModelId === 'string' ? rawEvidence.aeroModelId : 'legacy',
        calibrationSummary: typeof rawEvidence.calibrationSummary === 'string' ? rawEvidence.calibrationSummary : null,
        calibrationActive: rawEvidence.calibrationActive === true,
        evidenceRefs: Array.isArray(rawEvidence.evidenceRefs)
          ? (rawEvidence.evidenceRefs as SnapshotEvidenceRef[]).filter(
              (ref) => ref && typeof ref.id === 'string' && typeof ref.kind === 'string' && typeof ref.createdAt === 'string',
            )
          : [],
        ledgerCount: typeof rawEvidence.ledgerCount === 'number' ? rawEvidence.ledgerCount : 0,
        savedCaseCount: typeof rawEvidence.savedCaseCount === 'number' ? rawEvidence.savedCaseCount : 0,
        linkedRunKey: typeof rawEvidence.linkedRunKey === 'string' ? rawEvidence.linkedRunKey : null,
        runFreshness,
      },
      ...(verification !== undefined ? { verification } : {}),
    };
    if (contentHash !== r.contentHash) {
      // Results and checks on the original inputs cannot attest to migrated defaults.
      return { ...snapshot, ...captureMetricsAndEvidence(project) };
    }
    return qualifyFlight(snapshot);
  });

  return {
    version: REVISION_LEDGER_VERSION,
    projectKey: raw.projectKey,
    activeVariantId: raw.activeVariantId,
    variants,
    revisions,
  };
}

/** Serialize a project's revision ledger as an exportable JSON bundle. */
export function exportRevisionBundle(ledger: ProjectRevisionLedger): string {
  const bundle: RevisionExportBundle = {
    schema: REVISION_BUNDLE_SCHEMA,
    exportedAt: new Date().toISOString(),
    ledger,
  };
  return JSON.stringify(bundle, null, 2);
}

/** Fail-closed parser for an imported revision bundle JSON string. */
export function parseRevisionBundle(json: string): RevisionExportBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Revision bundle is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Revision bundle must be a JSON object.');
  }
  const raw = parsed as Record<string, unknown>;
  if (raw.schema !== REVISION_BUNDLE_SCHEMA) {
    throw new Error(`Unsupported revision bundle schema: ${String(raw.schema)}`);
  }
  if (typeof raw.exportedAt !== 'string') {
    throw new Error('Revision bundle is missing exportedAt.');
  }
  return {
    schema: REVISION_BUNDLE_SCHEMA,
    exportedAt: raw.exportedAt,
    ledger: parseRevisionLedger(raw.ledger),
  };
}
