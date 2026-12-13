import { useState, type ReactNode } from 'react';
import { hasVerifiedContent, makeRevisionId } from '../../application/revisions';
import { formatLocalTimestamp } from '../../formats/localTime';
import { validateTeam, type ProjectTeam, type TeamReview } from '../../formats/projectJson';
import { useProjectStore } from '../../state/project';
import { useRevisionStore } from '../../state/revisionStore';
import { Select } from '../kit/Controls';
import { Button } from '../kit/Fields';
import { C } from '../kit/theme';

const style = { color: C.fg, background: C.sunken, border: `1px solid ${C.line}` };
type Draft = { original?: ProjectTeam; name: string; owner: string; people: string };
type Controls = (team: ProjectTeam, author: string, add: (entry: TeamReview) => void) => ReactNode;

export function TeamPanel({ children }: { children?: Controls }) {
  const team = useProjectStore(s => s.project.team);
  const [draft, setDraft] = useState<Draft>();
  const [removal, setRemoval] = useState<ProjectTeam>();
  const [identity, setIdentity] = useState('');
  const [error, setError] = useState('');
  const members = team ? [team.owner, ...team.contributors] : [];
  const author = members.includes(identity) ? identity : '';

  function commit(label: string, next: ProjectTeam) {
    const { project, editProject } = useProjectStore.getState();
    if (project.team !== team) {
      setError('Team details changed. Reopen the editor.');
      return false;
    }
    try {
      const checked = validateTeam(next);
      editProject({ label, key: makeRevisionId('team'), project: { ...project, team: checked } });
      setError('');
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check team details.');
      return false;
    }
  }

  function save() {
    if (!draft || draft.original !== team) return;
    const owner = draft.owner.trim();
    const name = draft.name.trim();
    const contributors = draft.people.split('\n').map(s => s.trim()).filter(Boolean);
    const previous = team?.contributors ?? [];
    const changes = [
      team?.name !== name && (team ? `Renamed ${team.name} to ${name}` : `Created ${name}`),
      team?.owner !== owner && `Owner assigned to ${owner}`,
      ...contributors.filter(s => !previous.includes(s)).map(s => `Added ${s}`),
      ...previous.filter(s => !contributors.includes(s)).map(s => `Removed ${s}`),
    ].filter((s): s is string => !!s);
    const at = new Date().toISOString();
    if (!changes.length || commit(team ? 'Edit team' : 'Set up team', {
      name, owner, contributors, reviews: team?.reviews ?? [],
      history: [...(team?.history ?? []), ...changes.map(action => ({ action, at, author: team ? author : owner }))],
    })) {
      setDraft(undefined);
      setError('');
      if (!team) setIdentity(owner);
    }
  }

  function add(review: TeamReview) {
    const current = useRevisionStore.getState().ledger.revisions;
    if (!team || !author || review.author !== author ||
        !current.some(r => r.id === review.revisionId && r.contentHash === review.contentHash && hasVerifiedContent(r))) {
      setError('Choose your name and a saved checkpoint before recording a review.');
      return;
    }
    commit('Record team review', { ...team, reviews: [...team.reviews, review] });
  }

  return <section aria-label="Team review" className="space-y-2 break-words rounded-md p-2.5 text-[11.5px]"
    style={{ background: C.panel, border: `1px solid ${C.line}` }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{team ? `Team · ${team.name}` : 'Team review'}</strong>
      {!draft && <Button small disabled={!!team && !author} onClick={() => {
        setRemoval(undefined);
        setDraft({ original: team, name: team?.name ?? '', owner: team?.owner ?? '', people: team?.contributors.join('\n') ?? '' });
        setError('');
      }}>{team ? 'Edit team' : 'Set up team'}</Button>}
    </div>
    {!team && !draft && <p>Invite feedback on a saved checkpoint by sharing a complete project archive.</p>}
    {team && <>
      <p>Owner · {team.owner}</p>
      <label className="block">Your name
        <Select ariaLabel="Your name" value={author} onChange={setIdentity} disabled={!!draft}>
          <option value="">Choose a team member</option>
          {members.map(name => <option key={name} value={name}>{name}</option>)}
        </Select>
      </label>
      {!author && <p>Choose your name above to edit the team or post a review.</p>}
      <details><summary className="cursor-pointer">Contributor history ({team.history.length})</summary>
        <ol>{team.history.map((h, i) => <li key={i} className="py-1">{h.action} · {h.author} · {formatLocalTimestamp(h.at)}</li>)}</ol>
        {removal === team ? <div role="alertdialog" aria-label="Remove team details" className="space-y-1">
          <p>Remove all team names, contributor history and reviews from this project? Existing files and shared copies will keep them. You can undo this change.</p>
          <Button small onClick={() => {
            const { project, editProject } = useProjectStore.getState();
            if (project.team !== team) return;
            editProject({ label: 'Remove team', key: makeRevisionId('team'), project: { ...project, team: undefined } });
            setRemoval(undefined);
            setIdentity('');
            setError('');
          }}>Remove team and reviews</Button>
          <Button small onClick={() => setRemoval(undefined)}>Keep team</Button>
        </div> : <Button small disabled={!!draft} onClick={() => setRemoval(team)}>Remove team details</Button>}
      </details>
    </>}
    {(draft || team) && <p style={{ color: C.muted }}>Names are self-reported. Files include names, past members and reviews.
      Share a complete archive to include checkpoints. Edits stay local until you share another copy.</p>}
    {draft && <form className="space-y-2" onSubmit={event => { event.preventDefault(); save(); }}>
      {(['name', 'owner'] as const).map(key => <label className="block" key={key}>
        {key === 'name' ? 'Team name' : team ? 'Project owner' : 'Your name as project owner'}
        <input required maxLength={100} style={style} className="block w-full rounded p-1.5" value={draft[key]}
          onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
      </label>)}
      <label className="block">Contributors (one per line, excluding owner)
        <textarea rows={3} className="block w-full rounded p-1.5" style={style} value={draft.people}
          onChange={e => setDraft({ ...draft, people: e.target.value })} />
      </label>
      {draft.original !== team && <p role="alert">Team changed. Cancel and reopen the editor.</p>}
      <div className="flex gap-2">
        <Button small primary type="submit" disabled={draft.original !== team || !draft.owner.trim() || !draft.name.trim()}>Save team</Button>
        <Button small onClick={() => { setDraft(undefined); setError(''); }}>Cancel</Button>
      </div>
    </form>}
    {error && <p role="alert" style={{ color: C.warn }}>{error}</p>}
    {team && children?.(team, author, add)}
  </section>;
}
