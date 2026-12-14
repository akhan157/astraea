import { fileStateLabel } from './projectFileStatus';
import { downloadProjectArchive, reviewProjectArchive } from '../../state/projectArchive';
import { ProjectList } from './ProjectList';
/**
 * Project chrome: the TopBar project menu, the editable vehicle name, the
 * inline import disclosure, the browser-preview notice, and the window-wide
 * drop target.
 *
 * Every message here is inline and dismissible where the legacy header was;
 * no modal dialog is opened for a result or an error. A failed import is a
 * red role="alert"; a successful one is a neutral role="status" that names
 * what did not carry over and where the motor came from, with Undo while the
 * import is still the latest edit. Save and open outcomes are role="status"
 * in the menu: green for done, neutral for cancelled or nothing to do, red
 * for failed.
 */

import { useEffect, useRef, useState } from 'react';
import { Popover } from 'radix-ui';
import { Upload, FolderOpen, LayoutTemplate, Save, FileDown, FileUp, X, Bug, CheckCircle2, AlertTriangle, Undo2, Bookmark, FlaskConical, ChevronDown } from 'lucide-react';
import { useSessionStore } from '../../state/session';
import { reportProblemUrl } from '../../lib/links';
import { isDesktop, openExternal } from '../../desktop/external';
import { isEngineAvailable } from '../../io/backend';
import { OPEN_FILE_ACCEPT } from '../../io/files';
import { useProjectStore } from '../../state/project';
import {
  deleteProjectSlot,
  librarySlotNameKey,
  LibraryStorageCorruptError,
  listSavedProjects,
  MAX_LIBRARY_SLOTS,
  projectLibraryPersistence,
  useProjectLibraryVersion,
  type LibraryPersistence,
  type LibrarySaveExpectation,
  type SavedProjectSummary,
} from '../../state/projectLibrary';
import {
  useProjectIo,
  importProjectFile,
  downloadUnreadableLibraryData,
  openProjectFromFilePicker,
  openProjectFromLibrary,
  saveProjectToLibrary,
  openProjectFromSlot,
  saveProjectToFile,
  saveProjectToSlot,
  undoImport,
  OPEN_FROM_BROWSER,
  SAVE_COPY_AS_FILE,
  SAVE_IN_BROWSER,
  type ProjectStatus,
} from '../../state/projectIo';
import { consoleActions, useWS } from '../store';
import { hasUnsavedEdits, openProjectDashboard, openStartChooser, replaceDesign, replacementWarning, useStartChooser } from './StartChooser';
import { useOnboardingStore } from './onboardingState';
import { shortcutLabel } from '../../lib/platform';
import { C } from '../kit/theme';

/** Desktop bundles for Linux, Windows and macOS are attached to each release. */
export const DESKTOP_DOWNLOAD_URL = 'https://github.com/akhan157/astraea/releases';

/** Shown only where the engine cannot run (no WebAssembly or Web Workers). */
export function BrowserPreviewBanner() {
  if (isEngineAvailable()) return null;
  return (
    <div
      role="status"
      data-web-preview="true"
      className="shrink-0 px-3 py-2 text-[11px]"
      style={{ borderBottom: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`, background: `color-mix(in srgb, ${C.warn} 12%, ${C.panel})`, color: C.fg }}
    >
      This browser can't run the Astraea engine (it needs WebAssembly and Web Workers), so
      simulation, Monte Carlo, stability and aero curves are unavailable here. Editing, imports,
      exports and project files still work. Use a current browser or{' '}
      <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer" className="underline">
        the desktop app
      </a>
      .
    </div>
  );
}

/**
 * Inline import disclosure, dismissible; clears only this report. Success is
 * a neutral status (the answer, then what did not carry over, then the
 * motor's source, then Undo); a refusal is a red alert with the reason.
 */
export function ImportReportBanner() {
  const report = useProjectIo((s) => s.report);
  const dismissReport = useProjectIo((s) => s.dismissReport);
  const [notesOpen, setNotesOpen] = useState(false);
  // Undo is offered only while the import is still the latest edit, so the
  // button can never revert something else.
  const undoable = useProjectStore((s) => report?.undoLabel !== undefined && s.past[s.past.length - 1]?.label === report.undoLabel);
  useEffect(() => { setNotesOpen(false); }, [report]);
  if (report === null) return null;
  const failed = report.kind === 'error';
  return (
    <div
      role={failed ? 'alert' : 'status'}
      data-import-report={report.kind}
      className="flex shrink-0 items-start gap-2.5 px-3 py-1.5 text-[12px]"
      style={failed
        ? { borderBottom: `1px solid color-mix(in srgb, ${C.bad} 40%, transparent)`, background: `color-mix(in srgb, ${C.bad} 14%, ${C.panel})`, color: C.fg }
        : { borderBottom: `1px solid color-mix(in srgb, ${C.ok} 30%, transparent)`, background: `color-mix(in srgb, ${C.ok} 12%, ${C.panel})`, color: C.fg }}
    >
      <span className="mt-0.5 shrink-0">{failed ? <AlertTriangle size={13} color={C.bad} /> : <CheckCircle2 size={13} color={C.ok} />}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-semibold">{report.title}</span>
          <span className="whitespace-pre-line text-[11.5px]" style={{ color: failed ? C.fg : C.muted }}>{report.message}</span>
        </div>
        {report.motorNote !== undefined && (
          <p data-import-motor-note="true" className="mt-0.5 text-[11px]" style={{ color: C.warn }}>{report.motorNote}</p>
        )}
        {report.details !== undefined && report.details.length > 0 && (
          <div className="mt-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px]" style={{ color: C.muted }}>
              <span>{report.details[0]}</span>
              {report.details.length > 1 && (
                <button
                  type="button"
                  aria-expanded={notesOpen}
                  onClick={() => setNotesOpen((v) => !v)}
                  className="cursor-pointer select-none font-medium hover:underline"
                  style={{ color: C.fg }}
                >
                  {notesOpen ? '▾ Hide' : `▸ +${report.details.length - 1} more`}
                </button>
              )}
            </div>
            {notesOpen && report.details.length > 1 && (
              <ul data-import-details="true" className="mt-1 max-h-28 list-disc space-y-0.5 overflow-y-auto pl-4 text-[11px] thin-scroll" style={{ color: C.muted }}>
                {report.details.slice(1).map((line) => <li key={line}>{line}</li>)}
              </ul>
            )}
          </div>
        )}
      </div>
      {undoable && (
        <button
          type="button"
          onClick={undoImport}
          className="shrink-0 rounded px-2 py-0.5 text-[11px] hover:bg-[var(--c-hover)]"
          style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          <Undo2 size={11} className="inline" /> Undo import
        </button>
      )}
      <button
        type="button"
        onClick={dismissReport}
        aria-label="Dismiss disclosure"
        className="shrink-0 rounded px-2 py-0.5 text-[11px] hover:bg-[var(--c-hover)]"
        style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
      >
        <X size={11} className="inline" /> Dismiss
      </button>
    </div>
  );
}

/**
 * Window-wide drop target for project and motor files. Drops land on the
 * unified project state through the same path as the menu's import entry; a
 * refused file is disclosed inline and leaves the project untouched.
 */
/**
 * Import a file, asking first when it would replace a design with unsaved
 * edits. A motor file (.eng/.rse) only adds a motor, so it never asks.
 */
export function importReplacing(file: File): void {
  if (/\.(eng|rse)$/i.test(file.name)) { void importProjectFile(file); return; }
  replaceDesign(file.name, () => void importProjectFile(file), 'file');
}

export function useProjectDrop(): { dragging: boolean } {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const over = (e: DragEvent): void => {
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent): void => {
      // Leaving the window clears the overlay; moving between elements does not.
      if (e.relatedTarget === null) setDragging(false);
    };
    const drop = (e: DragEvent): void => {
      e.preventDefault();
      setDragging(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) importReplacing(file);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return { dragging };
}

/** Full-screen drop hint while a file is over the window. */
export function DropOverlay() {
  return (
    <div
      data-drop-overlay="true"
      className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center gap-1"
      style={{ background: `color-mix(in srgb, ${C.panel} 92%, transparent)`, border: `4px dashed ${C.accent}` }}
    >
      <Upload size={48} color={C.accent} />
      <h2 className="text-[15px] font-semibold" style={{ color: C.fg }}>
        Drop a vehicle, project, or motor file
      </h2>
      <p className="text-[11.5px]" style={{ color: C.muted }}>
        OpenRocket .ork, RockSim .rkt, Astraea .json, or a RASP .eng / RockSim .rse motor
      </p>
    </div>
  );
}

/** Vehicle name, editable here; it drives every export filename. */
export function VehicleNameField() {
  const name = useWS((s) => s.design.vehicle.name);
  const lastNamed = useRef(name);
  const rename = (next: string): void => consoleActions.setVehicle({ name: next }, 'Rename vehicle');
  return (
    <input
      type="text"
      aria-label="Vehicle name"
      title="Vehicle name (drives export filenames)"
      placeholder="Vehicle name"
      value={name}
      onChange={(e) => {
        const next = e.target.value;
        if (next.trim().length > 0) lastNamed.current = next;
        rename(next);
      }}
      onBlur={() => {
        // An empty name would make every export filename meaningless: restore
        // the last one the user actually typed.
        if (name.trim().length === 0) rename(lastNamed.current);
      }}
      className="w-[96px] min-w-0 shrink rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13px] font-medium outline-none transition-colors hover:border-[var(--c-line)] focus:border-[var(--c-line-strong)] focus:bg-[var(--c-sunken)] xl:w-[180px]"
      style={{ color: C.fg }}
    />
  );
}

const STATUS_COLOR: Record<ProjectStatus['kind'], string> = { ok: C.ok, info: C.muted, cancelled: C.muted, error: C.bad };

/**
 * Primary Save button beside the project name (also triggered by Ctrl/Cmd+S).
 * First save proposes a named browser-library copy with conflict protection;
 * subsequent saves update the linked copy directly. When browser storage is
 * blocked, leads with downloading an editable .astraea.json file.
 */
export function SaveControl() {
  const status = useProjectIo((s) => s.status);
  const activeSlot = useProjectIo((s) => s.activeLibrarySlot);
  const file = useProjectStore((s) => s.file);
  const pastLen = useProjectStore((s) => s.past.length);
  const vehicleName = useWS((s) => s.design.vehicle.name);
  const libraryVersion = useProjectLibraryVersion((s) => s.version);
  const storagePersistent = useOnboardingStore((st) => st.storagePersistent);
  const [open, setOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(vehicleName);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);
  const [listState, setListState] = useState<'loading' | 'ok' | 'unreadable' | 'error'>('loading');
  const [conflict, setConflict] = useState<{ name: string; existing: SavedProjectSummary } | null>(null);
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const unsaved = file.kind !== 'clean' && file.kind !== 'saved' && (pastLen > 0 || hasUnsavedEdits());

  useEffect(() => {
    if (!open) return;
    setNameDraft(activeSlot?.name ?? vehicleName);
    setConflict(null);
  }, [open, activeSlot?.name, vehicleName]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setListState((prev) => (prev === 'ok' ? prev : 'loading'));
    void listSavedProjects()
      .then((list) => { if (live) { setSavedProjects(list); setListState('ok'); } })
      .catch((err) => {
        if (!live) return;
        setSavedProjects([]);
        setListState(err instanceof LibraryStorageCorruptError ? 'unreadable' : 'error');
      });
    return () => { live = false; };
  }, [open, libraryVersion]);

  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), 2200);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

  const expectationFor = (name: string): LibrarySaveExpectation | undefined => {
    if (listState === 'error' || listState === 'unreadable') return undefined;
    const key = librarySlotNameKey(name);
    const shown = savedProjects.find((entry) => librarySlotNameKey(entry.name) === key);
    return shown ?? null;
  };

  const runSave = async (name: string, expect: LibrarySaveExpectation | undefined): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setConflict(null);
    try {
      const outcome = await saveProjectToLibrary(name, expect === undefined ? undefined : { expect });
      if (outcome.conflict) {
        setConflict({ name, existing: outcome.conflict });
        setOpen(true);
        return;
      }
      if (outcome.saved) {
        const { temporary: _t, persistence: _p, replaced: _r, ...summary } = outcome.saved;
        setSavedProjects((prev) => [summary, ...prev.filter((entry) => entry.id !== outcome.saved!.id)]);
        if (!outcome.saved.temporary) {
          setJustSaved(true);
          setOpen(false);
        } else {
          setOpen(true);
        }
      } else if (outcome.status.kind === 'error') {
        setOpen(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const triggerPrimarySave = () => {
    // Commit any active typed field before snapshotting the project.
    if (document.activeElement instanceof HTMLInputElement && document.activeElement.type !== 'range') {
      document.activeElement.blur();
    }
    if (!storagePersistent) {
      setOpen(true);
      void saveProjectToFile();
      return;
    }
    if (activeSlot) {
      void runSave(activeSlot.name, activeSlot);
      return;
    }
    setOpen(true);
  };

  const triggerRef = useRef(triggerPrimarySave);
  triggerRef.current = triggerPrimarySave;
  useEffect(() => {
    const onSaveEvent = () => triggerRef.current();
    window.addEventListener('ws:save', onSaveEvent);
    return () => window.removeEventListener('ws:save', onSaveEvent);
  }, []);

  const label = !storagePersistent
    ? 'Save file'
    : busy
      ? 'Saving…'
      : justSaved || (activeSlot !== null && file.kind === 'saved')
        ? 'Saved'
        : 'Save';
  const destinationText = !storagePersistent
    ? 'Download editable file (storage blocked)'
    : activeSlot
      ? `Browser library · “${activeSlot.name}”`
      : 'Browser library (choose name on first save)';
  const title = `${destinationText}  ${shortcutLabel('save')}`;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <span className="inline-flex shrink-0 items-center rounded-md" style={{ border: `1px solid ${unsaved ? `color-mix(in srgb, ${C.changed} 40%, transparent)` : C.line}` }}>
        <button
          type="button"
          data-save-project=""
          aria-label={!storagePersistent ? 'Save project file' : 'Save project'}
          disabled={busy}
          title={title}
          onClick={triggerPrimarySave}
          className="ws-ghost inline-flex h-[30px] items-center gap-1.5 rounded-l-md border-0 px-2 text-[12px] disabled:opacity-50"
          style={{ color: justSaved || (activeSlot !== null && file.kind === 'saved') ? C.ok : C.fg }}
        >
          {justSaved || (activeSlot !== null && file.kind === 'saved')
            ? <CheckCircle2 size={13} color={C.ok} aria-hidden="true" />
            : <Save size={13} color={unsaved ? C.changed : C.muted} aria-hidden="true" />}
          <span className="hidden min-[860px]:inline">{label}</span>
          {unsaved && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: C.changed }} />}
        </button>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label="Save options"
            aria-expanded={open}
            title="Save destination and editable file copy"
            className="ws-ghost grid h-[30px] w-5 place-items-center rounded-r-md border-0"
            style={{ borderLeft: `1px solid ${C.line}`, color: C.dim }}
          >
            <ChevronDown size={11} aria-hidden="true" />
          </button>
        </Popover.Trigger>
      </span>
      <Popover.Portal>
        <Popover.Content
          aria-label="Save project"
          sideOffset={6}
          align="start"
          collisionPadding={8}
          className="ws-pop z-50 w-[320px] max-w-[calc(100vw-16px)] rounded-xl p-3 shadow-2xl"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: C.dim }}>
            <span className="font-medium uppercase tracking-wide">Save destination</span>
            <span className="font-geist-mono">{shortcutLabel('save')}</span>
          </div>
          <p className="mt-1 text-[12px]" style={{ color: C.muted }}>
            {!storagePersistent
              ? 'Browser storage is temporary in this session. Download an editable file copy to keep your work.'
              : activeSlot
                ? <>Linked to browser library copy <strong style={{ color: C.fg }}>“{activeSlot.name}”</strong>.</>
                : 'Save a named copy to this browser’s library, or download a portable file.'}
          </p>
          {conflict !== null && (
            <div role="alertdialog" aria-label="Library name conflict" data-library-conflict="true" className="mt-2 rounded-md p-2 text-[11.5px]" style={{ border: `1px solid color-mix(in srgb, ${C.warn} 40%, transparent)`, background: `color-mix(in srgb, ${C.warn} 8%, transparent)` }}>
              <p>“{conflict.existing.name}” already exists in this browser’s library. Replace it with your design, or pick another name.</p>
              <div className="mt-1.5 flex gap-2">
                <button
                  type="button"
                  data-project="save-replace"
                  disabled={busy}
                  className="rounded px-2 py-0.5 text-[11.5px] font-medium disabled:opacity-50"
                  style={{ background: C.accent, color: C.accentFg }}
                  onClick={() => void runSave(conflict.name, conflict.existing)}
                >
                  Replace “{conflict.existing.name}”
                </button>
                <button type="button" className="rounded px-2 py-0.5 text-[11.5px]" style={{ border: `1px solid ${C.line}` }} onClick={() => setConflict(null)}>
                  Keep existing
                </button>
              </div>
            </div>
          )}
          {storagePersistent && (
            <form
              className="mt-2.5 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                const target = nameDraft.trim() || vehicleName.trim() || 'Untitled rocket';
                const exp = activeSlot && librarySlotNameKey(target) === librarySlotNameKey(activeSlot.name)
                  ? activeSlot
                  : expectationFor(target);
                void runSave(target, exp);
              }}
            >
              <label className="block">
                <span className="text-[11px]" style={{ color: C.dim }}>Project name in browser library</span>
                <input
                  type="text"
                  aria-label="Save project name"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="mt-1 w-full rounded px-2 py-1.5 text-[12px] outline-none"
                  style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="ws-primary inline-flex w-full items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium disabled:opacity-50"
              >
                <Bookmark size={12} aria-hidden="true" />
                {activeSlot && librarySlotNameKey(nameDraft) === librarySlotNameKey(activeSlot.name) ? 'Update saved copy' : 'Save to browser library'}
              </button>
            </form>
          )}
          <div className="mt-2.5 pt-2.5" style={{ borderTop: `1px solid ${C.line}` }}>
            <button
              type="button"
              onClick={() => void saveProjectToFile()}
              className="ws-ghost inline-flex w-full items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12px]"
              style={{ color: C.fg }}
            >
              <FileDown size={13} aria-hidden="true" />
              Download editable copy (.astraea.json)
            </button>
            <p className="mt-2 text-[11px] leading-snug" style={{ color: C.dim }}>
              Reopening restores your design and saved runs. Undo history starts fresh in a new session.
            </p>
          </div>
          {status !== null && (
            <div role="status" data-save-status={status.kind} className="mt-2 text-[11.5px]" style={{ color: STATUS_COLOR[status.kind] }}>
              {status.message}
            </div>
          )}
          <Popover.Arrow style={{ fill: C.panel }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Project menu: open or import, the browser's own copy, a multi-project browser
 * library, and a file copy. The browser slot and a file are different places
 * with different lifetimes, so each is named for where it puts the project,
 * never a bare "Save".
 */
export function ProjectMenu() {
  const status = useProjectIo((s) => s.status);
  const setStatus = useProjectIo((s) => s.setStatus);
  const clearActiveLibrarySlot = useProjectIo((s) => s.clearActiveLibrarySlot);
  const essentials = useOnboardingStore((st) => st.interfaceMode === 'essentials');
  const file = useProjectStore((s) => s.file);
  const vehicleName = useWS((s) => s.design.vehicle.name);
  const libraryVersion = useProjectLibraryVersion((s) => s.version);
  const inputRef = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [slotName, setSlotName] = useState(vehicleName);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);
  // What the list shows decides what a save expects to find under its name,
  // so a slot another tab created meanwhile is reported instead of replaced.
  const [listState, setListState] = useState<'loading' | 'ok' | 'unreadable' | 'error'>('loading');
  const [persistence, setPersistence] = useState<LibraryPersistence | null>(null);
  const [libraryBusy, setLibraryBusy] = useState(false);
  // A new decision retires the previous one, even in a different section of the menu.
  const [prompt, setPrompt] = useState<
    | { type: 'open'; kind: 'project' | 'file'; label: string; run: () => void }
    | { type: 'overwrite'; name: string; existing: SavedProjectSummary }
    | { type: 'delete'; entry: SavedProjectSummary }
    | { type: 'archive'; review: ArchiveReview }
    | null
  >(null);
  const pendingReplace = prompt?.type === 'open' ? prompt : null;
  const conflict = prompt?.type === 'overwrite' ? prompt : null;
  const openSource = useRef<HTMLElement | null>(null);
  const libraryName = useRef<HTMLInputElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const askReplace = (label: string, run: () => void, kind: 'project' | 'file' = 'project'): void => {
    setPrompt(null);
    if (!hasUnsavedEdits()) { run(); return; }
    openSource.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPrompt({ type: 'open', kind, label, run });
  };

  useEffect(() => {
    setPrompt(null);
    if (menuOpen) setSlotName(vehicleName);
  }, [menuOpen, vehicleName]);

  // The prompt can appear above a scrolled library list. Put the safe action
  // and its explanation in view, including when the user switches prompts.
  useEffect(() => {
    if (!menuOpen || (!pendingReplace && !conflict)) return;
    const keep = keepButton.current;
    keep?.focus();
    keep?.closest('[role="alertdialog"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [menuOpen, pendingReplace, conflict]);

  useEffect(() => {
    if (!menuOpen) return;
    let active = true;
    setListState((prev) => (prev === 'ok' ? prev : 'loading'));
    void listSavedProjects()
      .then((list) => { if (active) { setSavedProjects(list); setListState('ok'); } })
      .catch((err) => {
        if (!active) return;
        setSavedProjects([]);
        setListState(err instanceof LibraryStorageCorruptError ? 'unreadable' : 'error');
      });
    void projectLibraryPersistence()
      .then((kind) => { if (active) setPersistence(kind); })
      .catch(() => { if (active) setPersistence(null); });
    return () => { active = false; };
  }, [menuOpen, libraryVersion]);

  const runLibrarySave = async (name: string, expect: LibrarySaveExpectation): Promise<void> => {
    if (libraryBusy) return;
    setLibraryBusy(true);
    setPrompt(null);
    try {
      const outcome = await saveProjectToLibrary(name, { expect });
      if (outcome.conflict) {
        setPrompt({ type: 'overwrite', name, existing: outcome.conflict });
      }
      const saved = outcome.saved;
      if (saved) {
        setPersistence(saved.persistence);
        // Our own write is the new revision we expect next time, before the list refresh lands.
        const { temporary: _t, persistence: _p, replaced: _r, ...summary } = saved;
        setSavedProjects((prev) => [summary, ...prev.filter((entry) => entry.id !== saved.id)]);
      }
    } finally {
      setLibraryBusy(false);
    }
  };

  const handleSaveToLibrary = async (): Promise<void> => {
    setPrompt(null);
    const shown = savedProjects.find(entry => librarySlotNameKey(entry.name) === librarySlotNameKey(slotName));
    if (shown) {
      setStatus(null);
      setPrompt({ type: 'overwrite', name: slotName, existing: shown });
      return;
    }
    await runLibrarySave(slotName, null);
  };

  const handleOpenFromLibrary = async (entry: SavedProjectSummary): Promise<void> => {
    if (libraryBusy) return;
    setLibraryBusy(true);
    try {
      await openProjectFromLibrary(entry);
    } finally {
      setLibraryBusy(false);
    }
  };

  const handleDeleteFromLibrary = async (entry: SavedProjectSummary): Promise<void> => {
    if (libraryBusy) return;
    setLibraryBusy(true);
    try {
      const removed = await deleteProjectSlot(entry.id, { expect: entry });
      if (removed) clearActiveLibrarySlot(entry.id);
      setStatus(removed
        ? { kind: 'info', message: `Removed “${entry.name}” from browser library` }
        : { kind: 'info', message: `“${entry.name}” was already removed.` });
    } catch (err) {
      setStatus({ kind: 'error', message: `Delete failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setLibraryBusy(false);
    }
  };

  return (
    <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <Popover.Trigger asChild>
        <button
          ref={trigger}
          aria-label="Project menu"
          className="ws-ghost inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px]"
          style={{ color: C.fg }}
        >
          <FolderOpen size={13} color={C.muted} /><span className="hidden sm:inline">Project</span><ChevronDown size={12} color={C.dim} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Project menu"
          sideOffset={6}
          align="start"
          collisionPadding={8}
          className="ws-pop z-50 max-h-[calc(100vh-72px)] w-[336px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl p-2 thin-scroll"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          {pendingReplace && (
            <div role="alertdialog" aria-label="Replace the current design?" className="mb-2 rounded-md p-2.5 text-[12px]" style={{ border: `1px solid color-mix(in srgb, ${C.warn} 40%, transparent)`, background: `color-mix(in srgb, ${C.warn} 8%, transparent)` }}>
              <p>Replace your design with {pendingReplace.label}? {replacementWarning[pendingReplace.kind]}</p>
              <div className="mt-2 flex gap-2">
                <button type="button" className="rounded px-2.5 py-1 text-[12px] font-medium" style={{ background: C.accent, color: C.accentFg }} onClick={() => { const run = pendingReplace.run; setPrompt(null); run(); }}>Replace</button>
                <button type="button" className="rounded px-2.5 py-1 text-[12px]" style={{ border: `1px solid ${C.line}` }} ref={keepButton} onClick={() => {
                  setPrompt(null);
                  if (openSource.current?.isConnected && openSource.current !== document.body) openSource.current.focus();
                  else libraryName.current?.focus();
                }}>Keep my design</button>
              </div>
            </div>
          )}
          <div className="px-2 pb-1 pt-1.5 text-[10.5px] uppercase tracking-wide" style={{ color: C.dim }}>
            Open
          </div>
          <MenuItem
            icon={<FolderOpen size={13} />}
            label="Project dashboard"
            hint="Current project, recovery, pinned and recent projects"
            hook="dashboard"
            onClick={() => { useStartChooser.setState({ returnFocus: trigger.current }); setMenuOpen(false); openProjectDashboard(); }}
          />
          <MenuItem
            icon={<LayoutTemplate size={13} />}
            label="New rocket or example…"
            hint="Blank rocket, NASA Student Launch, Spaceport America, Estes Alpha III"
            hook="start"
            onClick={() => { useStartChooser.setState({ returnFocus: trigger.current }); setMenuOpen(false); openStartChooser(); }}
          />
          <MenuItem
            icon={<Upload size={13} />}
            label="Import vehicle or motor…"
            hint=".ork, .rkt, .json, .eng, .rse; also works by dropping a file on the window"
            hook="import"
            onClick={() => inputRef.current?.click()}
          />
          <MenuItem
            icon={<FileUp size={13} />}
            label="Open project file…"
            hint="An .astraea.json project, through the file picker"
            hook="open-file"
            onClick={() => askReplace('a project file', () => void openProjectFromFilePicker(), 'file')}
          />
          <div className="my-1 h-px" style={{ background: C.line }} />
          {essentials ? (
            <>
              <div className="px-2 pb-1 pt-1.5 text-[10.5px] uppercase tracking-wide" style={{ color: C.dim }}>
                Portable file
              </div>
              <MenuItem
                icon={<FileDown size={13} />}
                label={SAVE_COPY_AS_FILE}
                hint="An .astraea.json file to keep, share or open on another computer"
                hook="save-file"
                onClick={() => void saveProjectToFile()}
              />
              <div className="my-1 h-px" style={{ background: C.line }} />
              <details data-project-more="" className="px-1">
                <summary className="cursor-pointer rounded px-1.5 py-1.5 text-[11.5px] font-medium hover:bg-[var(--c-hover)]" style={{ color: C.muted }}>
                  Browser library, quick save &amp; archives
                </summary>
                <div className="mt-1 space-y-1">
                  <div className="px-2 pb-1 pt-1 text-[10.5px] uppercase tracking-wide" style={{ color: C.dim }}>
                    Browser library{persistence === 'memory' && <span data-library-temporary="true" className="ml-1.5 normal-case" style={{ color: C.warn }}>· temporary</span>} ({savedProjects.length}/{MAX_LIBRARY_SLOTS})
                  </div>
                  <div className="px-1 pb-1">
                    {persistence === 'memory' && (
                      <p data-library-storage="temporary" className="mb-1.5 text-[10.5px]" style={{ color: C.warn }}>
                        This browser is blocking site storage, so library copies last only until this tab closes. Use {SAVE_COPY_AS_FILE} to keep your work.
                      </p>
                    )}
                    {listState === 'unreadable' && (
                      <div role="alert" data-library-storage="unreadable" className="mb-1.5 text-[10.5px]" style={{ color: C.bad }}>
                        The browser library data is unreadable. It is left untouched and no library save will overwrite it.{' '}
                        <button type="button" data-project="library-download-unreadable" className="underline" onClick={() => void downloadUnreadableLibraryData()}>
                          Download it for recovery
                        </button>
                      </div>
                    )}
                    {conflict !== null && (
                      <div role="alertdialog" aria-label="Library name conflict" data-library-conflict="true" className="mb-1.5 rounded-md p-2 text-[11.5px]" style={{ border: `1px solid color-mix(in srgb, ${C.warn} 40%, transparent)`, background: `color-mix(in srgb, ${C.warn} 8%, transparent)` }}>
                        <p>“{conflict.existing.name}” already contains “{conflict.existing.vehicleName}”. Replace it with your design, or pick another name.</p>
                        <div className="mt-1.5 flex gap-2">
                          <button
                            type="button"
                            data-project="library-replace"
                            disabled={libraryBusy}
                            className="rounded px-2 py-0.5 text-[11.5px] font-medium disabled:opacity-50"
                            style={{ background: C.accent, color: C.accentFg }}
                            onClick={() => void runLibrarySave(conflict.name, conflict.existing)}
                          >
                            Replace “{conflict.existing.name}”
                          </button>
                          <button type="button" className="rounded px-2 py-0.5 text-[11.5px]" style={{ border: `1px solid ${C.line}` }} ref={keepButton} onClick={() => { setPrompt(null); libraryName.current?.focus(); }}>
                            Keep it
                          </button>
                        </div>
                      </div>
                    )}
                    <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void handleSaveToLibrary(); }}>
                      <input type="text" ref={libraryName} aria-label="Library project name" placeholder="Subscale, Rev A, Full-scale…" value={slotName} onChange={(e) => { setPrompt(null); setSlotName(e.target.value); }} className="min-w-0 flex-1 rounded px-2 py-1 text-[12px] outline-none" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }} />
                      <button type="submit" disabled={libraryBusy} data-project="library-save" className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-50" style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}>
                        <Bookmark size={11} /> Save to library
                      </button>
                    </form>
                    {savedProjects.length > 0 && (
                      <ProjectList projects={savedProjects} busy={libraryBusy}
                        deletion={{
                          pending: prompt?.type === 'delete' ? prompt.entry : null,
                          setPending: entry => setPrompt(current => entry ? { type: 'delete', entry }
                            : current?.type === 'delete' ? null : current),
                        }}
                        onOpen={entry => askReplace(`“${entry.name}” from the browser library`, () => void handleOpenFromLibrary(entry))}
                        onDelete={handleDeleteFromLibrary} />
                    )}
                  </div>
                  <div className="my-1 h-px" style={{ background: C.line }} />
                  <MenuItem icon={<Save size={13} />} label={SAVE_IN_BROWSER} hint="Legacy single-slot browser copy, with revisions" hook="save" onClick={() => void saveProjectToSlot()} />
                  <MenuItem icon={<FolderOpen size={13} />} label={OPEN_FROM_BROWSER} hint="Replaces the open project with the legacy browser slot" hook="open" onClick={() => askReplace('the copy saved in this browser', () => void openProjectFromSlot())} />
                  <div className="my-1 h-px" style={{ background: C.line }} />
                  <ArchiveActions review={prompt?.type === 'archive' ? prompt.review : null}
                    setReview={review => setPrompt(review ? { type: 'archive', review } : null)} />
                  <div className="my-1 h-px" style={{ background: C.line }} />
                  <LabsToggle />
                </div>
              </details>
              <div className="my-1 h-px" style={{ background: C.line }} />
              <MenuItem
                icon={<Bug size={13} />}
                label="Report a problem…"
                hint="Opens a GitHub issue with the app version filled in; nothing else is sent"
                hook="report-problem"
                onClick={() => void openExternal(reportProblemUrl(__APP_VERSION__, isDesktop(), navigator.userAgent))}
              />
            </>
          ) : (
            <>
              <div className="px-2 pb-1 pt-1.5 text-[10.5px] uppercase tracking-wide" style={{ color: C.dim }}>
                This browser
              </div>
              <MenuItem
                icon={<Save size={13} />}
                label={SAVE_IN_BROWSER}
                hint="One copy in this browser’s storage, with revisions. Clearing site data deletes it."
                hook="save"
                onClick={() => void saveProjectToSlot()}
              />
              <MenuItem
                icon={<FolderOpen size={13} />}
                label={OPEN_FROM_BROWSER}
                hint="Replaces the open project with the copy saved in this browser"
                hook="open"
                onClick={() => askReplace('the copy saved in this browser', () => void openProjectFromSlot())}
              />
              <div className="my-1 h-px" style={{ background: C.line }} />
              <div className="flex items-center justify-between px-2 pb-1 pt-1.5 text-[10.5px] uppercase tracking-wide" style={{ color: C.dim }}>
                <span>Browser library{persistence === 'memory' && <span data-library-temporary="true" className="ml-1.5 normal-case" style={{ color: C.warn }}>· temporary</span>}</span>
                <span className="font-geist-mono normal-case">{savedProjects.length}/{MAX_LIBRARY_SLOTS}</span>
              </div>
              <div className="px-2 pb-1.5">
                {persistence === 'memory' && (
                  <p data-library-storage="temporary" className="mb-1.5 text-[10.5px]" style={{ color: C.warn }}>
                    This browser is blocking site storage, so library copies last only until this tab closes. Use {SAVE_COPY_AS_FILE} to keep your work.
                  </p>
                )}
                {listState === 'unreadable' && (
                  <div role="alert" data-library-storage="unreadable" className="mb-1.5 text-[10.5px]" style={{ color: C.bad }}>
                    The browser library data is unreadable. It is left untouched and no library save will overwrite it.{' '}
                    <button type="button" data-project="library-download-unreadable" className="underline" onClick={() => void downloadUnreadableLibraryData()}>
                      Download it for recovery
                    </button>
                  </div>
                )}
                {conflict !== null && (
                  <div role="alertdialog" aria-label="Library name conflict" data-library-conflict="true" className="mb-1.5 rounded-md p-2 text-[11.5px]" style={{ border: `1px solid color-mix(in srgb, ${C.warn} 40%, transparent)`, background: `color-mix(in srgb, ${C.warn} 8%, transparent)` }}>
                    <p>“{conflict.existing.name}” already contains “{conflict.existing.vehicleName}”. Replace it with your design, or pick another name.</p>
                    <div className="mt-1.5 flex gap-2">
                      <button
                        type="button"
                        data-project="library-replace"
                        disabled={libraryBusy}
                        className="rounded px-2 py-0.5 text-[11.5px] font-medium disabled:opacity-50"
                        style={{ background: C.accent, color: C.accentFg }}
                        onClick={() => void runLibrarySave(conflict.name, conflict.existing)}
                      >
                        Replace “{conflict.existing.name}”
                      </button>
                      <button type="button" className="rounded px-2 py-0.5 text-[11.5px]" style={{ border: `1px solid ${C.line}` }} ref={keepButton} onClick={() => { setPrompt(null); libraryName.current?.focus(); }}>
                        Keep it
                      </button>
                    </div>
                  </div>
                )}
                <form
                  className="flex items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveToLibrary();
                  }}
                >
                  <input
                    type="text"
                    ref={libraryName}
                    aria-label="Library project name"
                    placeholder="Subscale, Rev A, Full-scale…"
                    value={slotName}
                    onChange={(e) => { setPrompt(null); setSlotName(e.target.value); }}
                    className="min-w-0 flex-1 rounded px-2 py-1 text-[12px] outline-none"
                    style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
                  />
                  <button
                    type="submit"
                    disabled={libraryBusy}
                    data-project="library-save"
                    className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-50"
                    style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
                  >
                    <Bookmark size={11} /> Save to library
                  </button>
                </form>
                {savedProjects.length === 0 ? (
                  <p className="mt-1.5 text-[10.5px]" style={{ color: C.dim }}>
                    Save named copies (Subscale, Rev A, Rev B) to switch without files.
                  </p>
                ) : (
                  <ProjectList projects={savedProjects} busy={libraryBusy}
                    deletion={{
                      pending: prompt?.type === 'delete' ? prompt.entry : null,
                      setPending: entry => setPrompt(current => entry ? { type: 'delete', entry }
                        : current?.type === 'delete' ? null : current),
                    }}
                    onOpen={entry => askReplace(`“${entry.name}” from the browser library`, () => void handleOpenFromLibrary(entry))}
                    onDelete={handleDeleteFromLibrary} />
                )}
              </div>
              <div className="my-1 h-px" style={{ background: C.line }} />
              <div className="px-2 pb-1 pt-1.5 text-[10.5px] uppercase tracking-wide" style={{ color: C.dim }}>
                Files
              </div>
              <MenuItem
                icon={<FileDown size={13} />}
                label={SAVE_COPY_AS_FILE}
                hint="An .astraea.json file to keep, share or open on another computer"
                hook="save-file"
                onClick={() => void saveProjectToFile()}
              />
              <div className="my-1 h-px" style={{ background: C.line }} />
              <ArchiveActions review={prompt?.type === 'archive' ? prompt.review : null}
                setReview={review => setPrompt(review ? { type: 'archive', review } : null)} />
              <div className="my-1 h-px" style={{ background: C.line }} />
              <LabsToggle />
              <div className="my-1 h-px" style={{ background: C.line }} />
              <MenuItem
                icon={<Bug size={13} />}
                label="Report a problem…"
                hint="Opens a GitHub issue with the app version filled in; nothing else is sent"
                hook="report-problem"
                onClick={() => void openExternal(reportProblemUrl(__APP_VERSION__, isDesktop(), navigator.userAgent))}
              />
            </>
          )}
          <div className="mt-2 px-2 py-1.5 text-[11px]" style={{ borderTop: `1px solid ${C.line}`, color: C.muted }}>
            In this browser: {fileStateLabel(file)}
          </div>
          {status !== null && (
            <div
              role="status"
              data-project-status={status.kind}
              className="px-2 pb-1 text-[11.5px]"
              style={{ color: STATUS_COLOR[status.kind] }}
            >
              {status.message}
              {status.recovery === 'save-file' && (
                <button type="button" data-project="status-save-file" className="ml-1 underline" onClick={() => void saveProjectToFile()}>
                  {SAVE_COPY_AS_FILE}
                </button>
              )}
              {status.recovery === 'download-library-data' && (
                <button type="button" data-project="status-download-library" className="ml-1 underline" onClick={() => void downloadUnreadableLibraryData()}>
                  Download unreadable library data
                </button>
              )}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
      <input
        ref={inputRef}
        type="file"
        aria-label="Import file"
        accept={OPEN_FILE_ACCEPT}
        data-project-input="true"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // The file picker closes this menu, so a confirmation here uses the window-level dialog.
          if (file) importReplacing(file);
          e.target.value = '';
        }}
      />
    </Popover.Root>
  );
}

function MenuItem({ icon, label, hint, hook, onClick }: { icon: React.ReactNode; label: string; hint: string; hook: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      data-project={hook}
      className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-[var(--c-hover)]"
    >
      <span className="mt-0.5" style={{ color: C.muted }}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px]">{label}</span>
        <span className="block text-[10.5px]" style={{ color: C.dim }}>
          {hint}
        </span>
      </span>
    </button>
  );
}

/** Labs: opt-in experimental tools. A display preference; never changes the design. */
function LabsToggle() {
  const labsMode = useSessionStore((s) => s.labsMode);
  const setLabsMode = useSessionStore((s) => s.setLabsMode);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={labsMode}
      data-project="labs"
      onClick={() => setLabsMode(!labsMode)}
      className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-[var(--c-hover)]"
    >
      <span className="mt-0.5" style={{ color: labsMode ? C.accent : C.muted }}><FlaskConical size={13} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px]">Labs</span>
        <span className="block text-[10.5px]" style={{ color: C.dim }}>Experimental SRAD tools: chamber &amp; nozzle, BATES grain, propellant recipe</span>
      </span>
      <span aria-hidden="true" className="relative mt-0.5 inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" style={{ background: labsMode ? C.accent : C.line, border: `1px solid ${labsMode ? 'transparent' : C.lineStrong}` }}>
        <span className="absolute h-3 w-3 rounded-full transition-[left]" style={{ left: labsMode ? 13 : 1, background: labsMode ? C.accentFg : C.muted }} />
      </span>
    </button>
  );
}

type ArchiveReview = Awaited<ReturnType<typeof reviewProjectArchive>>;

function ArchiveActions({ review, setReview }: {
  review: ArchiveReview;
  setReview: (review: ArchiveReview) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<ProjectStatus | null>(null);

  async function run(action: 'download' | 'review' | 'confirm') {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      if (action === 'review') {
        setReview(null);
        setReview(await reviewProjectArchive());
      } else if (action === 'download') {
        setMessage({ kind: 'info', message: await downloadProjectArchive() });
      } else if (review) {
        review.confirm();
        setMessage({ kind: 'ok', message: 'Opened with separate revision history. Save the project in this browser to reopen it later.' });
      }
    } catch (err) {
      setMessage({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (action === 'confirm') setReview(null);
      setBusy(false);
    }
  }

  return (
    <section aria-label="Complete project archive" className="text-[11.5px]">
      <p className="px-2 py-1" style={{ color: C.warn }}>
        Complete archives are unencrypted. The current project and past revisions may contain private notes, team names, comments,
        raw flight logs and GPS coordinates, even after removal from the current design.
      </p>
      {busy ? <p role="status" className="px-2">Processing archive…</p> : review ? (
        <div role="alertdialog" aria-label="Review project archive" className="space-y-2 break-words p-2">
          {review.teamName && <p>Team {review.teamName} · {review.reviewCount} review entries. Names are self-reported.</p>}
          <p>“{review.name}” includes {review.variants} variants and {review.revisions} revisions.
            The archived project has {review.cases} saved cases, {review.logs} linked logs,
            {' '}{review.evidence} evidence references and {review.notes} experiment {review.notes === 1 ? 'note' : 'notes'}.</p>
          <p style={{ color: C.warn }}>
            {review.unsaved && 'You have unsaved changes. '}
            Replacing “{review.currentName}” discards unsaved work and clears undo history. Save a copy first to keep your work.
          </p>
          <div className="flex gap-2">
            <button autoFocus type="button" className="rounded px-2 py-1" style={{ border: `1px solid ${C.line}` }}
              onClick={() => setReview(null)}>Keep my project</button>
            <button type="button" className="rounded px-2 py-1" style={{ background: C.accent, color: C.accentFg }}
              onClick={() => void run('confirm')}>Replace project</button>
          </div>
        </div>
      ) : (
        <>
          <MenuItem icon={<FileDown size={13} />} label="Download complete archive…" hook="archive-download"
            hint="Project, notes, evidence and history · 64 MiB file limit. Browser storage may allow less." onClick={() => void run('download')} />
          <MenuItem icon={<FileUp size={13} />} label="Import complete archive…" hook="archive-import"
            hint="Review an .astraea-archive.json file before opening a separate copy" onClick={() => void run('review')} />
        </>
      )}
      {message && <p className="break-words px-2" role={message.kind === 'error' ? 'alert' : 'status'}
        style={{ color: STATUS_COLOR[message.kind] }}>{message.message}</p>}
    </section>
  );
}
