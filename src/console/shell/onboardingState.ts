/**
 * Persistent onboarding, welcome-dismissal, and interface-disclosure state.
 *
 * Design rules:
 * - Welcome dismissal, guided-tour progress, and tour completion are tracked
 *   separately so closing the start screen never pretends the user finished
 *   the guided example.
 * - Legacy `astraea.workstation.toured` is still honored for welcome dismissal
 *   so existing 1.0.0 users and tests are not disrupted.
 * - If browser storage is unavailable (private mode, blocked storage), state
 *   falls back to in-memory session state and reports `storagePersistent: false`
 *   so the UI can warn the user and offer file downloads instead of silently
 *   skipping the welcome or pretending saves are durable.
 */
import { create } from 'zustand';

/** Total number of interactive steps in the guided example walkthrough. */
export const TOTAL_GUIDED_STEPS = 6;

// Use fresh keys so progress credited by an older build cannot satisfy this step.
export const GUIDED_FLIGHT_TASKS = {
  run: 'complete-new-flight',
  freshness: 'check-new-flight-freshness',
} as const;

interface HelpCenterState {
  open: boolean;
  selectedId: string | null;
  initialQuery: string;
}

export const useHelpCenter = create<HelpCenterState>(() => ({
  open: false,
  selectedId: null,
  initialQuery: '',
}));

export function openHelpCenter(options?: { topicId?: string; query?: string }): void {
  useHelpCenter.setState({
    open: true,
    selectedId: options?.topicId ?? null,
    initialQuery: options?.query ?? '',
  });
}

export function closeHelpCenter(): void {
  useHelpCenter.setState({ open: false });
}

/** Legacy 1.0.0 key kept for backward compatibility with welcome dismissal. */
export const TOURED_KEY = 'astraea.workstation.toured';
/** Alias used by StartChooser. */
export const START_SEEN_KEY = TOURED_KEY;
/** Dedicated key for structured onboarding progress and disclosure mode. */
export const ONBOARDING_STATE_KEY = 'astraea.onboarding.v1';

export type TourStatus = 'not_started' | 'in_progress' | 'completed' | 'dismissed';
export type InterfaceMode = 'essentials' | 'advanced' | 'research';
export type FeatureChapterId = 'modes' | 'motor' | 'revisions' | 'studies' | 'evidence';

interface FeatureExplorerState {
  chapter: FeatureChapterId | null;
}

export const useFeatureExplorer = create<FeatureExplorerState>(() => ({
  chapter: null,
}));

export function openFeatureExplorer(chapter: FeatureChapterId = 'modes'): void {
  useFeatureExplorer.setState({ chapter });
}

export function closeFeatureExplorer(): void {
  useFeatureExplorer.setState({ chapter: null });
}

export interface PersistedOnboardingData {
  version: 1;
  welcomeDismissed: boolean;
  tourStatus: TourStatus;
  tourStep: number;
  completedTasks: Record<string, boolean>;
  interfaceMode: InterfaceMode;
}

const DEFAULT_PERSISTED: PersistedOnboardingData = {
  version: 1,
  welcomeDismissed: false,
  tourStatus: 'not_started',
  tourStep: 0,
  completedTasks: {},
  interfaceMode: 'essentials',
};

/** Probe whether window.localStorage can actually read and write. */
export function detectPersistentStorage(): boolean {
  try {
    const probeKey = '__astraea_storage_probe__';
    window.localStorage.setItem(probeKey, '1');
    const back = window.localStorage.getItem(probeKey);
    window.localStorage.removeItem(probeKey);
    return back === '1';
  } catch {
    return false;
  }
}

function safeReadPersisted(): { data: PersistedOnboardingData; persistent: boolean } {
  const persistent = detectPersistentStorage();
  if (!persistent) {
    return { data: { ...DEFAULT_PERSISTED, completedTasks: {} }, persistent: false };
  }
  let legacySeen = false;
  try {
    legacySeen = window.localStorage.getItem(TOURED_KEY) !== null;
    const raw = window.localStorage.getItem(ONBOARDING_STATE_KEY);
    if (!raw) {
      return {
        data: {
          ...DEFAULT_PERSISTED,
          welcomeDismissed: legacySeen,
          interfaceMode: legacySeen ? 'advanced' : 'essentials',
          completedTasks: {},
        },
        persistent: true,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedOnboardingData>;
    const tourStatus: TourStatus =
      parsed.tourStatus === 'in_progress' || parsed.tourStatus === 'completed' || parsed.tourStatus === 'dismissed'
        ? parsed.tourStatus
        : 'not_started';
    const tourStep = typeof parsed.tourStep === 'number' && Number.isInteger(parsed.tourStep) && parsed.tourStep >= 0
      ? parsed.tourStep
      : 0;
    const completedTasks: Record<string, boolean> = {};
    if (parsed.completedTasks && typeof parsed.completedTasks === 'object') {
      for (const [k, v] of Object.entries(parsed.completedTasks)) {
        if (v === true) completedTasks[k] = true;
      }
    }
    const interfaceMode: InterfaceMode = parsed.interfaceMode === 'essentials' || parsed.interfaceMode === 'research' ? parsed.interfaceMode : 'advanced';
    return {
      data: {
        version: 1,
        welcomeDismissed: Boolean(parsed.welcomeDismissed) || legacySeen,
        tourStatus,
        tourStep,
        completedTasks,
        interfaceMode,
      },
      persistent: true,
    };
  } catch {
    return {
      data: { ...DEFAULT_PERSISTED, welcomeDismissed: legacySeen, interfaceMode: legacySeen ? 'advanced' : 'essentials', completedTasks: {} },
      persistent,
    };
  }
}

function safeWritePersisted(data: PersistedOnboardingData): boolean {
  try {
    window.localStorage.setItem(ONBOARDING_STATE_KEY, JSON.stringify(data));
    if (data.welcomeDismissed) {
      window.localStorage.setItem(TOURED_KEY, '1');
    }
    return true;
  } catch {
    return false;
  }
}

export interface OnboardingStoreState {
  welcomeDismissed: boolean;
  tourStatus: TourStatus;
  tourStep: number;
  completedTasks: Record<string, boolean>;
  interfaceMode: InterfaceMode;
  storagePersistent: boolean;
  /** Re-sync from localStorage (useful on mount or in tests after modifying storage). */
  syncFromStorage: () => void;
  /** Mark only the welcome dialog as dismissed (does not complete the tour). */
  dismissWelcome: () => void;
  /** Record that the guided tour is actively running at `step`. */
  setTourProgress: (step: number) => void;
  /** Pause the tour without losing progress (keeps `tourStatus: 'in_progress'`). */
  pauseTour: (step?: number) => void;
  /** Dismiss/skip the tour while preserving the last step in case the user resumes later. */
  dismissTour: (step?: number) => void;
  /** Mark the guided tour completed. */
  completeTour: () => void;
  /** Record an interactive coaching task as completed. */
  markTaskDone: (taskId: string) => void;
  /** Reset tour progress and completed tasks for a fresh run. */
  resetTourProgress: () => void;
  /** Choose how much detail the workspace presents. */
  setInterfaceMode: (mode: InterfaceMode) => void;
}

const initial = safeReadPersisted();

export const useOnboardingStore = create<OnboardingStoreState>((set, get) => {
  const persistCurrent = (patch: Partial<PersistedOnboardingData>) => {
    const cur = get();
    const next: PersistedOnboardingData = {
      version: 1,
      welcomeDismissed: patch.welcomeDismissed ?? cur.welcomeDismissed,
      tourStatus: patch.tourStatus ?? cur.tourStatus,
      tourStep: patch.tourStep ?? cur.tourStep,
      completedTasks: patch.completedTasks ?? cur.completedTasks,
      interfaceMode: patch.interfaceMode ?? cur.interfaceMode,
    };
    const ok = safeWritePersisted(next);
    set({ ...next, storagePersistent: ok });
  };

  return {
    welcomeDismissed: initial.data.welcomeDismissed,
    tourStatus: initial.data.tourStatus,
    tourStep: initial.data.tourStep,
    completedTasks: initial.data.completedTasks,
    interfaceMode: initial.data.interfaceMode,
    storagePersistent: initial.persistent,

    syncFromStorage: () => {
      const fresh = safeReadPersisted();
      set({
        welcomeDismissed: fresh.data.welcomeDismissed,
        tourStatus: fresh.data.tourStatus,
        tourStep: fresh.data.tourStep,
        completedTasks: fresh.data.completedTasks,
        interfaceMode: fresh.data.interfaceMode,
        storagePersistent: fresh.persistent,
      });
    },

    dismissWelcome: () => {
      persistCurrent({ welcomeDismissed: true });
    },

    setTourProgress: (step) => {
      persistCurrent({
        welcomeDismissed: true,
        tourStatus: 'in_progress',
        tourStep: Math.max(0, Math.floor(step)),
      });
    },

    pauseTour: (step) => {
      const cur = get();
      persistCurrent({
        welcomeDismissed: true,
        tourStatus: cur.tourStatus === 'completed' ? 'completed' : 'in_progress',
        tourStep: step !== undefined ? Math.max(0, Math.floor(step)) : cur.tourStep,
      });
    },

    dismissTour: (step) => {
      const cur = get();
      persistCurrent({
        welcomeDismissed: true,
        tourStatus: 'dismissed',
        tourStep: step !== undefined ? Math.max(0, Math.floor(step)) : cur.tourStep,
      });
    },

    completeTour: () => {
      persistCurrent({
        welcomeDismissed: true,
        tourStatus: 'completed',
      });
    },

    markTaskDone: (taskId) => {
      const cur = get();
      if (cur.completedTasks[taskId]) return;
      persistCurrent({
        completedTasks: { ...cur.completedTasks, [taskId]: true },
      });
    },

    resetTourProgress: () => {
      persistCurrent({
        tourStatus: 'not_started',
        tourStep: 0,
        completedTasks: {},
      });
    },

    setInterfaceMode: (interfaceMode) => {
      persistCurrent({ interfaceMode });
    },
  };
});

/**
 * Whether the welcome start screen should open automatically on load.
 * Reads storage live so tests that add/remove `TOURED_KEY` or clear storage
 * immediately take effect. When storage is unavailable, returns true on the
 * first check of the session rather than silently skipping the welcome.
 */
export function shouldShowWelcomeOnStart(): boolean {
  const persistent = detectPersistentStorage();
  if (!persistent) {
    const state = useOnboardingStore.getState();
    if (state.storagePersistent) {
      useOnboardingStore.setState({ storagePersistent: false });
    }
    return !state.welcomeDismissed;
  }
  useOnboardingStore.getState().syncFromStorage();
  const state = useOnboardingStore.getState();
  return !state.welcomeDismissed;
}

/**
 * Backward-compatible helper: whether the user has already dismissed the
 * welcome screen (or completed/dismissed the tour).
 */
export function hasToured(): boolean {
  return !shouldShowWelcomeOnStart();
}

/** Reset in-memory onboarding store (and optionally localStorage) for tests. */
export function resetOnboardingState(clearStorage = false): void {
  if (clearStorage) {
    try {
      window.localStorage.removeItem(TOURED_KEY);
      window.localStorage.removeItem(ONBOARDING_STATE_KEY);
    } catch {
      /* storage unavailable */
    }
  }
  const fresh = safeReadPersisted();
  useOnboardingStore.setState({
    welcomeDismissed: fresh.data.welcomeDismissed,
    tourStatus: fresh.data.tourStatus,
    tourStep: fresh.data.tourStep,
    completedTasks: fresh.data.completedTasks,
    interfaceMode: fresh.data.interfaceMode,
    storagePersistent: fresh.persistent,
  });
  useFeatureExplorer.setState({ chapter: null });
}
