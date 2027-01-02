/**
 * Logbook: the rocket as one live document. You read down the page and change
 * anything where it is written. The 3D view and the parts stay beside the page.
 */
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/stix-two-text/wght.css';
import '../frontends.css';
import './logbook.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Maximize2, Minimize2, Printer, X } from 'lucide-react';
import { runName, useWS } from '../../console/store';
import { useChanges, useLiftoffStability } from '../../console/hooks';
import { BrandMark, HelpMenu } from '../../console/shell/Shell';
import { PartsTree } from '../../console/shell/PartsTree';
import { PartInspector } from '../../console/shell/Inspector';
import { ProjectMenu, SaveControl, VehicleNameField } from '../../console/shell/ProjectChrome';
import { WorkspaceContext } from '../../console/shell/WorkspaceContext';
import { ResultValue } from '../../console/kit/Value';
import { StabilityStrip } from '../../console/stages/Airframe';
import { RunValidity } from '../../console/stages/Flight';
import { useVerificationVerdict, VerificationCountsSummary } from '../../console/stages/VerificationSummary';
import { DisplayMenu, FrontendShell, RunButton, RunState, SearchButton, TemporarySession, UndoRedo, UnitsSwitch } from '../shared';
import { TOOL, TOOLS, useShownRun, type ToolId } from '../tools';
import { noteVisibleTool, useToolLinks } from '../navigation';
import { Rocket3D, type RocketMode } from '../Rocket3D';
import { printOnly } from '../FlightCard';

const CHAPTERS: { title: string; intro: string; tools: ToolId[] }[] = [
  { title: 'The rocket', intro: 'What it is made of, what pushes it, and what brings it back.', tools: ['mass', 'motor', 'recovery'] },
  { title: 'In the air', intro: 'How the air slows it, steadies it, heats it and loads it.', tools: ['aero', 'breakdown', 'inputs', 'flutter', 'structures', 'thermal', 'airbrakes', 'model-history'] },
  { title: 'Launch day', intro: 'The goal, the field, the rail and the wind it will fly in.', tools: ['mission', 'launch'] },
  { title: 'The flight', intro: 'What the simulation says will happen, from the rail to the ground.', tools: ['results', 'timeline', 'events', 'map'] },
  { title: 'What if', intro: 'How much the answer moves when the day, or the design, is a little different.', tools: ['monte-carlo', 'trade'] },
  { title: 'Ready to fly', intro: 'The checks, the rules, the card for the table, and how past flights compared.', tools: ['checks', 'card', 'evidence'] },
  { title: 'Files and versions', intro: 'What to hand over, and how the design got here.', tools: ['exports', 'revisions'] },
];
const ORDER = CHAPTERS.flatMap((c) => c.tools);
const NUMBER = Object.fromEntries(CHAPTERS.flatMap((c, i) => c.tools.map((t, j) => [t, `${i + 1}.${j + 1}`]))) as Record<ToolId, string>;

export default function Logbook() {
  return <FrontendShell id="logbook">{(openPalette) => <LogbookBody openPalette={openPalette} />}</FrontendShell>;
}

/** The first paragraph: the whole flight in two sentences, every number live. */
function Opening({ go }: { go: (id: ToolId) => void }) {
  const s = useWS();
  const { run, candidate } = useShownRun();
  const liftoff = useLiftoffStability();
  const changes = useChanges().length;
  const { verdict } = useVerificationVerdict();
  const motor = s.motor();
  const Link = ({ to, children }: { to: ToolId; children: React.ReactNode }) => <button type="button" className="lb-value" onClick={() => go(to)} title={`Go to ${TOOL[to].name}`}>{children}</button>;
  const parts = s.design.vehicle.components.length;
  return (
    <header className="lb-opening">
      <h1>{s.design.vehicle.name}</h1>
      <p>
        {parts} parts, flying on <Link to="motor">{motor ? motor.designation : 'no motor yet'}</Link>
        {liftoff && <>, with <Link to="breakdown"><ResultValue r={liftoff.margin} label="Stability at liftoff (live)" /></Link> of stability as it leaves the pad</>}.
        {run && <>
          {' '}The simulation puts it at <Link to="results"><ResultValue r={run.summary.apogee} label="Apogee" /></Link>. It clears the rail
          at <Link to="launch"><ResultValue r={run.summary.railExitSpeed} label="Rail exit speed" /></Link> and
          comes down at <Link to="recovery"><ResultValue r={run.summary.descentRate ?? run.summary.landingSpeed} label="Descent rate at touchdown" /></Link>, <Link to="map"><ResultValue r={run.summary.drift} label="Drift" /></Link> from the pad.
        </>}
        {!run && !candidate && ' It has not been simulated yet.'}
        {candidate && ' An experimental flight model is selected, so its results are kept apart in Results.'}
      </p>
      <div className="lb-standing">
        {/* Never a green "Valid run" beside outdated numbers. */}
        {run && changes === 0 && <RunValidity run={run} />}
        <button type="button" onClick={() => go('checks')}>{verdict.title}</button>
        <VerificationCountsSummary />
        {run && changes > 0 && <span className="lb-old" role="status">Flight numbers are from {runName(run)}, before your last {changes === 1 ? 'edit' : `${changes} edits`}.</span>}
      </div>
    </header>
  );
}

function LogbookBody({ openPalette }: { openPalette: () => void }) {
  const doc = useRef<HTMLElement>(null);
  const [mounted, setMounted] = useState<ReadonlySet<ToolId>>(new Set(['mass']));
  const [here, setHere] = useState<ToolId>('mass');
  const [mode, setMode] = useState<RocketMode>('design');
  const [big, setBig] = useState(false);
  const [side, setSide] = useState(false);
  const steering = useRef<{ id: ToolId; until: number } | null>(null);
  const section = (id: ToolId) => doc.current?.querySelector<HTMLElement>(`[data-section="${id}"]`) ?? null;

  // Scroll only the page itself: scrollIntoView would also shift the fixed window around it.
  const land = (id: ToolId) => {
    const el = section(id);
    if (el && doc.current) doc.current.scrollTop += el.getBoundingClientRect().top - doc.current.getBoundingClientRect().top - 14;
  };

  const go = useCallback((id: ToolId) => {
    // Sections above the target fill in as they mount, so mount them first and land on the settled page.
    flushSync(() => {
      setMounted((m) => new Set([...m, ...ORDER.slice(0, ORDER.indexOf(id) + 2)]));
      setHere(id); setBig(false); setSide(false);
    });
    steering.current = { id, until: performance.now() + 1200 };
    land(id);
    section(id)?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
  }, []);
  useToolLinks(useCallback((id) => { setTimeout(() => go(id)); }, [go]));
  useEffect(() => noteVisibleTool(here), [here]);

  useEffect(() => {
    const root = doc.current;
    if (!root) return;
    const near = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting).map((e) => (e.target as HTMLElement).dataset.section as ToolId);
      if (seen.length) setMounted((m) => (seen.every((id) => m.has(id)) ? m : new Set([...m, ...seen])));
    }, { root, rootMargin: '500px 0px' });
    const sections = [...root.querySelectorAll<HTMLElement>('[data-section]')];
    sections.forEach((el) => near.observe(el));
    const onScroll = () => {
      if (steering.current && performance.now() < steering.current.until) return;
      const line = root.getBoundingClientRect().top + 120;
      const at = sections.filter((el) => el.getBoundingClientRect().top <= line).at(-1) ?? sections[0];
      setHere(at.dataset.section as ToolId);
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    // While late content (charts, maps) settles after a jump, hold the target in place.
    const hold = new ResizeObserver(() => {
      const s = steering.current;
      if (s && performance.now() < s.until) land(s.id);
    });
    sections.forEach((el) => hold.observe(el));
    const release = () => { steering.current = null; };
    root.addEventListener('wheel', release, { passive: true });
    root.addEventListener('pointerdown', release);
    return () => { near.disconnect(); hold.disconnect(); root.removeEventListener('scroll', onScroll); root.removeEventListener('wheel', release); root.removeEventListener('pointerdown', release); };
  }, []);

  const print = () => {
    flushSync(() => setMounted(new Set(ORDER)));
    // Two frames and a beat: charts measure themselves after they mount.
    requestAnimationFrame(() => setTimeout(() => printOnly('logbook'), 700));
  };

  return (
    <div className="lb">
      <button type="button" className="fe-skip" onClick={() => doc.current?.focus()}>Skip to the logbook</button>
      <header className="lb-top">
        <span className="lb-brand"><BrandMark />Astraea</span>
        <VehicleNameField /><SaveControl /><ProjectMenu /><UndoRedo />
        <SearchButton onOpen={openPalette} label="Find or change anything" />
        <TemporarySession /><UnitsSwitch />
        <button type="button" className="ws-ghost fe-text-btn" onClick={print}><Printer size={14} aria-hidden="true" />Print</button>
        <DisplayMenu themeLabel="3D view" /><HelpMenu />
        <button type="button" className="ws-ghost fe-text-btn lb-side-toggle" aria-expanded={side} onClick={() => setSide(!side)}>Rocket and parts</button>
        <span className="fe-runbar"><RunState /><RunButton /></span>
      </header>
      <div className="lb-body">
        <nav className="lb-contents thin-scroll" aria-label="Contents">
          <label className="lb-pick">Go to
            <select value={here} onChange={(e) => go(e.target.value as ToolId)}>
              {CHAPTERS.map((c) => <optgroup key={c.title} label={c.title}>{c.tools.map((t) => <option key={t} value={t}>{NUMBER[t]} {TOOL[t].name}</option>)}</optgroup>)}
            </select>
          </label>
          <ol>
            {CHAPTERS.map((c, i) => (
              <li key={c.title} data-here={c.tools.includes(here) || undefined}>
                <button type="button" onClick={() => go(c.tools[0])}><span>{i + 1}</span>{c.title}</button>
                <ol>{c.tools.map((t) => <li key={t}><button type="button" data-tool-link={t} aria-current={here === t ? 'location' : undefined} onClick={() => go(t)}>{TOOL[t].name}</button></li>)}</ol>
              </li>
            ))}
          </ol>
        </nav>
        <main ref={doc} className="lb-doc thin-scroll" tabIndex={-1} aria-label="Logbook">
          <article className="lb-page">
            <WorkspaceContext />
            <Opening go={go} />
            {CHAPTERS.map((c, i) => (
              <section key={c.title} className="lb-chapter" aria-labelledby={`lb-c-${i}`}>
                <h2 id={`lb-c-${i}`}><span>{i + 1}</span>{c.title}</h2>
                <p className="lb-intro">{c.intro}</p>
                {c.tools.map((id) => {
                  const tool = TOOL[id];
                  const Body = tool.Body;
                  return (
                    <section key={id} data-section={id} className="lb-section" aria-label={tool.name}>
                      <h3 tabIndex={-1}><span>{NUMBER[id]}</span>{tool.name}</h3>
                      <p>{tool.about}</p>
                      <div className="lb-figure fe-flow" data-tool={id}>{mounted.has(id) ? <Body /> : <div className="lb-waiting" />}</div>
                    </section>
                  );
                })}
              </section>
            ))}
          </article>
        </main>
        <aside className="lb-side" data-big={big || undefined} data-open={side || undefined} aria-label="Rocket and parts">
          <div className="lb-rocket fe-viewer">
            <Rocket3D mode={mode} setMode={setMode} stabilityCard={false} onCompare={() => setBig(true)} actions={<>
              <button type="button" className="ws-icon-btn fe-icon" aria-label={big ? 'Shrink the rocket view' : 'Enlarge the rocket view'} onClick={() => setBig(!big)}>{big ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
              <button type="button" className="ws-icon-btn fe-icon lb-side-close" aria-label="Close rocket and parts" onClick={() => setSide(false)}><X size={14} /></button>
            </>} />
          </div>
          <div className="lb-parts thin-scroll">
            <div className="lb-tree"><PartsTree /></div>
            <PartInspector />
            <StabilityStrip />
          </div>
        </aside>
      </div>
    </div>
  );
}

if (import.meta.env.DEV && ORDER.length !== TOOLS.length) throw new Error('The logbook is missing a tool');
