/**
 * Neon 4: what you are changing sits next to what it affects. A picture opens
 * where it helps and folds away where numbers need the room, decided per tab.
 */
import '../frontends.css';
import './neon4.css';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Scale,
} from 'lucide-react';
import { BrandMark, HelpMenu, useRunStatus } from '../../console/shell/Shell';
import { PartsTree } from '../../console/shell/PartsTree';
import { PartInspector } from '../../console/shell/Inspector';
import { ProjectMenu, SaveControl, VehicleNameField } from '../../console/shell/ProjectChrome';
import { WorkspaceContext } from '../../console/shell/WorkspaceContext';
import { useVerificationVerdict } from '../../console/stages/VerificationSummary';
import { useWS } from '../../console/store';
import {
  DisplayMenu,
  FrontendShell,
  OPEN_PLACE,
  RunButton,
  RunState,
  SearchButton,
  SmallWindowGuard,
  Splitter,
  TemporarySession,
  UndoRedo,
} from '../shared';
import { TOOL, type ToolId } from '../tools';
import { noteNoTool, noteVisibleStage, noteVisibleTool, useToolLinks } from '../navigation';
import { useCompareRequest } from '../compare';
import { ChartsAndEvents, Checks, Descent, Exports, LaunchCard, ModelAndAssumptions, Packing, Results, type OpenPanel } from './Panels';
import { ReviewStability } from './ReviewStability';
import { StagePane, TelemetryDock } from './StagePane';
import { STAGE_VIEW_IDS, besideByDefault, visualFor, type StageView } from './layout';
import {
  WORKFLOW_PHASES,
  WORKFLOW_STEPS,
  homeOf,
  linkTarget,
  panelAbout,
  panelName,
  phaseOf,
  stepIndexOf,
  stepOf,
  toolOf,
  type PanelId,
  type StepId,
} from './workflow';

const STORAGE_KEY = 'fe.neon4.v1';
const SPINE_WIDE = 160;
const SPINE_COMPACT = 52;
const MIN_DRAWER = 340;
const DEFAULT_DRAWER = 540;
const SMALL_WINDOW_WIDTH = 720;

interface SavedLayout {
  /** The picture chosen by hand on a tab. */
  views: Partial<Record<PanelId, StageView>>;
  drawerWidth: number;
  compactSpine: boolean;
  treePct: number;
  /** Tabs where the picture was opened or folded away by hand. */
  beside: Partial<Record<PanelId, boolean>>;
}

export type PanelBodies = Partial<Record<PanelId, ComponentType<{ open: OpenPanel }>>>;
/** Flightline is Neon 4 with some panels of its own. */
export const PanelsContext = createContext<PanelBodies>({});

/** Panels Neon 4 lays out itself. Everything else is the shared tool. */
const OWN: PanelBodies = {
  packing: Packing, recovery: Descent, results: Results, timeline: ChartsAndEvents, 'model-history': ModelAndAssumptions, checks: Checks, exports: Exports, card: LaunchCard,
};
/** Steps where the stability of the rocket is something you can act on. */
const STABILITY_STEPS: readonly StepId[] = ['parts', 'weight', 'motor', 'aero', 'checks'];

function readSavedLayout(): SavedLayout {
  const fallback: SavedLayout = {
    views: {},
    drawerWidth: DEFAULT_DRAWER,
    compactSpine: false,
    treePct: 40,
    beside: {},
  };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<SavedLayout>;
    return {
      views: Object.fromEntries(Object.entries(raw.views ?? {}).filter(([, v]) => STAGE_VIEW_IDS.includes(v))),
      drawerWidth: typeof raw.drawerWidth === 'number' && Number.isFinite(raw.drawerWidth) ? raw.drawerWidth : fallback.drawerWidth,
      compactSpine: typeof raw.compactSpine === 'boolean' ? raw.compactSpine : fallback.compactSpine,
      treePct: typeof raw.treePct === 'number' && Number.isFinite(raw.treePct) ? Math.max(24, Math.min(68, raw.treePct)) : fallback.treePct,
      beside: raw.beside && typeof raw.beside === 'object' ? raw.beside : {},
    };
  } catch {
    return fallback;
  }
}

const PLACE_KEYWORDS: Partial<Record<PanelId, string>> = {
  thermal: 'thermal heating aerothermal stagnation temperature heat',
  evidence: 'flight logs validation altimeter gpx csv drag calibration coast fit',
  results: 'flight playback 3d trajectory apogee results summary',
};
/** Every tab by name, plus Events, which lives in a tab with the charts. */
const PLACES = [...WORKFLOW_STEPS.flatMap((s) => s.panels), 'events' as const].map((id) => ({
  id,
  label: panelName(id),
  about: panelAbout(id),
  keywords: PLACE_KEYWORDS[id],
}));

export default function Neon4() {
  return (
    <FrontendShell id="neon4" places={PLACES}>
      {(openPalette) => <Neon4Body openPalette={openPalette} />}
    </FrontendShell>
  );
}

function Neon4Body({ openPalette }: { openPalette: () => void }) {
  const s = useWS();
  const replaced = useContext(PanelsContext);
  const runStatus = useRunStatus();
  const { counts: checkCounts } = useVerificationVerdict();

  const [saved] = useState(readSavedLayout);
  const [views, setViews] = useState(saved.views);
  const [drawerWidth, setDrawerWidth] = useState(saved.drawerWidth);
  const [compactSpine, setCompactSpine] = useState(saved.compactSpine);
  const [beside, setBeside] = useState(saved.beside);
  const [treePct, setTreePct] = useState(saved.treePct);
  const partsSplitRef = useRef<HTMLDivElement>(null);
  const [winWidth, setWinWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440));
  const [smallDismissed, setSmallDismissed] = useState(false);
  const [activePanel, setActivePanel] = useState<PanelId | null>('parts');
  const [lastPanelByStep, setLastPanelByStep] = useState<Partial<Record<StepId, PanelId>>>({});

  useEffect(() => {
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ views, drawerWidth, compactSpine, treePct, beside }),
      );
    } catch {
      /* layout persistence only */
    }
  }, [views, drawerWidth, compactSpine, treePct, beside]);

  const openPanel = useCallback((asked: PanelId) => {
    const id = homeOf(asked);
    const step = stepOf(id);
    setActivePanel(id);
    setLastPanelByStep((prev) => ({ ...prev, [step.id]: id }));
    if (asked === 'events') requestAnimationFrame(() => document.getElementById('nn-events')?.scrollIntoView({ block: 'start' }));
  }, []);

  const openTool = useCallback((id: ToolId) => {
    openPanel(id);
  }, [openPanel]);

  useEffect(() => {
    const onPlace = (e: Event) => openPanel((e as CustomEvent<PanelId>).detail);
    window.addEventListener(OPEN_PLACE, onPlace);
    return () => window.removeEventListener(OPEN_PLACE, onPlace);
  }, [openPanel]);

  const closePanel = useCallback(() => {
    setActivePanel(null);
  }, []);

  const openFlight3D = useCallback(() => {
    openPanel('results');
    setBeside((b) => ({ ...b, results: true }));
    setViews((all) => ({ ...all, results: 'flight' }));
  }, [openPanel]);

  // Honor links inside panels, the command palette, Help, and number keys 1-5.
  useToolLinks(useCallback((id: ToolId) => openPanel(linkTarget(id)), [openPanel]), openFlight3D);

  useEffect(() => {
    if (activePanel === null) return noteNoTool();
    if (activePanel === 'parts') noteVisibleStage('design');
    else noteVisibleTool(toolOf(activePanel));
  }, [activePanel]);

  // Keyboard shortcut '[' toggles the active tool drawer closed/reopened.
  const [lastOpened, setLastOpened] = useState<PanelId>('parts');
  useEffect(() => {
    if (activePanel !== null) setLastOpened(activePanel);
  }, [activePanel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        target?.closest?.('input, textarea, select, [role="dialog"], [contenteditable="true"]')
      ) {
        return;
      }
      if (e.key === '[') {
        e.preventDefault();
        setActivePanel((cur) => (cur === null ? lastOpened : null));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lastOpened]);

  // Enforce the fixed rule: left side (spine + drawer + 1px splitter) <= 50% of window on desktop.
  // Below 720px (after "Continue anyway"), fall back to a compact single-pane layout so neither
  // the tool drawer nor the 3D stage is ever pushed off-screen.
  const isSmallWindow = winWidth < SMALL_WINDOW_WIDTH;
  const effectiveCompactSpine = isSmallWindow || compactSpine;
  const spineWidth = effectiveCompactSpine ? SPINE_COMPACT : SPINE_WIDE;
  const maxDrawer = Math.max(MIN_DRAWER, Math.floor(winWidth * 0.5) - spineWidth - 1);
  const effectiveDrawer = Math.min(Math.max(drawerWidth, Math.min(MIN_DRAWER, maxDrawer)), maxDrawer);

  const activeStep = activePanel === null ? null : stepOf(activePanel);
  const split = !isSmallWindow && activePanel !== null && (beside[activePanel] ?? besideByDefault(activePanel));
  // With the tools hidden, the picture stays the one you were looking at.
  const viewPanel = activePanel ?? lastOpened;
  const view = views[viewPanel] ?? visualFor(viewPanel);
  const setView = (v: StageView) => setViews((all) => ({ ...all, [viewPanel]: v }));
  const picture = view === 'flight' ? '3D flight' : view === 'inside' ? 'inside view' : 'rocket';
  const showBeside = (on: boolean) => { if (activePanel) setBeside((b) => ({ ...b, [activePanel]: on })); };
  // Comparing a revision happens on the rocket, so bring it up first.
  const compareId = useCompareRequest((c) => c.id);
  useEffect(() => {
    if (compareId !== null && activePanel) setBeside((b) => ({ ...b, [activePanel]: true }));
  }, [compareId, activePanel]);
  // Until a part is picked the list has the whole height. Then the picked row is kept in sight above its settings.
  const picked = s.design.vehicle.components.some((c) => c.id === s.selectedId) ? s.selectedId : null;
  useEffect(() => {
    if (activePanel !== 'parts' || picked === null) return;
    const tree = partsSplitRef.current?.querySelector('.nn-parts-tree');
    const show = () => tree?.querySelector('[role="treeitem"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    show();
    if (!tree) return;
    const watch = new ResizeObserver(show);
    watch.observe(tree);
    return () => watch.disconnect();
  }, [activePanel, picked]);
  const activeStepIdx = activeStep ? stepIndexOf(activeStep.id) : -1;
  const prevStep = activeStepIdx > 0 ? WORKFLOW_STEPS[activeStepIdx - 1] : null;
  const nextStep = activeStepIdx >= 0 && activeStepIdx < WORKFLOW_STEPS.length - 1 ? WORKFLOW_STEPS[activeStepIdx + 1] : null;

  const Body: ComponentType<{ open: OpenPanel }> | null = activePanel === null || activePanel === 'parts' ? null : replaced[activePanel] ?? OWN[activePanel] ?? (TOOL[toolOf(activePanel)].Body as ComponentType<{ open: OpenPanel }>);
  const partCount = s.design.vehicle.components.length;

  const groupedSteps = useMemo(
    () =>
      WORKFLOW_PHASES.map((phase) => ({
        phase,
        steps: WORKFLOW_STEPS.filter((st) => st.phase === phase.id),
      })),
    [],
  );

  const renderBadge = (stepId: StepId) => {
    if (stepId === 'parts') {
      return (
        <span
          className="nn-rail-count font-geist-mono tnum"
          data-empty={partCount === 0 || undefined}
          title={partCount === 0 ? 'No parts yet' : `${partCount} parts`}
        >
          {partCount}
        </span>
      );
    }
    if (stepId === 'flight') {
      return (
        <span
          className="nn-rail-dot"
          data-tone={runStatus.tone}
          title={runStatus.long}
          aria-hidden="true"
        />
      );
    }
    if (stepId === 'checks') {
      if (checkCounts.fail > 0) {
        return (
          <span
            className="nn-rail-count nn-rail-fail font-geist-mono tnum"
            title={`${checkCounts.fail} failing check${checkCounts.fail === 1 ? '' : 's'}`}
          >
            {checkCounts.fail}
          </span>
        );
      }
      if (checkCounts.caution > 0) {
        return (
          <span
            className="nn-rail-dot"
            data-tone="changed"
            title={`${checkCounts.caution} caution${checkCounts.caution === 1 ? '' : 's'}`}
            aria-hidden="true"
          />
        );
      }
    }
    return null;
  };

  if (isSmallWindow && !smallDismissed) {
    return <SmallWindowGuard onContinue={() => setSmallDismissed(true)} />;
  }

  return (
    <div className="nn" data-compact-spine={effectiveCompactSpine || undefined} data-narrow={isSmallWindow || undefined} data-drawer-open={activePanel !== null || undefined}>
      <button type="button" className="fe-skip" onClick={() => document.getElementById('nn-stage')?.focus()}>
        Skip to visual stage
      </button>

      <header className="nn-top">
        <span className="nn-brand">
          <BrandMark />
          <span className="nn-brand-name">Astraea</span>
        </span>
        <span className="nn-top-sep" aria-hidden="true" />
        <VehicleNameField />
        <SaveControl />
        <ProjectMenu />
        <UndoRedo />
        <SearchButton onOpen={openPalette} label="Search or type…" />
        <TemporarySession />
        <DisplayMenu themeLabel="Theme" />
        <HelpMenu roomy />
        <span className="fe-runbar nn-runbar">
          <RunState />
          <RunButton />
        </span>
      </header>

      <div className="nn-workspace">
        <nav
          className="nn-spine thin-scroll"
          aria-label="Workflow steps"
          style={{ width: spineWidth }}
        >
          <div className="nn-spine-list">
            {groupedSteps.map(({ phase, steps }) => (
              <section key={phase.id} className="nn-phase" aria-label={phase.label}>
                <h2 className="nn-phase-heading" title={phase.label}>
                  {effectiveCompactSpine ? phase.label.slice(0, 1) : phase.label}
                </h2>
                <ul>
                  {steps.map((step) => {
                    const Icon = step.icon;
                    const active = activeStep?.id === step.id;
                    const openThis = () => {
                      if (!active) openPanel(lastPanelByStep[step.id] ?? step.panels[0]);
                    };
                    return (
                      <li key={step.id}>
                        <button
                          type="button"
                          className="nn-step-btn"
                          data-step={step.id}
                          aria-pressed={active}
                          title={`${step.label} — ${step.about}`}
                          onClick={openThis}
                        >
                          <Icon size={15} className="nn-step-icon" aria-hidden="true" />
                          {!effectiveCompactSpine && <span className="nn-step-label">{step.label}</span>}
                          {!effectiveCompactSpine && renderBadge(step.id)}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>

          {!isSmallWindow && (
            <div className="nn-spine-foot">
              <button
                type="button"
                className="nn-spine-toggle"
                aria-label={compactSpine ? 'Expand workflow labels' : 'Collapse workflow labels'}
                title={compactSpine ? 'Show step names' : 'Compact rail (more room for tools)'}
                onClick={() => setCompactSpine((c) => !c)}
              >
                {compactSpine ? <PanelLeftOpen size={15} aria-hidden="true" /> : <PanelLeftClose size={15} aria-hidden="true" />}
                {!compactSpine && <span>Compact menu</span>}
              </button>
            </div>
          )}
        </nav>

        <div className="nn-main">
        <div className="nn-panes">
        {activePanel !== null && activeStep !== null && (
          <>
            <section
              className="nn-drawer"
              style={split ? { width: effectiveDrawer } : undefined}
              data-wide={!split || undefined}
              aria-label={panelName(activePanel)}
              data-step-open={activeStep.id}
            >
              <header className="nn-drawer-head">
                <div className="nn-drawer-kicker">
                  <h2 className="nn-drawer-title">{panelName(activePanel)}</h2>
                  <span className="nn-step-of" title={phaseOf(activeStep.phase).label}>Step {activeStepIdx + 1} of {WORKFLOW_STEPS.length}</span>
                  <div className="nn-drawer-actions">
                    <button
                      type="button"
                      className="ws-icon-btn fe-icon"
                      disabled={!prevStep}
                      aria-label={prevStep ? `Previous step: ${prevStep.label}` : 'No previous step'}
                      title={prevStep ? `Back to ${prevStep.label}` : undefined}
                      onClick={() => prevStep && openPanel(lastPanelByStep[prevStep.id] ?? prevStep.panels[0])}
                    >
                      <ChevronLeft size={14} aria-hidden="true" />
                    </button>
                    {STABILITY_STEPS.includes(activeStep.id) && <ReviewStability open={openPanel} />}
                    {nextStep && (
                      <button type="button" className="ws-ghost fe-text-btn nn-next" title={nextStep.about} onClick={() => openPanel(lastPanelByStep[nextStep.id] ?? nextStep.panels[0])}>
                        Next: {nextStep.label}
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    )}
                    {!isSmallWindow && (
                      <button type="button" className="ws-ghost fe-text-btn nn-hide" title={split ? `Give ${panelName(activePanel)} the whole width` : `Put the ${picture} beside ${panelName(activePanel)}`} onClick={() => showBeside(!split)}>
                        {split ? <PanelRightClose size={14} aria-hidden="true" /> : <PanelRightOpen size={14} aria-hidden="true" />}
                        {split ? 'Full width' : `Show ${picture}`}
                      </button>
                    )}
                    {(split || isSmallWindow) && (
                      <button type="button" className="ws-ghost fe-text-btn nn-hide" title={isSmallWindow ? `Show the ${picture} ([)` : 'Give the picture the whole window ([)'} onClick={closePanel}>
                        <PanelLeftClose size={14} aria-hidden="true" />
                        {isSmallWindow ? `Show ${picture}` : 'Hide tools'}
                      </button>
                    )}
                  </div>
                </div>

                <p className="nn-drawer-about">{panelAbout(activePanel)}</p>

                {activeStep.panels.length > 1 && (
                  <div className="nn-subtabs" role="group" aria-label={`Tools in ${activeStep.label}`}>
                    {activeStep.panels.map((pid) => (
                      <button
                        key={pid}
                        type="button"
                        className="nn-subtab"
                        data-tool-link={pid}
                        aria-pressed={activePanel === pid}
                        title={panelAbout(pid)}
                        onClick={() => openPanel(pid)}
                      >
                        {panelName(pid)}
                      </button>
                    ))}
                  </div>
                )}

                {activeStep.id === 'build' && (
                  <button
                    type="button"
                    className="nn-asbuilt-link"
                    onClick={() => openPanel('mass')}
                  >
                    <Scale size={12} aria-hidden="true" />
                    Weighed the built rocket? Enter scale measurements in Weight &amp; CG
                  </button>
                )}
              </header>

              {activePanel !== 'parts' && <WorkspaceContext />}

              {Body ? (
                <div key={activePanel} className="nn-drawer-body thin-scroll fe-flow" data-tool={activePanel}>
                  <Body open={openPanel} />
                </div>
              ) : (
                <div ref={partsSplitRef} className="nn-parts-split" data-picked={picked !== null || undefined}>
                  <div className="nn-parts-tree" style={picked === null ? undefined : { flexBasis: `${treePct}%` }}>
                    <PartsTree />
                  </div>
                  {picked !== null && <><Splitter
                    label="Resize parts list and settings"
                    axis="y"
                    min={130}
                    max={Math.max(220, Math.round((partsSplitRef.current?.clientHeight ?? 600) * 0.68))}
                    value={Math.round((treePct / 100) * (partsSplitRef.current?.clientHeight ?? 600))}
                    onChange={(px) => {
                      const total = Math.max(1, partsSplitRef.current?.clientHeight ?? 600);
                      setTreePct(Math.max(22, Math.min(68, Math.round((px / total) * 100))));
                    }}
                  />
                  <div className="nn-parts-inspector">
                    <PartInspector />
                  </div></>}
                </div>
              )}
            </section>

            {split && <Splitter
              label="Resize tool drawer"
              axis="x"
              min={Math.min(MIN_DRAWER, maxDrawer)}
              max={maxDrawer}
              value={effectiveDrawer}
              onChange={setDrawerWidth}
            />}
          </>
        )}

        {(split || activePanel === null) && <StagePane
          view={view}
          setView={setView}
          activePanel={activePanel}
          openPanel={openPanel}
          openTool={openTool}
          showTools={() => openPanel(lastOpened)}
        />}
        </div>
        <TelemetryDock openTool={openTool} />
        </div>
      </div>
    </div>
  );
}
