import { useEffect, useMemo, useRef, useState } from 'react';
import { withRunCases, withEvidenceRefs } from '../../application/runCases';
import { useAnalysisStore } from '../../state/analysis';
import { projectKeyOf } from '../../application/revisions';
import { useProjectStore } from '../../state/project';
import { useRevisionStore } from '../../state/revisionStore';
import { C } from '../kit/theme';
import { useOnboardingStore } from './onboardingState';
import { buildTimeline, recordTypes, type TimelineSelection } from './projectTimeline';

const control = 'min-h-9 min-w-0 rounded-md border border-[var(--c-line)] px-2';
const keyOf = (item: TimelineSelection) => item.kind + ':' + item.id;

interface Props {
  onSelect?: (item: TimelineSelection) => void;
}

export function ProjectTimelineBrowser(props: Props) {
  const project = useProjectStore(s => s.project);
  const history = useAnalysisStore(s => s.history);
  const epoch = useProjectStore(s => s.projectEpoch);
  const ledger = useRevisionStore(s => s.ledger);
  const loaded = useRevisionStore(s => s.loadedEpoch);
  const sync = useRevisionStore(s => s.syncForCurrentProject);
  const warning = useRevisionStore(s => s.storageWarning);
  const key = projectKeyOf(project);
  useEffect(sync, [key, epoch, sync]);
  const { rows, incomplete } = useMemo(() => {
    if (loaded !== epoch || key !== ledger.projectKey) return { rows: null };
    let archive = project;
    let incomplete = false;
    try {
      archive = withRunCases(project, history);
    } catch {
      incomplete = true;
    }
    return { rows: buildTimeline(withEvidenceRefs(archive), ledger), incomplete };
  }, [project, history, ledger, loaded, epoch, key]);
  if (!rows) return <p role="status">Loading history…</p>;
  return <>
    {incomplete && <p role="alert">Session runs could not be read. Showing saved cases only.</p>}
    {warning && <p style={{ color: C.warn }}>{warning}</p>}
    <Browser key={epoch} rows={rows} {...props} />
  </>;
}

function Browser({ rows, onSelect }: Props & { rows: ReturnType<typeof buildTimeline> }) {
  const mode = useOnboardingStore(s => s.interfaceMode);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [variant, setVariant] = useState('');
  const [selection, setSelection] = useState('');
  const origin = useRef<HTMLButtonElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const selected = rows.find(row => keyOf(row) === selection);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = rows.filter(row => (!kind || row.kind === kind)
    && (!variant || (variant === 'none' ? !row.variants.length : row.variants.some(id => 'v:' + id === variant)))
    && terms.every(term => row.search.includes(term)));
  const variants = new Map(rows.flatMap(row => row.variants.map((id, i) => [id, row.names[i]] as const)));

  useEffect(() => {
    if (selection) back.current?.focus();
    else origin.current?.focus();
  }, [selection]);
  function inspect({ kind, id }: TimelineSelection) {
    setSelection(keyOf({ kind, id }));
    onSelect?.({ kind, id });
  }

  return <section aria-label="Project timeline" className="space-y-3 [overflow-wrap:anywhere]">
    <h2 className="font-semibold">Project timeline</h2>
    {mode === 'essentials' && <p>Open any record to read it. Your current design stays in place.</p>}
    <div hidden={!!selected} className="space-y-2">
      <input type="search" aria-label="Search timeline" placeholder="Search names, notes, files or IDs"
        className={control + ' w-full'} value={query} onChange={e => setQuery(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Record type" className={control + ' flex-1'} style={{ background: C.sunken }}
          value={kind} onChange={e => setKind(e.target.value)}>
          <option value="">All types</option>
          {Object.entries(recordTypes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label="Filter by variant" className={control + ' flex-1'} style={{ background: C.sunken }}
          value={variant} onChange={e => setVariant(e.target.value)}>
          <option value="">All variants</option>
          {[...variants].map(([id, name]) => <option key={id} value={'v:' + id}>{name}</option>)}
          <option value="none">Unassigned</option>
        </select>
        <button type="button" className="min-h-9 underline" onClick={() => { setQuery(''); setKind(''); setVariant(''); }}>Clear filters</button>
      </div>
      <p role="status" style={{ color: C.muted }}>{matches.length ? `${matches.length} records · newest first (UTC)` : 'No matching records'}</p>
      {matches.map((row, i) => <div key={keyOf(row)}>
        {row.day !== matches[i - 1]?.day && <h3 className="pt-2 font-semibold">{row.day}</h3>}
        <button type="button" className="w-full rounded-md p-2 text-left hover:bg-[var(--c-hover)]"
          onClick={event => { origin.current = event.currentTarget; inspect(row); }}>
          <span className="block font-medium">{row.title}</span>
          <span style={{ color: C.muted }}>{Number.isFinite(row.time) && new Date(row.time).toISOString().slice(11, 16) + ' · '}{recordTypes[row.kind]} · {row.names.join(', ') || 'Unassigned'}</span>
          {row.links.some(l => !l.target) && <span style={{ color: C.warn }}> · Missing reference</span>}
        </button>
      </div>)}
    </div>
    {selected && <article className="space-y-2">
      <button type="button" ref={back} className="min-h-9 underline" onClick={() => setSelection('')}>Back to results</button>
      <h3 className="text-sm font-semibold">{selected.title}</h3>
      <p>{recordTypes[selected.kind]} · {selected.date}</p>
      <p>{selected.names.join(', ') || 'Unassigned'}</p>
      {selected.details.map((line, i) => <p className="whitespace-pre-wrap" key={i}>{line}</p>)}
      {selected.links.map((link, i) => link.target
        ? <button type="button" className="block min-h-9 text-left underline" key={i} onClick={() => inspect(link)}>{link.label}</button>
        : <p key={i} style={{ color: C.warn }}>Missing {link.label}</p>)}
      <details key={selection} open={mode === 'research'}>
        <summary className="cursor-pointer py-2">Record ID and provenance</summary>
        <p>{selected.id}</p>
        {selected.provenance.map((line, i) => <p key={i}>{line}</p>)}
      </details>
    </article>}
  </section>;
}
