/**
 * The start screen: Recommended guided example / Resume / Browser library /
 * Blank rocket / Examples / Import a file. Opens on a first visit and any time
 * from Help or the command palette. Choosing an option that replaces the
 * current design says so and is undoable; when the current design has unsaved
 * edits, the replacement asks first.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from 'radix-ui';
import {
  AlertTriangle,
  BookOpen,
  Bookmark,
  Compass,
  FilePlus2,
  FolderOpen,
  History,
  LayoutTemplate,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { resumeGuidedExample } from './Onboarding';
import { PRESETS, consoleActions, consoleSessionState, useWS } from '../store';
import { useProjectStore } from '../../state/project';
import { addComponentOp } from '../../state/componentOps';
import type { ComponentType, RocketComponent, RocketVehicle } from '../../core/types';
import { OPEN_FILE_ACCEPT } from '../../io/files';
import { importProjectFile, openProjectFromLibrary } from '../../state/projectIo';
import {
  deleteProjectSlot,
  listSavedProjects,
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

interface PendingReplace { label: string; run: () => void }
export const useStartChooser = create<{ open: boolean; pending: PendingReplace | null }>(() => ({ open: false, pending: null }));
export const openStartChooser = (): void => useStartChooser.setState({ open: true, pending: null });

/**
 * Replace the current design (load an example, start blank, …). Runs at once
 * when nothing unsaved would be lost (the replacement is undoable and
 * announced with an Undo toast); otherwise asks first.
 */
export function replaceDesign(label: string, run: () => void): void {
  if (!hasUnsavedEdits()) { run(); return; }
  useStartChooser.setState({ open: true, pending: { label, run } });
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
export function hasUnsavedEdits(): boolean {
  const { past, file } = useProjectStore.getState();
  return past.length > 0 && file.kind !== 'clean' && file.kind !== 'saved';
}

const PRESET_PLAIN_HINT: Record<string, string> = {
  estesAlpha: 'Simple low-power starter rocket',
  nasaStudent: 'Mid-power dual-deploy rocket',
  spaceportAmerica: 'High-power supersonic rocket',
};

export function StartChooser({ canResume, onResume }: { canResume: boolean; onResume?: () => void }) {
  const open = useStartChooser((s) => s.open);
  const pending = useStartChooser((s) => s.pending);
  const s = useWS();
  const libraryVersion = useProjectLibraryVersion((state) => state.version);
  const tourStatus = useOnboardingStore((st) => st.tourStatus);
  const tourStep = useOnboardingStore((st) => st.tourStep);
  const storagePersistent = useOnboardingStore((st) => st.storagePersistent);
  const interfaceMode = useOnboardingStore((st) => st.interfaceMode);
  const setInterfaceMode = useOnboardingStore((st) => st.setInterfaceMode);

  const [localConfirm, setConfirming] = useState<PendingReplace | null>(null);
  const confirming = localConfirm ?? pending;
  const [importError, setImportError] = useState<string | null>(null);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void listSavedProjects()
      .then((list) => { if (active) setSavedProjects(list); })
      .catch(() => { if (active) setSavedProjects([]); });
    return () => { active = false; };
  }, [open, libraryVersion]);

  const close = (): void => {
    useOnboardingStore.getState().dismissWelcome();
    setConfirming(null);
    setImportError(null);
    useStartChooser.setState({ open: false, pending: null });
  };

  const replace = (label: string, run: () => void): void => {
    if (hasUnsavedEdits()) { setConfirming({ label, run }); return; }
    run();
    close();
  };

  const launchGuidedExample = (restart: boolean): void => {
    const startTourAtZero = () => {
      if (restart) useOnboardingStore.getState().resetTourProgress();
      useOnboardingStore.getState().setTourProgress(0);
      consoleSessionState().set({ onboarding: 0, stage: 'design', selectedId: null });
    };
    const alreadyPractice = s.design.vehicle.id === 'preset-nasa-sl';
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
    try {
      const status = await openProjectFromLibrary(entry);
      if (status.kind !== 'ok') {
        setImportError(status.message);
        return;
      }
      close();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const hasResumableLesson = tourStatus === 'in_progress' || (tourStatus === 'dismissed' && tourStep > 0);
  const tile = 'flex w-full items-start gap-3 rounded-md p-3 text-left transition-colors hover:bg-[var(--c-hover)]';

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-32px)] w-[600px] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl p-5 shadow-2xl thin-scroll"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          <div className="mb-1 flex items-center">
            <Dialog.Title className="text-[16px] font-semibold">Start a rocket</Dialog.Title>
            <Dialog.Close className="ml-auto rounded p-1 hover:bg-[var(--c-hover)]" aria-label="Close">
              <X size={14} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mb-4 text-[12.5px]" style={{ color: C.muted }}>
            Pick a starting point. Everything is editable, and replacing the current design can be undone.
          </Dialog.Description>

          {confirming ? (
            <div role="alertdialog" aria-label="Replace the current design?" className="space-y-3">
              <p className="text-[13px]">Replace <strong>{s.design.vehicle.name}</strong> with {confirming.label}?</p>
              <p className="text-[12px]" style={{ color: C.muted }}>
                Your current design has edits that aren&apos;t saved to a file. You can undo the replacement afterwards (Undo in the top bar).
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-md px-3 py-1.5 text-[12.5px] font-medium"
                  style={{ background: C.accent, color: C.accentFg }}
                  onClick={() => { confirming.run(); close(); }}
                >
                  Replace
                </button>
                <button
                  type="button"
                  className="rounded-md px-3 py-1.5 text-[12.5px] hover:bg-[var(--c-hover)]"
                  style={{ border: `1px solid ${C.line}` }}
                  onClick={() => { if (pending) close(); else setConfirming(null); }}
                >
                  Keep my design
                </button>
              </div>
            </div>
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
                        {hasResumableLesson ? 'Continue guided example' : 'Try a guided example'}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wide uppercase"
                        style={{ background: C.accent, color: C.accentFg }}
                      >
                        Recommended
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed" style={{ color: C.muted }}>
                      Explore a practice project, make one change, and save a copy. Pause or skip any step.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {hasResumableLesson ? (
                        <>
                          <button
                            type="button"
                            onClick={resumeGuided}
                            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium"
                            style={{ background: C.accent, color: C.accentFg }}
                          >
                            <Play size={11} fill="currentColor" aria-hidden="true" />
                            Resume guided example (Step {Math.min(tourStep + 1, TOTAL_GUIDED_STEPS)} of {TOTAL_GUIDED_STEPS})
                          </button>
                          <button
                            type="button"
                            onClick={() => launchGuidedExample(true)}
                            className="rounded-md px-2.5 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
                            style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
                          >
                            Start over
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => launchGuidedExample(tourStatus === 'completed')}
                          className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium"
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
                    <span className="block text-[13px] font-medium">Resume {s.design.vehicle.name}</span>
                    <span className="block text-[12px]" style={{ color: C.muted }}>Carry on where you left off.</span>
                  </span>
                </button>
              )}

              {savedProjects.length > 0 && (
                <div className="rounded-md p-3" style={{ border: `1px solid ${C.line}` }} data-start-library="true">
                  <div className="mb-2 flex items-center gap-2.5">
                    <Bookmark size={15} color={C.accent} className="shrink-0" aria-hidden="true" />
                    <span className="text-[13px] font-medium">Browser library</span>
                    <span className="text-[12px]" style={{ color: C.muted }}>saved in this browser</span>
                  </div>
                  <div className="max-h-[156px] space-y-1 overflow-y-auto thin-scroll">
                    {savedProjects.map((entry) => (
                      <div key={entry.id} className="flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-[var(--c-hover)]" style={{ border: `1px solid ${C.line}` }}>
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          onClick={() => {
                            if (hasUnsavedEdits()) {
                              setConfirming({ label: `“${entry.name}” from your browser library`, run: () => { void openSavedProject(entry); } });
                              return;
                            }
                            void openSavedProject(entry);
                          }}
                        >
                          <span className="block truncate text-[12.5px] font-medium">{entry.name}</span>
                          <span className="block truncate text-[11px]" style={{ color: C.dim }}>
                            {entry.vehicleName !== entry.name ? `${entry.vehicleName} · ` : ''}{entry.componentCount} parts · {new Date(entry.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${entry.name} from browser library`}
                          title={`Delete ${entry.name} from browser library`}
                          onClick={() => void deleteProjectSlot(entry.id)}
                          className="shrink-0 rounded p-1 hover:bg-[var(--c-hover)]"
                          style={{ color: C.dim }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                className={tile}
                style={{ border: `1px solid ${C.line}` }}
                onClick={() => replace('a blank design', () => { useProjectStore.getState().loadBlank(blankVehicle(), 'estes_c6'); s.set({ stage: 'airframe', selectedId: null }); })}
              >
                <FilePlus2 size={16} color={C.muted} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <span className="block text-[13px] font-medium">Blank rocket</span>
                  <span className="block text-[12px]" style={{ color: C.muted }}>
                    Minimal starter with a nose cone, body tube, fins, and parachute ready to resize.
                  </span>
                </span>
              </button>

              <div className="rounded-md p-3" style={{ border: `1px solid ${C.line}` }}>
                <div className="mb-2 flex items-center gap-2.5">
                  <LayoutTemplate size={15} color={C.muted} className="shrink-0" aria-hidden="true" />
                  <span className="text-[13px] font-medium">Use an example</span>
                  <span className="text-[12px]" style={{ color: C.muted }}>you edit a copy</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {PRESETS.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className="rounded p-2 text-left text-[12px] transition-colors hover:bg-[var(--c-hover)]"
                      style={{ border: `1px solid ${C.line}` }}
                      onClick={() => replace(`the ${p.label} example`, () => { consoleActions.loadPreset(p.id); s.set({ stage: 'mission' }); })}
                    >
                      <span className="block font-medium">{p.label}</span>
                      {PRESET_PLAIN_HINT[p.id] && (
                        <span className="mt-0.5 block text-[11px]" style={{ color: C.muted }}>{PRESET_PLAIN_HINT[p.id]}</span>
                      )}
                      <span className="mt-0.5 block text-[10.5px]" style={{ color: C.dim }}>
                        {s.motors[p.motorId]?.designation} · {p.mission.site}
                      </span>
                      {p.practice && <span className="mt-0.5 block text-[10.5px]" style={{ color: C.dim }}>{p.practice.tag}</span>}
                    </button>
                  ))}
                </div>
              </div>

              <label className={`${tile} cursor-pointer`} style={{ border: `1px solid ${C.line}` }}>
                <FolderOpen size={16} color={C.muted} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <span className="block text-[13px] font-medium">Import a file</span>
                  <span className="block text-[12px]" style={{ color: C.muted }}>OpenRocket (.ork), RockSim (.rkt) or an Astraea project file.</span>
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
                    try { await importProjectFile(file); close(); } catch (err) { setImportError(err instanceof Error ? err.message : String(err)); }
                  }}
                />
              </label>

              {importError && <p role="alert" className="text-[12px]" style={{ color: C.bad }}>{importError}</p>}

              {/* Footer: Optional Essentials/Advanced disclosure & Help Center */}
              <div
                className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-3 text-[11.5px]"
                style={{ borderTop: `1px solid ${C.line}`, color: C.muted }}
              >
                <div className="flex items-center gap-2">
                  <span>Workspace detail:</span>
                  <div
                    role="group"
                    aria-label="Workspace detail"
                    className="inline-flex rounded-md p-0.5 text-[11px]"
                    style={{ background: C.sunken, border: `1px solid ${C.line}` }}
                  >
                    <button
                      type="button"
                      aria-pressed={interfaceMode === 'essentials'}
                      onClick={() => setInterfaceMode('essentials')}
                      className="rounded px-2 py-0.5"
                      style={{
                        background: interfaceMode === 'essentials' ? C.accent : 'transparent',
                        color: interfaceMode === 'essentials' ? C.accentFg : C.muted,
                        fontWeight: interfaceMode === 'essentials' ? 600 : 400,
                      }}
                    >
                      Essentials
                    </button>
                    <button
                      type="button"
                      aria-pressed={interfaceMode === 'advanced'}
                      onClick={() => setInterfaceMode('advanced')}
                      className="rounded px-2 py-0.5"
                      style={{
                        background: interfaceMode === 'advanced' ? C.accent : 'transparent',
                        color: interfaceMode === 'advanced' ? C.accentFg : C.muted,
                        fontWeight: interfaceMode === 'advanced' ? 600 : 400,
                      }}
                    >
                      Advanced
                    </button>
                  </div>
                </div>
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
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
