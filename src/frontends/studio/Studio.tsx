/**
 * Studio: the rocket fills the window. One tool opens at a time, beside it, and
 * only when asked. The 3D view itself comes in four kinds, switched in place.
 */
import '../frontends.css';
import './studio.css';
import { useCallback, useEffect, useState } from 'react';
import { Boxes, Maximize2, Minimize2, Scan, SlidersHorizontal, X, ZoomIn } from 'lucide-react';
import { BrandMark, HelpMenu, PART_ICON, STAGE_ICON } from '../../console/shell/Shell';
import { PartsTree } from '../../console/shell/PartsTree';
import { PartInspector } from '../../console/shell/Inspector';
import { ProjectMenu, SaveControl, VehicleNameField } from '../../console/shell/ProjectChrome';
import { WorkspaceContext } from '../../console/shell/WorkspaceContext';
import { CandidateRefusalNotice } from '../../console/stages/CandidateRefusalNotice';
import { NoFlightYet } from '../../console/stages/Flight';
import { useFreshness, useUnits } from '../../console/hooks';
import { runName, STAGES, useWS } from '../../console/store';
import { show } from '../../console/kit/units';
import { Segmented } from '../../console/kit/Fields';
import type { ConsoleStage } from '../../state/session';
import { DisplayMenu, FrontendShell, RunButton, RunState, SearchButton, Splitter, TemporarySession, UndoRedo, useHeadline } from '../shared';
import { TOOL, TOOLS, toolFor, useShownRun, type ToolId } from '../tools';
import { noteNoTool, noteVisibleStage, noteVisibleTool, useToolLinks } from '../navigation';
import { Rocket3D, type RocketMode } from '../Rocket3D';
import { useCompareRequest } from '../compare';
import { PinProvider, refit, useStageRocket } from './stage';
import { ShapeView } from './ShapeView';
import { InsideView } from './InsideView';
import { FlightView } from './FlightView';

type View = 'shape' | 'inside' | 'flight' | 'original';
type Sheet = 'parts' | ToolId | null;
const VIEWS: { value: View; label: string; title: string }[] = [
  { value: 'shape', label: 'Shape', title: 'Pull on the rocket to resize it' },
  { value: 'inside', label: 'Inside', title: 'See what is packed where' },
  { value: 'flight', label: 'Flight', title: 'Watch the simulated flight' },
  { value: 'original', label: 'Original', title: 'The current 3D view, with 2D drawing, x-ray and comparison' },
];
const HEADLINE = ['apogee', 'mach', 'descent', 'checks'];
const KEY = 'fe.studio.v1';

function readSaved(): { view: View; width: number } {
  const start = { view: 'shape' as View, width: 560 };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<typeof start>;
    return { view: VIEWS.some((v) => v.value === saved.view) ? saved.view! : start.view, width: typeof saved.width === 'number' ? saved.width : start.width };
  } catch { return start; }
}

export default function Studio() {
  return <FrontendShell id="studio">{(openPalette) => <StudioBody openPalette={openPalette} />}</FrontendShell>;
}

function StudioBody({ openPalette }: { openPalette: () => void }) {
  const s = useWS();
  const [saved] = useState(readSaved);
  const [view, setView] = useState<View>(saved.view);
  const [width, setWidth] = useState(saved.width);
  const [wide, setWide] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [lastTool, setLastTool] = useState<Partial<Record<ConsoleStage, ToolId>>>({});
  const [focus, setFocus] = useState<{ id: string | null; n: number }>({ id: null, n: 0 });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ view, width })); } catch { /* layout only */ } }, [view, width]);

  const openTool = useCallback((id: ToolId) => { setSheet(id); setLastTool((l) => ({ ...l, [TOOL[id].stage]: id })); }, []);
  useToolLinks(openTool);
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

  const stage = sheet === null || sheet === 'parts' ? null : TOOL[sheet].stage;
  const tabs = TOOLS.filter((t) => t.stage === stage);
  const Body = sheet === null || sheet === 'parts' ? null : TOOL[sheet].Body;
  const close = () => { setSheet(null); setWide(false); };
  const { items, note } = useHeadline();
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
        <nav className="st-rail" aria-label="Workspaces">
          <button type="button" data-rail="parts" aria-pressed={sheet === 'parts'} onClick={() => (sheet === 'parts' ? close() : setSheet('parts'))}><Boxes size={19} aria-hidden="true" />Parts</button>
          {STAGES.map((st) => {
            const Icon = STAGE_ICON[st.id];
            return <button key={st.id} type="button" data-rail={st.id} aria-pressed={stage === st.id} title={st.blurb} onClick={() => (stage === st.id ? close() : openTool(lastTool[st.id] ?? toolFor(st.id)!))}><Icon size={19} aria-hidden="true" />{st.label}</button>;
          })}
        </nav>
        {sheet !== null && (
          <>
            <section className="st-sheet" data-wide={wide || undefined} style={{ width: wide ? undefined : Math.max(width, sheet === 'motor' ? 656 : 0) }} aria-label={sheet === 'parts' ? 'Parts' : TOOL[sheet].name}>
              <header>
                <div className="st-sheet-title">
                  <h2>{sheet === 'parts' ? 'Parts' : TOOL[sheet].name}</h2>
                  <button type="button" className="ws-icon-btn fe-icon" aria-label={wide ? 'Make this panel narrower' : 'Make this panel wider'} onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
                  <button type="button" className="ws-icon-btn fe-icon" aria-label="Close panel" onClick={close}><X size={15} /></button>
                </div>
                <p>{sheet === 'parts' ? 'Add, order and edit everything the rocket is made of.' : TOOL[sheet].about}</p>
                {tabs.length > 1 && (
                  <div className="st-tabs" role="group" aria-label="Tools in this workspace">
                    {tabs.map((t) => <button key={t.id} type="button" data-tool-link={t.id} aria-pressed={sheet === t.id} title={t.about} onClick={() => openTool(t.id)}>{t.name}</button>)}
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
            {empty && <div className="st-none"><div><p>This rocket has no parts yet.</p><button type="button" className="ws-primary fe-run" onClick={() => setSheet('parts')}>Add a part</button></div></div>}
            {view === 'shape' && !empty && <ShapeView focus={focus} />}
            {view === 'inside' && !empty && <InsideView focus={focus} openTool={openTool} />}
            {view === 'flight' && <Flight />}
            {view === 'original' && <Original />}
          </PinProvider>
          {view !== 'original' && (
            <div className="st-head">
              {items.filter((it) => HEADLINE.includes(it.id)).map((it) => (
                <button key={it.id} type="button" data-headline={it.id} data-old={it.old || undefined} title={it.old && note ? note : `Open ${TOOL[it.tool].name}`} onClick={() => openTool(it.tool)}><span>{it.label}</span><span>{it.value}</span></button>
              ))}
              {note && view !== 'flight' && <p role="status">{note}</p>}
            </div>
          )}
          {(view === 'shape' || view === 'inside') && s.selectedId && sheet !== 'parts' && <PartCard zoom={() => setFocus((f) => ({ id: s.selectedId, n: f.n + 1 }))} settings={() => setSheet('parts')} />}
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
