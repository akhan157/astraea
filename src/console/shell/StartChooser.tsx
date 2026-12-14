import { ProjectDashboard } from './ProjectDashboard';
import { WorkspaceDetail, workspaceModes } from './WorkspaceDetail';
/**
 * The start screen: Recommended guided example / Resume / Browser library /
 * Blank rocket / Examples / Import a file. Opens on a first visit and any time
 * from Help or the command palette. Choosing an option that replaces the
 * current design says so and is undoable; when the current design has unsaved
 * edits, the replacement asks first.
 */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from 'radix-ui';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Compass,
  FilePlus2,
  FolderOpen,
  History,
  LayoutTemplate,
  Play,
  X,
} from 'lucide-react';
import { resumeGuidedExample } from './Onboarding';
import { PRESETS, consoleActions, consoleSessionState, useMotors } from '../store';
import { hasWorkingEdits } from '../../state/workingSession';
import { useProjectStore } from '../../state/project';
import { addComponentOp } from '../../state/componentOps';
import type { ComponentType, RocketComponent, RocketVehicle } from '../../core/types';
import { OPEN_FILE_ACCEPT } from '../../io/files';
import { importProjectFile, openProjectFromLibrary } from '../../state/projectIo';
import {
  deleteProjectSlot,
  LibraryStorageCorruptError,
  listSavedProjects,
  projectLibraryPersistence,
  useProjectLibraryVersion,
  type SavedProjectSummary,
} from '../../state/projectLibrary';
import { C } from '../kit/theme';
import {
  openHelpCenter,
  START_SEEN_KEY,
  TOTAL_GUIDED_STEPS,
  useOnboardingStore,
} from './onboardingState';

export { START_SEEN_KEY };

type Replacement = 'example' | 'project' | 'file';
export const replacementWarning: Record<Replacement, string> = {
  example: 'Replacing this design discards your unsaved edits. Undo is available only in this session. Save a copy first to keep your edits.',
  project: 'Opening this project discards your unsaved edits and clears Undo history. You can’t undo this replacement. Save a copy first to keep your edits.',
  file: 'Opening a full project discards your unsaved edits and clears Undo history. Geometry imports can be undone only in this session. Save a copy first to keep your edits.',
};

interface PendingReplace { kind: Replacement; label: string; run: () => void }
export const useStartChooser = create<{ returnFocus?: HTMLElement | null; dashboard: boolean; open: boolean; pending: PendingReplace | null }>(() => ({ dashboard: false, open: false, pending: null }));
export const openStartChooser = (): void => useStartChooser.setState({ dashboard: false, open: true, pending: null });
export const openProjectDashboard = (): void => useStartChooser.setState({ dashboard: true, open: true, pending: null });

/**
 * Replace the current design (load an example, start blank, …). Runs at once
 * when nothing unsaved would be lost (the replacement is undoable and
 * announced with an Undo toast); otherwise asks first.
 */
export function replaceDesign(label: string, run: () => void, kind: Replacement = 'example'): void {
  if (!hasUnsavedEdits()) { run(); return; }
  useStartChooser.setState({ open: true, pending: { kind, label, run } });
}

/**
 * A blank starter: nose cone, motor-mount tube, fins and a parachute, built
 * with the same part defaults as "Add part", at a common 24.8 mm (BT-50) size
 * for the bundled Estes C6. Every value is an editable starting point.
 */
export function blankVehicle(): RocketVehicle {
  let components: RocketComponent[] = [];
  for (const type of ['nosecone', 'bodytube', 'trapezoidfinset', 'parachute'] as ComponentType[]) {
    const op = addComponentOp(components, type, 0.0248);
    if (op.ok) components = op.components;
  }
  const d = 0.0248;
  components = components.map((c) => {
    if (c.type === 'bodytube') return { ...c, isMotorMount: true };
    // Fins in proportion to the tube (a common model-rocket planform), flush with its aft end.
    if (c.type === 'trapezoidfinset') {
      const tube = components.find((x) => x.type === 'bodytube');
      const rootChord = 2 * d;
      return { ...c, rootChord, tipChord: d, span: 0.7 * d, sweepLength: d, thickness: 0.0024, axialOffset: tube && tube.type === 'bodytube' ? Math.max(0, tube.length - rootChord) : c.axialOffset };
    }
    return c;
  });
  return { id: `blank-${Date.now().toString(36)}`, name: 'Untitled rocket', version: '1.0', author: 'Astraea user', notes: '', components };
}

/** Whether replacing the design would lose edits the user has not saved. */
export const hasUnsavedEdits = hasWorkingEdits;

const PRESET_PLAIN_HINT: Record<string, string> = {
  estesAlpha: 'Simple low-power starter rocket',
  nasaStudent: 'Mid-power dual-deploy rocket',
  spaceportAmerica: 'High-power supersonic rocket',
};

// Only build the catalog while the example cards are visible.
function PresetCatalog({ children }: { children: (motors: ReturnType<typeof useMotors>) => React.ReactNode }) {
  return <>{children(useMotors())}</>;
}

export function StartChooser({ canResume, onResume }: { canResume: boolean; onResume?: () => void }) {
  const open = useStartChooser((s) => s.open);
  const dashboard = useStartChooser((s) => s.dashboard);
  const pending = useStartChooser((s) => s.pending);
  const vehicleName = useProjectStore(s => open ? s.project.vehicle.name : '');
  const vehicleId = useProjectStore(s => open ? s.project.vehicle.id : '');
  const libraryVersion = useProjectLibraryVersion((state) => state.version);
  const tourStatus = useOnboardingStore((st) => st.tourStatus);
  const tourStep = useOnboardingStore((st) => st.tourStep);
  const storagePersistent = useOnboardingStore((st) => st.storagePersistent);

  const mode = useOnboardingStore(st => st.interfaceMode);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const guidedAction = useRef<HTMLButtonElement>(null);
  const [localConfirm, setConfirming] = useState<PendingReplace | null>(null);
  const confirming = localConfirm ?? pending;
  const [importError, setImportError] = useState<string | null>(null);
  const [temporary, setTemporary] = useState<boolean | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [opening, setOpening] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);

  useEffect(() => {
    if (!open) {
      setExamplesOpen(false);
      setSettingsOpen(false);
      setDeleteError('');
      setTemporary(null);
      setSavedProjects([]);
      return;
    }
    setUnreadable(false);
    let active = true;
    setLibraryError('');
    void Promise.all([listSavedProjects(), projectLibraryPersistence()])
      .then(([list, persistence]) => {
        if (!active) return;
        setSavedProjects(list);
        setTemporary(persistence === 'memory');
      })
      .catch((err) => {
        if (!active) return;
        setSavedProjects([]);
        setUnreadable(err instanceof LibraryStorageCorruptError);
        setLibraryError('Could not read the browser library. Open a project file or try again from Project.');
      });
    return () => { active = false; };
  }, [open, libraryVersion]);

  const close = (): void => {
    useOnboardingStore.getState().dismissWelcome();
    setConfirming(null);
    setImportError(null);
    useStartChooser.setState({ dashboard: false, open: false, pending: null });
  };

  const replace = (label: string, run: () => void): void => {
    if (hasUnsavedEdits()) { setConfirming({ kind: 'example', label, run: () => { run(); close(); } }); return; }
    run();
    close();
  };

  const launchGuidedExample = (restart: boolean): void => {
    const startTourAtZero = () => {
      if (restart) useOnboardingStore.getState().resetTourProgress();
      useOnboardingStore.getState().setTourProgress(0);
      consoleSessionState().set({ onboarding: 0, stage: 'design', selectedId: null });
    };
    const alreadyPractice = vehicleId === 'preset-nasa-sl';
    if (alreadyPractice && !hasUnsavedEdits()) {
      startTourAtZero();
      close();
      return;
    }
    replace('the guided practice example', () => {
      consoleActions.loadPreset('nasaStudent');
      startTourAtZero();
    });
  };

  const resumeGuided = (): void => {
    resumeGuidedExample();
    close();
  };

  const openSavedProject = async (entry: SavedProjectSummary): Promise<void> => {
    if (opening) return;
    setOpening(true);
    setImportError(null);
    try {
      const status = await openProjectFromLibrary(entry);
      if (status.kind !== 'ok') {
        setImportError(status.message);
        return;
      }
      close();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(false);
    }
  };

  const requestOpen = (entry: SavedProjectSummary) => {
    const run = () => void openSavedProject(entry);
    if (hasUnsavedEdits()) setConfirming({ kind: 'project', label: `“${entry.name}” from your browser library`, run });
    else run();
  };
  const remove = (entry: SavedProjectSummary) => {
    setDeleteError('');
    void deleteProjectSlot(entry.id, { expect: entry }).catch(() => setDeleteError('Could not delete this project. Try again from Project.'));
  };

  const hasResumableLesson = tourStatus === 'in_progress' || (tourStatus === 'dismissed' && tourStep > 0);
  const tile = 'flex w-full items-start gap-3 rounded-md p-3 text-left transition-colors hover:bg-[var(--c-hover)]';

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 backdrop-blur-sm" style={{ background: `color-mix(in srgb, ${C.bg} 82%, transparent)` }} />
        <Dialog.Content
          onCloseAutoFocus={(event) => {
            const { returnFocus } = useStartChooser.getState();
            if (!returnFocus) return;
            useStartChooser.setState({ returnFocus: null });
            if (returnFocus.isConnected) {
              event.preventDefault();
              returnFocus.focus();
            }
          }}
          onOpenAutoFocus={(event) => {
            if (!guidedAction.current) return;
            event.preventDefault();
            guidedAction.current.focus({ preventScroll: true });
          }}
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-32px)] w-[600px] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl p-5 shadow-2xl thin-scroll"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          <div className="mb-1 flex items-center">
            <Dialog.Title className="text-[16px] font-semibold">{dashboard ? 'Project dashboard' : 'Start a rocket'}</Dialog.Title>
            <Dialog.Close className="ml-auto rounded p-2 hover:bg-[var(--c-hover)]" aria-label="Close">
              <X size={14} />
            </Dialog.Close>
          </div>
          <Dialog.Description className={dashboard ? "mb-4 text-[12.5px]" : "sr-only"} style={{ color: C.muted }}>
            {dashboard ? 'Continue your work or open a saved project. Pin favorites to keep them at the top.' : 'Start with a practice project, open a saved copy or import a file.'}
          </Dialog.Description>

          {deleteError && <p role="alert" className="mb-2 text-[13px]" style={{ color: C.bad }}>{deleteError}</p>}
          {importError && <p role="alert" className="mb-2 text-[13px]" style={{ color: C.bad }}>{importError}</p>}
          {confirming ? (
            <div role="alertdialog" aria-label="Replace the current design?" className="space-y-3">
              <p className="text-[13px]">Replace <strong>{vehicleName}</strong> with {confirming.label}?</p>
              <p className="text-[13px]" style={{ color: C.muted }}>
                {replacementWarning[confirming.kind]}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="min-h-9 rounded-md px-3 py-1.5 text-[12.5px] font-medium"
                  style={{ background: C.accent, color: C.accentFg }}
                  onClick={() => { setConfirming(null); confirming.run(); if (pending) close(); }}
                >
                  Replace
                </button>
                <button
                  type="button"
                  className="min-h-9 rounded-md px-3 py-1.5 text-[12.5px] hover:bg-[var(--c-hover)]"
                  style={{ border: `1px solid ${C.line}` }}
                  onClick={() => { if (pending) close(); else setConfirming(null); }}
                >
                  Keep my design
                </button>
              </div>
            </div>
          ) : dashboard ? (
            <ProjectDashboard busy={opening} projects={savedProjects} temporary={temporary} libraryError={libraryError}
              unreadable={unreadable} unsaved={hasUnsavedEdits()} onContinue={() => { onResume?.(); close(); }}
              onStart={openStartChooser} onOpen={requestOpen} onDelete={remove} />
          ) : (
            <div className="space-y-2">
              {!storagePersistent && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-md px-3 py-2 text-[11.5px]"
                  style={{
                    background: `color-mix(in srgb, ${C.changed} 12%, transparent)`,
                    border: `1px solid color-mix(in srgb, ${C.changed} 35%, transparent)`,
                    color: C.changed,
                  }}
                >
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    Browser storage is temporary in this session. Save a copy as a file when you want to keep your rocket.
                  </span>
                </div>
              )}

              {/* Primary recommended path: Guided example (or Resume guided example) */}
              <div
                className="rounded-lg p-3.5"
                style={{
                  background: `color-mix(in srgb, ${C.accent} 8%, ${C.sunken})`,
                  border: `1px solid color-mix(in srgb, ${C.accent} 45%, transparent)`,
                }}
              >
                <div className="flex items-start gap-3">
                  <Compass size={18} color={C.accent} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-semibold" style={{ color: C.fg }}>
                        {hasResumableLesson ? 'Continue guided example' : 'Learn Astraea in six steps'}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wide uppercase"
                        style={{ background: C.accent, color: C.accentFg }}
                      >
                        Recommended
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] leading-relaxed" style={{ color: C.muted }}>
                      Explore a practice project, make one change, and save a copy. Pause or skip any step.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {hasResumableLesson ? (
                        <>
                          <button
                            type="button"
                            ref={guidedAction}
                            onClick={resumeGuided}
                            className="inline-flex items-center gap-1.5 min-h-9 rounded-md px-3 py-1.5 text-[13px] font-medium"
                            style={{ background: C.accent, color: C.accentFg }}
                          >
                            <Play size={11} fill="currentColor" aria-hidden="true" />
                            Resume guided example (Step {Math.min(tourStep + 1, TOTAL_GUIDED_STEPS)} of {TOTAL_GUIDED_STEPS})
                          </button>
                          <button
                            type="button"
                            onClick={() => launchGuidedExample(true)}
                            className="rounded-md px-2.5 py-1.5 text-[13px] hover:bg-[var(--c-hover)]"
                            style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
                          >
                            Start over
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          ref={guidedAction}
                          onClick={() => launchGuidedExample(tourStatus === 'completed')}
                          className="inline-flex items-center gap-1.5 min-h-9 rounded-md px-3 py-1.5 text-[13px] font-medium"
                          style={{ background: C.accent, color: C.accentFg }}
                        >
                          <Play size={11} fill="currentColor" aria-hidden="true" />
                          Try a guided example
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {canResume && (
                <button
                  type="button"
                  className={tile}
                  onClick={() => { onResume?.(); close(); }}
                  style={{ border: `1px solid color-mix(in srgb, ${C.accent} 45%, transparent)` }}
                >
                  <History size={16} color={C.accent} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="block text-[13px] font-medium">Resume {vehicleName}</span>
                    <span className="block text-[13px]" style={{ color: C.muted }}>Carry on where you left off.</span>
                  </span>
                </button>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  className={tile}
                  style={{ border: `1px solid ${C.line}` }}
                  onClick={() => replace('a blank design', () => { useProjectStore.getState().loadBlank(blankVehicle(), 'estes_c6'); consoleSessionState().set({ stage: 'airframe', selectedId: null }); })}
                >
                  <FilePlus2 size={16} color={C.muted} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="block text-[13px] font-medium">Blank rocket</span>
                    <span className="block text-[13px]" style={{ color: C.muted }}>
                      Start with four editable parts.
                    </span>
                  </span>
                </button>
                <label className={`${tile} cursor-pointer focus-within:outline-2 focus-within:outline-[var(--c-accent)]`} style={{ border: `1px solid ${C.line}` }}>
                  <FolderOpen size={16} color={C.muted} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="block text-[13px] font-medium">Import a file</span>
                    <span className="block text-[13px]" style={{ color: C.muted }}>Astraea, OpenRocket or RockSim.</span>
                  </span>
                  <input
                    type="file"
                    accept={OPEN_FILE_ACCEPT}
                    className="sr-only"
                    aria-label="Import a rocket file"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const run = async () => {
                        setImportError(null);
                        try {
                          const report = await importProjectFile(file);
                          if (report?.kind === 'ok') close();
                          else if (report) setImportError(report.title + '. ' + report.message);
                        } catch (err) {
                          setImportError(err instanceof Error ? err.message : String(err));
                        }
                      };
                      if (hasUnsavedEdits() && !/\.(eng|rse)$/i.test(file.name)) {
                        setConfirming({ kind: 'file', label: file.name, run });
                      } else await run();
                    }}
                  />
                </label>
                <button type="button" className={tile} style={{ border: `1px solid ${C.line}` }}
                  aria-expanded={examplesOpen} onClick={() => setExamplesOpen(!examplesOpen)}>
                  <LayoutTemplate size={16} color={C.muted} aria-hidden="true" />
                  <span className="text-[13px] font-medium">Browse examples</span>
                  <ChevronDown size={14} className={examplesOpen ? 'ml-auto rotate-180' : 'ml-auto'} aria-hidden="true" />
                </button>
                <button type="button" className={tile} onClick={openProjectDashboard} style={{ border: `1px solid ${C.line}` }}>
                  <FolderOpen size={16} color={C.muted} aria-hidden="true" />
                  <span className="text-[13px] font-medium">Project dashboard</span>
                </button>
              </div>
              {examplesOpen && (
                <div className="rounded-md p-3" style={{ border: `1px solid ${C.line}` }}>
                  <div className="mb-2 flex items-center gap-2.5">
                    <LayoutTemplate size={15} color={C.muted} className="shrink-0" aria-hidden="true" />
                    <span className="text-[13px] font-medium">Choose an example</span>
                    <span className="text-[13px]" style={{ color: C.muted }}>You’ll edit a copy.</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <PresetCatalog>{motors => PRESETS.map((p) => (
                      <button
                        type="button"
                        key={p.id}
                        className="rounded p-2 text-left text-[13px] transition-colors hover:bg-[var(--c-hover)]"
                        style={{ border: `1px solid ${C.line}` }}
                        onClick={() => replace(`the ${p.label} example`, () => { consoleActions.loadPreset(p.id); consoleSessionState().set({ stage: 'mission' }); })}
                      >
                        <span className="block font-medium">{p.label}</span>
                        {PRESET_PLAIN_HINT[p.id] && (
                          <span className="mt-0.5 block text-[11px]" style={{ color: C.muted }}>{PRESET_PLAIN_HINT[p.id]}</span>
                        )}
                        <span className="mt-0.5 block text-[10.5px]" style={{ color: C.dim }}>
                          {motors[p.motorId]?.designation} · {p.mission.site}
                        </span>
                        {p.practice && <span className="mt-0.5 block text-[10.5px]" style={{ color: C.dim }}>{p.practice.tag}</span>}
                      </button>
                    ))}</PresetCatalog>
                  </div>
                </div>
              )}
              {libraryError && <p role="alert" style={{ color: C.bad }}>{libraryError}</p>}
              {savedProjects.length > 0 && (
                <div data-start-library="true" className="pt-1 text-xs">
                  <p className="mb-1" style={{ color: C.muted }}>
                    Recent projects · {temporary ? 'Temporary · download a copy before closing' : 'Saved in this browser'}
                  </p>
                  {savedProjects.slice(0, 3).map(entry => (
                    <button type="button" key={entry.id} disabled={opening} onClick={() => requestOpen(entry)}
                      className="flex w-full items-center justify-between gap-3 rounded px-2 py-2 hover:bg-[var(--c-hover)] disabled:opacity-50">
                      <span className="truncate">{entry.name}</span>
                      <span className="truncate" style={{ color: C.muted }}>{entry.vehicleName}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Footer: Optional workspace detail disclosure & Help Center */}
              <div
                className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-3 text-[11.5px]"
                style={{ borderTop: `1px solid ${C.line}`, color: C.muted }}
              >
                <button type="button" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)}
                  className="inline-flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-[var(--c-hover)]">
                  Workspace · {workspaceModes[mode].label}
                  <ChevronDown size={13} className={settingsOpen ? 'rotate-180' : ''} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => { close(); openHelpCenter(); }}
                  className="inline-flex items-center gap-1.5 rounded px-2 py-1 hover:bg-[var(--c-hover)]"
                  style={{ color: C.fg }}
                >
                  <BookOpen size={12} color={C.accent} aria-hidden="true" />
                  Help &amp; glossary
                </button>
              </div>
              {settingsOpen && <WorkspaceDetail />}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
