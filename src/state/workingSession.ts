/** Independent recovery slot. Never loads/saves the explicit project handle. */
import { createIndexedDbBackend } from '../formats/projectStorage';
import { readProject, writeProject, type ProjectBackend } from '../formats/projectJson';
import { adoptProject, exportableProject, totalStagedCount, useProjectStore } from './project';
import { useAnalysisStore } from './analysis';
import { currentLoadedLog, rememberLoadedLog, useLoadedLogStore } from '../console/evidence/loadedLog';
import { useOverlayFlights } from './overlayFlights';
import { useSessionStore } from './session';
import { assert, bytes, encode, validateExtras, WORKING_SESSION_MAX_BYTES, type RecordV1, type WorkingData } from './workingSessionCodec';
import { encodeAutosave } from './encodeAutosave';
export { WORKING_SESSION_MAX_BYTES, type WorkingData } from './workingSessionCodec';
import { create } from 'zustand';

export const WORKING_SESSION_KEY = 'astraea.working-session.v1';
/** Separate slot holding previous-session copies that were not restored. */
export const WORKING_SESSION_PRESERVED_KEY = 'astraea.working-session.preserved.v1';
/** The newest unresolved preserved copy, as the recovery note offers it. */
export interface PreservedWorkingSessionSummary {
  /** When the preserved work was last recorded, when readable. */
  at: string | null;
  reason: PreservedReason;
  /** False when its bytes are unreadable: it can only be downloaded or discarded. */
  restorable: boolean;
  /** False when storage refused the copy and it is held only in this tab. */
  durable: boolean;
  /** Unresolved copies, including this one. */
  count: number;
}
export const useRecoveryNote = create<{ editedEpoch?: number; message: string | null; tone: 'info' | 'error'; preserved: PreservedWorkingSessionSummary | null; dismiss: () => void }>(set => ({
  message: null, tone: 'info', preserved: null, dismiss: () => set({ message: null, tone: 'info' }),
}));
type PreservedReason = 'late' | 'unreadable' | 'replaced';
interface PreservedEntry { preservedAt: string; reason: PreservedReason; text: string }
function decode(text: string): { record: RecordV1; data: WorkingData } {
  assert(bytes(text) <= WORKING_SESSION_MAX_BYTES);
  const record = JSON.parse(text) as RecordV1;
  assert(record && record.version === 1 && Number.isSafeInteger(record.revision) && record.revision > 0 && typeof record.at === 'string' && Number.isFinite(Date.parse(record.at)) && typeof record.project === 'string');
  validateExtras(record);
  const project = readProject(record.project);
  // The validated project is authoritative for links, including after undo.
  const saved = new Map(project.linkedFlights?.map(item => [item.id, item]));
  const flights = record.flights.map(flight => {
    const item = saved.get(flight.id);
    saved.delete(flight.id);
    return item ? { ...flight, samples: item.samples, link: item.link } : flight;
  });
  for (const { id, samples, link } of saved.values()) {
    const peak = samples.reduce((a, b) => a.altitudeM > b.altitudeM ? a : b);
    flights.push({ id, samples, link, source: link.log.source, name: link.log.logName,
      sourceText: '', apogeeM: peak.altitudeM, apogeeS: peak.timeS });
  }
  return { record, data: { browserRevision: record.browserRevision, edited: record.edited === true, project, loaded: record.loaded, flights } };
}
export class StaleWorkingSessionError extends Error {}
export function workingSessionSlot(backend: ProjectBackend) {
  let observed: string | null = null;
  let revision = 0;
  return {
    /** Exact text the last load or save saw (null when the slot was empty). */
    observedText: () => observed,
    async load() {
      observed = await backend.read();
      if (observed === null) return null;
      const decoded = decode(observed); revision = decoded.record.revision;
      return { ...decoded.data, at: decoded.record.at };
    },
    async save(data: WorkingData, background = false) {
      const base = observed;
      const text = background ? await encodeAutosave(data, revision + 1) : encode(data, revision + 1);
      await backend.update(current => {
        if (current !== base) throw new StaleWorkingSessionError('A newer tab has saved this working session');
        return text;
      });
      observed = text; revision += 1;
    },
  };
}
// Restoring a session clears Undo history. Keep the replacement warning
// independent of the dismissible banner and scoped to the restored project.
export function hasWorkingEdits(): boolean {
  const { past, file, projectEpoch } = useProjectStore.getState();
  return file.kind !== 'clean' && file.kind !== 'saved' &&
    (past.length > 0 || useRecoveryNote.getState().editedEpoch === projectEpoch);
}

// The explicit browser slot has its own revision sequence. Never derive this
// from an imported project's revision or carry it across a document switch.
let browserBase: { epoch: number; revision: number } | undefined;
export function rememberBrowserRevision(revision?: number): void {
  browserBase = revision === undefined ? undefined : { epoch: useProjectStore.getState().projectEpoch, revision };
}
export function browserRevision(): number | undefined {
  return browserBase?.epoch === useProjectStore.getState().projectEpoch ? browserBase.revision : undefined;
}

export function captureWorkingSession(): WorkingData {
  const loaded = currentLoadedLog();
  return {
    browserRevision: browserRevision(),
    edited: hasWorkingEdits(),
    // withRunCases in exportableProject uses step 2's compact saved-case projection.
    project: exportableProject(),
    loaded: loaded ? { csvText: loaded.csvText, sourceName: loaded.sourceName, unitOverrides: loaded.unitOverrides, log: { ...loaded.log, originalBytes: Array.from(loaded.log.originalBytes) } } : null,
    flights: useOverlayFlights.getState().logs,
  };
}
export function restoreWorkingSession(data: WorkingData): void {
  useAnalysisStore.getState().reset();
  adoptProject(data.project);
  rememberBrowserRevision(data.browserRevision);
  useRecoveryNote.setState({ editedEpoch: data.edited ? useProjectStore.getState().projectEpoch : undefined });
  // Cases stay in the project archive; no completed/current analysis is created.
  if (data.loaded) rememberLoadedLog({ ...data.loaded, log: { ...data.loaded.log, originalBytes: new Uint8Array(data.loaded.log.originalBytes) } });
  useOverlayFlights.setState({ logs: data.flights });
}
/**
 * Copies of previous-session work that were found but not restored (they
 * arrived after the UI mounted, or could not be read). Each is kept until the
 * user restores, downloads-and-discards, or discards it.
 */
interface PreservedStore {
  durable: boolean;
  read(): Promise<PreservedEntry[]>;
  /** Atomically replace the entry list; throws (leaving it untouched) on failure. */
  update(change: (entries: PreservedEntry[]) => PreservedEntry[]): Promise<void>;
}
function parsePreserved(text: string | null): PreservedEntry[] {
  if (text === null) return [];
  const parsed = JSON.parse(text) as { version?: unknown; entries?: unknown };
  assert(parsed && parsed.version === 1 && Array.isArray(parsed.entries));
  for (const entry of parsed.entries as PreservedEntry[]) {
    assert(entry && typeof entry.text === 'string' && typeof entry.preservedAt === 'string' && ['late', 'unreadable', 'replaced'].includes(entry.reason));
  }
  return parsed.entries as PreservedEntry[];
}
function backendPreservedStore(backend: ProjectBackend): PreservedStore {
  return {
    durable: true,
    async read() { return parsePreserved(await backend.read()); },
    // An unreadable preserved slot throws in parsePreserved, so it is never replaced.
    async update(change) { await backend.update(current => JSON.stringify({ version: 1, entries: change(parsePreserved(current)) })); },
  };
}
function memoryPreservedStore(): PreservedStore {
  let entries: PreservedEntry[] = [];
  return { durable: false, async read() { return entries; }, async update(change) { entries = change(entries); } };
}
function summarize(entries: PreservedEntry[], volatile: Set<PreservedEntry>): PreservedWorkingSessionSummary | null {
  const newest = entries[entries.length - 1];
  if (!newest) return null;
  const durable = !volatile.has(newest);
  let at: string | null = null, restorable = false;
  try { at = decode(newest.text).record.at; restorable = true; } catch { /* download or discard only */ }
  return { at, reason: newest.reason, restorable, durable, count: entries.length };
}
interface PreservedActions {
  flush(): Promise<boolean>;
  confirmSave(): Promise<boolean>;
  restore(): Promise<void>;
  discard(): Promise<void>;
  download(): Promise<void>;
}
let preservedActions: PreservedActions | null = null;
/** A restart requires a committed snapshot of the current edits, even during startup. */
export function flushWorkingSession(): Promise<boolean> {
  return preservedActions?.flush() ?? Promise.resolve(false);
}
/** An explicit browser copy is already durable. Coordinate the separate recovery
 * slot before publishing success, without marking intervening edits as saved. */
export function confirmBrowserSave(): Promise<boolean> {
  return preservedActions?.confirmSave() ?? Promise.resolve(false);
}
/** Replace the current work with the newest preserved copy; current unsaved edits are kept as a copy. */
export function restorePreservedWorkingSession(): Promise<void> { return preservedActions?.restore() ?? Promise.resolve(); }
/** Permanently remove the newest preserved copy. */
export function discardPreservedWorkingSession(): Promise<void> { return preservedActions?.discard() ?? Promise.resolve(); }
/** Download the newest preserved copy (a project file when readable, else its exact bytes). */
export function downloadPreservedWorkingSession(): Promise<void> { return preservedActions?.download() ?? Promise.resolve(); }

// Workstation uses the 'Restored' prefix to offer Resume.
const restoredPrefix = 'Restored working session from';
const clock = (at: string) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
function needsPreservedCopy(data: WorkingData): boolean {
  const { file } = useProjectStore.getState();
  return (file.kind !== 'clean' && file.kind !== 'saved') || data.loaded !== null ||
    data.flights.length > 0 || useAnalysisStore.getState().history.length > 0;
}

export interface WorkingSessionOptions {
  /**
   * Where unrestored previous-session copies are kept. Defaults to a separate
   * IndexedDB slot when the default recovery backend is used; `null` (or a
   * custom backend without one) holds them in memory and pauses recovery
   * writes so the only stored copy is never overwritten.
   */
  preserved?: ProjectBackend | null;
}

/** Await startup before mounting UI, so a late read cannot replace new user work. */
export async function startWorkingSession(backend?: ProjectBackend, delay = 500, canRestore: () => boolean = () => true, options: WorkingSessionOptions = {}) {
  const preservedBackend = 'preserved' in options ? options.preserved ?? null : backend === undefined ? createIndexedDbBackend(WORKING_SESSION_PRESERVED_KEY) : null;
  const slot = workingSessionSlot(backend ?? createIndexedDbBackend(WORKING_SESSION_KEY));
  const preserved: PreservedStore = preservedBackend ? backendPreservedStore(preservedBackend) : memoryPreservedStore();
  const notified = new Set<string>();
  const notice = (key: string, message: string, tone: 'info' | 'error' = key === 'restore' || key === 'pending' ? 'info' : 'error') => {
    if (notified.has(key)) return;
    notified.add(key); useSessionStore.getState().notify(message, tone);
    useRecoveryNote.setState({ message, tone });
  };
  let entries: PreservedEntry[] = [];
  let preservedReadable = true;
  try { entries = [...await preserved.read()]; } catch { preservedReadable = false; }
  /** Copies held only in this tab (storage refused them). */
  const volatile = new Set<PreservedEntry>();
  if (!preserved.durable) entries.forEach(entry => volatile.add(entry));
  const publishPreserved = () => useRecoveryNote.setState({ preserved: summarize(entries, volatile) });
  /**
   * Not-restored work held only in memory: the recovery slot may hold the only
   * stored copy of it, so recovery writes stay paused until it is resolved.
   */
  let holding = false;
  const updateHolding = () => { holding = entries.some(entry => volatile.has(entry)); };
  const keep = async (reason: PreservedReason, text: string): Promise<boolean> => {
    const existing = entries.find(entry => entry.text === text);
    if (existing) return !volatile.has(existing);
    const entry: PreservedEntry = { preservedAt: new Date().toISOString(), reason, text };
    entries.push(entry);
    try {
      if (!preservedReadable) throw new Error('Preserved working session slot is unreadable');
      await preserved.update(list => list.some(e => e.text === text) ? list : [...list, entry]);
      if (!preserved.durable) volatile.add(entry);
    } catch {
      volatile.add(entry); // In memory only, so the user can still download or restore it.
    }
    return !volatile.has(entry);
  };

  let event: 'restore' | 'late' | 'unreadable' | 'read' | null = null;
  let savedAt = '';
  try {
    const saved = await slot.load();
    if (saved && !canRestore()) {
      event = 'late'; savedAt = saved.at;
    } else if (saved) {
      restoreWorkingSession(saved);
      event = 'restore'; savedAt = saved.at;
    }
  } catch {
    // Unreadable bytes are kept, never silently replaced by the next write.
    event = slot.observedText() !== null ? 'unreadable' : 'read';
  }
  let durable = true;
  if (event === 'late' || event === 'unreadable') durable = await keep(event, slot.observedText()!);
  updateHolding();
  publishPreserved();
  const pendingCopy = 'This browser still has a copy of an earlier session. You can restore, download or discard it.';
  if (event === 'restore') notice('restore', `${restoredPrefix} ${clock(savedAt)}`);
  else if (event === 'late') notice('late', durable
    ? `Work from a previous session (${clock(savedAt)}) arrived after you started working. It was not applied and is kept as a separate copy: restore, download or discard it.`
    : `Work from a previous session (${clock(savedAt)}) arrived after you started working. It was not applied, and this browser could not store a separate copy, so automatic recovery is paused to keep it. Restore, download or discard it.`, 'info');
  else if (event === 'unreadable') notice('read', durable
    ? 'Working session could not be restored. Its data was kept as a separate copy you can download; your explicit project save is unchanged.'
    : 'Working session could not be restored. Your explicit project save is unchanged. Automatic recovery is paused so its data is not overwritten; download or discard it.');
  else if (event === 'read') notice('read', 'Working session could not be restored. Your explicit project save is unchanged.');
  else if (entries.length > 0) notice('pending', pendingCopy);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain = Promise.resolve(false);
  let generation = 0;
  let stopped = false;
  let stale = false;
  let changingPreserved = false;
  let lastBackup: PreservedEntry | undefined;
  let confirmedGeneration = -1;
  const flush = (background = false, savedGeneration?: number) => {
    if (changingPreserved) return Promise.resolve(false);
    clearTimeout(timer);
    chain = chain.then(async () => {
      if (stopped || stale || holding) return false;
      const captured = generation;
      try {
        const data = captureWorkingSession();
        // An older write may have been in flight when the browser save finished.
        if (savedGeneration === captured) data.edited = false;
        await slot.save(data, background);
        if (savedGeneration === captured) confirmedGeneration = captured;
      } catch (error) {
        stale = error instanceof StaleWorkingSessionError;
        notice(stale ? 'stale' : 'write', stale
          ? 'A newer tab saved the working session. This tab’s work remains in memory; automatic recovery writes are paused.'
          : 'Working session could not be saved. Work remains in memory; recovery will retry on the next change.');
        return false;
      }
      // An edit during the transaction is still pending on the debounce timer.
      return !stopped && !holding && captured === generation;
    });
    return chain;
  };
  const scheduleFlush = () => {
    clearTimeout(timer);
    if (!stopped && !holding) timer = setTimeout(() => { void flush(true); }, delay);
  };
  const schedule = () => { generation++; scheduleFlush(); };
  const resolved = (message: string | null, tone: 'info' | 'error' = 'info') => {
    updateHolding();
    publishPreserved();
    useRecoveryNote.setState({ message, tone });
    scheduleFlush();
  };
  const newest = () => entries[entries.length - 1];
  const actions: PreservedActions = {
    flush,
    confirmSave: () => flush(true, generation),
    async restore() {
      const entry = newest();
      if (!entry || stopped || changingPreserved) return;
      if (totalStagedCount() > 0) {
        resolved('Apply or discard staged edits before restoring. The earlier copy is still available.', 'info');
        return;
      }
      let data: ReturnType<typeof decode>;
      try { data = decode(entry.text); } catch { resolved('That copy is unreadable; it can only be downloaded or discarded.', 'error'); return; }

      const captured = generation;
      const drafts = useProjectStore.getState().drafts;
      const stillCurrent = () => !stopped && captured === generation && drafts === useProjectStore.getState().drafts;
      const interrupted = () => {
        if (!stopped) resolved('Your work changed during recovery. The earlier copy is still available to restore.', 'info');
      };
      changingPreserved = true;
      try {
        // Drain an in-flight autosave before writing the selected session.
        await chain;
        if (!stillCurrent()) { interrupted(); return; }
        let replacement: PreservedEntry | undefined;
        try {
          const current = captureWorkingSession();
          if (needsPreservedCopy(current)) {
            if (!preserved.durable) throw new Error('Separate recovery storage is unavailable');
            // Retry with the same timestamp when the outgoing snapshot is unchanged.
            const previous = lastBackup;
            const at = new Date().toISOString();
            const backup = previous && previous.text === encode(current, 1, previous.preservedAt)
              ? previous
              : { preservedAt: at, reason: 'replaced' as const, text: encode(current, 1, at) };
            const beforeSelected = (list: PreservedEntry[]) => {
              if (list.some(item => item.reason === backup.reason && item.text === backup.text)) return list;
              const index = list.findIndex(item => item.text === entry.text && item.reason === entry.reason);
              return index < 0 ? [...list, backup] : [...list.slice(0, index), backup, ...list.slice(index)];
            };
            await preserved.update(beforeSelected);
            entries = beforeSelected(entries);
            lastBackup = replacement = backup;
          }
        } catch {
          if (!stopped) resolved('Could not keep a copy of your current work. The earlier copy is still available.', 'error');
          return;
        }
        if (!stillCurrent()) { interrupted(); return; }

        // Keep the selected entry until the main slot has committed its data.
        // An interruption before that commit leaves the preserved copies intact.
        try { await slot.save(data.data); }
        catch (error) {
          stale = error instanceof StaleWorkingSessionError;
          if (!stopped) resolved(stale
            ? 'A newer tab saved the working session. The earlier copy is still available.'
            : 'Could not save the earlier work. The earlier copy is still available.', 'error');
          return;
        }
        if (!stillCurrent()) { interrupted(); return; }

        restoreWorkingSession(data.data);
        const restoredEpoch = useProjectStore.getState().projectEpoch;
        const message = `${restoredPrefix} ${clock(data.record.at)}${replacement ? '; the work it replaced is kept as a copy' : ''}.`;
        // A failed cleanup leaves an extra copy. Both sessions are already safe.
        let result = message;
        try {
          if (!volatile.has(entry)) await preserved.update(list => list.filter(item => item.text !== entry.text || item.reason !== entry.reason));
          entries = entries.filter(item => item !== entry);
          volatile.delete(entry);
        } catch {
          result += ' The restored copy is also still in the kept copies.';
        }
        // A project opened while cleanup was pending supersedes this restore.
        if (!stopped) resolved(useProjectStore.getState().projectEpoch === restoredEpoch
          ? result : entries.length > 0 ? pendingCopy : null);
      } finally {
        changingPreserved = false;
      }
    },
    async discard() {
      const entry = newest();
      if (!entry || stopped || changingPreserved) return;
      changingPreserved = true;
      try {
        if (!volatile.has(entry)) await preserved.update(list => list.filter(item => item.text !== entry.text || item.reason !== entry.reason));
        entries = entries.filter(e => e !== entry);
        volatile.delete(entry);
        if (!stopped) resolved(entries.length > 0 ? 'Discarded that copy. Another kept copy remains.' : 'Discarded the kept copy of earlier work.');
      } catch {
        if (!stopped) resolved('The kept copy could not be removed; it is unchanged.', 'error');
      } finally {
        changingPreserved = false;
      }
    },
    async download() {
      const entry = newest();
      if (!entry) return;
      const { saveProjectTo, projectFileName } = await import('../io/files');
      try {
        let name: string, text: string;
        try {
          const { data } = decode(entry.text);
          text = writeProject(data.project); name = projectFileName(`${data.project.vehicle.name || 'project'} recovered`);
        } catch { text = entry.text; name = 'astraea-working-session-unreadable.json'; }
        const saved = await saveProjectTo(name, text, 'application/json');
        if (saved.via !== 'cancelled') useRecoveryNote.setState({ message: `Downloaded the kept copy as ${saved.name}. It stays kept until you discard it.`, tone: 'info' });
      } catch (error) {
        useRecoveryNote.setState({ message: `Could not download the kept copy: ${error instanceof Error ? error.message : String(error)}`, tone: 'error' });
      }
    },
  };
  preservedActions = actions;

  // Match the inputs of captureWorkingSession. File status and uncommitted
  // drafts cannot change the saved bytes and must not postpone a pending write.
  const subscriptions = [
    useProjectStore.subscribe((s, p) => {
      if (s.projectEpoch !== p.projectEpoch) {
        const note = useRecoveryNote.getState();
        if (note.message?.startsWith(restoredPrefix)) {
          useRecoveryNote.setState({ message: note.preserved ? pendingCopy : null });
        }
      }
      // A confirmed save changes the recovery warning even if the document did not change.
      if ((s.file.kind === 'saved' && p.file.kind !== 'saved' && confirmedGeneration !== generation) || s.project !== p.project || s.motors !== p.motors || s.mission !== p.mission ||
          s.shearPa !== p.shearPa || s.projectEpoch !== p.projectEpoch) schedule();
    }),
    useAnalysisStore.subscribe((s, p) => { if (s.history !== p.history) schedule(); }),
    useLoadedLogStore.subscribe(schedule),
    useOverlayFlights.subscribe(schedule),
  ];
  // Work started before a late read finished made no subscription fire: record it now.
  if (event === 'late' && !holding) schedule();
  // Best effort for a normal reload; crashes can still lose the debounce window.
  const leaving = () => { void flush(); };
  globalThis.addEventListener?.('pagehide', leaving);
  return { flush, stop: () => {
    stopped = true; clearTimeout(timer); subscriptions.forEach(off => off());
    globalThis.removeEventListener?.('pagehide', leaving);
    if (preservedActions === actions) preservedActions = null;
  } };
}

/**
 * Mount the UI once recovery has started, or after `timeoutMs` if storage is
 * stalled. A recovery read that completes after mount is never applied over
 * the user's work; it is preserved separately (see startWorkingSession).
 */
export function startWorkingSessionBeforeMount(
  mount: () => void,
  timeoutMs = 3000,
  start: (canRestore: () => boolean) => Promise<unknown> = canRestore => startWorkingSession(undefined, undefined, canRestore),
): Promise<void> {
  let mounted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    start(() => !mounted).catch(() => undefined),
    new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); }),
  ]).then(() => {
    clearTimeout(timer);
    mounted = true;
    mount();
  });
}
