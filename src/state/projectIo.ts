/**
 * Project lifecycle: file import, the durable browser slot, and native project
 * files, with the inline report the chrome shows for each.
 *
 * Fail-closed posture, matching the format layer: a refused or failed
 * operation leaves the committed project — and any bytes already stored —
 * exactly as they were, and says why inline. No modal dialog is ever opened,
 * and no value the engine did not produce is fabricated.
 */

import { create } from 'zustand';
import { browserRevision, confirmBrowserSave, rememberBrowserRevision } from './workingSession';
import { normalizeMotorId } from '../propulsion/motorDatabase';
import { createProjectStore, type ProjectStore, writeProject, type MotorRecord, type ProjectEnvelope } from '../formats/projectJson';
import { defaultProjectBackend, InvalidProjectError, StaleRevisionError } from '../formats/projectStorage';
import {
  describeImport,
  importMotorFiles,
  importVehicleFile,
  openProjectFromFile,
  projectArchiveBudget,
  projectFileName,
  saveProjectTo,
} from '../io/files';
import { adoptProject, exportableProject, resolveMotorRecord, useProjectStore } from './project';
import { terminalAnalysisSnapshot, useAnalysisStore } from './analysis';
import { assessMounts, reasonMotorExcluded } from '../application/caseResolver';
import { show } from '../console/kit/units';
import {
  LibraryNameConflictError,
  LibraryStorageCorruptError,
  listSavedProjects,
  loadProjectSlot,
  readUnreadableLibraryData,
  saveProjectSlot,
  type LibrarySaveExpectation,
  type SavedProjectResult,
  type SavedProjectSummary,
} from './projectLibrary';
import { useSessionStore } from './session';
import { shortcutLabel } from '../lib/platform';

/**
 * Inline import disclosure. A success says what came in, names what did not
 * and where the motor came from; a failure says why nothing changed.
 */
export interface ProjectReport {
  kind: 'ok' | 'error';
  title: string;
  /** The answer in one line. */
  message: string;
  /** What did not carry over, one plain sentence per kind, naming each item. */
  details?: string[];
  /** Where the motor came from when the file did not choose it. */
  motorNote?: string;
  /** Undo entry label that reverts this import, while it is still the latest edit. */
  undoLabel?: string;
}

/**
 * Inline outcome of a save or open, shown in the project menu. `cancelled`
 * (the user dismissed a picker, or a newer action superseded this one) and
 * `info` (nothing to do, e.g. an empty browser slot) are neither a success nor
 * an error, and are styled neutrally.
 */
export interface ProjectStatus {
  kind: 'ok' | 'info' | 'cancelled' | 'error';
  message: string;
  /**
   * A next step the menu offers next to the message: write a file copy when
   * the browser could only keep the project temporarily, or download the exact
   * unreadable library bytes so they can be recovered.
   */
  recovery?: 'save-file' | 'download-library-data';
}

/** Menu wording, shared with the recovery guidance so the two never drift apart. */
export const SAVE_IN_BROWSER = 'Save in this browser';
export const SAVE_COPY_AS_FILE = 'Save a copy as a file…';
export const OPEN_FROM_BROWSER = 'Open the copy in this browser';

interface ProjectIoState {
  report: ProjectReport | null;
  status: ProjectStatus | null;
  /** The named browser-library slot this open document was saved to or opened from; never inferred from title. */
  activeLibrarySlot: SavedProjectSummary | null;
  dismissReport: () => void;
  setStatus: (status: ProjectStatus | null) => void;
  clearActiveLibrarySlot: (id?: string) => void;
}

export const useProjectIo = create<ProjectIoState>((set) => ({
  report: null,
  status: null,
  activeLibrarySlot: null,
  dismissReport: () => set({ report: null }),
  setStatus: (status) => set({ status }),
  clearActiveLibrarySlot: (id) => set((s) => (id === undefined || s.activeLibrarySlot?.id === id ? { activeLibrarySlot: null } : s)),
}));

// Replacing the project document (preset, blank, file import, archive, or quick slot)
// detaches any previously active library slot so Save never overwrites an unrelated copy.
useProjectStore.subscribe((state, previous) => {
  if (state.projectEpoch !== previous.projectEpoch) {
    useProjectIo.setState({ activeLibrarySlot: null });
  }
});

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The reason, then what is still safe and what the user can do next. */
function failure(prefix: 'Save failed' | 'Open failed', err: unknown, next: string): ProjectStatus {
  const reason = reasonOf(err).trim().replace(/\.$/, '');
  return { kind: 'error', message: `${prefix}${reason ? `: ${reason}` : ''}. ${next}` };
}

function slotSaveRecovery(err: unknown): string {
  if (err instanceof StaleRevisionError && err.expectedRevision === 0) return 'This browser already has a copy. Save to the library under a new name to keep both, or open the existing copy first.';
  if (err instanceof StaleRevisionError) return `Another tab or window saved a newer revision. Your design is still open: use ${SAVE_COPY_AS_FILE} to keep it, or ${OPEN_FROM_BROWSER} to load the newer one.`;
  if (err instanceof InvalidProjectError) return `The copy stored in this browser is unreadable and was left untouched. Your design is still open: use ${SAVE_COPY_AS_FILE} to keep a copy.`;
  return `Nothing in this browser was changed and your design is still open. Use ${SAVE_COPY_AS_FILE} to keep a copy.`;
}

// Keep the storage connection across remounts. The expected revision belongs
// to the current document and advances only after an accepted read or write.
let slot: ProjectStore | null = null;
function browserSlot(): ProjectStore {
  return slot ??= createProjectStore(defaultProjectBackend());
}

/** Drop the cached slot handle (tests, or after the storage itself changed). */
export function resetProjectSlot(): void {
  slot = null;
  rememberBrowserRevision();
}

// Sequence document requests separately from feedback: a Save must not cancel
// a pending Open, but its completion must not overwrite newer operation feedback.
let documentIntent = 0;
let feedbackIntent = 0;

function documentContent(includeResults: boolean): string {
  if (includeResults) return JSON.stringify(exportableProject());
  const { project, motors, mission, shearPa } = useProjectStore.getState();
  // An explicit load replaces session results. Background analysis completion
  // is not a user edit and must not cancel that load.
  return JSON.stringify({ project, motors, mission, shearPa });
}

function captureDocument(includeResults = false) {
  return { epoch: useProjectStore.getState().projectEpoch, content: documentContent(includeResults), includeResults };
}

function sameDocument(snapshot: ReturnType<typeof captureDocument>): boolean {
  return snapshot.epoch === useProjectStore.getState().projectEpoch && snapshot.content === documentContent(snapshot.includeResults);
}

function beginOpen(includeResults = false) {
  return { document: ++documentIntent, feedback: ++feedbackIntent, snapshot: captureDocument(includeResults) };
}

function canApply(request: ReturnType<typeof beginOpen>): boolean {
  return request.document === documentIntent && sameDocument(request.snapshot);
}

function canReport(request: ReturnType<typeof beginOpen>): boolean {
  return request.feedback === feedbackIntent && canApply(request);
}

function loadCancellation(request: ReturnType<typeof beginOpen>): ProjectStatus {
  return {
    kind: 'cancelled',
    message: request.document === documentIntent && request.snapshot.epoch === useProjectStore.getState().projectEpoch
      ? 'Load cancelled — the current document changed while loading. Try opening it again.'
      : 'Open superseded — nothing was loaded.',
  };
}

function applyOrReportChange(request: ReturnType<typeof beginOpen>): boolean {
  if (canApply(request)) return true;
  // A different document or newer request must never receive stale feedback.
  if (request.document === documentIntent && request.feedback === feedbackIntent && request.snapshot.epoch === useProjectStore.getState().projectEpoch) {
    useProjectIo.setState({ status: loadCancellation(request) });
  }
  return false;
}

/**
 * Import a dropped or picked file into the project. The vehicle or project is
 * replaced only after parsing succeeds and the request still targets the current
 * document. Obsolete requests cannot replace newer content or feedback.
 */
export async function importProjectFile(file: File): Promise<ProjectReport | null> {
  const request = beginOpen();
  const before = useProjectIo.getState().report;
  await importRequestedFile(file, request);
  // A superseded picker must not close the chooser or show another file's error.
  const report = useProjectIo.getState().report;
  return request.feedback === feedbackIntent && report !== before ? report : null;
}

/**
 * Import refusals happen before any document mutation: parse and gate fail
 * first, and adoptProject only throws in resolveFlightModel before its single
 * replaceProject state update (state/project.ts), so the guidance holds.
 */
function couldNotLoad(file: File, reason: string, next = 'Your current design was not changed.'): ProjectReport {
  const why = reason.trim().replace(/\.$/, '');
  return { kind: 'error', title: `Could not load ${file.name}`, message: why ? `${why}. ${next}` : next };
}

/** The open design's motor, by designation, or its id when no record resolves. */
function currentMotorName(): string {
  const { project, motors } = useProjectStore.getState();
  return resolveMotorRecord(project.workspace.motorId, motors)?.motor.designation ?? project.workspace.motorId;
}

/** Total impulse in the user's units, for the motor-import note. */
function impulseText(ns: number): string {
  return useSessionStore.getState().units === 'imperial' ? `${(ns * 0.224808943).toFixed(2)} lbf·s` : `${ns.toFixed(1)} N·s`;
}

/**
 * Revert the import the banner reports, while it is still the latest edit.
 * Anything later (an edit, another import) makes the import no longer the
 * top of the undo stack, and the banner withdraws the button rather than
 * undoing something else.
 */
export function undoImport(): void {
  const report = useProjectIo.getState().report;
  const store = useProjectStore.getState();
  if (report?.undoLabel === undefined || store.past[store.past.length - 1]?.label !== report.undoLabel) return;
  store.undo();
  useProjectIo.setState({
    report: { kind: 'ok', title: 'Import undone', message: `Your previous design is back. Redo (${shortcutLabel('redo')}) brings the import back.` },
  });
}

async function importRequestedFile(file: File, request: ReturnType<typeof beginOpen>): Promise<void> {
  if (!applyOrReportChange(request)) return;
  const gate = describeImport({ name: file.name, size: file.size });
  if (!gate.ok) {
    useProjectIo.setState({ report: couldNotLoad(file, gate.message) });
    return;
  }
  if (gate.kind === 'eng' || gate.kind === 'rse') {
    try {
      const motors = await importMotorFiles(file);
      if (!applyOrReportChange(request)) return;
      const importedAt = new Date().toISOString();
      const records: MotorRecord[] = motors.map((motor) => ({
        id: normalizeMotorId(motor.id),
        motor,
        provenance: { source: 'import', sourceFile: file.name, importedAt },
      }));
      const label = motors.length === 1
        ? `Import motor ${motors[0].designation}`
        : `Import ${motors.length} motors from ${file.name}`;
      useProjectStore.getState().addMotorRecords(records, label, false);
      if (request.feedback === feedbackIntent) {
        const message = motors.length === 1
          ? `Motor ${motors[0].designation} (${impulseText(motors[0].totalImpulse)}) is registered in the catalog. ` +
            `Your design still flies ${currentMotorName()}; choose the new motor in the Motor stage to fly it.`
          : `${motors.length} motors (${motors.map((m) => `${m.designation} · ${impulseText(m.totalImpulse)}`).join(', ')}) are registered in the catalog. ` +
            `Your design still flies ${currentMotorName()}; choose a motor in the Motor stage to fly it.`;
        useProjectIo.setState({
          report: {
            kind: 'ok',
            title: `Imported ${file.name}`,
            message,
          },
        });
      }
    } catch (err) {
      if (applyOrReportChange(request) && canReport(request)) useProjectIo.setState({ report: couldNotLoad(file, reasonOf(err), 'No motor was added and your current design was not changed.') });
    }
    return;
  }
  try {
    const imported = await importVehicleFile(file);
    if (!applyOrReportChange(request)) return;
    let report: ProjectReport;
    if (imported.envelope) {
      // A whole project: the envelope carries the vehicle, workspace, ledger
      // and motor records, so the document replaces the current one. That
      // replacement clears undo history (replaceProject), and the report says so.
      // File objects do not identify their original path. Never let a copied
      // file attach to a library slot or another import's private history.
      const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const adopted = adoptProject({ ...imported.envelope, historySlotId: `import-${id}` });
      if (request.feedback === feedbackIntent) useProjectIo.setState({
        status: { kind: 'ok', message: `Opened project "${adopted.name}" (revision ${adopted.revision})` },
      });
      report = {
        kind: 'ok',
        title: `Opened ${file.name}`,
        message: `Project “${adopted.name}” (revision ${adopted.revision}) replaced the open project. Undo can’t bring the previous one back. This copy starts a separate revision history.`,
        ...(imported.warnings.length > 0 ? { details: imported.warnings } : {}),
        ...(imported.motorFromFile ? {} : { motorNote: `Motor: ${currentMotorName()}, Astraea’s default; the file didn’t specify one. Check it in the Motor stage.` }),
      };
    } else {
      // Geometry-only formats: the vehicle is replaced as one undoable edit,
      // clearing prior run history and target altitude so the first flight of
      // the imported rocket is never compared against a different vehicle.
      // Undo restores both the previous design and its run history.
      const store = useProjectStore.getState();
      const priorAnalysis = terminalAnalysisSnapshot();
      const label = `Import ${file.name}`;
      const matched = imported.matchedMotor;
      const deployAltM = imported.importedMainDeployAltitudeM;
      const nextWorkspace =
        matched || deployAltM !== undefined
          ? {
              ...store.project.workspace,
              ...(matched ? { motorId: matched.id } : {}),
              ...(deployAltM !== undefined
                ? { launch: { ...store.project.workspace.launch, mainDeployAltitudeM: deployAltM } }
                : {}),
            }
          : undefined;
      const nextVehicle = imported.vehicle.launchSite === undefined && store.project.vehicle.launchSite !== undefined
        ? { ...imported.vehicle, launchSite: store.project.vehicle.launchSite }
        : imported.vehicle;
      const nextMission = { ...store.mission, targetApogeeM: undefined };
      store.editProject({
        label,
        key: `import:${file.name}`,
        project: {
          ...store.project,
          // A design file says nothing about where you launch, so the site stays.
          vehicle: nextVehicle,
          // Drop prior rocket's saved runs so the imported rocket starts clean.
          cases: [],
          ...(nextWorkspace ? { workspace: nextWorkspace } : {}),
        },
        mission: nextMission,
      });
      // Clear active runs first, then attach the prior analysis snapshot to the
      // undo entry and bump projectEpoch so Console resets runSequence and
      // aborts any in-flight jobs from the previous rocket (matching loadPreset/loadBlank).
      useAnalysisStore.getState().reset();
      useProjectStore.setState((s) => ({
        past: s.past.map((entry, idx) => (idx === s.past.length - 1 ? { ...entry, analysisContext: priorAnalysis } : entry)),
        projectEpoch: s.projectEpoch + 1,
      }));
      // A different rocket now: Save must ask for a name, not overwrite the copy of the last one.
      useProjectIo.setState({ activeLibrarySlot: null });
      const fileMotors = [...new Set(imported.fileMotors)];
      const activeUnits = useSessionStore.getState().units;
      const deployShown = deployAltM !== undefined ? show(deployAltM, 'dist', activeUnits, 0) : null;
      const carriedMotor = !matched
        ? resolveMotorRecord(useProjectStore.getState().project.workspace.motorId, useProjectStore.getState().motors)?.motor
        : undefined;
      const carriedFitIssue = carriedMotor ? reasonMotorExcluded(assessMounts(nextVehicle), carriedMotor) : null;
      const fitSuffix = carriedFitIssue ? ` Note: ${carriedFitIssue} — choose a fitting motor in the Motor stage.` : '';
      report = {
        kind: 'ok',
        title: `Imported ${file.name}`,
        message:
          deployShown !== null
            ? `“${imported.vehicle.name}” replaced the airframe and set main deployment to ${deployShown.text} ${deployShown.unit} AGL from the file. Prior run history and target altitude were cleared; your launch site and motor catalog were kept.`
            : `“${imported.vehicle.name}” replaced the airframe. Prior run history and target altitude were cleared; your launch site and motor catalog were kept.`,
        details: imported.warnings,
        motorNote: matched
          ? `Motor: ${matched.designation}, matched in the catalog to ${matched.fileDesignation} named in the file. Check the delay and the curve in the Motor stage.`
          : fileMotors.length === 0
            ? `Motor: still ${currentMotorName()} from your previous design; the file didn’t specify one.${fitSuffix}`
            : `Motor: still ${currentMotorName()} from your previous design; the file names ${fileMotors.join(', ')}, which is not in the built-in catalog. Search ThrustCurve.org for it in the Motor stage.${fitSuffix}`,
        undoLabel: label,
      };
    }
    if (request.feedback === feedbackIntent) useProjectIo.setState({ report });
  } catch (err) {
    if (applyOrReportChange(request) && canReport(request)) useProjectIo.setState({ report: couldNotLoad(file, reasonOf(err)) });
  }
}

/** Commit the committed project to the durable browser slot. */
export async function saveProjectToSlot(): Promise<ProjectStatus> {
  const feedback = ++feedbackIntent;
  useProjectIo.setState({ status: null });
  const snapshot = captureDocument(true);
  const publish = (status: ProjectStatus): ProjectStatus => {
    if (feedback === feedbackIntent && snapshot.epoch === useProjectStore.getState().projectEpoch) useProjectIo.setState({ status });
    return status;
  };
  let committed: ProjectEnvelope;
  // Only the storage call can leave "nothing changed" true; guidance is scoped to it.
  try {
    committed = await browserSlot().save(exportableProject(), browserRevision() ?? 0);
    if (snapshot.epoch === useProjectStore.getState().projectEpoch) rememberBrowserRevision(committed.revision);
  } catch (err) {
    return publish(failure('Save failed', err, slotSaveRecovery(err)));
  }
  const recovered = feedback === feedbackIntent && sameDocument(snapshot) && await confirmBrowserSave();
  // Recovery may have waited behind an autosave. Recheck before marking the editor clean.
  if (feedback === feedbackIntent && sameDocument(snapshot)) {
    useProjectStore.getState().setFile({ kind: 'saved', revision: committed.revision });
    return publish({ kind: 'ok', message: `Saved in this browser (revision ${committed.revision})${recovered ? '' : `. Automatic recovery was not confirmed. After reload, choose “${OPEN_FROM_BROWSER}”.`}` });
  }
  return publish({ kind: 'ok', message: sameDocument(snapshot)
    ? `Saved a snapshot in this browser (revision ${committed.revision})`
    : `Saved an earlier snapshot in this browser (revision ${committed.revision}); current changes are not saved yet.` });
}

/** Replace the project with the durable slot's contents, or say why not. */
export async function openProjectFromSlot(): Promise<ProjectStatus> {
  const request = beginOpen();
  let status: ProjectStatus;
  let stored: ProjectEnvelope | null;
  try {
    stored = await browserSlot().load();
  } catch (err) {
    // Nothing was adopted: the read itself failed.
    status = failure('Open failed', err, 'Your current design was not replaced.');
    if (!applyOrReportChange(request)) return loadCancellation(request);
    if (canReport(request)) useProjectIo.setState({ status });
    return status;
  }
  if (!applyOrReportChange(request)) return loadCancellation(request);
  if (stored === null) {
    status = { kind: 'info', message: 'No project saved in this browser yet; nothing was opened.' };
  } else {
    try {
      adoptProject(stored);
      rememberBrowserRevision(stored.revision);
      useProjectStore.getState().setFile({ kind: 'saved', revision: stored.revision });
      status = { kind: 'ok', message: `Opened the copy saved in this browser (revision ${stored.revision})` };
    } catch (err) {
      // adoptProject refuses before replacing state (see couldNotLoad).
      status = failure('Open failed', err, 'Your current design was not replaced.');
    }
  }
  if (request.feedback === feedbackIntent) useProjectIo.setState({ status });
  return status;
}

/** Save a standalone copy. The file status tracks saves in browser storage. */
export async function saveProjectToFile(): Promise<ProjectStatus> {
  const feedback = ++feedbackIntent;
  const epoch = useProjectStore.getState().projectEpoch;
  let status: ProjectStatus;
  try {
    const project = exportableProject();
    const name = projectFileName(project.vehicle.name);
    const text = writeProject(project);
    const budget = projectArchiveBudget(text, name);
    if (!budget.ok) {
      status = failure('Save failed', budget.message,
        `Your current design remains open. ${SAVE_IN_BROWSER} keeps one copy in this browser’s storage; it is quota-bound, not a backup.`);
    } else {
      const saved = await saveProjectTo(name, text, 'application/json');
      // Name what was written (the user may have renamed it in the dialog),
      // not what was suggested. A download is only handed to the browser, so
      // it never reads as a confirmed write; a dismissed dialog is neither a
      // save nor an error.
      status =
        saved.via === 'cancelled'
          ? { kind: 'cancelled', message: 'Save cancelled — no file was written. Your design is still open.' }
          : saved.via === 'browser'
            ? { kind: 'ok', message: `Downloaded ${saved.name}: check your browser’s downloads folder.` }
            : { kind: 'ok', message: `Saved a copy as ${saved.name}. Browser storage is unchanged.` };
    }
  } catch (err) {
    status = failure('Save failed', err, `Your design is still open; try again, or use ${SAVE_IN_BROWSER} (one copy in this browser’s storage, quota-bound, not a backup).`);
  }
  if (feedback === feedbackIntent && epoch === useProjectStore.getState().projectEpoch) useProjectIo.setState({ status });
  return status;
}

/** Pick a project-grade file and import it through the same path as a drop. */
export async function openProjectFromFilePicker(): Promise<void> {
  const request = beginOpen();
  const file = await openProjectFromFile();
  if (!applyOrReportChange(request)) return;
  if (file === null) {
    if (canReport(request)) useProjectIo.setState({ status: { kind: 'cancelled', message: 'Open cancelled — nothing was loaded.' } });
    return;
  }
  await importRequestedFile(file, request);
}

/** Result of a library save: the status shown, plus the slot or the conflicting slot. */
export interface LibrarySaveOutcome {
  current?: boolean;
  status: ProjectStatus;
  saved?: SavedProjectResult;
  /** Set when another tab or window saved a slot with this name since the menu looked. */
  conflict?: SavedProjectSummary;
}

/**
 * Save the open project as a named browser-library slot.
 *
 * Mirrors the durable-slot save: the document is captured before the write
 * and only marked saved if it is still the same document (and the newest
 * request) when the write completes, so a late save never marks a different
 * revision saved. A save that landed only in memory (storage blocked) keeps
 * the unsaved status and offers a file copy instead.
 */
export async function saveProjectToLibrary(name: string, options?: { expect?: LibrarySaveExpectation }): Promise<LibrarySaveOutcome> {
  const feedback = ++feedbackIntent;
  useProjectIo.setState({ status: null });
  const snapshot = captureDocument(true);
  const publish = (status: ProjectStatus): ProjectStatus => {
    if (feedback === feedbackIntent && snapshot.epoch === useProjectStore.getState().projectEpoch) useProjectIo.setState({ status });
    return status;
  };
  const project = exportableProject();
  let saved: SavedProjectResult;
  try {
    saved = await saveProjectSlot(name, project, options);
  } catch (err) {
    if (err instanceof LibraryNameConflictError) {
      const status = publish({
        kind: 'error',
        message: options?.expect === null
          ? `“${err.existing.name}” already exists. Nothing was overwritten. Open the Project menu to choose another name or replace the saved copy.`
          : `Not saved: ${err.message} Nothing was overwritten. Choose another name, or replace it.`,
      });
      return { status, conflict: err.existing };
    }
    if (err instanceof LibraryStorageCorruptError) {
      return { status: publish({
        kind: 'error',
        message: `Save to library failed: the browser library storage is unreadable, so it was left untouched. Download its data to recover it, and use ${SAVE_COPY_AS_FILE} to keep your design.`,
        recovery: 'download-library-data',
      }) };
    }
    return { status: publish({ kind: 'error', message: `Save to library failed: ${reasonOf(err)}`, recovery: 'save-file' }) };
  }
  if (saved.temporary) {
    // Nothing durable was written: never mark the project saved.
    return { saved, status: publish({
      kind: 'info',
      message: `“${saved.name}” is kept only in this tab’s memory because this browser is blocking site storage; it is lost when the tab closes. Use ${SAVE_COPY_AS_FILE} to keep it.`,
      recovery: 'save-file',
    }) };
  }
  const verb = saved.replaced ? 'Replaced' : 'Saved';
  const { temporary: _t, persistence: _p, replaced: _r, ...summary } = saved;
  if (snapshot.epoch === useProjectStore.getState().projectEpoch) {
    useProjectIo.setState({ activeLibrarySlot: summary });
  }
  const recovered = feedback === feedbackIntent && sameDocument(snapshot) && await confirmBrowserSave();
  // Recovery may have waited behind an autosave. Recheck before marking the editor clean.
  if (feedback === feedbackIntent && sameDocument(snapshot)) {
    useProjectStore.getState().setFile({ kind: 'saved', revision: project.revision });
    return { saved, current: true, status: publish({ kind: 'ok', message: `${verb} “${saved.name}” ${saved.replaced ? 'in' : 'to'} browser library${recovered ? '' : '. Automatic recovery was not confirmed. After reload, open this copy from the library.'}` }) };
  }
  return { saved, status: publish({
    kind: 'ok',
    message: sameDocument(snapshot)
      ? `${verb} a snapshot as “${saved.name}” in browser library`
      : `${verb} an earlier snapshot as “${saved.name}” in browser library; current changes are not saved yet.`,
  }) };
}

/**
 * Replace the open project with a browser-library slot. Uses the same request
 * and document checks as the other opens: if the user edits or opens another
 * project while storage is slow, the late result is dropped, not adopted.
 */
export async function openProjectFromLibrary(entry: Pick<SavedProjectSummary, 'id' | 'name'>): Promise<ProjectStatus> {
  const request = beginOpen();
  let status: ProjectStatus;
  let stored: ProjectEnvelope | null;
  try {
    stored = await loadProjectSlot(entry.id);
  } catch (err) {
    status = failure('Open failed', err, 'Your current design was not replaced.');
    if (!applyOrReportChange(request)) return loadCancellation(request);
    if (canReport(request)) useProjectIo.setState({ status });
    return status;
  }
  if (!applyOrReportChange(request)) return loadCancellation(request);
  if (stored === null) {
    status = { kind: 'info', message: `“${entry.name}” is no longer in the browser library.` };
  } else {
    try {
      adoptProject({ ...stored, historySlotId: entry.id });
      const adoptedEpoch = useProjectStore.getState().projectEpoch;
      const listed = await listSavedProjects().catch(() => []);
      const matched = listed.find((item) => item.id === entry.id) ?? null;
      if (useProjectStore.getState().projectEpoch === adoptedEpoch) {
        useProjectIo.setState({ activeLibrarySlot: matched });
      }
      status = { kind: 'ok', message: `Opened “${entry.name}” from browser library` };
    } catch (err) {
      status = failure('Open failed', err, 'Your current design was not replaced.');
    }
  }
  if (request.feedback === feedbackIntent) useProjectIo.setState({ status });
  return status;
}

/** Download the exact unreadable library bytes (never modified) for recovery. */
export async function downloadUnreadableLibraryData(): Promise<ProjectStatus> {
  let status: ProjectStatus;
  try {
    const raw = await readUnreadableLibraryData();
    if (raw === null) {
      status = { kind: 'info', message: 'The browser library is readable again; there is nothing to recover.' };
    } else {
      const saved = await saveProjectTo('astraea-library-unreadable.json', raw, 'application/json');
      status = saved.via === 'cancelled'
        ? { kind: 'cancelled', message: 'Download cancelled. The unreadable library data is still stored, untouched.', recovery: 'download-library-data' }
        : { kind: 'info', message: `Saved the unreadable library data as ${saved.name}. It is still stored, untouched.` };
    }
  } catch (err) {
    status = { kind: 'error', message: `Could not export the library data: ${reasonOf(err)}`, recovery: 'download-library-data' };
  }
  useProjectIo.setState({ status });
  return status;
}

/** Archive review spans file selection, verification and explicit confirmation.
 * A newer Open supersedes it. Include completed runs and undo history too. */
export function beginArchiveReview() {
  const request = beginOpen(true);
  const { past, future } = useProjectStore.getState();
  return () => {
    const current = useProjectStore.getState();
    if (!canApply(request) || past !== current.past || future !== current.future) {
      throw new Error('The project changed or another open started. Review the archive again.');
    }
  };
}
