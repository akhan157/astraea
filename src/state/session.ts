/**
 * Session store: UI-only state. Studio selection, unit display, viewport
 * toggles, and notifications. Never engineering content: nothing here enters
 * run keys or the project envelope. Unit choice persists in localStorage.
 */

import { create } from 'zustand';
import type { EnvironmentSelection } from '../application/candidate';
import type { BallastTarget, DesignMetrics, MotorRow, SolveResult, SweepParam, TradePoint } from '../application/tradeStudy';
import type { RocketVehicle } from '../core/types';
import type { MotorSpec } from '../propulsion/motorDatabase';
import type { SixDofOptions } from '../sim/sixDofSimulator';
import type { UnitSystem } from '../lib/quantity';
import type { StudioId } from './project';

export type { StudioId } from './project';

const UNITS_KEY = 'astraea.units.v1';

function loadUnits(): UnitSystem {
  try {
    const raw = localStorage.getItem(UNITS_KEY);
    return raw === 'imperial' ? 'imperial' : 'metric';
  } catch {
    return 'metric';
  }
}

export type PaneRegion = 'context' | 'workspace' | 'inspector';

/** Display unit system; alias so consumers can say `Units`. */
export type Units = UnitSystem;

export type ContrastMode = 'standard' | 'more';

export type ThemeMode = 'dark' | 'light';

const CONTRAST_KEY = 'astraea.contrast.v1';

const THEME_KEY = 'astraea.theme.v1';

const RESEARCH_KEY = 'astraea.research-models.v1';

function loadTheme(): ThemeMode {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/** Sync the active console theme onto `<html data-theme="...">`. */
export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = theme;
  }
}

/**
 * Research model options (legacy aero toggle, experimental candidate flight
 * model) are developer tools. Normal users see the built-up default only; the
 * options appear when this display preference is on, or when the open project
 * already carries a non-default model choice (so it is never hidden).
 */
function loadResearchMode(): boolean {
  try {
    return localStorage.getItem(RESEARCH_KEY) === 'on';
  } catch {
    return false;
  }
}

function loadContrast(): ContrastMode {
  try {
    return localStorage.getItem(CONTRAST_KEY) === 'more' ? 'more' : 'standard';
  } catch {
    return 'standard';
  }
}

interface Notice {
  id: number;
  message: string;
  tone: 'info' | 'error';
  /** ISO-8601 creation time, for the notification-history popover. */
  at: string;
}

const HISTORY_LIMIT = 50;

/**
 * The five workspaces the rail selects between. Astraea 2.0 folds the eight
 * pipeline stages into five focused workspaces:
 *   design  = airframe + motor + recovery (one authoring surface, docked tabs)
 *   aero    = chart-first coefficient workbench
 *   flight  = chart-first 6-DOF workbench, with mission and weather docked
 *   verify  = competition scorecard (rulesets, gates, Copilot advisories)
 *   build   = export gallery
 */
export type ConsoleStage = 'design' | 'aero' | 'flight' | 'verify' | 'build';

/** Pre-2.0 stage ids. Still accepted everywhere a stage is set, and routed. */
export type LegacyStage = 'mission' | 'airframe' | 'motor' | 'recovery';

/** Anything a caller may ask to navigate to (or scope freshness by). */
export type StageRef = ConsoleStage | LegacyStage;

/**
 * Where a legacy stage lives now: the workspace plus the dock tab that holds
 * its content (`storageKey` is the workspace dock's key, `tab` the tab id).
 */
export const LEGACY_STAGE_ROUTE: Record<LegacyStage, { stage: ConsoleStage; tab: string }> = {
  airframe: { stage: 'design', tab: 'mass' },
  motor: { stage: 'design', tab: 'motor' },
  recovery: { stage: 'design', tab: 'recovery' },
  mission: { stage: 'flight', tab: 'mission' },
};

export function isLegacyStage(stage: string): stage is LegacyStage {
  return stage in LEGACY_STAGE_ROUTE;
}

/** The workspace a stage reference resolves to. */
export function resolveStage(stage: StageRef): ConsoleStage {
  return isLegacyStage(stage) ? LEGACY_STAGE_ROUTE[stage].stage : stage;
}

/* ───────────── dock-tab requests (shared by every workspace dock) ───────────── */

let pendingDockTab: { storageKey: string; tabId: string } | null = null;

/** Switch a workspace's dock to a tab, whether it is mounted already or about to mount. */
export function requestDockTab(storageKey: string, tabId: string): void {
  pendingDockTab = { storageKey, tabId };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ws:dock-tab', { detail: { storageKey, tabId } }));
  }
}

/** Consume a pending request for `storageKey` if it names one of `tabIds`. */
export function takePendingDockTab(storageKey: string, tabIds: readonly string[]): string | null {
  if (pendingDockTab?.storageKey === storageKey && tabIds.includes(pendingDockTab.tabId)) {
    const id = pendingDockTab.tabId;
    pendingDockTab = null;
    return id;
  }
  return null;
}

export function clearPendingDockTab(): void {
  pendingDockTab = null;
}

/** Resolve a stage reference, issuing the dock-tab request a legacy id implies. */
function routeStage(stage: StageRef): ConsoleStage {
  if (isLegacyStage(stage)) {
    const route = LEGACY_STAGE_ROUTE[stage];
    requestDockTab(route.stage, route.tab);
    return route.stage;
  }
  return stage;
}

const LABS_KEY = 'astraea.labs.v1';

/** Labs: opt-in experimental tools (SRAD chamber, grain and recipe calculators). Default off. */
function loadLabsMode(): boolean {
  try {
    return localStorage.getItem(LABS_KEY) === 'on';
  } catch {
    return false;
  }
}

/** Confidence-mark treatment chosen in the status bar. */
export type ConfidenceStyle = 'A' | 'B';

const CONFIDENCE_KEY = 'astraea.confidence.v1';

/**
 * The A|B confidence-style experiment is over: style A ships. A stored 'B'
 * from the experiment is no longer honoured, since there is no control left to
 * switch it back.
 */
function loadConfidenceStyle(): ConfidenceStyle {
  return 'A';
}

/** Pinned trade-study design snapshot for Design A vs B comparison. */
export interface TradeVariant {
  name: string;
  vehicle: RocketVehicle;
  motor: MotorSpec;
  options: SixDofOptions;
  metrics: DesignMetrics;
  altitude: Array<[number, number]>;
  velocity: Array<[number, number]>;
  mach: Array<[number, number]>;
}

export type OverlayMetric = 'altitude' | 'velocity' | 'mach';

/** Session-persisted Trade Study state so switching tabs/stages never wipes Design A or results. */
export interface TradeStudySession {
  param: SweepParam;
  lo: number;
  hi: number;
  ballastTarget: BallastTarget;
  points: TradePoint[] | null;
  targetApogeeM: number | null;
  solved: SolveResult | null;
  motorRows: MotorRow[] | null;
  variantA: TradeVariant | null;
  variantB: TradeVariant | null;
  overlayMetric: OverlayMetric;
}

const DEFAULT_TRADE_STUDY: TradeStudySession = {
  param: 'ballastKg',
  lo: 0,
  hi: 1,
  ballastTarget: 'nose',
  points: null,
  targetApogeeM: null,
  solved: null,
  motorRows: null,
  variantA: null,
  variantB: null,
  overlayMetric: 'altitude',
};

/** Patch accepted by `setConsole`: the console shell's UI-only fields. */
export interface SessionConsolePatch extends Partial<
  Pick<SessionState, 'selectedId' | 'hoverId' | 'scrubT' | 'leftOpen' | 'rightOpen' | 'onboarding' | 'selectedGate' | 'units' | 'confidenceStyle' | 'theme'>
> {
  /** A workspace, or a pre-2.0 stage id that routes to its workspace and dock tab. */
  stage?: StageRef;
}

interface SessionState {
  studio: StudioId;
  selectStudio: (studio: StudioId) => void;
  units: UnitSystem;
  setUnits: (units: UnitSystem) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  contrast: ContrastMode;
  setContrast: (contrast: ContrastMode) => void;
  /** Show developer/research model options (display preference only). */
  researchMode: boolean;
  setResearchMode: (on: boolean) => void;
  /** Labs: experimental SRAD motor tools. Display preference only; persisted. */
  labsMode: boolean;
  setLabsMode: (on: boolean) => void;
  pane: PaneRegion;
  setPane: (pane: PaneRegion) => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  /** Live toasts (last 5, newest last). Errors persist; info auto-dismisses. */
  notices: Notice[];
  /** Notification history: newest first, capped at 50. */
  history: Notice[];
  notify: (message: string, tone?: Notice['tone']) => void;
  dismissNotice: (id: number) => void;
  clearHistory: () => void;

  /* Console shell: stage rail, selection, panels, and the confidence style. */
  stage: ConsoleStage;
  setStage: (stage: StageRef) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  hoverId: string | null;
  setHoverId: (id: string | null) => void;
  confidenceStyle: ConfidenceStyle;
  setConfidenceStyle: (style: ConfidenceStyle) => void;
  /** Flight-time cursor, seconds; null when nothing is scrubbed. */
  scrubT: number | null;
  setScrubT: (t: number | null) => void;
  leftOpen: boolean;
  setLeftOpen: (open: boolean) => void;
  rightOpen: boolean;
  setRightOpen: (open: boolean) => void;
  /** Guided-tour step, or null when the tour is closed. */
  onboarding: number | null;
  setOnboarding: (step: number | null) => void;
  selectedGate: string | null;
  setSelectedGate: (id: string | null) => void;
  /** Verify's Validation card starts closed and stays open for the session. */
  validationOpen: boolean;
  setValidationOpen: (open: boolean) => void;
  /**
   * Session-scoped E1 environment profile. Deliberately not project state: the
   * profile is a prepared atmosphere document, archived with the run that used
   * it and restored by "Load saved inputs", exactly like an imported flight log.
   */
  environmentProfile: EnvironmentSelection | null;
  setEnvironmentProfile: (profile: EnvironmentSelection | null) => void;
  /** Session-persisted Trade Study state (Design A/B, sweep results, motor ranking). */
  tradeStudy: TradeStudySession;
  setTradeStudy: (patch: Partial<TradeStudySession>) => void;
  /**
   * Batch setter for the console's chrome fields. `units` and
   * `confidenceStyle` persist; the rest is session-only.
   */
  setConsole: (patch: SessionConsolePatch) => void;
}

let noticeCounter = 0;

const initialTheme = loadTheme();
applyThemeToDocument(initialTheme);

export const useSessionStore = create<SessionState>((set, get) => ({
  studio: 'airframe',
  selectStudio: (studio) => set({ studio }),
  units: loadUnits(),
  setUnits: (units) => {
    try {
      localStorage.setItem(UNITS_KEY, units);
    } catch {
      // Display preference only; a storage failure never blocks engineering work.
    }
    set({ units });
  },
  theme: initialTheme,
  setTheme: (theme) => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Display preference only; a storage failure never blocks engineering work.
    }
    applyThemeToDocument(theme);
    set({ theme });
  },
  contrast: loadContrast(),
  setContrast: (contrast) => {
    try {
      localStorage.setItem(CONTRAST_KEY, contrast);
    } catch {
      // Display preference only; a storage failure never blocks engineering work.
    }
    set({ contrast });
  },
  researchMode: loadResearchMode(),
  setResearchMode: (researchMode) => {
    try {
      localStorage.setItem(RESEARCH_KEY, researchMode ? 'on' : 'off');
    } catch {
      // Display preference only.
    }
    set({ researchMode });
  },
  labsMode: loadLabsMode(),
  setLabsMode: (labsMode) => {
    try {
      localStorage.setItem(LABS_KEY, labsMode ? 'on' : 'off');
    } catch {
      // Display preference only.
    }
    set({ labsMode });
  },
  pane: 'workspace',
  setPane: (pane) => set({ pane }),
  paletteOpen: false,
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  helpOpen: false,
  setHelpOpen: (open) => set({ helpOpen: open }),
  historyOpen: false,
  setHistoryOpen: (open) => set({ historyOpen: open }),
  notices: [],
  history: [],
  notify: (message, tone = 'info') => {
    noticeCounter += 1;
    const notice: Notice = { id: noticeCounter, message, tone, at: new Date().toISOString() };
    set({
      notices: [...get().notices.slice(-4), notice],
      history: [notice, ...get().history].slice(0, HISTORY_LIMIT),
    });
  },
  dismissNotice: (id) => set({ notices: get().notices.filter((n) => n.id !== id) }),
  clearHistory: () => set({ history: [] }),

  stage: 'design',
  setStage: (stage) => set({ stage: routeStage(stage) }),
  selectedId: null,
  setSelectedId: (selectedId) => set({ selectedId }),
  hoverId: null,
  setHoverId: (hoverId) => set({ hoverId }),
  confidenceStyle: loadConfidenceStyle(),
  setConfidenceStyle: (confidenceStyle) => {
    try {
      localStorage.setItem(CONFIDENCE_KEY, confidenceStyle);
    } catch {
      // Display preference only.
    }
    set({ confidenceStyle });
  },
  scrubT: null,
  setScrubT: (scrubT) => set({ scrubT }),
  leftOpen: true,
  setLeftOpen: (leftOpen) => set({ leftOpen }),
  rightOpen: true,
  setRightOpen: (rightOpen) => set({ rightOpen }),
  onboarding: null,
  setOnboarding: (onboarding) => set({ onboarding }),
  selectedGate: null,
  validationOpen: false,
  setValidationOpen: (validationOpen) => set({ validationOpen }),
  environmentProfile: null,
  setEnvironmentProfile: (environmentProfile) => set({ environmentProfile }),
  tradeStudy: DEFAULT_TRADE_STUDY,
  setTradeStudy: (patch) => set((state) => ({ tradeStudy: { ...state.tradeStudy, ...patch } })),
  setSelectedGate: (selectedGate) => set({ selectedGate }),
  setConsole: (patch) => {
    if (patch.units !== undefined) get().setUnits(patch.units);
    if (patch.confidenceStyle !== undefined) get().setConfidenceStyle(patch.confidenceStyle);
    if (patch.theme !== undefined) get().setTheme(patch.theme);
    set((state) => {
      const { stage, ...next } = patch;
      delete next.units;
      delete next.confidenceStyle;
      delete next.theme;
      return { ...state, ...next, ...(stage !== undefined ? { stage: routeStage(stage) } : {}) };
    });
  },
}));
