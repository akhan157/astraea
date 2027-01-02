/**
 * Interactive spotlight-guided example and optional 5-chapter Feature Explorer
 * over the real Astraea workstation.
 *
 * Uses `SpotlightOverlay` (SVG cutout scrim + gliding ghost cursor + compact
 * anchored coachmark card) so 100% of the 3D rocket and analysis viewport stays
 * visible, and expands the spotlight from interactive triggers (e.g. Inspector
 * inputs, persistent Run simulation button) directly onto their live results.
 */
import { openSavedAndFly } from '../openSaved';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Circle,
  Compass,
  Download,
  FolderOpen,
  Loader2,
  Minimize2,
  Pause,
  Play,
  Save,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  consoleActions,
  consoleSessionState,
  requestDockTab,
  runName,
  runPreflight,
  useAnalysisStore,
  useCommittedRun,
  useWS,
  type StageRef,
} from '../store';
import { useSessionStore } from '../../state/session';
import { useProjectStore } from '../../state/project';
import { type SavedProjectSummary } from '../../state/projectLibrary';
import { saveProjectToFile, saveProjectToLibrary } from '../../state/projectIo';
import { useChanges, useLiftoffStability } from '../hooks';
import { useVerificationVerdict } from '../stages/VerificationSummary';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { shortcutLabel } from '../../lib/platform';
import { helpEntryById } from './helpGlossary';
import {
  closeFeatureExplorer,
  GUIDED_FLIGHT_TASKS,
  hasToured,
  openFeatureExplorer,
  openHelpCenter,
  TOTAL_GUIDED_STEPS,
  TOURED_KEY,
  useFeatureExplorer,
  useOnboardingStore,
  type FeatureChapterId,
} from './onboardingState';
import { hasUnsavedEdits, replaceDesign } from './StartChooser';
import { SpotlightOverlay } from './SpotlightOverlay';

export { hasToured, TOTAL_GUIDED_STEPS, TOURED_KEY };

interface StepSpec {
  id: string;
  stage: StageRef;
  title: string;
  body: string;
  resultBody?: string;
  glossaryIds: string[];
  select?: (ids: string[]) => string | undefined;
  openInspector?: boolean;
}

const STEPS: StepSpec[] = [
  {
    id: 'explore',
    stage: 'design',
    title: 'Meet your rocket',
    body: 'Astraea flows down the left rail from Design to Build. Click a part in the Parts tree to highlight it in 3D and open its live Inspector.',
    resultBody: 'Parts tree, 3D rocket, and Inspector stay synchronized. Next, let’s make a live edit and watch everything respond.',
    glossaryIds: ['six-dof', 'undo-and-safe-edits'],
  },
  {
    id: 'edit-undo',
    stage: 'design',
    title: 'Edit a part & watch live impact',
    body: 'Change any dimension in the highlighted Inspector (like fin span or root chord) and press Enter. Keep your edit so the next flight compares before vs. after.',
    resultBody: 'Notice the updated 3D fin, the gold previous-run outline, the live stability delta, and the out-of-date run badge — all updated instantly.',
    glossaryIds: ['undo-and-safe-edits', 'result-freshness'],
    select: (ids) => ids.find((i) => i.includes('fin')),
    openInspector: true,
  },
  {
    id: 'stability',
    stage: 'aero',
    title: 'Read Aero charts & fin flutter',
    body: 'Before flying, Aero sweeps drag and stability across speed (Mach). Check the hatched supersonic bounds and the lower tabs for Stability breakdown, Fin flutter, and Air brakes.',
    glossaryIds: ['stability-margin-units', 'cg-datum-convention', 'aero-coefficients'],
  },
  {
    id: 'freshness',
    stage: 'flight',
    title: 'Run 6-DOF flight & 3D playback',
    body: 'Click the highlighted Run simulation button in the top bar. Astraea runs a full 6-DOF trajectory and compares your edit against the previous baseline.',
    resultBody: 'Results are current and show your live before/after delta. Toggle 3D playback in the dock bar to animate the full flight trajectory.',
    glossaryIds: ['result-freshness', 'six-dof', 'apogee'],
  },
  {
    id: 'verify',
    stage: 'verify',
    title: 'Inspect checks in Verify',
    body: 'Verify scores your rocket against competition rulesets and safety screens. Click any unresolved row to open its full reasoning and jump straight back to fix it.',
    resultBody: 'The right Inspector explains why a check flagged and links straight to the stage that fixes it. Unknown means an input is missing or the run is outdated.',
    glossaryIds: ['check-statuses', 'rail-exit-speed'],
  },
  {
    id: 'save-reopen',
    stage: 'build',
    title: 'Export, save & explore more',
    body: 'Build bundles PDR/FRR verification reports, .ork / STEP / STL exports, and Model & evidence status. Save a named copy to your browser library or download a file.',
    glossaryIds: ['saving-and-storage'],
  },
];

interface FeatureChapterSpec {
  id: FeatureChapterId;
  shortLabel: string;
  title: string;
  body: string;
  targetSelector: string;
  expandSelector?: string | null;
  activate: () => void;
  actionLabel?: string;
  onAction?: () => void;
}

const FEATURE_CHAPTERS: FeatureChapterSpec[] = [
  {
    id: 'modes',
    shortLabel: 'Modes & Labs',
    title: 'Workspace detail & Labs SRAD tools',
    body: 'Use the bottom-right Workspace switcher to move from Essentials to Engineering (full panels & studies) or Research (run provenance). Turn on Labs in Motor or Ctrl+K for coupled Saint-Robert BATES and NASA CEA propellant chemistry.',
    targetSelector: '[data-tour-target="workspace-mode"]',
    activate: () => {
      // Keep current stage; highlight bottom-right workspace switcher.
    },
    actionLabel: 'Switch to Engineering view',
    onAction: () => {
      useOnboardingStore.getState().setInterfaceMode('advanced');
    },
  },
  {
    id: 'motor',
    shortLabel: 'Motors & Labs',
    title: 'Motor catalog, ThrustCurve & SRAD Labs',
    body: 'Browse certified motors, inspect moving-CG thrust curves, and apply a motor directly from the header button. Below the preview you’ll find ThrustCurve import, Curve editor, Clusters, and Labs (BATES & Propellant recipe).',
    targetSelector: '[data-tour-target="design-viewport"]',
    expandSelector: 'main',
    activate: () => {
      consoleSessionState().set({ stage: 'design' });
      requestDockTab('design', 'motor');
    },
    actionLabel: 'Enable Labs SRAD tools',
    onAction: () => {
      useSessionStore.getState().setLabsMode(true);
      consoleSessionState().set({ stage: 'design' });
      requestDockTab('design', 'motor');
    },
  },
  {
    id: 'revisions',
    shortLabel: 'Revisions',
    title: 'Revisions, named variants & comparison',
    body: 'Save immutable design checkpoints, branch named variants to test competing fin or motor trades, and compare two revisions side-by-side with exact input and performance diffs.',
    targetSelector: '[data-stage="design"]',
    expandSelector: 'main',
    activate: () => {
      consoleSessionState().set({ stage: 'design' });
      requestDockTab('design', 'history');
    },
  },
  {
    id: 'studies',
    shortLabel: 'Monte Carlo',
    title: 'Monte Carlo dispersion, waivers & weather',
    body: 'Run seeded Monte Carlo ensembles with wind, rail, and impulse dispersions to plot landing clouds and check waiver containment. Switch to Mission & Weather for layered winds aloft.',
    targetSelector: '[data-tour-target="flight-results"]',
    activate: () => {
      consoleSessionState().set({ stage: 'flight' });
      requestDockTab('flight', 'mc');
    },
    actionLabel: 'Open Mission & Weather',
    onAction: () => {
      consoleSessionState().set({ stage: 'flight' });
      requestDockTab('flight', 'mission');
    },
  },
  {
    id: 'evidence',
    shortLabel: 'Flight logs',
    title: 'Flight-log overlay & drag calibration',
    body: 'Drop a real altimeter CSV or GPS track inside Verify → Validation to overlay measured altitude against Astraea’s prediction, or fit a 1-flight airframe drag calibration (scoped to matching wind profiles).',
    targetSelector: '[data-tour-target="verify-validation"]',
    activate: () => {
      consoleSessionState().set({ stage: 'verify' });
      window.setTimeout(() => {
        const toggle = document.querySelector<HTMLButtonElement>('[data-validation-toggle]');
        if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
        toggle?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
    },
  },
];

/** Launch the guided example safely (asks before replacing unsaved edits). */
export function startGuidedExample(options?: { restart?: boolean }): void {
  closeFeatureExplorer();
  const startAtZero = () => {
    if (options?.restart) useOnboardingStore.getState().resetTourProgress();
    useOnboardingStore.getState().setTourProgress(0);
    consoleSessionState().set({ onboarding: 0, stage: 'design', selectedId: null, leftOpen: true });
  };
  const currentId = useProjectStore.getState().project.vehicle.id;
  if (currentId === 'preset-nasa-sl' && !hasUnsavedEdits()) {
    startAtZero();
    return;
  }
  replaceDesign('the guided practice example', () => {
    consoleActions.loadPreset('nasaStudent');
    startAtZero();
  });
}

/** Resume an interrupted guided example at the saved step without replacing open work. */
export function resumeGuidedExample(): void {
  closeFeatureExplorer();
  const savedStep = useOnboardingStore.getState().tourStep;
  const clamped = Math.min(Math.max(0, savedStep), STEPS.length - 1);
  const spec = STEPS[clamped];
  useOnboardingStore.getState().setTourProgress(clamped);
  const ids = useProjectStore.getState().project.vehicle.components.map((c) => c.id);
  const sel = spec.select?.(ids);
  consoleSessionState().set({
    onboarding: clamped,
    stage: spec.stage,
    ...(sel ? { selectedId: sel } : {}),
    ...(spec.openInspector ? { rightOpen: true } : {}),
  });
}

function TaskRow({ done, label, detail }: { done: boolean; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-2 text-[11.5px]">
      {done ? (
        <CheckCircle2 size={13} color={C.ok} className="mt-0.5 shrink-0" aria-hidden="true" />
      ) : (
        <Circle size={13} color={C.dim} className="mt-0.5 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1">
        <span style={{ color: done ? C.ok : C.fg, fontWeight: done ? 500 : 400 }}>{label}</span>
        {detail && <span className="block text-[10.5px]" style={{ color: C.dim }}>{detail}</span>}
      </span>
    </li>
  );
}

function FeatureExplorerSpotlight() {
  const chapterId = useFeatureExplorer((s) => s.chapter);
  const idx = chapterId ? FEATURE_CHAPTERS.findIndex((c) => c.id === chapterId) : -1;
  const current = idx >= 0 ? FEATURE_CHAPTERS[idx] : null;

  useEffect(() => {
    if (!current) return;
    current.activate();
  }, [current]);

  if (!current) return null;

  const goChapter = (nextIdx: number) => {
    const clamped = Math.min(Math.max(0, nextIdx), FEATURE_CHAPTERS.length - 1);
    openFeatureExplorer(FEATURE_CHAPTERS[clamped].id);
  };

  return (
    <SpotlightOverlay
      targetSelector={current.targetSelector}
      expandSelector={current.expandSelector}
      showGhostCursor
      phaseKey={`feature-${current.id}`}
      ariaLabel="Advanced feature explorer"
      onEscape={closeFeatureExplorer}
    >
      <div className="mb-2 flex items-center gap-2">
        <span className="inline-flex items-center gap-1 font-geist-mono text-[10.5px] font-medium" style={{ color: C.accent }}>
          <Sparkles size={11} aria-hidden="true" />
          Feature explorer · {idx + 1}/{FEATURE_CHAPTERS.length}
        </span>
        <span className="ml-auto" />
        <button
          type="button"
          onClick={closeFeatureExplorer}
          aria-label="Close feature explorer"
          className="rounded p-1 hover:bg-[var(--c-hover)]"
          style={{ color: C.muted }}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      {/* Direct jump pills across all 5 power-feature chapters */}
      <div className="mb-2.5 flex flex-wrap gap-1" role="tablist" aria-label="Feature chapters">
        {FEATURE_CHAPTERS.map((ch) => {
          const active = ch.id === current.id;
          return (
            <button
              key={ch.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => openFeatureExplorer(ch.id)}
              className="rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors"
              style={{
                background: active ? `color-mix(in srgb, ${C.accent} 18%, transparent)` : C.sunken,
                border: `1px solid ${active ? `color-mix(in srgb, ${C.accent} 50%, transparent)` : C.line}`,
                color: active ? C.fg : C.muted,
              }}
            >
              {ch.shortLabel}
            </button>
          );
        })}
      </div>

      <div className="text-[13.5px] font-semibold" style={{ color: C.fg }}>{current.title}</div>
      <p className="mt-1 text-[12px] leading-relaxed" style={{ color: C.muted }}>{current.body}</p>

      {current.actionLabel && current.onAction && (
        <div className="mt-2.5">
          <Button small onClick={current.onAction}>{current.actionLabel}</Button>
        </div>
      )}

      <div className="mt-3 flex items-center gap-2 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
        <button
          type="button"
          onClick={closeFeatureExplorer}
          className="text-[11px] hover:underline"
          style={{ color: C.dim }}
        >
          Close
        </button>
        <span className="ml-auto" />
        {idx > 0 && <Button small onClick={() => goChapter(idx - 1)}>Back</Button>}
        {idx < FEATURE_CHAPTERS.length - 1 ? (
          <Button small primary onClick={() => goChapter(idx + 1)}>Next</Button>
        ) : (
          <Button small primary onClick={closeFeatureExplorer}>Done</Button>
        )}
      </div>
    </SpotlightOverlay>
  );
}

export function Onboarding() {
  const [triedTime, setTriedTime] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const step = useWS((s) => s.onboarding);
  const featureChapter = useFeatureExplorer((s) => s.chapter);
  useEffect(() => { setMinimized(false); setTriedTime(false); }, [step]);
  const set = useWS((s) => s.set);
  const stage = useWS((s) => s.stage);
  const inspectorOpen = useWS((s) => s.rightOpen);
  const selectedId = useWS((s) => s.selectedId);
  const selectedGateId = useWS((s) => s.selectedGate);
  const running = useWS((s) => s.running);
  const native = useWS((s) => s.native);
  const canUndo = useWS((s) => s.canUndo);
  const undo = useWS((s) => s.undo);
  const run = useWS((s) => s.run);
  const vehicle = useWS((s) => s.design.vehicle);
  const components = vehicle.components;
  const ids = components.map((c) => c.id);

  const committed = useCommittedRun();
  const flightToken = useAnalysisStore((st) => st.completed.flight?.token);
  const changes = useChanges();
  const { entries: gates, verdict } = useVerificationVerdict();
  const liftoff = useLiftoffStability();

  const completedTasks = useOnboardingStore((st) => st.completedTasks);
  const markTaskDone = useOnboardingStore((st) => st.markTaskDone);
  const storagePersistent = useOnboardingStore((st) => st.storagePersistent);

  const [activeGlossaryId, setActiveGlossaryId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [copyName, setCopyName] = useState('');
  const [savedCopy, setSavedCopy] = useState<SavedProjectSummary | null>(null);
  const [saveMessage, setSaveMessage] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const [hasPracticeUndo, setHasPracticeUndo] = useState(false);
  const practiceEdit = useRef<ReturnType<typeof useProjectStore.getState>['past'][number] | undefined>(undefined);
  const guidedFlightToken = useRef<number | undefined>(undefined);

  useEffect(() => useProjectStore.subscribe((current, previous) => {
    const top = current.past.at(-1);
    const previousTop = previous.past.at(-1);
    if (top === previousTop) return;
    const stepIsActive = useSessionStore.getState().onboarding === 1;
    if (current.future.length > previous.future.length && previousTop === practiceEdit.current && stepIsActive) {
      markTaskDone('try-undo');
      setAnnouncement('Undo reversed your practice edit.');
    }
    if (stepIsActive && top && current.future.length === 0 && current.projectEpoch === previous.projectEpoch) {
      practiceEdit.current = top;
      markTaskDone('make-edit');
      setAnnouncement('Edit applied live — watch the 3D rocket, stability delta, and out-of-date run badge.');
    } else if (previousTop === practiceEdit.current) {
      practiceEdit.current = undefined;
    }
    setHasPracticeUndo(practiceEdit.current === top && top !== undefined);
  }), [markTaskDone]);

  useEffect(() => useAnalysisStore.subscribe((current, previous) => {
    const flight = current.records.flight;
    if (useSessionStore.getState().onboarding === 3 && flight?.status === 'running' &&
        flight.token !== previous.records.flight?.token) {
      guidedFlightToken.current = flight.token;
    }
  }), []);

  useEffect(() => {
    setActiveGlossaryId(null);
    if (step === null) return;
    useOnboardingStore.getState().setTourProgress(step);
    if (step === 0) {
      practiceEdit.current = undefined;
      setHasPracticeUndo(false);
      guidedFlightToken.current = undefined;
    }
    if (step === 5) {
      setCopyName((prev) => prev.trim() ? prev : `${vehicle.name} (copy)`);
    }
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track interactive task completions live.
  useEffect(() => {
    if (step === null) return;
    const record = (taskId: string, msg: string) => {
      if (!useOnboardingStore.getState().completedTasks[taskId]) {
        markTaskDone(taskId);
        setAnnouncement(msg);
      }
    };

    if ((step === 0 || step === 1) && selectedId) {
      record('select-part', 'Part selected. Its live properties are now open in the Inspector.');
    }

    if (step === 3 && committed && flightToken !== undefined && flightToken === guidedFlightToken.current) {
      record(GUIDED_FLIGHT_TASKS.run, 'Your new flight run completed — spotlight expanded onto live results.');
      if (changes.length === 0 && !running) {
        record(GUIDED_FLIGHT_TASKS.freshness, 'Results are current and match your design.');
      }
    }

    if (step === 4 && stage === 'verify') {
      if (selectedGateId !== null) {
        record('inspect-check', 'Verification check inspected.');
      }
    }
  }, [step, stage, selectedId, selectedGateId, committed, flightToken, changes.length, running, markTaskDone]);

  const pause = () => {
    if (step !== null) useOnboardingStore.getState().pauseTour(step);
    set({ onboarding: null });
  };

  const skip = () => {
    if (step !== null) useOnboardingStore.getState().dismissTour(step);
    set({ onboarding: null });
  };

  const finish = () => {
    useOnboardingStore.getState().completeTour();
    set({ onboarding: null });
  };

  const goTo = (i: number) => {
    const clamped = Math.min(Math.max(0, i), STEPS.length - 1);
    const st = STEPS[clamped];
    const sel = st.select?.(ids);
    useOnboardingStore.getState().setTourProgress(clamped);
    set({
      onboarding: clamped,
      stage: st.stage,
      ...(sel ? { selectedId: sel } : {}),
      ...(st.openInspector ? { rightOpen: true } : {}),
    });
  };

  const handleSaveCopy = async () => {
    const trimmed = copyName.trim();
    if (!trimmed) {
      setSaveMessage({ kind: 'error', text: 'Enter a name for your copy before saving to the browser.' });
      return;
    }
    setSaving(true);
    setSaveMessage(null);
    try {
      setSavedCopy(null);
      const { saved, status, current } = await saveProjectToLibrary(trimmed, { expect: null });
      if (!current || !saved || status.kind !== 'ok') {
        setSaveMessage({ kind: 'error', text: status.message });
        return;
      }
      setSavedCopy(saved);
      const msg = status.message;
      setSaveMessage({ kind: 'ok', text: msg });
      markTaskDone('save-copy');
      setAnnouncement(msg);
    } catch (err) {
      setSaveMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleReopenCopy = async () => {
    if (!savedCopy) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      if (hasUnsavedEdits()) {
        setSaveMessage({ kind: 'error', text: 'Save your latest changes before reopening this copy.' });
        return;
      }
      const status = await openSavedAndFly(savedCopy);
      if (status.kind !== 'ok') {
        setSaveMessage({ kind: 'error', text: status.message });
        return;
      }
      const msg = `Reopened “${savedCopy.name}” from this browser’s library.`;
      setSaveMessage({ kind: 'ok', text: msg });
      markTaskDone('reopen-copy');
      setAnnouncement(msg);
    } catch (err) {
      setSaveMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadFile = async () => {
    setSaving(true);
    setSaveMessage(null);
    try {
      const status = await saveProjectToFile();
      if (status.kind === 'ok') {
        setSaveMessage({ kind: 'ok', text: status.message });
        markTaskDone('save-copy');
        setAnnouncement(status.message);
      } else {
        setSaveMessage({ kind: status.kind === 'error' ? 'error' : 'info', text: status.message });
      }
    } finally {
      setSaving(false);
    }
  };

  // Feature Explorer takes immediate precedence when explicitly opened from Help, Ctrl+K, or Step 6.
  if (featureChapter !== null) {
    return <FeatureExplorerSpotlight />;
  }
  if (step === null) return null;

  const currentStep = STEPS[Math.min(step, STEPS.length - 1)];
  const activeGlossary = activeGlossaryId ? helpEntryById(activeGlossaryId) : undefined;
  const firstUnresolved =
    gates.find((g) => g.status === 'fail')
    ?? gates.find((g) => g.status === 'invalid')
    ?? gates.find((g) => g.status === 'unknown')
    ?? gates.find((g) => g.status === 'caution')
    ?? null;
  const editMade = Boolean(completedTasks['make-edit']);
  const flightDone = Boolean(completedTasks[GUIDED_FLIGHT_TASKS.run]) && changes.length === 0 && !running && Boolean(committed);
  const needsRun = !completedTasks[GUIDED_FLIGHT_TASKS.freshness] || changes.length > 0 || !committed;
  const checkInspected = Boolean(completedTasks['inspect-check'] || selectedGateId !== null);
  const needsInspection = Boolean(firstUnresolved && !checkInspected);
  const needsSave = storagePersistent ? !completedTasks['reopen-copy'] : !completedTasks['save-copy'];

  // Step 2 no longer forces Undo before continuing so Step 4 shows real before/after deltas!
  const taskPending = (step === 1 && !editMade)
    || (step === 2 && !completedTasks['review-aero'])
    || (step === 3 && (running || needsRun))
    || (step === 4 && needsInspection)
    || (step === 5 && needsSave);

  const primary = { background: C.accent, color: C.accentFg };
  const secondary = { border: `1px solid ${C.lineStrong}`, color: C.fg };
  const readiness = runPreflight();
  const canRunNow = !running && readiness.runnable && native;
  const flightName = committed?.run ? runName(committed.run) : 'Latest run';
  const freshnessLabel = running
    ? { tone: C.accent, label: 'Updating — simulation running' }
    : !committed
      ? { tone: C.dim, label: 'Not run yet' }
      : changes.length > 0
        ? { tone: C.changed, label: `Outdated — ${changes.length} change${changes.length > 1 ? 's' : ''} since ${flightName}` }
        : { tone: C.ok, label: `${flightName} · current — results match your design` };

  // Dynamic cause-and-effect spotlight target mapping:
  // Trigger control -> smoothly expands/morphs onto the live consequence!
  let targetSelector: string | null = null;
  let expandSelector: string | null = null;
  let spotlightTone: 'action' | 'result' = 'action';
  let showGhostCursor = false;
  let phaseKey = `step-${step}`;
  let showingResult = false;

  if (step === 0) {
    if (selectedId) {
      targetSelector = '[data-tour-target="design-viewport"]';
      expandSelector = '[data-stability-strip]';
      spotlightTone = 'result';
      phaseKey = 'step-0-selected';
      showingResult = true;
    } else {
      targetSelector = 'aside[aria-label="Parts panel"]';
      expandSelector = '[data-stage-rail]';
      showGhostCursor = true;
      phaseKey = 'step-0-pick';
    }
  } else if (step === 1) {
    if (editMade) {
      // Expand spotlight onto the 3D rocket + stability readout to celebrate live cause-and-effect!
      targetSelector = '[data-tour-target="design-viewport"]';
      expandSelector = '[data-run-status]';
      spotlightTone = 'result';
      phaseKey = 'step-1-impact';
      showingResult = true;
    } else {
      targetSelector = '[aria-label="Inspector"]';
      showGhostCursor = true;
      phaseKey = 'step-1-edit';
    }
  } else if (step === 2) {
    targetSelector = '[data-aero-charts]';
    spotlightTone = completedTasks['review-aero'] ? 'result' : 'action';
    phaseKey = completedTasks['review-aero'] ? 'step-2-done' : 'step-2-charts';
  } else if (step === 3) {
    if (flightDone) {
      // Morph & expand from Run simulation button directly onto live Flight results + 3D playback!
      targetSelector = '[data-tour-target="flight-results"]';
      expandSelector = '[data-toggle-pose]';
      spotlightTone = 'result';
      phaseKey = 'step-3-results';
      showingResult = true;
    } else {
      targetSelector = '[data-tour-target="run-sim"]';
      showGhostCursor = true;
      phaseKey = 'step-3-run';
    }
  } else if (step === 4) {
    if (checkInspected) {
      targetSelector = '[aria-label="Inspector"]';
      spotlightTone = 'result';
      phaseKey = 'step-4-inspector';
      showingResult = true;
    } else {
      targetSelector = 'table[aria-label="All checks"], table[aria-label="Safety screens"], [data-verify-verdict]';
      expandSelector = '[data-verify-verdict]';
      showGhostCursor = true;
      phaseKey = 'step-4-table';
    }
  } else if (step === 5) {
    if (completedTasks['save-copy']) {
      targetSelector = '[data-save-project]';
      spotlightTone = 'result';
      phaseKey = 'step-5-saved';
    } else {
      targetSelector = '[data-verification-export]';
      expandSelector = '[data-export-gallery]';
      phaseKey = 'step-5-build';
    }
  }

  const displayBody = showingResult && currentStep.resultBody
    ? currentStep.resultBody
    : (step === 5 && !storagePersistent
      ? 'Keep a copy on this device. Use Import a file to open it again.'
      : currentStep.body);

  return (
    <AnimatePresence>
      {minimized && (
        <div
          data-guided-tour-minimized=""
          className="fixed right-4 bottom-10 z-50 flex items-center gap-2 rounded-full px-3 py-1.5 text-xs shadow-xl"
          style={{ background: C.raised, border: `1px solid color-mix(in srgb, ${C.accent} 45%, ${C.lineStrong})`, color: C.fg }}
        >
          <span className="font-geist-mono font-medium" style={{ color: C.accent }}>
            Step {step + 1}/{STEPS.length}
          </span>
          <span className="max-w-[160px] truncate" style={{ color: C.muted }}>{currentStep.title}</span>
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="rounded-full px-2.5 py-0.5 text-[11.5px] font-medium hover:bg-[var(--c-hover)]"
            style={{ color: C.fg, border: `1px solid ${C.lineStrong}` }}
          >
            Show guide · Step {step + 1} of {STEPS.length}
          </button>
          <button type="button" onClick={pause} className="text-[11px] hover:underline" style={{ color: C.muted }}>
            Pause
          </button>
        </div>
      )}

      {!minimized && (
        <SpotlightOverlay
          targetSelector={targetSelector}
          expandSelector={expandSelector}
          showGhostCursor={showGhostCursor}
          phaseKey={phaseKey}
          tone={spotlightTone}
          ariaLabel="Guided tour"
          onEscape={pause}
        >
          {/* Screen-reader live region for task acknowledgements */}
          <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>

          {/* Progress header */}
          <div className="mb-2 flex items-center gap-2">
            <span className="font-geist-mono text-[10.5px] font-medium" style={{ color: spotlightTone === 'result' ? C.ok : C.accent }}>
              Step {step + 1} / {STEPS.length}
            </span>
            <div className="flex flex-1 gap-1" role="group" aria-label="Tour steps">
              {STEPS.map((st, i) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => goTo(i)}
                  aria-label={`Step ${i + 1}: ${st.title}`}
                  aria-current={i === step ? 'step' : undefined}
                  className="h-1.5 flex-1 rounded-full transition-colors"
                  style={{ background: i <= step ? (spotlightTone === 'result' && i === step ? C.ok : C.accent) : C.lineStrong }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setMinimized(true)}
              aria-label="Minimize"
              title="Minimize guide"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.muted }}
            >
              <Minimize2 size={11} aria-hidden="true" />
              <span>Minimize</span>
            </button>
          </div>

          {/* Title & cause-and-effect copy */}
          <div className="text-[13.5px] font-semibold" style={{ color: C.fg }}>
            {step === 5 && !storagePersistent ? 'Download a copy' : currentStep.title}
          </div>
          <p className="mt-1 text-[12px] leading-relaxed" style={{ color: C.muted }}>{displayBody}</p>

          {/* Interactive step-specific tasks */}
          <div className="mt-2.5">
            {step === 1 && (
              <div className="rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
                <ul className="space-y-1.5">
                  <TaskRow done={Boolean(completedTasks['select-part'] || selectedId)} label="Select a part (fin set highlighted)" />
                  <TaskRow done={editMade} label="Change any value in the Inspector" detail="Updates 3D geometry & stability immediately" />
                  <TaskRow done={Boolean(completedTasks['try-undo'])} label={`Optional: practice Undo (${shortcutLabel('undo')})`} detail="Keep an edit if you want to compare before/after in Flight" />
                </ul>
                {editMade && !hasPracticeUndo && !completedTasks['try-undo'] && (
                  <p className="mt-1.5 text-[11px]" style={{ color: C.muted }}>
                    Your earlier edit is recorded — make another edit if you want to practice Undo.
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {selectedId && !inspectorOpen && !editMade && (
                    <Button small primary onClick={() => set({ rightOpen: true, leftOpen: false })}>Open inspector</Button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (practiceEdit.current && practiceEdit.current === useProjectStore.getState().past.at(-1)) undo();
                    }}
                    disabled={!canUndo || !hasPracticeUndo}
                    className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-40"
                    style={secondary}
                  >
                    <Undo2 size={11} aria-hidden="true" />
                    Try Undo
                  </button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="rounded-lg p-2.5 text-[11.5px]" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: C.muted }}>Current liftoff stability:</span>
                  <span className="font-geist-mono font-medium" style={{ color: C.fg }}>
                    {liftoff && Number.isFinite(liftoff.margin.value) ? `${liftoff.margin.value.toFixed(2)} cal` : 'Calculating…'}
                  </span>
                </div>
                <p className="mt-2 font-medium">What does the horizontal axis show?</p>
                <div className="mt-1.5 flex gap-2">
                  <Button small onClick={() => { markTaskDone('review-aero'); setTriedTime(false); }}>Speed (Mach)</Button>
                  <Button small onClick={() => setTriedTime(true)} disabled={Boolean(completedTasks['review-aero'])}>Time (seconds)</Button>
                </div>
                <p role="status" className="mt-1 text-[11px]" style={{ color: C.muted }}>
                  {triedTime
                    ? 'Time is on the Flight timeline. Look for Mach along the bottom here.'
                    : completedTasks['review-aero']
                      ? 'Correct — drag and CP are plotted left-to-right across Mach.'
                      : 'Choose an answer or press Next.'}
                </p>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-2 rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
                <div className="flex items-center gap-2 text-[11.5px]">
                  {running ? (
                    <Loader2 size={12} className="animate-spin shrink-0" color={C.accent} aria-hidden="true" />
                  ) : (
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: freshnessLabel.tone }} />
                  )}
                  <span style={{ color: C.fg }}>
                    Flight status: <strong style={{ color: freshnessLabel.tone }}>{freshnessLabel.label}</strong>
                  </span>
                </div>
                {committed && changes.length === 0 && !completedTasks[GUIDED_FLIGHT_TASKS.run] && !running && (
                  <p className="text-[11px]" style={{ color: C.muted }}>
                    The result above was already here. Run again to see the run number change.
                  </p>
                )}
                <ul className="space-y-1.5">
                  <TaskRow done={Boolean(completedTasks[GUIDED_FLIGHT_TASKS.run])} label={`Click Run simulation in the top bar (${shortcutLabel('run')})`} />
                  <TaskRow done={Boolean(completedTasks[GUIDED_FLIGHT_TASKS.freshness])} label="Inspect the updated Apogee, Mach & comparison delta" />
                </ul>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {!flightDone ? (
                    <button
                      type="button"
                      disabled={!canRunNow}
                      onClick={() => { set({ stage: 'flight' }); void run(); }}
                      className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium disabled:opacity-40"
                      style={secondary}
                    >
                      <Play size={10} fill="currentColor" aria-hidden="true" />
                      {running ? 'Running…' : 'Run simulation'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const toggle = document.querySelector<HTMLButtonElement>('[data-toggle-pose]');
                        if (toggle && toggle.getAttribute('aria-pressed') === 'true') toggle.click();
                      }}
                      className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium"
                      style={primary}
                    >
                      <Play size={10} fill="currentColor" aria-hidden="true" />
                      Open 3D playback
                    </button>
                  )}
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-2 rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
                <div className="text-[11.5px]" style={{ color: C.fg }}>{verdict.title}</div>
                <ul className="space-y-1.5">
                  <TaskRow
                    done={checkInspected || !firstUnresolved}
                    label={firstUnresolved
                      ? 'Select an unresolved check to inspect its cause and fix link'
                      : 'All checks pass — click any row to inspect its evidence'}
                  />
                </ul>
                {firstUnresolved && !checkInspected && (
                  <button
                    type="button"
                    onClick={() => {
                      set({ stage: 'verify', selectedGate: firstUnresolved.key, rightOpen: true });
                      markTaskDone('inspect-check');
                      setAnnouncement(`Inspecting check: ${firstUnresolved.label}`);
                    }}
                    className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--c-hover)]"
                    style={primary}
                  >
                    Inspect “{firstUnresolved.label}” ({firstUnresolved.status})
                  </button>
                )}
              </div>
            )}

            {step === 5 && (
              <div className="space-y-2 rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
                {!storagePersistent && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded p-2 text-[11px]"
                    style={{ background: `color-mix(in srgb, ${C.changed} 14%, transparent)`, color: C.changed }}
                  >
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>
                      Browser storage is temporary in this session. Your project stays marked unsaved — download a file copy below to keep it.
                    </span>
                  </div>
                )}

                {storagePersistent && (
                  <label className="block">
                    <span className="block text-[10.5px] font-medium" style={{ color: C.muted }}>Name your copy</span>
                    <input
                      type="text"
                      value={copyName}
                      onChange={(e) => setCopyName(e.target.value)}
                      aria-label="Copy name"
                      placeholder="My practice rocket"
                      className="mt-1 w-full rounded px-2 py-1 text-[11.5px] outline-none"
                      style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
                    />
                  </label>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  {storagePersistent && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveCopy()}
                      className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium disabled:opacity-40"
                      style={needsSave && !savedCopy ? primary : secondary}
                    >
                      <Save size={11} aria-hidden="true" />
                      Save to library
                    </button>
                  )}
                  {storagePersistent && savedCopy && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleReopenCopy()}
                      className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-40"
                      style={needsSave ? primary : secondary}
                    >
                      <FolderOpen size={11} aria-hidden="true" />
                      Reopen saved copy
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleDownloadFile()}
                    className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-40"
                    style={!storagePersistent && needsSave ? primary : secondary}
                  >
                    <Download size={11} aria-hidden="true" />
                    Download file copy
                  </button>
                </div>

                {saveMessage && (
                  <p
                    role="status"
                    className="text-[11px]"
                    style={{ color: saveMessage.kind === 'error' ? C.bad : saveMessage.kind === 'ok' ? C.ok : C.muted }}
                  >
                    {saveMessage.text}
                  </p>
                )}

                <ul className="space-y-1">
                  <TaskRow done={Boolean(completedTasks['save-copy'])} label={storagePersistent ? 'Save a named copy' : 'Download a file copy'} />
                  {storagePersistent && <TaskRow done={Boolean(completedTasks['reopen-copy'])} label="Reopen your saved copy" />}
                </ul>

                {/* Optional continuation into the 5-chapter Feature Explorer */}
                <div className="mt-2 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
                  <div className="mb-1.5 flex items-center gap-1 text-[10.5px] font-medium" style={{ color: C.muted }}>
                    <Compass size={11} color={C.accent} aria-hidden="true" />
                    <span>Explore advanced features (optional spotlights)</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {FEATURE_CHAPTERS.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          useOnboardingStore.getState().completeTour();
                          set({ onboarding: null });
                          openFeatureExplorer(ch.id);
                        }}
                        className="rounded-full px-2 py-0.5 text-[10.5px] transition-colors hover:bg-[var(--c-hover)]"
                        style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
                      >
                        {ch.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Contextual plain-language glossary chips */}
          {currentStep.glossaryIds.length > 0 && (
            <details key={currentStep.id} className="mt-2">
              <summary className="cursor-pointer py-0.5 text-[11.5px]" style={{ color: C.muted }}>Explain terms</summary>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {currentStep.glossaryIds.map((gid) => {
                  const entry = helpEntryById(gid);
                  if (!entry) return null;
                  const open = activeGlossaryId === gid;
                  return (
                    <button
                      key={gid}
                      type="button"
                      aria-expanded={open}
                      onClick={() => setActiveGlossaryId(open ? null : gid)}
                      className="rounded-full px-2 py-0.5 text-[10.5px] transition-colors hover:bg-[var(--c-hover)]"
                      style={{
                        background: open ? `color-mix(in srgb, ${C.accent} 16%, transparent)` : C.sunken,
                        border: `1px solid ${open ? `color-mix(in srgb, ${C.accent} 45%, transparent)` : C.line}`,
                        color: open ? C.fg : C.muted,
                      }}
                    >
                      {entry.title.split(':')[0]}
                    </button>
                  );
                })}
              </div>
              {activeGlossary && (
                <div
                  className="mt-1.5 rounded-md p-2 text-[11px]"
                  style={{ background: C.sunken, border: `1px solid ${C.lineStrong}` }}
                >
                  <div className="font-medium" style={{ color: C.fg }}>{activeGlossary.title}</div>
                  <p className="mt-1 leading-relaxed" style={{ color: C.muted }}>{activeGlossary.summary}</p>
                  <button
                    type="button"
                    onClick={() => openHelpCenter({ topicId: activeGlossary.id })}
                    className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-medium hover:underline"
                    style={{ color: C.accent }}
                  >
                    <BookOpen size={10} aria-hidden="true" />
                    Read full guide in Help
                  </button>
                </div>
              )}
            </details>
          )}

          {/* Navigation footer */}
          <div className="mt-2.5 flex items-center gap-2 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
            <button
              type="button"
              onClick={pause}
              className="inline-flex items-center gap-1 text-[11px] hover:underline"
              style={{ color: C.muted }}
              title="Close for now and keep your step progress"
            >
              <Pause size={10} aria-hidden="true" />
              Pause
            </button>
            <button
              type="button"
              onClick={skip}
              className="text-[11px] hover:underline"
              style={{ color: C.dim }}
            >
              Skip tour
            </button>
            <span className="ml-auto" />
            {step > 0 && <Button small onClick={() => goTo(step - 1)}>Back</Button>}
            {step < STEPS.length - 1 ? (
              <Button small primary={!taskPending} onClick={() => goTo(step + 1)}>Next</Button>
            ) : (
              <Button small primary={!taskPending} onClick={finish}>Done</Button>
            )}
          </div>
        </SpotlightOverlay>
      )}
    </AnimatePresence>
  );
}
