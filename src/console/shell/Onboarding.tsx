/**
 * Interactive task-based guided example coach over the real workstation.
 *
 * Highlights one step at a time, tracks live user actions (selecting a part,
 * making a reversible edit, trying Undo, reading result freshness, inspecting
 * an unresolved check, and saving/reopening a named copy), offers plain-language
 * definitions in context, and keeps Pause, Skip, Back, and Next always available.
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Circle,
  Download,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  Save,
  Undo2,
} from 'lucide-react';
import { consoleActions, consoleSessionState, runName, runPreflight, useAnalysisStore, useCommittedRun, useWS, type StageRef } from '../store';
import { useSessionStore } from '../../state/session';
import { useProjectStore } from '../../state/project';
import { type SavedProjectSummary } from '../../state/projectLibrary';
import { saveProjectToFile, saveProjectToLibrary, openProjectFromLibrary } from '../../state/projectIo';
import { useChanges, useLiftoffStability } from '../hooks';
import { useVerificationVerdict } from '../stages/VerificationSummary';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { shortcutLabel } from '../../lib/platform';
import { helpEntryById } from './helpGlossary';
import {
  GUIDED_FLIGHT_TASKS,
  hasToured,
  openHelpCenter,
  TOTAL_GUIDED_STEPS,
  TOURED_KEY,
  useOnboardingStore,
} from './onboardingState';
import { hasUnsavedEdits, replaceDesign } from './StartChooser';

export { hasToured, TOTAL_GUIDED_STEPS, TOURED_KEY };

interface StepSpec {
  id: string;
  stage: StageRef;
  title: string;
  body: string;
  glossaryIds: string[];
  select?: (ids: string[]) => string | undefined;
}

const STEPS: StepSpec[] = [
  {
    id: 'explore',
    stage: 'mission',
    title: 'Explore a practice project',
    body: 'This is a practice copy. Choose Next to select a part and try an edit. You can pause and return from Help.',
    glossaryIds: ['six-dof', 'undo-and-safe-edits'],
  },
  {
    id: 'edit-undo',
    stage: 'airframe',
    title: 'Try a reversible edit',
    body: 'Change a number in the Inspector and press Enter. Then use Try Undo to restore it.',
    glossaryIds: ['undo-and-safe-edits', 'result-freshness'],
    select: (ids) => ids.find((i) => i.includes('fin')),
  },
  {
    id: 'freshness',
    stage: 'flight',
    title: 'Check whether results are current',
    body: '“Current” means the result matches your latest inputs. It doesn’t mean the project is saved.',
    glossaryIds: ['result-freshness', 'six-dof', 'apogee'],
  },
  {
    id: 'stability',
    stage: 'aero',
    title: 'Read the Aero charts',
    body: 'The stability readout is a single value at liftoff. The graphs below show how values change with speed. Look at the labels along the bottom of a chart.',
    glossaryIds: ['stability-margin-units', 'cg-datum-convention', 'aero-coefficients'],
  },
  {
    id: 'verify',
    stage: 'verify',
    title: 'Find an unresolved check in Verify',
    body: 'Open a check to read its explanation. Unknown means information is missing or the result is outdated.',
    glossaryIds: ['check-statuses', 'rail-exit-speed'],
  },
  {
    id: 'save-reopen',
    stage: 'design',
    title: 'Name a copy, save & reopen it',
    body: 'Save to this browser’s library. You can reopen the copy here or from Project dashboard.',
    glossaryIds: ['saving-and-storage'],
  },
];

/** Launch the guided example safely (asks before replacing unsaved edits). */
export function startGuidedExample(options?: { restart?: boolean }): void {
  const startAtZero = () => {
    if (options?.restart) useOnboardingStore.getState().resetTourProgress();
    useOnboardingStore.getState().setTourProgress(0);
    consoleSessionState().set({ onboarding: 0, stage: 'design', selectedId: null });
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
  });
}

function TaskRow({ done, label, detail }: { done: boolean; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-2 text-[12px]">
      {done ? (
        <CheckCircle2 size={14} color={C.ok} className="mt-0.5 shrink-0" aria-hidden="true" />
      ) : (
        <Circle size={14} color={C.dim} className="mt-0.5 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1">
        <span style={{ color: done ? C.ok : C.fg, fontWeight: done ? 500 : 400 }}>{label}</span>
        {detail && <span className="block text-[11px]" style={{ color: C.dim }}>{detail}</span>}
      </span>
    </li>
  );
}

export function Onboarding() {
  const [triedTime, setTriedTime] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const step = useWS((s) => s.onboarding);
  useEffect(() => { setMinimized(false); setTriedTime(false); }, [step]);
  const set = useWS((s) => s.set);
  const stage = useWS((s) => s.stage);
  const inspectorOpen = useWS(s => s.rightOpen);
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
      setAnnouncement('Edit applied live. Now try Undo to reverse it.');
    } else if (previousTop === practiceEdit.current) {
      practiceEdit.current = undefined;
    }
    setHasPracticeUndo(practiceEdit.current === top && top !== undefined);
  }), [markTaskDone]);

  useEffect(() => useAnalysisStore.subscribe((current, previous) => {
    const flight = current.records.flight;
    if (useSessionStore.getState().onboarding === 2 && flight?.status === 'running' &&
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

    if (step === 1 && selectedId) {
      record('select-part', 'Part selected. Try editing a value in the Inspector.');
    }

    if (step === 2 && committed && flightToken !== undefined && flightToken === guidedFlightToken.current) {
      record(GUIDED_FLIGHT_TASKS.run, 'Your new flight run completed.');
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
    set({ onboarding: clamped, stage: st.stage, ...(sel ? { selectedId: sel } : {}) });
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
      const status = await openProjectFromLibrary(savedCopy);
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

  const currentStep = step !== null ? STEPS[Math.min(step, STEPS.length - 1)] : null;
  const activeGlossary = activeGlossaryId ? helpEntryById(activeGlossaryId) : undefined;
  const firstUnresolved =
    gates.find((g) => g.status === 'fail')
    ?? gates.find((g) => g.status === 'invalid')
    ?? gates.find((g) => g.status === 'unknown')
    ?? gates.find((g) => g.status === 'caution')
    ?? null;
  const needsRun = !completedTasks[GUIDED_FLIGHT_TASKS.freshness] || changes.length > 0 || !committed;
  const needsInspection = firstUnresolved && !completedTasks['inspect-check'] && selectedGateId === null;
  const needsSave = storagePersistent ? !completedTasks['reopen-copy'] : !completedTasks['save-copy'];
  const taskPending = (step === 1 && (!completedTasks['try-undo'] || hasPracticeUndo))
    || (step === 2 && (running || needsRun))
    || (step === 3 && !completedTasks['review-aero'])
    || (step === 4 && !!needsInspection)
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

  return (
    <AnimatePresence>
      {step !== null && currentStep && minimized && (
        <div
          data-guided-tour-minimized=""
          className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-xs"
          style={{ background: C.raised, borderBottom: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          <span className="truncate" style={{ color: C.muted }}>
            <span className="font-geist-mono font-medium" style={{ color: C.accent }}>Step {step + 1} / {STEPS.length}</span> · {currentStep.title}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMinimized(false)}
              className="rounded px-2.5 py-1 text-xs font-medium hover:bg-[var(--c-hover)]"
              style={{ color: C.fg, border: `1px solid ${C.lineStrong}` }}
            >
              Show guide · Step {step + 1} of {STEPS.length}
            </button>
            <button type="button" onClick={pause} className="text-[11.5px] hover:underline" style={{ color: C.muted }}>
              Pause
            </button>
          </div>
        </div>
      )}
      {step !== null && currentStep && !minimized && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.15 }}
          role="dialog"
          data-guided-tour=""
          aria-label="Guided tour"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              pause();
            }
          }}
          className="shrink-0 max-h-[42%] overflow-y-auto px-4 py-3 thin-scroll"
          style={{ background: C.raised, borderBottom: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          {/* Screen-reader live region for task acknowledgements */}
          <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>

          <div className="mx-auto max-w-[1160px]">
          {/* Progress header */}
          <div className="mb-2 flex items-center gap-2">
            <span className="font-geist-mono text-[11px] font-medium" style={{ color: C.accent }}>
              Step {step + 1} / {STEPS.length}
            </span>
            <div className="flex max-w-[260px] flex-1 gap-1" role="group" aria-label="Tour steps">
              {STEPS.map((st, i) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => goTo(i)}
                  aria-label={`Step ${i + 1}: ${st.title}`}
                  aria-current={i === step ? 'step' : undefined}
                  className="h-1.5 flex-1 rounded-full transition-colors"
                  style={{ background: i <= step ? C.accent : C.lineStrong }}
                />
              ))}
            </div>
            <span className="ml-auto" />
            <button type="button" onClick={() => setMinimized(true)}
              className="rounded px-2 py-1 text-xs hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.muted }}>Minimize</button>
          </div>

          <div className={step === 0 ? '' : 'grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(280px,440px)] lg:items-start'}>
          <div>
          {/* Title & explanation */}
          <div className="text-[14px] font-semibold" style={{ color: C.fg }}>{step === 5 && !storagePersistent ? 'Download a copy' : currentStep.title}</div>
          <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: C.muted }}>{step === 5 && !storagePersistent ? 'Keep a copy on this device. Use Import a file to open it again.' : currentStep.body}</p>
          </div>

          <div>
          {/* Interactive step-specific tasks */}
          {step === 1 && (
            <div className="rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              <div className="mb-1.5 text-[10.5px] font-medium tracking-wide uppercase" style={{ color: C.dim }}>Try it now</div>
              <ul className="space-y-1.5">
                <TaskRow done={Boolean(completedTasks['select-part'] || selectedId)} label="Select a part (fin set is highlighted)" />
                <TaskRow done={Boolean(completedTasks['make-edit'])} label="Change any value in the Inspector" detail="Updates the 3D view and stability immediately" />
                <TaskRow done={Boolean(completedTasks['try-undo'])} label={`Reverse your edit with Undo (${shortcutLabel('undo')})`} />
              </ul>
              {completedTasks['make-edit'] && !completedTasks['try-undo'] && !hasPracticeUndo && (
                <p className="mt-2 text-[11px]" style={{ color: C.dim }}>
                  Your earlier edit is recorded. Make a new Inspector edit to practice Undo in this session.
                </p>
              )}
              <div className="mt-2 flex items-center gap-2">
                {selectedId && !inspectorOpen && !hasPracticeUndo && !completedTasks['try-undo'] && (
                  <Button primary onClick={() => set({ rightOpen: true, leftOpen: false })}>Open inspector</Button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (practiceEdit.current && practiceEdit.current === useProjectStore.getState().past.at(-1)) undo();
                  }}
                  disabled={!canUndo || !hasPracticeUndo}
                  className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11.5px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-40"
                  style={hasPracticeUndo ? primary : secondary}
                >
                  <Undo2 size={12} aria-hidden="true" />
                  Try Undo
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-2 rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              <div className="flex items-center gap-2 text-[12px]">
                {running ? (
                  <Loader2 size={12} className="animate-spin shrink-0" color={C.accent} aria-hidden="true" />
                ) : (
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: freshnessLabel.tone }} />
                )}
                <span style={{ color: C.fg }}>
                  Flight status: <strong style={{ color: freshnessLabel.tone }}>{freshnessLabel.label}</strong>
                </span>
              </div>
              {committed && !running && !completedTasks[GUIDED_FLIGHT_TASKS.run] && (
                <p className="text-[11px]" style={{ color: C.dim }}>The result above was already here. Run again to see the run number change.</p>
              )}
              <ul className="space-y-1.5">
                <TaskRow done={Boolean(completedTasks[GUIDED_FLIGHT_TASKS.run])} label={`Run a 6-DOF flight (${shortcutLabel('run')})`} />
                <TaskRow done={Boolean(completedTasks[GUIDED_FLIGHT_TASKS.freshness])} label="Check that the new results match your design" />
              </ul>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={!canRunNow}
                  onClick={() => { set({ stage: 'flight' }); void run(); }}
                  className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11.5px] font-medium disabled:opacity-40"
                  style={needsRun ? primary : secondary}
                >
                  <Play size={11} fill="currentColor" aria-hidden="true" />
                  {running ? 'Running…' : 'Run simulation'}
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="rounded-lg p-2.5 text-[12px]" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: C.muted }}>Current liftoff stability:</span>
                <span className="font-geist-mono font-medium" style={{ color: C.fg }}>
                  {liftoff && Number.isFinite(liftoff.margin.value)
                    ? `${liftoff.margin.value.toFixed(2)} cal`
                    : 'Calculating…'}
                </span>
              </div>
              <p className="mt-2 font-medium">What does the horizontal axis show?</p>
              <div className="mt-2 flex gap-2">
                <Button small onClick={() => {
                  markTaskDone('review-aero');
                  setTriedTime(false);
                }}>Speed (Mach)</Button>
                <Button small onClick={() => setTriedTime(true)} disabled={Boolean(completedTasks['review-aero'])}>Time (seconds)</Button>
              </div>
              <p role="status" className="mt-1 text-[11.5px]" style={{ color: C.muted }}>
                {triedTime ? 'Time is on the Flight timeline. Look for Mach along the bottom here.'
                  : completedTasks['review-aero'] ? 'Correct. Speed increases from left to right. The vertical axis shows the quantity named above each chart.'
                  : 'Choose an answer or use Next to continue.'}
              </p>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-2 rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              <div className="text-[12px]" style={{ color: C.fg }}>
                {verdict.title}
              </div>
              <ul className="space-y-1.5">
                <TaskRow
                  done={Boolean(completedTasks['inspect-check'] || selectedGateId !== null)}
                  label="Select an unresolved check to see why and how to fix it"
                />
              </ul>
              {firstUnresolved && (
                <button
                  type="button"
                  onClick={() => {
                    set({ stage: 'verify', selectedGate: firstUnresolved.key });
                    markTaskDone('inspect-check');
                    setAnnouncement(`Inspecting check: ${firstUnresolved.label}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11.5px] font-medium hover:bg-[var(--c-hover)]"
                  style={needsInspection ? primary : secondary}
                >
                  Inspect “{firstUnresolved.label}” ({firstUnresolved.status})
                </button>
              )}
            </div>
          )}

          {step === 5 && (
            <div className="space-y-2.5 rounded-lg p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              {!storagePersistent && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded p-2 text-[11.5px]"
                  style={{ background: `color-mix(in srgb, ${C.changed} 14%, transparent)`, color: C.changed }}
                >
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    Browser storage is temporary in this session. Your project stays marked unsaved — download a file copy below to keep it.
                  </span>
                </div>
              )}

              {storagePersistent && (
                <label className="block">
                  <span className="block text-[11px] font-medium" style={{ color: C.muted }}>Name your copy</span>
                  <input
                    type="text"
                    value={copyName}
                    onChange={(e) => setCopyName(e.target.value)}
                    aria-label="Copy name"
                    placeholder="My practice rocket"
                    className="mt-1 w-full rounded px-2.5 py-1.5 text-[12px] outline-none"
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
                    className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[11.5px] font-medium disabled:opacity-40"
                    style={needsSave && !savedCopy ? primary : secondary}
                  >
                    <Save size={12} aria-hidden="true" />
                    Save to library
                  </button>
                )}
                {storagePersistent && savedCopy && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleReopenCopy()}
                    className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[11.5px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-40"
                    style={needsSave ? primary : secondary}
                  >
                    <FolderOpen size={12} aria-hidden="true" />
                    Reopen saved copy
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleDownloadFile()}
                  className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[11.5px] font-medium hover:bg-[var(--c-hover)] disabled:opacity-40"
                  style={!storagePersistent && needsSave ? primary : secondary}
                >
                  <Download size={12} aria-hidden="true" />
                  Download file copy
                </button>
              </div>

              {saveMessage && (
                <p
                  role="status"
                  className="text-[11.5px]"
                  style={{ color: saveMessage.kind === 'error' ? C.bad : saveMessage.kind === 'ok' ? C.ok : C.muted }}
                >
                  {saveMessage.text}
                </p>
              )}

              <ul className="space-y-1">
                <TaskRow
                  done={Boolean(completedTasks['save-copy'])}
                  label={storagePersistent ? 'Save a named copy' : 'Download a file copy'}
                />
                {storagePersistent && (
                  <TaskRow done={Boolean(completedTasks['reopen-copy'])} label="Reopen your saved copy" />
                )}
              </ul>
            </div>
          )}

          </div>
          </div>

          {/* Contextual plain-language glossary chips */}
          {currentStep.glossaryIds.length > 0 && (
            <details key={currentStep.id} className="mt-2">
              <summary className="cursor-pointer py-1 text-xs" style={{ color: C.muted }}>Explain terms</summary>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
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
                      className="rounded-full px-2 py-0.5 text-[11px] transition-colors hover:bg-[var(--c-hover)]"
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
                  className="mt-2 rounded-md p-2.5 text-[11.5px]"
                  style={{ background: C.sunken, border: `1px solid ${C.lineStrong}` }}
                >
                  <div className="font-medium" style={{ color: C.fg }}>{activeGlossary.title}</div>
                  <p className="mt-1 leading-relaxed" style={{ color: C.muted }}>{activeGlossary.summary}</p>
                  <button
                    type="button"
                    onClick={() => openHelpCenter({ topicId: activeGlossary.id })}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium hover:underline"
                    style={{ color: C.accent }}
                  >
                    <BookOpen size={11} aria-hidden="true" />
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
              className="inline-flex items-center gap-1 text-[11.5px] hover:underline"
              style={{ color: C.muted }}
              title="Close for now and keep your step progress"
            >
              <Pause size={11} aria-hidden="true" />
              Pause
            </button>
            <button
              type="button"
              onClick={skip}
              className="text-[11.5px] hover:underline"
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
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
