import { useRef, useState } from 'react';
import { Pin, Trash2 } from 'lucide-react';
import type { SavedProjectSummary } from '../../state/projectLibrary';
import { C } from '../kit/theme';

interface Props {
  projects: SavedProjectSummary[];
  busy?: boolean;
  pins?: { ids: string[]; toggle: (id: string) => void };
  onOpen: (entry: SavedProjectSummary) => void;
  onDelete: (entry: SavedProjectSummary) => void;
}

export function ProjectList({ projects, busy, pins, onOpen, onDelete }: Props) {
  const restoreDelete = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [alphabetical, setAlphabetical] = useState(false);
  const [pending, setPending] = useState<SavedProjectSummary | null>(null);
  const needle = query.trim().toLowerCase();
  const results = projects.filter(p => [p.name, p.vehicleName].some(v => v.toLowerCase().includes(needle)));
  if (alphabetical) results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // The library supplies newest first. Preserve the selected order within each group.
  if (pins) results.sort((a, b) => Number(pins.ids.includes(b.id)) - Number(pins.ids.includes(a.id)));
  return (
    <div data-project-library-list="true" className="mt-1.5 space-y-1 text-xs">
      <div className="flex items-center gap-1">
        <input ref={search} type="search" aria-label="Search saved projects" placeholder="Find a project or vehicle"
          className="min-w-0 flex-1 rounded px-2 py-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}
          value={query} onChange={e => { setQuery(e.target.value); setPending(null); }} />
        <select aria-label="Sort saved projects" className="rounded px-1 py-2" style={{ background: C.sunken, color: C.fg }}
          value={alphabetical ? 'name' : 'recent'} onChange={e => setAlphabetical(e.target.value === 'name')}>
          <option value="recent">Recent</option><option value="name">Name</option>
        </select>
      </div>
      <div className={pins ? 'space-y-1' : 'max-h-[156px] space-y-1 overflow-y-auto thin-scroll'}>
        {!results.length && <p role="status" className="p-2">No matches. Try a different project or vehicle name.</p>}
        {results.map((entry, index) => {
          const pinned = pins?.ids.includes(entry.id);
          const groupStart = index === 0 || pinned !== pins?.ids.includes(results[index - 1].id);
          return (
            <div key={entry.id}>
              {pins && groupStart && (
                <h3 className="pt-3 pb-1 font-semibold" style={{ color: C.muted }}>
                  {pinned ? 'Pinned' : alphabetical ? 'Projects by name' : 'Recent projects'}
                </h3>
              )}
              <div className="flex items-center gap-1 rounded px-2 py-1" style={{ border: `1px solid ${C.line}` }}>
                {pending?.id === entry.id && pending.updatedAt === entry.updatedAt ? (
                  <div role="group" aria-label="Confirm deletion" className="flex flex-wrap items-center gap-2">
                    <span role="alert" className="break-all">Delete “{entry.name}” from this browser?</span>
                    <button type="button" autoFocus className="p-2" onClick={() => { restoreDelete.current = entry.id; setPending(null); }}>Cancel</button>
                    <button type="button" className="p-2" style={{ color: C.bad }} disabled={busy}
                      onClick={() => { search.current?.focus(); setPending(null); onDelete(entry); }}>Confirm delete</button>
                  </div>
                ) : <>
                  <button type="button" disabled={busy} data-project="library-open" data-library-id={entry.id}
                    className="min-w-0 flex-1 text-left" title={`Open ${entry.name} (${entry.vehicleName})`} onClick={() => onOpen(entry)}>
                    <span className="block truncate font-medium">{entry.name}</span>
                    <span className="block truncate text-[11px]" style={{ color: C.muted }}>
                      {entry.vehicleName !== entry.name ? `${entry.vehicleName} · ` : ''}{entry.componentCount} parts{Number.isFinite(Date.parse(entry.updatedAt)) && ' · ' + new Date(entry.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                    </span>
                  </button>
                  {pins && (
                    <button type="button" aria-label={`${pinned ? 'Unpin' : 'Pin'} ${entry.name}`}
                      className="shrink-0 rounded p-2.5 hover:bg-[var(--c-hover)]"
                      style={{ color: pinned ? C.accent : C.muted }} onClick={() => pins.toggle(entry.id)}>
                      <Pin size={14} fill={pinned ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  <button type="button" disabled={busy} data-project="library-delete" data-library-id={entry.id}
                    ref={node => {
                      if (node && restoreDelete.current === entry.id) {
                        restoreDelete.current = null;
                        node.focus();
                      }
                    }}
                    aria-label={`Delete ${entry.name} from browser library`} className="shrink-0 rounded p-2.5 hover:bg-[var(--c-hover)]"
                    onClick={() => setPending(entry)}><Trash2 size={14} /></button>
                </>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
