/**
 * Neon 3: the rocket is beside the tool on the steps that shape it. Every other step gets the whole width.
 * Either choice can be flipped on any step, and is remembered for that step.
 * The key numbers run along the bottom of both layouts.
 */
import '../frontends.css';
import './neon3.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  RunButton,
  RunState,
  SearchButton,
  Splitter,
  TemporarySession,
  UndoRedo,
} from '../shared';
import { TOOL, type ToolId } from '../tools';
import { noteNoTool, noteVisibleStage, noteVisibleTool, useToolLinks } from '../navigation';
import { useCompareRequest } from '../compare';
import { Results } from '../neon2/Results';
import { StagePane, TelemetryDock, type StageView } from './StagePane';
import { besideByDefault, visualFor } from './layout';
import {
  WORKFLOW_PHASES,
  WORKFLOW_STEPS,
  panelAbout,
  panelName,
  phaseOf,
  stepIndexOf,
  stepOf,
  type PanelId,
  type StepId,
} from '../neon/workflow';

const STORAGE_KEY = 'fe.neon3.v1';
const SPINE_WIDE = 160;
const SPINE_COMPACT = 52;
const MIN_DRAWER = 340;
const DEFAULT_DRAWER = 540;

interface SavedLayout {
  view: StageView;
  drawerWidth: number;
  compactSpine: boolean;
  treePct: number;
  /** Steps where the visual side was turned on or off by hand. */
  beside: Partial<Record<StepId, boolean>>;
}

const VALID_VIEWS: readonly StageView[] = ['workbench', 'resize', 'cutaway', 'flight'];

function readSavedLayout(): SavedLayout {
  const fallback: SavedLayout = {
    view: 'workbench',
    drawerWidth: DEFAULT_DRAWER,
    compactSpine: false,
    treePct: 40,
    beside: {},
  };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<SavedLayout>;
    return {
      view: VALID_VIEWS.includes(raw.view as StageView) ? (raw.view as StageView) : fallback.view,
      drawerWidth: typeof raw.drawerWidth === 'number' && Number.isFinite(raw.drawerWidth) ? raw.drawerWidth : fallback.drawerWidth,
      compactSpine: typeof raw.compactSpine === 'boolean' ? raw.compactSpine : fallback.compactSpine,
      treePct: typeof raw.treePct === 'number' && Number.isFinite(raw.treePct) ? Math.max(24, Math.min(68, raw.treePct)) : fallback.treePct,
      beside: raw.beside && typeof raw.beside === 'object' ? raw.beside : {},
    };
  } catch {
    return fallback;
  }
}

export default function Neon3() {
  return (
    <FrontendShell id="neon3">
      {(openPalette) => <Neon3Body openPalette={openPalette} />}
    </FrontendShell>
  );
}

function Neon3Body({ openPalette }: { openPalette: () => void }) {
  const s = useWS();
  const runStatus = useRunStatus();
  const { counts: checkCounts } = useVerificationVerdict();

  const [saved] = useState(readSavedLayout);
  const [view, setView] = useState<StageView>(saved.view);
  const [drawerWidth, setDrawerWidth] = useState(saved.drawerWidth);
  const [compactSpine, setCompactSpine] = useState(saved.compactSpine);
  const [beside, setBeside] = useState(saved.beside);
  const [treePct, setTreePct] = useState(saved.treePct);
  const partsSplitRef = useRef<HTMLDivElement>(null);
  const [winWidth, setWinWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440));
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
        JSON.stringify({ view, drawerWidth, compactSpine, treePct, beside }),
      );
    } catch {
      /* layout persistence only */
    }
  }, [view, drawerWidth, compactSpine, treePct, beside]);

  const openPanel = useCallback((id: PanelId) => {
    const step = stepOf(id);
    setActivePanel(id);
    setLastPanelByStep((prev) => ({ ...prev, [step.id]: id }));
  }, []);

  const openTool = useCallback((id: ToolId) => {
    openPanel(id);
  }, [openPanel]);

  const closePanel = useCallback(() => {
    setActivePanel(null);
  }, []);

  // Honor links inside panels, the command palette, Help, and number keys 1-5.
  // "Go to Design" means the parts, not the mass budget.
  useToolLinks(useCallback((id: ToolId) => openPanel(id === 'mass' ? 'parts' : id), [openPanel]));

  useEffect(() => {
    if (activePanel === null) return noteNoTool();
    if (activePanel === 'parts') noteVisibleStage('design');
    else noteVisibleTool(activePanel);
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

  // Enforce the fixed rule: left side (spine + drawer + 1px splitter) <= 50% of window.
  const spineWidth = compactSpine ? SPINE_COMPACT : SPINE_WIDE;
  const maxDrawer = Math.max(MIN_DRAWER, Math.floor(winWidth * 0.5) - spineWidth - 1);
  const effectiveDrawer = Math.min(Math.max(drawerWidth, Math.min(MIN_DRAWER, maxDrawer)), maxDrawer);

  const activeStep = activePanel === null ? null : stepOf(activePanel);
  const split = activeStep !== null && (beside[activeStep.id] ?? besideByDefault(activeStep.id));
  const visual = activeStep ? visualFor(activeStep.id) : 'rocket';
  const showBeside = (on: boolean) => {
    if (!activeStep) return;
    if (on) setView((v) => (visual === 'flight' ? 'flight' : v === 'flight' ? 'workbench' : v));
    setBeside((b) => ({ ...b, [activeStep.id]: on }));
  };
  // Comparing a revision happens on the rocket, so bring it up first.
  const compareId = useCompareRequest((c) => c.id);
  const compareStep = activeStep?.id;
  useEffect(() => {
    if (compareId !== null && compareStep) setBeside((b) => ({ ...b, [compareStep]: true }));
  }, [compareId, compareStep]);
  const activeStepIdx = activeStep ? stepIndexOf(activeStep.id) : -1;
  const prevStep = activeStepIdx > 0 ? WORKFLOW_STEPS[activeStepIdx - 1] : null;
  const nextStep = activeStepIdx >= 0 && activeStepIdx < WORKFLOW_STEPS.length - 1 ? WORKFLOW_STEPS[activeStepIdx + 1] : null;

  const Body = activePanel === null || activePanel === 'parts' ? null : activePanel === 'results' ? Results : TOOL[activePanel].Body;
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

  return (
    <div className="nn" data-compact-spine={compactSpine || undefined} data-drawer-open={activePanel !== null || undefined}>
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
        <HelpMenu />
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
                  {compactSpine ? phase.label.slice(0, 1) : phase.label}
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
                          {!compactSpine && <span className="nn-step-label">{step.label}</span>}
                          {!compactSpine && renderBadge(step.id)}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>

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
                    {nextStep && (
                      <button type="button" className="ws-ghost fe-text-btn nn-next" title={nextStep.about} onClick={() => openPanel(lastPanelByStep[nextStep.id] ?? nextStep.panels[0])}>
                        Next: {nextStep.label}
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    )}
                    <button type="button" className="ws-ghost fe-text-btn nn-hide" title={split ? `Give ${panelName(activePanel)} the whole width` : `Put the ${visual} beside ${panelName(activePanel)}`} onClick={() => showBeside(!split)}>
                      {split ? <PanelRightClose size={14} aria-hidden="true" /> : <PanelRightOpen size={14} aria-hidden="true" />}
                      {split ? 'Full width' : visual === 'flight' ? 'Show 3D flight' : 'Show rocket'}
                    </button>
                    {split && (
                      <button type="button" className="ws-ghost fe-text-btn nn-hide" title="Give the rocket the whole window ([)" onClick={closePanel}>
                        <PanelLeftClose size={14} aria-hidden="true" />
                        Hide tools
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
                  <Body />
                </div>
              ) : (
                <div ref={partsSplitRef} className="nn-parts-split">
                  <div className="nn-parts-tree" style={{ flexBasis: `${treePct}%` }}>
                    <PartsTree />
                  </div>
                  <Splitter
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
                  </div>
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
