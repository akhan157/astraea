import { gzipSync, gunzipSync, strFromU8, strToU8 } from 'fflate';
/**
 * Persistent revision history & named design variants store.
 *
 * Persists per-project variant trees and immutable snapshots in localStorage
 * (with an honest temporary in-memory fallback when storage is blocked and
 * fail-closed corruption protection that refuses to overwrite malformed bytes).
 *
 * Restoring a revision or switching variants checks for active runs, staged
 * drafts, and unsaved edits before touching `useProjectStore`, and applies the
 * restore as a single undoable `editProject` commit so Ctrl+Z always works.
 */

import { create } from 'zustand';
import { backUpHistory, clearHistoryBackups } from './revisionBackup';
import {
  createBranchedRevisionSnapshot,
  createInitialLedger,
  createRevisionSnapshot,
  exportRevisionBundle,
  makeRevisionId,
  normalizeSnapshotLabel,
  normalizeVariantName,
  parseRevisionBundle,
  parseRevisionLedger,
  parseSnapshotEnvelope,
  projectContentHash,
  projectKeyOf,
  type DesignVariant,
  type LiveRunContext,
  type ProjectRevisionLedger,
  type RevisionSnapshot,
} from '../application/revisions';
import {
  exportableProject,
  totalStagedCount,
  useProjectStore,
} from './project';
import { useAnalysisStore } from './analysis';
import { designOf } from '../console/design';
import { resolveRun, type FlightPayload } from '../console/store';
import { CERTIFIED_MOTORS, normalizeMotorId } from '../propulsion/motorDatabase';
import type { MotorRecord, ProjectEnvelope } from '../formats/projectJson';
import type { StorageLike } from '../formats/projectStorage';
import type { StabilityBreakdown } from '../console/data/contract';
import type { LiftoffStability } from '../console/data/liftoffStability';

export const REVISION_STORAGE_KEY = 'astraea.revisions.v1';
export const MAX_REVISIONS_PER_PROJECT = 100;

export type RevisionStorageMode = 'localstorage' | 'memory' | 'corrupted';

export interface RestoreSafetyAssessment {
  safe: boolean;
  runningAnalysis: boolean;
  hasStagedDrafts: boolean;
  hasUnsavedChanges: boolean;
  reasons: string[];
}

export type RestoreResult =
  | { ok: true; restored: RevisionSnapshot; backup?: RevisionSnapshot }
  | { ok: false; blocked: true; reason: string }
  | { ok: false; needsConfirmation: true; safety: RestoreSafetyAssessment }
  | { ok: false; error: string };

export type BranchSource =
  | { kind: 'current' }
  | { kind: 'revision'; revisionId: string }
  | { kind: 'undo-checkpoint'; undoIndex: number };

interface PersistedMapV1 {
  version: 1;
  projects: Record<string, ProjectRevisionLedger>;
}

export interface RevisionStorageLike extends StorageLike {
  removeItem?: (key: string) => void;
}

let customStorage: RevisionStorageLike | null | undefined = undefined;
// Keep the durable base even when a quota failure leaves newer edits in RAM.
interface HistoryVersion {
  ledger: ProjectRevisionLedger;
  persistedBase: string | null;
}
const memoryFallback = new Map<string, HistoryVersion>();
export const stagedRestoreWarning = 'Apply or discard staged edits before restoring or switching variants. Safety backups only include committed edits.';
const conflictWarning = 'Revision history changed in another tab. Export this tab’s history and save your work, then reload before trying again.';

/** Configure storage backend (for tests: pass `null` to simulate blocked storage). */
export function configureRevisionStorage(storage: RevisionStorageLike | null | undefined): void {
  customStorage = storage;
}

function getStorage(): RevisionStorageLike | null {
  if (customStorage !== undefined) return customStorage;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

interface ReadAllResult {
  sourceRaw?: string | null;
  mode: RevisionStorageMode;
  projects: Record<string, ProjectRevisionLedger>;
  warning: string | null;
  corruptedRaw: string | null;
}

// Keep plain v1 JSON readable. Compress repetitive snapshots only when beneficial.
const packedPrefix = 'gzip-v1:';
const maxRawBytes = 64 * 1024 * 1024;
function encodeHistory(map: PersistedMapV1): string {
  const json = JSON.stringify(map);
  if (json.length < 16384) return json;
  const bytes = strToU8(json);
  if (bytes.length > maxRawBytes) throw new Error('History too large');
  const packed = packedPrefix + btoa(strFromU8(gzipSync(bytes, { level: 1 }), true));
  return packed.length < json.length ? packed : json;
}

function decodeHistory(raw: string): string {
  if (!raw.startsWith(packedPrefix)) return raw;
  const bytes = strToU8(atob(raw.slice(packedPrefix.length)), true);
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(bytes.length - 4, true);
  if (length > maxRawBytes) throw new Error('History exceeds size limit');
  return strFromU8(gunzipSync(bytes, { out: new Uint8Array(length) }));
}

function readAllLedgers(): ReadAllResult {
  const storage = getStorage();
  if (!storage) {
    return {
      mode: 'memory',
      projects: {},
      warning: 'Browser storage is unavailable. Variants and revision history are temporary for this session only — export a JSON backup to keep them.',
      corruptedRaw: null,
    };
  }
  let raw: string | null;
  try {
    raw = storage.getItem(REVISION_STORAGE_KEY);
  } catch {
    return {
      mode: 'memory',
      projects: {},
      warning: 'Browser storage is blocked. Variants and revision history are temporary for this session only — export a JSON backup to keep them.',
      corruptedRaw: null,
    };
  }
  if (raw === null || raw.trim() === '') {
    return { mode: 'localstorage', sourceRaw: raw, projects: {}, warning: null, corruptedRaw: null };
  }
  try {
    const parsed: unknown = JSON.parse(decodeHistory(raw));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Root revision storage record must be an object.');
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.version !== 1 || typeof obj.projects !== 'object' || obj.projects === null || Array.isArray(obj.projects)) {
      throw new Error('Malformed revision storage envelope.');
    }
    const projects: Record<string, ProjectRevisionLedger> = Object.create(null);
    for (const [key, value] of Object.entries(obj.projects as Record<string, unknown>)) {
      projects[key] = parseRevisionLedger(value);
    }
    return { mode: 'localstorage', sourceRaw: raw, projects, warning: null, corruptedRaw: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      mode: 'corrupted',
      projects: {},
      warning: `Saved revision storage is corrupted (${msg}). Original bytes were preserved and writes are paused until you reset or recover.`,
      corruptedRaw: raw,
    };
  }
}

function writeLedger(
  ledger: ProjectRevisionLedger,
  currentMode: RevisionStorageMode,
  persistedBase: string | null,
): { mode: RevisionStorageMode; warning: string | null; persisted: boolean; conflict?: boolean } {
  if (currentMode === 'corrupted') {
    return {
      mode: 'corrupted',
      warning: 'Writes are paused while corrupted revision storage is preserved. Export or reset corrupted storage first.',
      persisted: false,
    };
  }
  const storage = getStorage();
  if (!storage) {
    memoryFallback.set(ledger.projectKey, { ledger, persistedBase });
    return {
      mode: 'memory',
      warning: 'Browser storage is unavailable. Variants and revision history are temporary for this session only — export a JSON backup to keep them.',
      persisted: false,
    };
  }
  // Re-read before writing to preserve other projects and fail closed on corruption.
  const existing = readAllLedgers();
  if (existing.mode === 'corrupted') {
    return { mode: 'corrupted', warning: existing.warning, persisted: false };
  }
  if (existing.mode === 'memory') {
    memoryFallback.set(ledger.projectKey, { ledger, persistedBase });
    return { mode: 'memory', warning: existing.warning, persisted: false };
  }
  const current = Object.hasOwn(existing.projects, ledger.projectKey) ? existing.projects[ledger.projectKey] : null;
  if ((current ? JSON.stringify(current) : null) !== persistedBase) {
    return { mode: currentMode, warning: conflictWarning, persisted: false, conflict: true };
  }
  const nextMap: PersistedMapV1 = {
    version: 1,
    projects: {
      ...existing.projects,
      [ledger.projectKey]: ledger,
    },
  };
  try {
    const encoded = encodeHistory(nextMap);
    // Parsing and compression can be slow. Recheck the whole map just before writing.
    if (storage.getItem(REVISION_STORAGE_KEY) !== existing.sourceRaw) {
      return { mode: currentMode, warning: conflictWarning, persisted: false, conflict: true };
    }
    storage.setItem(REVISION_STORAGE_KEY, encoded);
    memoryFallback.delete(ledger.projectKey);
    return { mode: 'localstorage', warning: null, persisted: true };
  } catch {
    memoryFallback.set(ledger.projectKey, { ledger, persistedBase });
    return {
      mode: 'memory',
      warning: 'Browser storage write failed (quota or privacy restriction). Changes are kept in memory for this session — export a JSON backup.',
      persisted: false,
    };
  }
}

export interface LiveAnalysisExtras {
  liftoffStability?: LiftoffStability | null;
  stabilityBreakdown?: StabilityBreakdown | null;
}

/**
 * Capture live run freshness and results for the current project.
 * Strictly refuses to mix stale or in-flight flight results with current inputs.
 * Live stability readouts (which do not depend on a flight run) are attached
 * whenever provided by the caller.
 */
export function captureCurrentLiveRun(extras?: LiveAnalysisExtras): LiveRunContext {
  const stabilityExtras: Pick<LiveRunContext, 'liftoffStability' | 'stabilityBreakdown'> = {
    ...(extras?.liftoffStability !== undefined ? { liftoffStability: extras.liftoffStability } : {}),
    ...(extras?.stabilityBreakdown !== undefined ? { stabilityBreakdown: extras.stabilityBreakdown } : {}),
  };
  const analysis = useAnalysisStore.getState();
  const flightRecord = analysis.records.flight;
  if (flightRecord?.status === 'running') {
    return { freshness: 'running', ...stabilityExtras };
  }
  const completedFlight = analysis.completed.flight;
  if (!completedFlight || completedFlight.status !== 'completed') {
    return { freshness: 'none', ...stabilityExtras };
  }
  const store = useProjectStore.getState();
  const design = designOf(store.project, store.mission, store.shearPa, undefined, store.motors);
  const resolved = resolveRun(store.project, store.motors, design, store.shearPa);
  if (!resolved || completedFlight.inputKey !== resolved.inputKey) {
    return { freshness: 'stale', ...stabilityExtras };
  }
  const payload = completedFlight.payload as FlightPayload | null;
  if (!payload || payload.model === 'candidate') {
    return {
      freshness: 'current',
      inputKey: resolved.inputKey,
      ...(payload && 'engineIdentity' in payload ? { engineIdentity: payload.engineIdentity } : {}),
      ...stabilityExtras,
    };
  }
  return {
    freshness: 'current',
    inputKey: resolved.inputKey,
    run: payload.run,
    engineIdentity: payload.run.engineIdentity,
    ...stabilityExtras,
  };
}

/** Assess whether restoring a snapshot right now could overwrite unsaved work. */
export function assessRestoreSafety(ledger: ProjectRevisionLedger | null): RestoreSafetyAssessment {
  const analysis = useAnalysisStore.getState();
  const runningAnalysis = Object.values(analysis.records).some((r) => r?.status === 'running');
  const hasStagedDrafts = totalStagedCount() > 0;
  const projectState = useProjectStore.getState();
  const dirtyFile = projectState.file.kind === 'dirty-unsaved';

  let differsFromLatestSnapshot = false;
  try {
    const currentHash = projectContentHash(exportableProject());
    if (ledger && ledger.revisions.length > 0) {
      const matchesAnySaved = ledger.revisions.some((rev) => rev.contentHash === currentHash);
      differsFromLatestSnapshot = !matchesAnySaved;
    } else if (projectState.past.length > 0) {
      differsFromLatestSnapshot = true;
    }
  } catch {
    differsFromLatestSnapshot = dirtyFile;
  }

  const hasUnsavedChanges = dirtyFile || differsFromLatestSnapshot;
  const reasons: string[] = [];
  if (runningAnalysis) reasons.push('A simulation is currently running.');
  if (hasStagedDrafts) reasons.push('There are uncommitted staged edits.');
  if (hasUnsavedChanges) reasons.push('The current working design has unsaved changes not captured in a saved snapshot.');

  return {
    safe: !runningAnalysis && !hasStagedDrafts && !hasUnsavedChanges,
    runningAnalysis,
    hasStagedDrafts,
    hasUnsavedChanges,
    reasons,
  };
}

function applyEnvelopeUndoably(envelope: ProjectEnvelope, label: string): void {
  const store = useProjectStore.getState();
  // Ensure any custom/derived motors carried by the restored snapshot are in the store registry.
  const nextMotors: Record<string, MotorRecord> = { ...store.motors };
  let motorsChanged = false;
  for (const rec of envelope.motorRecords) {
    const key = normalizeMotorId(rec.id);
    if (rec.provenance.source === 'certified' && CERTIFIED_MOTORS[key] !== undefined) continue;
    nextMotors[key] = structuredClone(rec);
    motorsChanged = true;
  }
  if (motorsChanged) {
    useProjectStore.setState({ motors: nextMotors });
  }
  store.editProject({
    label,
    key: `restore-revision:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
    project: {
      ...structuredClone(envelope),
      linkedFlights: store.project.linkedFlights ?? envelope.linkedFlights,
      experimentNotes: store.project.experimentNotes,
      team: store.project.team,
      historySlotId: store.project.historySlotId,
    },
    mission: { ...envelope.mission },
    shearPa: envelope.finShearModulusPa,
  });
}

export interface RevisionStoreState extends HistoryVersion {
  resetting: boolean;
  projectKey: string;
  loadedEpoch: number;
  storageMode: RevisionStorageMode;
  storageWarning: string | null;
  corruptedRaw: string | null;
  lastError: string | null;

  syncForCurrentProject: () => void;
  saveCheckpoint: (params: {
    label: string;
    note?: string;
    project?: ProjectEnvelope;
    liveRun?: LiveRunContext;
    kind?: RevisionSnapshot['kind'];
    variantId?: string;
  }) => RevisionSnapshot | null;
  promoteUndoCheckpoint: (undoIndex: number, label?: string, note?: string) => RevisionSnapshot | null;
  createVariant: (params: {
    name: string;
    description?: string;
    source?: BranchSource;
    liveRun?: LiveRunContext;
  }) => { ok: true; variant: DesignVariant; snapshot: RevisionSnapshot } | { ok: false; error: string };
  renameVariant: (variantId: string, newName: string) => { ok: true } | { ok: false; error: string };
  deleteVariant: (variantId: string) => { ok: true } | { ok: false; error: string };
  deleteRevision: (revisionId: string) => boolean;
  restoreRevision: (
    revisionId: string,
    options?: { backupBeforeRestore?: boolean; force?: boolean },
  ) => RestoreResult;
  switchVariant: (
    variantId: string,
    options?: { backupBeforeRestore?: boolean; force?: boolean },
  ) => RestoreResult | { ok: true; switchedOnly: true };
  exportBundleJson: () => string;
  importBundleJson: (json: string) => { ok: true; importedCount: number } | { ok: false; error: string };
  clearCorruptedStorage: () => Promise<boolean>;
  clearError: () => void;
}

function loadProjectState(): Pick<
  RevisionStoreState,
  'projectKey' | 'loadedEpoch' | 'persistedBase' | 'ledger' | 'storageMode' | 'storageWarning' | 'corruptedRaw'
> {
  const projectState = useProjectStore.getState();
  const key = projectKeyOf(projectState.project);
  const read = readAllLedgers();
  const temporary = read.mode !== 'corrupted' ? memoryFallback.get(key) : undefined;
  const saved = Object.hasOwn(read.projects, key) ? read.projects[key] : undefined;
  const ledger = temporary?.ledger ?? saved ?? createInitialLedger(key);
  return {
    projectKey: key,
    loadedEpoch: projectState.projectEpoch,
    persistedBase: temporary ? temporary.persistedBase : saved ? JSON.stringify(saved) : null,
    ledger,
    storageMode: temporary ? 'memory' : read.mode,
    storageWarning: temporary ? 'Recent history is only in this tab. Export a JSON backup before closing.' : read.warning,
    corruptedRaw: read.corruptedRaw,
  };
}

export const useRevisionStore = create<RevisionStoreState>((set, get) => {
  const initial = loadProjectState();

  const commitLedger = (nextLedger: ProjectRevisionLedger): boolean => {
    if (get().resetting) {
      set({ lastError: 'Wait for history erasure to finish.' });
      return false;
    }
    if (nextLedger.revisions.length > MAX_REVISIONS_PER_PROJECT && nextLedger.revisions.length >= get().ledger.revisions.length) {
      set({ lastError: `History exceeds the ${MAX_REVISIONS_PER_PROJECT}-revision limit. Export a backup and delete unwanted revisions before retrying.` });
      return false;
    }
    const { ledger, storageMode, persistedBase } = get();
    // Compare the same normalized representation on both sides of a reload.
    let nextBase: string;
    try {
      nextBase = JSON.stringify(parseRevisionLedger(nextLedger));
    } catch {
      set({ lastError: 'Revision history failed validation. No changes were saved.' });
      return false;
    }
    const res = writeLedger(nextLedger, storageMode, persistedBase);
    if (res.conflict) {
      set({ lastError: conflictWarning });
      return false;
    }
    if (res.mode === 'corrupted') {
      set({
        storageMode: 'corrupted',
        storageWarning: res.warning,
        lastError: res.warning,
      });
      return false;
    }
    if (res.mode === 'memory' && customStorage === undefined) {
      void backUpHistory(nextLedger, ledger).then(() => {
        if (get().ledger === nextLedger) {
          set({ storageWarning: 'Local storage is full or blocked. A recovery copy was saved in IndexedDB. You can recover it from Revisions after reopening this project.' });
        }
      }).catch(() => {
        if (get().ledger === nextLedger) {
          set({ storageWarning: 'Recovery copy could not be updated. Changes are only in this tab. Export a JSON backup before closing.' });
        }
      });
    }
    set({
      ledger: nextLedger,
      persistedBase: res.persisted ? nextBase : persistedBase,
      storageMode: res.mode,
      storageWarning: res.warning,
      lastError: null,
    });
    return true;
  };

  return {
    ...initial,
    resetting: false,
    lastError: null,

    syncForCurrentProject: () => {
      const projectState = useProjectStore.getState();
      const key = projectKeyOf(projectState.project);
      if (get().projectKey === key && get().loadedEpoch === projectState.projectEpoch) return;
      const loaded = loadProjectState();
      // Guard against stale epoch transitions.
      if (loaded.loadedEpoch !== useProjectStore.getState().projectEpoch) return;
      set({ ...loaded, lastError: null });
    },

    saveCheckpoint: ({ label, note, project, liveRun, kind = 'checkpoint', variantId }) => {
      get().syncForCurrentProject();
      const { ledger, storageMode } = get();
      if (storageMode === 'corrupted') {
        set({ lastError: 'Cannot save while revision storage is corrupted. Export or reset corrupted storage first.' });
        return null;
      }
      const targetVariantId = variantId ?? ledger.activeVariantId;
      const targetVariant = ledger.variants.find((v) => v.id === targetVariantId);
      if (!targetVariant) {
        set({ lastError: 'Target variant no longer exists.' });
        return null;
      }
      let envelope: ProjectEnvelope;
      try {
        envelope = project ?? exportableProject();
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
        return null;
      }
      const effectiveLiveRun = project ? liveRun : (liveRun ?? captureCurrentLiveRun());
      let snapshot: RevisionSnapshot;
      try {
        snapshot = createRevisionSnapshot({
          project: envelope,
          variantId: targetVariant.id,
          parentId: targetVariant.headRevisionId,
          label,
          note,
          kind,
          liveRun: effectiveLiveRun,
        });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
        return null;
      }

      const now = snapshot.createdAt;
      const revisions = [...ledger.revisions, snapshot];
      const variants = ledger.variants.map((v) =>
        v.id === targetVariant.id ? { ...v, headRevisionId: snapshot.id, updatedAt: now } : v,
      );
      const ok = commitLedger({ ...ledger, variants, revisions });
      return ok ? snapshot : null;
    },

    promoteUndoCheckpoint: (undoIndex, label, note) => {
      const past = useProjectStore.getState().past;
      const entry = past[undoIndex];
      if (!entry) {
        set({ lastError: 'Selected edit checkpoint no longer exists.' });
        return null;
      }
      const envelope: ProjectEnvelope = {
        ...entry.project,
        mission: entry.mission ? { ...entry.mission } : entry.project.mission,
        ...(entry.shearPa !== undefined ? { finShearModulusPa: entry.shearPa } : {}),
      };
      // Never attach current live run to an earlier undo checkpoint.
      return get().saveCheckpoint({
        label: normalizeSnapshotLabel(label ?? `Checkpoint before "${entry.label}"`),
        note: note ?? `Promoted from session edit checkpoint (${entry.label})`,
        project: envelope,
        liveRun: { freshness: 'none' },
        kind: 'checkpoint',
      });
    },

    createVariant: ({ name, description = '', source = { kind: 'current' }, liveRun }) => {
      get().syncForCurrentProject();
      const { ledger, storageMode } = get();
      if (storageMode === 'corrupted') {
        const error = 'Cannot create a variant while revision storage is corrupted.';
        set({ lastError: error });
        return { ok: false, error };
      }
      let normalized: { name: string; normalizedName: string };
      try {
        normalized = normalizeVariantName(name);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        set({ lastError: error });
        return { ok: false, error };
      }
      if (ledger.variants.some((v) => v.normalizedName === normalized.normalizedName)) {
        const error = `A variant named "${normalized.name}" already exists. Choose a distinct name.`;
        set({ lastError: error });
        return { ok: false, error };
      }

      let sourceEnvelope: ProjectEnvelope | null = null;
      let sourceRevision: RevisionSnapshot | null = null;
      let sourceLiveRun: LiveRunContext | undefined;
      let branchedFromRevisionId: string | null = null;
      let parentVariantId: string | null = ledger.activeVariantId;
      let branchNote = description.trim();

      if (source.kind === 'current') {
        try {
          sourceEnvelope = exportableProject();
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          set({ lastError: error });
          return { ok: false, error };
        }
        sourceLiveRun = liveRun ?? captureCurrentLiveRun();
        const activeVariant = ledger.variants.find((v) => v.id === ledger.activeVariantId);
        branchedFromRevisionId = activeVariant?.headRevisionId ?? null;
      } else if (source.kind === 'revision') {
        const rev = ledger.revisions.find((r) => r.id === source.revisionId);
        if (!rev) {
          const error = 'Source revision could not be found.';
          set({ lastError: error });
          return { ok: false, error };
        }
        sourceRevision = rev;
        branchedFromRevisionId = rev.id;
        parentVariantId = rev.variantId;
        if (!branchNote) branchNote = `Branched from "${rev.label}"`;
      } else {
        const entry = useProjectStore.getState().past[source.undoIndex];
        if (!entry) {
          const error = 'Source edit checkpoint could not be found.';
          set({ lastError: error });
          return { ok: false, error };
        }
        sourceEnvelope = {
          ...entry.project,
          mission: entry.mission ? { ...entry.mission } : entry.project.mission,
          ...(entry.shearPa !== undefined ? { finShearModulusPa: entry.shearPa } : {}),
        };
        sourceLiveRun = { freshness: 'none' };
        if (!branchNote) branchNote = `Branched from edit checkpoint before "${entry.label}"`;
      }

      const now = new Date().toISOString();
      const variantId = makeRevisionId('var');
      let snapshot: RevisionSnapshot;
      try {
        snapshot = sourceRevision
          ? createBranchedRevisionSnapshot({
              source: sourceRevision,
              variantId,
              label: `${normalized.name} (branch start)`,
              note: branchNote,
              createdAt: now,
            })
          : createRevisionSnapshot({
              project: sourceEnvelope!,
              variantId,
              parentId: branchedFromRevisionId,
              label: `${normalized.name} (branch start)`,
              note: branchNote,
              kind: 'variant-branch',
              liveRun: sourceLiveRun,
              createdAt: now,
            });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        set({ lastError: error });
        return { ok: false, error };
      }

      const variant: DesignVariant = {
        id: variantId,
        projectKey: ledger.projectKey,
        name: normalized.name,
        normalizedName: normalized.normalizedName,
        description: branchNote,
        createdAt: now,
        updatedAt: now,
        parentVariantId,
        branchedFromRevisionId,
        headRevisionId: snapshot.id,
      };

      const nextLedger: ProjectRevisionLedger = {
        ...ledger,
        activeVariantId: variant.id,
        variants: [...ledger.variants, variant],
        revisions: [...ledger.revisions, snapshot],
      };
      const ok = commitLedger(nextLedger);
      if (!ok) {
        return { ok: false, error: get().lastError ?? 'Failed to save variant.' };
      }
      return { ok: true, variant, snapshot };
    },

    renameVariant: (variantId, newName) => {
      get().syncForCurrentProject();
      const { ledger } = get();
      const existing = ledger.variants.find((v) => v.id === variantId);
      if (!existing) return { ok: false, error: 'Variant not found.' };
      let normalized: { name: string; normalizedName: string };
      try {
        normalized = normalizeVariantName(newName);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        set({ lastError: error });
        return { ok: false, error };
      }
      if (ledger.variants.some((v) => v.id !== variantId && v.normalizedName === normalized.normalizedName)) {
        const error = `A variant named "${normalized.name}" already exists.`;
        set({ lastError: error });
        return { ok: false, error };
      }
      const now = new Date().toISOString();
      const variants = ledger.variants.map((v) =>
        v.id === variantId
          ? { ...v, name: normalized.name, normalizedName: normalized.normalizedName, updatedAt: now }
          : v,
      );
      const ok = commitLedger({ ...ledger, variants });
      return ok ? { ok: true } : { ok: false, error: get().lastError ?? 'Rename failed.' };
    },

    deleteVariant: (variantId) => {
      get().syncForCurrentProject();
      const { ledger } = get();
      if (ledger.variants.length <= 1) {
        const error = 'Cannot delete the only remaining variant.';
        set({ lastError: error });
        return { ok: false, error };
      }
      if (!ledger.variants.some((v) => v.id === variantId)) {
        return { ok: false, error: 'Variant not found.' };
      }
      const variants = ledger.variants.filter((v) => v.id !== variantId);
      const revisions = ledger.revisions.filter((r) => r.variantId !== variantId);
      const activeVariantId = ledger.activeVariantId === variantId ? variants[0].id : ledger.activeVariantId;
      const ok = commitLedger({ ...ledger, activeVariantId, variants, revisions });
      return ok ? { ok: true } : { ok: false, error: get().lastError ?? 'Delete failed.' };
    },

    deleteRevision: (revisionId) => {
      get().syncForCurrentProject();
      const { ledger } = get();
      const target = ledger.revisions.find((r) => r.id === revisionId);
      if (!target) return false;
      const revisions = ledger.revisions.filter((r) => r.id !== revisionId);
      const variants = ledger.variants.map((v) => {
        if (v.headRevisionId !== revisionId) return v;
        const latest = [...revisions].reverse().find((r) => r.variantId === v.id);
        return { ...v, headRevisionId: latest?.id ?? null };
      });
      return commitLedger({ ...ledger, variants, revisions });
    },

    restoreRevision: (revisionId, options = {}) => {
      get().syncForCurrentProject();
      const { ledger } = get();
      const target = ledger.revisions.find((r) => r.id === revisionId);
      if (!target) {
        const error = 'Selected revision snapshot was not found.';
        set({ lastError: error });
        return { ok: false, error };
      }
      const safety = assessRestoreSafety(ledger);
      if (safety.hasStagedDrafts) {
        set({ lastError: stagedRestoreWarning });
        return { ok: false, blocked: true, reason: stagedRestoreWarning };
      }
      if (safety.runningAnalysis) {
        const reason = 'Finish or cancel the running simulation before restoring a revision.';
        set({ lastError: reason });
        return { ok: false, blocked: true, reason };
      }
      if (!safety.safe && !options.backupBeforeRestore && !options.force) {
        return { ok: false, needsConfirmation: true, safety };
      }

      let backup: RevisionSnapshot | undefined;
      if (options.backupBeforeRestore) {
        const saved = get().saveCheckpoint({
          label: `Auto-backup before restoring "${target.label}"`,
          note: 'Automatic safety snapshot created before restoring a prior revision.',
          kind: 'auto-backup',
        });
        if (!saved) {
          return { ok: false, error: get().lastError ?? 'Could not create safety backup before restore.' };
        }
        backup = saved;
      }

      let envelope: ProjectEnvelope;
      try {
        envelope = parseSnapshotEnvelope(target);
      } catch (err) {
        const error = `Snapshot could not be restored: ${err instanceof Error ? err.message : String(err)}`;
        set({ lastError: error });
        return { ok: false, error };
      }

      const variantName = get().ledger.variants.find((v) => v.id === target.variantId)?.name;
      const restoreLabel = variantName
        ? `Restore "${target.label}" (${variantName})`
        : `Restore "${target.label}"`;

      // Refuse a stale variant change before touching the working design.
      const latestLedger = get().ledger;
      if (latestLedger.activeVariantId !== target.variantId) {
        if (!commitLedger({ ...latestLedger, activeVariantId: target.variantId })) {
          return { ok: false, error: get().lastError ?? 'Switch failed.' };
        }
      }
      applyEnvelopeUndoably(envelope, restoreLabel);
      set({ lastError: null });
      return { ok: true, restored: target, ...(backup ? { backup } : {}) };
    },

    switchVariant: (variantId, options = {}) => {
      get().syncForCurrentProject();
      const { ledger } = get();
      const variant = ledger.variants.find((v) => v.id === variantId);
      if (!variant) {
        return { ok: false, error: 'Variant not found.' };
      }
      if (variant.id === ledger.activeVariantId) {
        return { ok: true, switchedOnly: true };
      }
      if (totalStagedCount() > 0) {
        set({ lastError: stagedRestoreWarning });
        return { ok: false, blocked: true, reason: stagedRestoreWarning };
      }
      const head = variant.headRevisionId
        ? ledger.revisions.find((r) => r.id === variant.headRevisionId)
        : [...ledger.revisions].reverse().find((r) => r.variantId === variant.id);
      if (!head) {
        const ok = commitLedger({ ...ledger, activeVariantId: variant.id });
        return ok ? { ok: true, switchedOnly: true } : { ok: false, error: get().lastError ?? 'Switch failed.' };
      }
      // If current project already matches the target head content, just switch active variant.
      try {
        if (projectContentHash(exportableProject()) === head.contentHash) {
          const ok = commitLedger({ ...ledger, activeVariantId: variant.id });
          return ok ? { ok: true, switchedOnly: true } : { ok: false, error: get().lastError ?? 'Switch failed.' };
        }
      } catch {
        // Fall through to protected restore.
      }
      return get().restoreRevision(head.id, options);
    },

    exportBundleJson: () => {
      get().syncForCurrentProject();
      return exportRevisionBundle(get().ledger);
    },

    importBundleJson: (json) => {
      get().syncForCurrentProject();
      if (get().storageMode === 'corrupted') {
        const error = 'Reset or recover corrupted storage before importing a revision bundle.';
        set({ lastError: error });
        return { ok: false, error };
      }
      let bundle;
      try {
        bundle = parseRevisionBundle(json);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        set({ lastError: error });
        return { ok: false, error };
      }
      const { ledger } = get();
      // Merge imported variants & revisions into current project ledger without clobbering existing names/ids.
      const fail = (error: string) => {
        set({ lastError: error });
        return { ok: false as const, error };
      };
      const variantIdMap = new Map<string, string>();
      const addedVariants: DesignVariant[] = [];
      for (const v of bundle.ledger.variants) {
        const byId = ledger.variants.find(local => local.id === v.id);
        if (byId && byId.normalizedName !== v.normalizedName) {
          return fail('Conflicting variant ID. Rename the variant to match before importing.');
        }
        const match = ledger.variants.find(local => local.normalizedName === v.normalizedName);
        variantIdMap.set(v.id, match?.id ?? v.id);
        if (!match) addedVariants.push({ ...v, projectKey: ledger.projectKey });
      }

      // Compare normalized snapshots including their labels, evidence and provenance.
      const local = new Map(parseRevisionLedger(ledger).revisions.map(r => [r.id, r]));
      const addedRevisions: RevisionSnapshot[] = [];
      for (const r of bundle.ledger.revisions) {
        const mapped = { ...r, projectKey: ledger.projectKey, variantId: variantIdMap.get(r.variantId)! };
        const existing = local.get(r.id);
        if (!existing) addedRevisions.push(mapped);
        else if (JSON.stringify(existing) !== JSON.stringify(mapped)) {
          return fail('Conflicting revision ID. The imported snapshot differs from the local copy. No revisions were imported.');
        }
      }
      if (!addedRevisions.length && !addedVariants.length) return { ok: true, importedCount: 0 };

      const nextRevisions = [...ledger.revisions, ...addedRevisions];
      const nextVariants = [...ledger.variants, ...addedVariants].map((v) => {
        if (v.headRevisionId) return v;
        const latest = [...nextRevisions].reverse().find((r) => r.variantId === v.id);
        return latest ? { ...v, headRevisionId: latest.id } : v;
      });
      const ok = commitLedger({ ...ledger, variants: nextVariants, revisions: nextRevisions });
      if (!ok) return { ok: false, error: get().lastError ?? 'Import failed.' };
      return { ok: true, importedCount: addedRevisions.length };
    },

    clearCorruptedStorage: async () => {
      const storage = getStorage();
      const original = get().corruptedRaw;
      if (original === null || get().resetting) return false;
      set({ resetting: true, lastError: null });
      let backupsCleared = false;
      try {
        if (!storage || storage.getItem(REVISION_STORAGE_KEY) !== original) {
          set({ lastError: 'History is unavailable or has changed. Reload before resetting.' });
          return false;
        }
        await clearHistoryBackups();
        backupsCleared = true;
        if (storage.getItem(REVISION_STORAGE_KEY) !== original) {
          set({ lastError: 'Recovery copies erased, but history changed. Reload before resetting.' });
          return false;
        }
        if (storage.removeItem) storage.removeItem(REVISION_STORAGE_KEY);
        else storage.setItem(REVISION_STORAGE_KEY, '');
        if (storage.getItem(REVISION_STORAGE_KEY)) throw new Error('History still present');
        memoryFallback.clear();
        set({ ...loadProjectState(), lastError: null });
        return true;
      } catch {
        set({ lastError: backupsCleared
          ? 'Recovery copies erased, but browser history could not be cleared. Retry the reset.'
          : 'Reset failed. Check browser storage permissions and retry. Recovery copies may remain.' });
        return false;
      } finally {
        set({ resetting: false });
      }
    },

    clearError: () => set({ lastError: null }),
  };
});

/** Test helper: reset in-memory fallback and reload store for the current project. */
export function resetRevisionStoreForTests(): void {
  memoryFallback.clear();
  const loaded = loadProjectState();
  useRevisionStore.setState({ ...loaded, lastError: null });
}

/**
 * Stage an archive in a fresh namespace before replacing the document.
 * Unlike checkpoint edits, this must never merge, evict or fall back to RAM.
 */
export function persistNewArchiveHistory(ledger: ProjectRevisionLedger): void {
  const storage = getStorage();
  if (!storage) throw new Error('Browser history storage is unavailable.');
  const before = storage.getItem(REVISION_STORAGE_KEY);
  const read = readAllLedgers();
  if (read.mode !== 'localstorage') throw new Error(read.warning ?? 'Cannot read revision history.');
  if (Object.hasOwn(read.projects, ledger.projectKey) || memoryFallback.has(ledger.projectKey)) {
    throw new Error('This history slot is already in use.');
  }
  const next = encodeHistory({ version: 1, projects: { ...read.projects, [ledger.projectKey]: ledger } });
  if (storage.getItem(REVISION_STORAGE_KEY) !== before) throw new Error('History changed in another tab. Try again.');
  try {
    storage.setItem(REVISION_STORAGE_KEY, next);
  } catch (error) {
    if (error instanceof Error && error.name === 'QuotaExceededError') {
      throw new Error('There is too little browser storage for this history. Your current project is unchanged. Keep the archive and try a browser profile with more space.');
    }
    throw error;
  }
  if (storage.getItem(REVISION_STORAGE_KEY) !== next) throw new Error('Could not verify saved history.');
}
