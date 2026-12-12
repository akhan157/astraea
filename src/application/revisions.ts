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
import { isCandidateFlightModel, resolveFlightModel } from './flightModel';
import {
  readProject,
  writeProject,
  type MotorRecord,
  type ProjectEnvelope,
} from '../formats/projectJson';
import { compareEngineIdentity, parseEngineIdentity, type EngineIdentity } from '../engine/identity';
import { designOf, type Design } from '../console/design';
import { diffDesigns, type Change } from '../console/diff';
import type { FlightRun } from '../console/data/contract';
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

export interface SnapshotMetrics {
  partCount: number;
  motorId: string;
  motorDesignation: string | null;
  stageCount: number;
  apogeeM: number | null;
  maxMach: number | null;
  railExitSpeedMps: number | null;
  landingSpeedMps: number | null;
  landingNominal: boolean | null;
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
}

export interface MetricDeltaRow {
  id: string;
  label: string;
  unit: string;
  baseline: number | null;
  variant: number | null;
  delta: number | null;
  status: 'compared' | 'unavailable';
}

export interface SnapshotComparison {
  baselineLabel: string;
  variantLabel: string;
  inputChanges: Change[];
  partCounts: { added: number; removed: number; modified: number };
  metricDeltas: MetricDeltaRow[];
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

/**
 * Extract metrics and provenance/evidence from a project envelope and optional
 * live run context. Never attaches stale or in-flight results as current.
 */
export function captureMetricsAndEvidence(
  project: ProjectEnvelope,
  liveRun?: LiveRunContext,
): { metrics: SnapshotMetrics; evidence: SnapshotEvidence } {
  const design = designFromEnvelope(project);
  const flightModel = resolveFlightModel(project.flightModel);
  const flightModelId = isCandidateFlightModel(flightModel) ? flightModel.modelId : 'legacy';
  const aeroModelId = project.aeroModel ? project.aeroModel.modelId : 'legacy';
  const calibrationActive = design.calibrationApplicability.status === 'active';
  const calibrationSummary = project.dragCalibration
    ? describeDragCalibration(project.dragCalibration)
    : null;

  const freshness: RunFreshnessState = liveRun?.freshness ?? 'none';
  const canAttachLiveRun = freshness === 'current' && liveRun?.run != null;
  const runSummary = canAttachLiveRun ? liveRun.run?.summary : undefined;

  const metrics: SnapshotMetrics = {
    partCount: project.vehicle.components.length,
    motorId: project.workspace.motorId,
    motorDesignation: motorDesignationOf(project),
    stageCount: project.vehicle.staging?.stages.length ?? 1,
    apogeeM: runSummary ? finiteOrNull(runSummary.apogee.value) : null,
    maxMach: runSummary ? finiteOrNull(runSummary.maxMach.value) : null,
    railExitSpeedMps: runSummary ? finiteOrNull(runSummary.railExitSpeed.value) : null,
    landingSpeedMps: runSummary && runSummary.landingNominal ? finiteOrNull(runSummary.landingSpeed.value) : null,
    landingNominal: runSummary ? runSummary.landingNominal : null,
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

  return { metrics, evidence };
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
  const projectJson = writeProject(params.project);
  const { metrics, evidence } = captureMetricsAndEvidence(params.project, params.liveRun);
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
    contentHash: projectContentHash(params.project),
    vehicleName: params.project.vehicle.name || 'Untitled rocket',
    metrics,
    evidence,
  };
}

/** Fail-closed parse of a saved snapshot's canonical `ProjectEnvelope`. */
export function parseSnapshotEnvelope(snapshot: Pick<RevisionSnapshot, 'projectJson'>): ProjectEnvelope {
  return readProject(snapshot.projectJson);
}

/** Build a virtual (unsaved) snapshot view of the live project for comparison. */
export function buildLiveComparisonSubject(
  project: ProjectEnvelope,
  liveRun?: LiveRunContext,
  label = 'Current working design',
): { label: string; envelope: ProjectEnvelope; metrics: SnapshotMetrics; evidence: SnapshotEvidence } {
  const { metrics, evidence } = captureMetricsAndEvidence(project, liveRun);
  return { label, envelope: project, metrics, evidence };
}

export interface ComparisonSubject {
  label: string;
  envelope: ProjectEnvelope;
  metrics: SnapshotMetrics;
  evidence: SnapshotEvidence;
}

export function subjectFromSnapshot(snapshot: RevisionSnapshot): ComparisonSubject {
  return {
    label: snapshot.label,
    envelope: parseSnapshotEnvelope(snapshot),
    metrics: snapshot.metrics,
    evidence: snapshot.evidence,
  };
}

function metricRow(
  id: string,
  label: string,
  unit: string,
  baseline: number | null,
  variant: number | null,
): MetricDeltaRow {
  if (baseline !== null && variant !== null && Number.isFinite(variant - baseline)) {
    return { id, label, unit, baseline, variant, delta: variant - baseline, status: 'compared' };
  }
  return { id, label, unit, baseline, variant, delta: null, status: 'unavailable' };
}

/**
 * Side-by-side comparison of two snapshots (or a snapshot and the current live
 * design): granular input diffs, recorded metric deltas, engine identity check,
 * and provenance/evidence comparison.
 */
export function compareSubjects(
  baseline: ComparisonSubject,
  variant: ComparisonSubject,
): SnapshotComparison {
  const baselineDesign = designFromEnvelope(baseline.envelope);
  const variantDesign = designFromEnvelope(variant.envelope);
  const inputChanges = diffDesigns(baselineDesign, variantDesign);

  const count = (kind: 'added' | 'removed' | 'modified'): number =>
    new Set(
      inputChanges
        .filter((change) => (kind === 'modified' ? change.field !== 'added' && change.field !== 'removed' : change.field === kind))
        .map((change) => change.partId ?? change.id),
    ).size;

  const metricDeltas: MetricDeltaRow[] = [
    metricRow('apogee', 'Apogee', 'm', baseline.metrics.apogeeM, variant.metrics.apogeeM),
    metricRow('maxMach', 'Max Mach', 'M', baseline.metrics.maxMach, variant.metrics.maxMach),
    metricRow('railExitSpeed', 'Rail exit speed', 'm/s', baseline.metrics.railExitSpeedMps, variant.metrics.railExitSpeedMps),
    metricRow('landingSpeed', 'Landing speed', 'm/s', baseline.metrics.landingSpeedMps, variant.metrics.landingSpeedMps),
    metricRow('partCount', 'Parts', '', baseline.metrics.partCount, variant.metrics.partCount),
  ];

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
    baselineLabel: baseline.label,
    variantLabel: variant.label,
    inputChanges,
    partCounts: {
      added: count('added'),
      removed: count('removed'),
      modified: count('modified'),
    },
    metricDeltas,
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
    // Fail-closed: validate that the stored project JSON is still parseable.
    readProject(r.projectJson);
    if (typeof r.label !== 'string' || typeof r.createdAt !== 'string' || typeof r.contentHash !== 'string') {
      throw new Error(`Revision '${r.id}' is missing required metadata.`);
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

    return {
      id: r.id,
      projectKey: typeof r.projectKey === 'string' ? r.projectKey : raw.projectKey as string,
      variantId: r.variantId,
      parentId: typeof r.parentId === 'string' ? r.parentId : null,
      label: normalizeSnapshotLabel(r.label),
      note: typeof r.note === 'string' ? r.note : '',
      kind,
      createdAt: r.createdAt,
      projectJson: r.projectJson,
      contentHash: r.contentHash,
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
        landingNominal: typeof rawMetrics.landingNominal === 'boolean' ? rawMetrics.landingNominal : null,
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
    };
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
