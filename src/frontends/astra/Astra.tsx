import '../frontends.css';
import '../studio/studio.css';
import './astra.css';
import { useEffect, useState } from 'react';
import { Boxes, PanelLeft, Scan } from 'lucide-react';
import { BrandMark, HelpMenu } from '../../console/shell/Shell';
import { PartsTree } from '../../console/shell/PartsTree';
import { PartInspector } from '../../console/shell/Inspector';
import { ProjectMenu, SaveControl, VehicleNameField } from '../../console/shell/ProjectChrome';
import { WorkspaceContext } from '../../console/shell/WorkspaceContext';
import { CandidateRefusalNotice } from '../../console/stages/CandidateRefusalNotice';
import { NoFlightYet } from '../../console/stages/Flight';
import { useDesignCanvas } from '../../console/stages/Airframe';
import { useFreshness } from '../../console/hooks';
import { runName, useWS } from '../../console/store';
import { Segmented } from '../../console/kit/Fields';
import { DisplayMenu, FrontendShell, RunButton, RunState, SearchButton, Splitter, TemporarySession, UndoRedo, useHeadline } from '../shared';
import { TOOL, useShownRun } from '../tools';
import { noteVisibleStage, noteVisibleTool, useToolLinks } from '../navigation';
import { compareHandled, useCompareRequest } from '../compare';
import { PinProvider, refit } from '../studio/stage';
import { ShapeView } from '../studio/ShapeView';
import { InsideView } from '../studio/InsideView';
import { FlightView } from '../studio/FlightView';
import { workflow, type Page } from './workflow';

const parts = { name: 'Parts', icon: Boxes, about: 'Select a part here or on the rocket to edit its settings.', Body: Parts };
const tool = (id: Page) => id === 'parts' ? parts : TOOL[id];
const names: Partial<Record<Page, string>> = {
  aero: 'Curves', breakdown: 'By part', inputs: 'Inputs', structures: 'Structure',
  'model-history': 'Model history', checks: 'Checks', mission: 'Weather and site',
};

export default function Astra() {
  return <FrontendShell id="astra">{open => <Desk search={open} />}</FrontendShell>;
}

function Desk({ search }: { search: () => void }) {
  const [page, setPage] = useState<Page>('parts');
  const [step, setStep] = useState(1);
  const [compact, setCompact] = useState(false);
  const group = workflow[step];
  const { Body, name, about } = tool(page);
  function open(id: Page, index = workflow.findIndex(g => g.pages.includes(id))) {
    setPage(id);
    setStep(index);
    setCompact(id === 'motor' || id === 'mass' || id === 'breakdown');
  }
  useToolLinks(open);
  useEffect(() => {
    if (page === 'parts') noteVisibleStage('design');
    else noteVisibleTool(page);
  }, [page]);

  return <>
    <button className="fe-skip" onClick={() => document.getElementById('astra-view')?.focus()}>Skip to viewer</button>
    <header className="as-top">
      <BrandMark /><strong>Astraea</strong>
      <VehicleNameField /><SaveControl /><ProjectMenu /><UndoRedo />
      <SearchButton onOpen={search} label="Search" />
      <TemporarySession /><DisplayMenu themeLabel="Theme" /><HelpMenu />
      <span className="fe-runbar"><RunState /><RunButton /></span>
    </header>
    <div className="as-desk">
      <nav aria-label="Workflow" className="as-index thin-scroll" data-compact={compact}>
        <button aria-expanded={!compact} title="Toggle workflow labels" onClick={() => setCompact(!compact)}>
          <PanelLeft size={16}/><span>Workflow</span>
        </button>
        {workflow.map(({name, pages}, i) => {
          const Icon = tool(pages[0]).icon;
          return <button key={name} title={name} aria-label={name} data-step={i} aria-current={step === i ? 'step' : undefined}
            onClick={() => open(pages[0], i)}>
            <Icon size={16}/><span>{name}</span>
          </button>;
        })}
      </nav>
      <section className="as-panel" aria-label={name}>
        <header>
          {group.pages.length > 1 && <div className="as-tabs">
            {group.pages.map(id => <button key={id} data-tool-link={id} aria-pressed={id === page}
              onClick={() => open(id, step)}>{names[id] ?? tool(id).name}</button>)}
          </div>}
          <h1>{name}</h1>
          <p>{about}</p>
        </header>
        {page !== 'parts' && <WorkspaceContext />}
        <div className="as-content thin-scroll fe-flow" data-tool={page} key={page}><Body /></div>
      </section>
      <Viewer open={open} />
    </div>
  </>;
}

function Parts() {
  const selected = useWS(s => s.design.vehicle.components.some(c => c.id === s.selectedId));
  const [height, resize] = useState(300);
  return <>
    <div className="as-tree" style={selected ? { height } : { flex: 1, maxHeight: "none" }}><PartsTree /></div>
    {selected && <>
      <Splitter axis="y" label="Resize parts list" min={110} max={560} value={height} onChange={resize}/>
      <div className="as-settings"><PartInspector /></div>
    </>}
  </>;
}

type View = 'rocket' | 'shape' | 'inside' | 'flight';
const views = [
  { value: 'rocket', label: 'Rocket' }, { value: 'shape', label: 'Resize' },
  { value: 'inside', label: 'Inside' }, { value: 'flight', label: 'Flight' },
] as const;

function Viewer({ open }: { open: (id: Page) => void }) {
  const [view, setView] = useState<View>('rocket');
  const canvas = useDesignCanvas();
  const s = useWS();
  const { items, note } = useHeadline();
  const { run, candidate } = useShownRun();
  const stale = useFreshness('flight').state === 'stale';
  const request = useCompareRequest();
  useEffect(() => {
    if (request.id === null) return;
    setView('rocket');
    canvas.compareSnapshot(request.id);
    compareHandled();
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps
  const [focus, setFocus] = useState<{id: string | null; n: number}>({id: null, n: 0});
  const part = s.design.vehicle.components.find(p => p.id === s.selectedId);
  const empty = !s.design.vehicle.components.length;
  return <main id="astra-view" tabIndex={-1} aria-label="Viewer">
    <header className="as-modes">
      <Segmented ariaLabel="Viewer" options={[...views]} value={view} onChange={setView} />
      {view === 'rocket' && <>
        <Segmented ariaLabel="Drawing" value={canvas.view} onChange={canvas.setView} options={[{value:'3d',label:'3D'}, {value:'split',label:'Split'}, {value:'2d',label:'2D'}]} />
        <button className="ws-ghost fe-text-btn" aria-pressed={canvas.compareOpen} onClick={() => canvas.setCompareOpen(!canvas.compareOpen)}>Compare</button>
      </>}
      {(view === 'shape' || view === 'inside') && <>
        {part && <button className="ws-ghost fe-text-btn" onClick={() => setFocus({id: part.id, n: focus.n + 1})}>Zoom to part</button>}
        <button className="ws-ghost fe-text-btn" onClick={() => {setFocus({id:null,n:focus.n}); refit();}}><Scan size={14}/>Fit</button>
      </>}
      {part && view !== 'flight' && <button className="ws-ghost fe-text-btn" onClick={() => open('parts')}>Edit part</button>}
    </header>
    {view === 'rocket' && canvas.compareOpen && <div className="fe-rocket-compare thin-scroll">{canvas.comparePanel}</div>}
    <div className="st-main" data-view={view}>
      <PinProvider key={view}>
        {view === 'flight' ? candidate
          ? <div className="st-none"><CandidateRefusalNotice title="Experimental model" message="Open Results for the candidate flight. Playback needs a standard run." /></div>
          : run && s.committed && run.telemetry.length >= 2
            ? <FlightView key={run.at} run={run} design={s.committed.design} stale={stale ? `${runName(run)} predates your edits.` : null} />
            : <div className="st-none"><NoFlightYet /></div>
          : empty ? <div className="st-none"><button className="ws-primary fe-run" onClick={() => open('parts')}>Add the first part</button></div>
          : view === 'rocket' ? canvas.canvas
          : view === 'inside' ? <InsideView focus={focus} openTool={open}/>
          : <ShapeView focus={focus}/>}
      </PinProvider>
    </div>
    <footer className="as-stats">
      {note && <p role="status">{note}</p>}
      {items.filter(item => ['apogee','mach','stability','drift'].includes(item.id)).map(item =>
        <button key={item.id} title={tool(item.tool).name} data-old={item.old || undefined} onClick={() => open(item.tool)}>
          <span>{item.label}</span>{item.value}
        </button>)}
    </footer>
  </main>;
}
