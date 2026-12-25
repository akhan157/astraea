/**
 * Studio 4: Studio 3, plus what each run changed beside the rocket, and tool
 * panels laid out for a tall half-window (studio4.css). Steps are Studio 3's.
 */
import '../frontends.css';
import '../studio/studio.css';
import './studio4.css';
import { useCallback, useEffect, useState } from 'react';
import { Maximize2, Minimize2, Scan, SlidersHorizontal, X, ZoomIn } from 'lucide-react';
import { BrandMark, HelpMenu, PART_ICON } from '../../console/shell/Shell';
import { PartsTree } from '../../console/shell/PartsTree';
import { PartInspector } from '../../console/shell/Inspector';
import { ProjectMenu, SaveControl, VehicleNameField } from '../../console/shell/ProjectChrome';
import { WorkspaceContext } from '../../console/shell/WorkspaceContext';
import { CandidateRefusalNotice } from '../../console/stages/CandidateRefusalNotice';
import { NoFlightYet } from '../../console/stages/Flight';
import { useFreshness, useUnits } from '../../console/hooks';
import { runName, useWS } from '../../console/store';
import { show } from '../../console/kit/units';
import { Segmented } from '../../console/kit/Fields';
import { DisplayMenu, FrontendShell, RunButton, RunState, SearchButton, Splitter, TemporarySession, UndoRedo, useHeadline } from '../shared';
import { TOOL, useShownRun, type ToolId } from '../tools';
import { noteNoTool, noteVisibleStage, noteVisibleTool, useToolLinks } from '../navigation';
import { Rocket3D, type RocketMode } from '../Rocket3D';
import { useCompareRequest } from '../compare';
import { STEPS, stepOf, type Panel, type StepId } from '../studio3/steps';
import { useRunChange } from './runChange';
import { PinProvider, refit, useStageRocket } from '../studio/stage';
import { ShapeView } from '../studio/ShapeView';
import { InsideView } from '../studio/InsideView';
import { FlightView } from '../studio/FlightView';

type View = 'shape' | 'inside' | 'flight' | 'original';
type Sheet = Panel | null;
const VIEWS: { value: View; label: string; title: string }[] = [
  { value: 'shape', label: 'Shape', title: 'Pull on the rocket to resize it' },
  { value: 'inside', label: 'Inside', title: 'See what is packed where' },
  { value: 'flight', label: 'Flight', title: 'Watch the simulated flight' },
  { value: 'original', label: 'Original', title: 'The current 3D view, with 2D drawing, x-ray and comparison' },
];
const HEADLINE = ['apogee', 'mach', 'rail', 'descent', 'checks'];
const KEY = 'fe.studio4.v1';

function readSaved(): { view: View; width: number } {
  const start = { view: 'shape' as View, width: 560 };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<typeof start>;
    return { view: VIEWS.some((v) => v.value === saved.view) ? saved.view! : start.view, width: typeof saved.width === 'number' ? saved.width : start.width };
  } catch { return start; }
}

export default function Studio4() {
  return <FrontendShell id="studio4">{(openPalette) => <StudioBody openPalette={openPalette} />}</FrontendShell>;
}

function StudioBody({ openPalette }: { openPalette: () => void }) {
  const s = useWS();
  const [saved] = useState(readSaved);
  const [view, setView] = useState<View>(saved.view);
  const [width, setWidth] = useState(saved.width);
  const [wide, setWide] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [stepId, setStepId] = useState<StepId>('goal');
  const [lastPanel, setLastPanel] = useState<Partial<Record<StepId, Panel>>>({});
  const [focus, setFocus] = useState<{ id: string | null; n: number }>({ id: null, n: 0 });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ view, width })); } catch { /* layout only */ } }, [view, width]);

  const open = useCallback((id: Panel, at: StepId = stepOf(id).id) => { setSheet(id); setStepId(at); setLastPanel((l) => ({ ...l, [at]: id })); }, []);
  // Every link to the mass budget is a "Go to Design" link, and here Design opens on the parts.
  useToolLinks(useCallback((id: ToolId) => open(id === 'mass' ? 'parts' : id), [open]));
  useEffect(() => { 
    if (sheet === null) return noteNoTool();
    // Parts and their settings are part of Design.
    if (sheet === 'parts') noteVisibleStage('design'); else noteVisibleTool(sheet);
  }, [sheet]);
  const compare = useCompareRequest((c) => c.id);
  useEffect(() => { if (compare !== null) { setView('original'); setWide(false); } }, [compare]);

  const fitAll = useCallback(() => { setFocus((f) => ({ id: null, n: f.n })); refit(); }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key.toLowerCase() !== 'f' || e.ctrlKey || e.metaKey || e.altKey || t.closest?.('input, textarea, select, [role="dialog"], [contenteditable="true"]')) return;
      fitAll();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [fitAll]);

  const step = sheet === null ? null : STEPS.find((x) => x.id === stepId)!;
  const tabs = step?.panels ?? [];
  const Body = sheet === null || sheet === 'parts' ? null : TOOL[sheet].Body;
  const close = () => { setSheet(null); setWide(false); };
  const { items, note } = useHeadline();
  const change = useRunChange();
  const empty = (view === 'shape' || view === 'inside') && s.design.vehicle.components.length === 0;

  return (
    <div className="st">
      <button type="button" className="fe-skip" onClick={() => document.getElementById('st-view')?.focus()}>Skip to the 3D view</button>
      <header className="st-top">
        <span className="st-brand"><BrandMark /><span className="sr-only">Astraea</span></span>
        <VehicleNameField /><SaveControl /><ProjectMenu /><UndoRedo />
        <SearchButton onOpen={openPalette} label="Search" />
        <TemporarySession /><DisplayMenu themeLabel="Theme" /><HelpMenu />
        <span className="fe-runbar"><RunState /><RunButton /></span>
      </header>
      <div className="st-body">
        <nav className="st-rail" aria-label="Steps">
          {STEPS.map(({ id, label, about, icon: Icon, panels, phase }) => (
            <button key={id} type="button" data-rail={id} data-phase={phase} aria-pressed={step?.id === id} title={about} onClick={() => (step?.id === id ? close() : open(lastPanel[id] ?? panels[0], id))}><Icon size={19} aria-hidden="true" />{label}</button>
          ))}
        </nav>
        {sheet !== null && (
          <>
            <section className="st-sheet" data-wide={wide || undefined} style={{ width: wide ? undefined : width }} aria-label={sheet === 'parts' ? 'Parts' : TOOL[sheet].name}>
              <header>
                <div className="st-sheet-title">
                  <h2>{sheet === 'parts' ? 'Parts' : TOOL[sheet].name}</h2>
                  <button type="button" className="ws-icon-btn fe-icon" aria-label={wide ? 'Make this panel narrower' : 'Make this panel wider'} onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
                  <button type="button" className="ws-icon-btn fe-icon" aria-label="Close panel" onClick={close}><X size={15} /></button>
                </div>
                <p>{sheet === 'parts' ? 'Add, order and edit everything the rocket is made of.' : TOOL[sheet].about}</p>
                {tabs.length > 1 && (
                  <div className="st-tabs" role="group" aria-label={`Tools in ${step!.label}`}>
                    {tabs.map((t) => <button key={t} type="button" data-tool-link={t} aria-pressed={sheet === t} title={t === 'parts' ? undefined : TOOL[t].about} onClick={() => open(t, step!.id)}>{t === 'parts' ? 'Parts' : TOOL[t].name}</button>)}
                  </div>
                )}
              </header>
              {sheet !== 'parts' && <WorkspaceContext />}
              {Body ? <div key={sheet} className="st-sheet-body thin-scroll fe-flow" data-tool={sheet}><Body /></div>
                : <div className="st-parts"><div className="st-tree"><PartsTree /></div><div className="st-inspector"><PartInspector /></div></div>}
            </section>
            {!wide && <Splitter label="Resize the panel" axis="x" min={340} max={860} value={width} onChange={setWidth} />}
          </>
        )}
        <main id="st-view" className="st-main" tabIndex={-1} data-view={view} hidden={wide} aria-label="3D view">
          <PinProvider key={view}>
            {empty && <div className="st-none"><div><p>This rocket has no parts yet.</p><button type="button" className="ws-primary fe-run" onClick={() => open('parts')}>Add a part</button></div></div>}
            {view === 'shape' && !empty && <ShapeView focus={focus} />}
            {view === 'inside' && !empty && <InsideView focus={focus} openTool={(id) => open(id)} />}
            {view === 'flight' && <Flight />}
            {view === 'original' && <Original />}
          </PinProvider>
          {view !== 'original' && (
            <div className="st-head">
              {items.filter((it) => HEADLINE.includes(it.id)).map((it) => (
                <button key={it.id} type="button" data-headline={it.id} data-old={it.old || undefined} title={it.old && note ? note : `Open ${TOOL[it.tool].name}`} onClick={() => open(it.tool)}><span>{it.label}</span><span>{it.value}</span>{change.by[it.id] && <span className="st-change">{change.by[it.id]}</span>}</button>
              ))}
              {change.note && <p className="st-change-note">{change.note}</p>}
              {note && view !== 'flight' && <p role="status">{note}</p>}
            </div>
          )}
          {(view === 'shape' || view === 'inside') && s.selectedId && sheet !== 'parts' && <PartCard zoom={() => setFocus((f) => ({ id: s.selectedId, n: f.n + 1 }))} settings={() => open('parts')} />}
          <div className="st-switch">
            <Segmented ariaLabel="Kind of 3D view" value={view} onChange={(v) => { setFocus({ id: null, n: 0 }); setView(v); }} options={VIEWS} />
            {(view === 'shape' || view === 'inside') && <button type="button" className="ws-ghost fe-text-btn" title="Show the whole rocket (F)" onClick={fitAll}><Scan size={14} aria-hidden="true" />Fit</button>}
          </div>
        </main>
      </div>
    </div>
  );
}

function PartCard({ zoom, settings }: { zoom: () => void; settings: () => void }) {
  const { s, snapshot } = useStageRocket();
  const units = useUnits();
  const part = s.design.vehicle.components.find((c) => c.id === s.selectedId);
  if (!part) return null;
  const Icon = PART_ICON[part.type];
  const at = snapshot?.layout.parts[part.id];
  const text = (v: number, kind: 'len' | 'mass') => { const t = show(v, kind, units); return `${t.text} ${t.unit}`; };
  return (
    <aside className="st-card" aria-label="Selected part">
      <div><Icon size={15} aria-hidden="true" /><b>{part.name}</b><button type="button" className="ws-icon-btn fe-icon" aria-label="Clear selection" onClick={() => s.set({ selectedId: null })}><X size={14} /></button></div>
      {at && <p>{text(at.mass, 'mass')}, starts {text(at.start, 'len')} from the nose</p>}
      <div><button type="button" className="ws-ghost fe-text-btn" onClick={zoom}><ZoomIn size={14} aria-hidden="true" />Zoom in</button>
        <button type="button" className="ws-ghost fe-text-btn" onClick={settings}><SlidersHorizontal size={14} aria-hidden="true" />All settings</button></div>
    </aside>
  );
}

function Flight() {
  const s = useWS();
  const { run, candidate } = useShownRun();
  const stale = useFreshness('flight').state === 'stale';
  if (candidate) return <div className="st-none"><CandidateRefusalNotice title="No playback for the experimental model" message="Playback uses the standard flight model’s recorded motion." /></div>;
  if (!run || !s.committed || run.telemetry.length < 2) return <div className="st-none"><NoFlightYet /></div>;
  return <FlightView key={run.at} run={run} design={s.committed.design} stale={stale ? `This is ${runName(run)}, flown before your latest edits.` : null} />;
}

function Original() {
  const [mode, setMode] = useState<RocketMode>('design');
  return <div className="st-fill st-original"><Rocket3D mode={mode} setMode={setMode} stabilityCard /></div>;
}
