/**
 * Neon 2: Neon's layout, with what each run changed, shorter Results and a clearer way to hide the tools.
 *
 * Neon: an opinionated rocket-engineering workstation for college teams.
 *
 * Fixed layout guarantee:
 * - Tools live on the LEFT (Workflow Spine + one focused Tool Drawer at a time).
 * - Everything visual lives on the RIGHT (3D/2D Workbench, direct Resize,
 *   Cutaway, Flight 3D, plus the live Telemetry Dock) and ALWAYS takes at least
 *   half the window width whenever a tool is open.
 */
import '../frontends.css';
import './neon2.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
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
import { StagePane, type StageView } from './StagePane';
import { Results } from './Results';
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

const STORAGE_KEY = 'fe.neon2.v1';
const SPINE_WIDE = 160;
const SPINE_COMPACT = 52;
const MIN_DRAWER = 340;
const DEFAULT_DRAWER = 540;

interface SavedLayout {
  view: StageView;
  drawerWidth: number;
  compactSpine: boolean;
  treePct: number;
}

const VALID_VIEWS: readonly StageView[] = ['workbench', 'resize', 'cutaway', 'flight'];

function readSavedLayout(): SavedLayout {
  const fallback: SavedLayout = {
    view: 'workbench',
    drawerWidth: DEFAULT_DRAWER,
    compactSpine: false,
    treePct: 40,
  };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<SavedLayout>;
    return {
      view: VALID_VIEWS.includes(raw.view as StageView) ? (raw.view as StageView) : fallback.view,
      drawerWidth: typeof raw.drawerWidth === 'number' && Number.isFinite(raw.drawerWidth) ? raw.drawerWidth : fallback.drawerWidth,
      compactSpine: typeof raw.compactSpine === 'boolean' ? raw.compactSpine : fallback.compactSpine,
      treePct: typeof raw.treePct === 'number' && Number.isFinite(raw.treePct) ? Math.max(24, Math.min(68, raw.treePct)) : fallback.treePct,
    };
  } catch {
    return fallback;
  }
}

export default function Neon2() {
  return (
    <FrontendShell id="neon2">
      {(openPalette) => <Neon2Body openPalette={openPalette} />}
    </FrontendShell>
  );
}

function Neon2Body({ openPalette }: { openPalette: () => void }) {
  const s = useWS();
  const runStatus = useRunStatus();
  const { counts: checkCounts } = useVerificationVerdict();

  const [saved] = useState(readSavedLayout);
  const [view, setView] = useState<StageView>(saved.view);
  const [drawerWidth, setDrawerWidth] = useState(saved.drawerWidth);
  const [compactSpine, setCompactSpine] = useState(saved.compactSpine);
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
        JSON.stringify({ view, drawerWidth, compactSpine, treePct }),
      );
    } catch {
      /* layout persistence only */
    }
  }, [view, drawerWidth, compactSpine, treePct]);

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
                      if (active) {
                        closePanel();
                      } else {
                        openPanel(lastPanelByStep[step.id] ?? step.panels[0]);
                      }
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

        {activePanel !== null && activeStep !== null && (
          <>
            <section
              className="nn-drawer"
              style={{ width: effectiveDrawer }}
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
                    <button
                      type="button"
                      className="ws-icon-btn fe-icon"
                      disabled={!nextStep}
                      aria-label={nextStep ? `Next step: ${nextStep.label}` : 'No next step'}
                      title={nextStep ? `Next: ${nextStep.label}` : undefined}
                      onClick={() => nextStep && openPanel(lastPanelByStep[nextStep.id] ?? nextStep.panels[0])}
                    >
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="ws-ghost fe-text-btn nn-hide"
                      title="Give the rocket the whole window ([)"
                      onClick={closePanel}
                    >
                      <PanelLeftClose size={14} aria-hidden="true" />
                      Hide tools
                    </button>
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

            <Splitter
              label="Resize tool drawer"
              axis="x"
              min={Math.min(MIN_DRAWER, maxDrawer)}
              max={maxDrawer}
              value={effectiveDrawer}
              onChange={setDrawerWidth}
            />
          </>
        )}

        <StagePane
          view={view}
          setView={setView}
          activePanel={activePanel}
          openPanel={openPanel}
          openTool={openTool}
          showTools={() => openPanel(lastOpened)}
        />
      </div>
    </div>
  );
}
