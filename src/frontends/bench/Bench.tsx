/**
 * Bench: a tiled workstation. Every tool is named down the left, the rocket sits
 * in the middle, two tiles under it hold any two tools side by side, and the
 * parts are always on the right.
 */
import '@fontsource-variable/archivo/wdth.css';
import '../frontends.css';
import './bench.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Maximize2, Minimize2, PanelBottomOpen, SquareSplitHorizontal, X } from 'lucide-react';
import { BrandMark, HelpMenu } from '../../console/shell/Shell';
import { PartsTree } from '../../console/shell/PartsTree';
import { PartInspector } from '../../console/shell/Inspector';
import { ProjectMenu, SaveControl, VehicleNameField } from '../../console/shell/ProjectChrome';
import { WorkspaceContext } from '../../console/shell/WorkspaceContext';
import { DisplayMenu, FrontendShell, RunButton, RunState, SearchButton, Splitter, TemporarySession, UndoRedo, UnitsSwitch, useHeadline } from '../shared';
import { GROUPS, TOOL, TOOLS, type ToolId } from '../tools';
import { noteVisibleTool, useToolLinks } from '../navigation';
import { Rocket3D, type RocketMode } from '../Rocket3D';

type Slot = 'a' | 'b';
interface Layout {
  a: ToolId; b: ToolId | null; active: Slot;
  full: Slot | 'rocket' | null;
  rocketH: number; split: number; partsW: number; treeH: number;
}
const KEY = 'fe.bench.v1';
const START: Layout = { a: 'mass', b: 'timeline', active: 'a', full: null, rocketH: 52, split: 50, partsW: 330, treeH: 42 };

function readLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Layout>;
    const next = { ...START, ...saved, full: null };
    if (!(next.a in TOOL)) next.a = START.a;
    if (next.b !== null && !(next.b in TOOL)) next.b = START.b;
    if (next.b === null) next.active = 'a';
    // Two tiles need room; a small first window starts with one.
    if (!('b' in saved) && window.innerWidth < 1300) next.b = null;
    return next;
  } catch { return START; }
}

export default function Bench() {
  return <FrontendShell id="bench">{(openPalette) => <BenchBody openPalette={openPalette} />}</FrontendShell>;
}

function BenchBody({ openPalette }: { openPalette: () => void }) {
  const [layout, setLayout] = useState(readLayout);
  const [mode, setMode] = useState<RocketMode>('design');
  const patch = useCallback((p: Partial<Layout>) => setLayout((l) => ({ ...l, ...p })), []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* layout only */ } }, [layout]);

  const place = useCallback((id: ToolId, where: 'active' | 'other') => setLayout((l) => {
    if (l.a === id) return { ...l, active: 'a', full: l.full === 'rocket' || l.full === 'b' ? null : l.full };
    if (l.b === id) return { ...l, active: 'b', full: l.full === 'rocket' || l.full === 'a' ? null : l.full };
    const slot: Slot = where === 'active' ? l.active : l.active === 'a' ? 'b' : 'a';
    return { ...l, [slot]: id, active: slot, full: l.full === slot ? slot : null };
  }), []);
  // A link inside a tool opens beside it, so the list you came from stays up.
  useToolLinks(useCallback((id) => place(id, 'other'), [place]));
  const activeTool = layout.active === 'b' && layout.b ? layout.b : layout.a;
  useEffect(() => noteVisibleTool(activeTool), [activeTool]);

  const main = useRef<HTMLDivElement>(null);
  const span = (axis: 'x' | 'y') => Math.max(1, (axis === 'x' ? main.current?.clientWidth : main.current?.clientHeight) ?? 1);
  const pct = (axis: 'x' | 'y', key: 'rocketH' | 'split') => (px: number) => patch({ [key]: Math.max(15, Math.min(85, (px / span(axis)) * 100)) });
  const { items, note } = useHeadline();
  const [, resized] = useState(0);
  useEffect(() => { const on = () => resized((n) => n + 1); on(); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);

  const tile = (slot: Slot) => {
    const id = layout[slot];
    if (!id) return null;
    const tool = TOOL[id];
    const Body = tool.Body;
    const isFull = layout.full === slot;
    return (
      <section key={slot} className="bn-tile" data-tile={slot} data-active={layout.active === slot || undefined} aria-label={tool.name}
        onPointerDownCapture={() => { if (layout.active !== slot) { patch({ active: slot }); noteVisibleTool(id); } }}
        onFocusCapture={() => { if (layout.active !== slot) { patch({ active: slot }); noteVisibleTool(id); } }}>
        <header>
          <h2>{tool.name}</h2>
          <p>{tool.about}</p>
          <span>
            {layout.b && <button type="button" className="ws-icon-btn fe-icon" aria-label={`Move ${tool.name} to the other side`} title="Swap sides" onClick={() => setLayout((l) => ({ ...l, a: l.b!, b: l.a, active: l.active === 'a' ? 'b' : 'a' }))}><ArrowLeftRight size={14} /></button>}
            {!layout.b && <button type="button" className="ws-icon-btn fe-icon" aria-label="Split into two tiles" title="Split into two tiles" onClick={() => patch({ b: layout.a === 'results' ? 'timeline' : 'results' })}><SquareSplitHorizontal size={14} /></button>}
            <button type="button" className="ws-icon-btn fe-icon" aria-label={isFull ? `Restore ${tool.name}` : `Maximise ${tool.name}`} title={isFull ? 'Restore' : 'Maximise'} onClick={() => patch({ full: isFull ? null : slot })}>{isFull ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
            {layout.b && <button type="button" className="ws-icon-btn fe-icon" aria-label={`Close ${tool.name}`} title="Close" onClick={() => setLayout((l) => ({ ...l, a: slot === 'a' ? l.b! : l.a, b: null, active: 'a', full: null }))}><X size={14} /></button>}
          </span>
        </header>
        <div className="bn-tile-body thin-scroll fe-flow" data-tool={id} key={id}><Body /></div>
      </section>
    );
  };

  return (
    <div className="bn" style={{ '--parts-w': `${layout.partsW}px` } as React.CSSProperties}>
      <button type="button" className="fe-skip" onClick={() => main.current?.focus()}>Skip to workspace</button>
      <header className="bn-top">
        <span className="bn-brand"><BrandMark />Astraea</span>
        <VehicleNameField /><SaveControl /><ProjectMenu /><UndoRedo />
        <SearchButton onOpen={openPalette} />
        <TemporarySession /><UnitsSwitch /><DisplayMenu themeLabel="Theme" /><HelpMenu />
        <span className="fe-runbar"><RunState /><RunButton /></span>
      </header>
      <nav className="bn-head" aria-label="Headline numbers">
        {items.map((it) => (
          <button key={it.id} type="button" data-headline={it.id} data-old={it.old || undefined} onClick={() => place(it.tool, 'active')} title={it.old && note ? note : `Open ${TOOL[it.tool].name}`}>
            <span>{it.label}</span><span>{it.value}</span>
          </button>
        ))}
        {note && <p role="status">{note}</p>}
      </nav>
      <WorkspaceContext />
      <div className="bn-body">
        <nav className="bn-rail thin-scroll" aria-label="Tools">
          <label className="bn-pick">Tool
            <select value={activeTool} onChange={(e) => place(e.target.value as ToolId, 'active')}>
              {GROUPS.map((g) => <optgroup key={g.id} label={g.label}>{TOOLS.filter((t) => t.group === g.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}
            </select>
          </label>
          {GROUPS.map((g) => (
            <section key={g.id} aria-labelledby={`bn-g-${g.id}`}>
              <h2 id={`bn-g-${g.id}`}>{g.label}</h2>
              <ul>
                {TOOLS.filter((t) => t.group === g.id).map((t) => {
                  const slot = layout.a === t.id ? 'a' : layout.b === t.id ? 'b' : null;
                  return (
                    <li key={t.id} data-slot={slot ?? undefined} data-active={activeTool === t.id || undefined}>
                      <button type="button" data-tool-link={t.id} aria-current={activeTool === t.id ? 'true' : undefined} title={t.about} onClick={() => place(t.id, 'active')}><t.icon size={14} aria-hidden="true" />{t.name}</button>
                      {!slot && <button type="button" className="bn-other" aria-label={`Open ${t.name} in the other tile`} title="Open in the other tile" onClick={() => place(t.id, 'other')}><PanelBottomOpen size={13} aria-hidden="true" /></button>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>
        <main ref={main} className="bn-main" data-full={layout.full ?? undefined} tabIndex={-1} aria-label="Workspace">
          <div className="bn-rocket" style={{ flexBasis: `${layout.rocketH}%` }}>
            <Rocket3D mode={mode} setMode={setMode} actions={
              <button type="button" className="ws-icon-btn fe-icon" aria-label={layout.full === 'rocket' ? 'Restore the rocket view' : 'Maximise the rocket view'} onClick={() => patch({ full: layout.full === 'rocket' ? null : 'rocket' })}>{layout.full === 'rocket' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
            } />
          </div>
          <Splitter label="Resize the rocket view" axis="y" min={0} max={span('y')} value={Math.round((layout.rocketH / 100) * span('y'))} onChange={pct('y', 'rocketH')} />
          <div className="bn-tiles" style={{ '--split': `${layout.split}%` } as React.CSSProperties} data-two={layout.b ? '' : undefined}>
            {tile('a')}
            {layout.b && <Splitter label="Resize the tiles" axis="x" min={0} max={span('x')} value={Math.round((layout.split / 100) * span('x'))} onChange={pct('x', 'split')} />}
            {tile('b')}
          </div>
        </main>
        <Splitter label="Resize the parts column" axis="x" min={270} max={520} invert value={layout.partsW} onChange={(partsW) => patch({ partsW })} />
        <aside className="bn-parts" aria-label="Parts">
          <div style={{ flexBasis: `${layout.treeH}%` }} className="bn-tree"><PartsTree /></div>
          <Splitter label="Resize the parts list" axis="y" min={15} max={80} value={layout.treeH} onChange={(treeH) => patch({ treeH })} />
          <div className="bn-inspector"><PartInspector /></div>
        </aside>
      </div>
    </div>
  );
}
