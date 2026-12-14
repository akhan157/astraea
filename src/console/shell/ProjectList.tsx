import { useRef, useState } from 'react';
import { Pin, Trash2 } from 'lucide-react';
import { librarySlotNameKey, type SavedProjectSummary } from '../../state/projectLibrary';
import { C } from '../kit/theme';

interface Props {
  projects: SavedProjectSummary[];
  busy?: boolean;
  deletion?: {
    pending: SavedProjectSummary | null;
    setPending: (entry: SavedProjectSummary | null) => void;
  };
  pins?: { ids: string[]; toggle: (id: string) => void };
  onOpen: (entry: SavedProjectSummary) => void;
  onDelete: (entry: SavedProjectSummary) => void;
}

type GroupBy = 'teamName' | 'owner';

function choices(projects: SavedProjectSummary[], field: GroupBy) {
  const labels = new Map<string, string>();
  for (const project of projects) {
    const label = project[field];
    if (label) labels.set(librarySlotNameKey(label), label);
  }
  return new Map([...labels].sort((a, b) => a[0].localeCompare(b[0])));
}

export function ProjectList({ projects, busy, pins, onOpen, onDelete, deletion }: Props) {
  const restoreDelete = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [alphabetical, setAlphabetical] = useState(false);
  const [localPending, setLocalPending] = useState<SavedProjectSummary | null>(null);
  const { pending, setPending } = deletion ?? { pending: localPending, setPending: setLocalPending };
  const [team, setTeam] = useState('');
  const [owner, setOwner] = useState('');
  const [groupBy, setGroupBy] = useState<GroupBy | ''>('');
  const teams = choices(projects, 'teamName');
  const owners = choices(projects, 'owner');
  const needle = librarySlotNameKey(query);
  const results = projects.filter(p =>
    (!teams.has(team) || librarySlotNameKey(p.teamName ?? '') === team) &&
    (!owners.has(owner) || librarySlotNameKey(p.owner ?? '') === owner) &&
    [p.name, p.vehicleName, p.teamName, p.owner].some(v => v && librarySlotNameKey(v).includes(needle)));
  if (alphabetical) results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  // Stable sorts preserve recent/name order inside each group and keep pins first.
  const groups = groupBy === 'teamName' ? teams : owners;
  const grouped = !!groupBy && groups.size > 0;
  const groupKey = (p: SavedProjectSummary) => groupBy ? librarySlotNameKey(p[groupBy] ?? '') : '';
  if (pins) {
    const order = [...groups.keys(), ''];
    results.sort((a, b) => {
      const aPinned = pins.ids.includes(a.id);
      const bPinned = pins.ids.includes(b.id);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (aPinned || !grouped) return 0;
      return order.indexOf(groupKey(a)) - order.indexOf(groupKey(b));
    });
  }

  function heading(entry: SavedProjectSummary) {
    if (pins?.ids.includes(entry.id)) return 'Pinned';
    if (!grouped) return alphabetical ? 'Projects by name' : 'Recent projects';
    const label = groups.get(groupKey(entry));
    if (groupBy === 'teamName') return label ? `Team · ${label}` : 'No team';
    return label ? `Owner · ${label}` : 'No owner';
  }

  const selectStyle = { background: C.sunken, color: C.fg };
  return (
    <div data-project-library-list="true" className="mt-1.5 space-y-1 text-xs">
      <div className="flex items-center gap-1">
        <input ref={search} type="search" aria-label="Search saved projects" placeholder={teams.size || owners.size ? 'Project, vehicle, team or owner' : 'Find a project or vehicle'}
          className="min-w-0 flex-1 rounded px-2 py-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}
          value={query} onChange={e => { setQuery(e.target.value); setPending(null); }} />
        <select aria-label="Sort saved projects" className="rounded px-1 py-2" style={selectStyle}
          value={alphabetical ? 'name' : 'recent'} onChange={e => setAlphabetical(e.target.value === 'name')}>
          <option value="recent">Recent</option><option value="name">Name</option>
        </select>
      </div>
      {pins && (teams.size > 0 || owners.size > 0) && (
        <div className="flex flex-wrap gap-1">
          {teams.size > 0 && (
            <select aria-label="Filter by team" className="max-w-full rounded px-1 py-2" style={selectStyle}
              value={teams.has(team) ? team : ''} onChange={e => { setTeam(e.target.value); setPending(null); }}>
              <option value="">All teams</option>
              {[...teams].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          )}
          {owners.size > 0 && (
            <select aria-label="Filter by owner" className="max-w-full rounded px-1 py-2" style={selectStyle}
              value={owners.has(owner) ? owner : ''} onChange={e => { setOwner(e.target.value); setPending(null); }}>
              <option value="">All owners</option>
              {[...owners].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          )}
          <select aria-label="Group saved projects" className="rounded px-1 py-2" style={selectStyle}
            value={grouped ? groupBy : ''} onChange={e => setGroupBy(e.target.value as GroupBy | '')}>
            <option value="">No grouping</option>
            {teams.size > 0 && <option value="teamName">Group by team</option>}
            {owners.size > 0 && <option value="owner">Group by owner</option>}
          </select>
        </div>
      )}
      <div className={pins ? 'space-y-1' : 'max-h-[156px] space-y-1 overflow-y-auto thin-scroll'}>
        {!results.length && <p role="status" className="p-2">No matches. Try another search{pins && (team || owner) ? ' or clear the filters' : ''}.</p>}
        {results.map((entry, index) => {
          const pinned = pins?.ids.includes(entry.id);
          const previous = results[index - 1];
          const groupStart = !previous || heading(entry) !== heading(previous);
          return (
            <div key={entry.id}>
              {pins && groupStart && (
                <h3 className="break-words pt-3 pb-1 font-semibold" style={{ color: C.muted }}>
                  {heading(entry)}
                </h3>
              )}
              <div className="flex items-center gap-1 rounded px-2 py-1" style={{ border: `1px solid ${C.line}` }}>
                {pending?.id === entry.id && pending.updatedAt === entry.updatedAt && pending.revision === entry.revision ? (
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
                    {(entry.teamName || entry.owner) && (
                      <span className="block break-words">
                        {entry.teamName && `Team: ${entry.teamName}`}
                        {entry.teamName && entry.owner && ' · '}
                        {entry.owner && `Owner: ${entry.owner}`}
                      </span>
                    )}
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
