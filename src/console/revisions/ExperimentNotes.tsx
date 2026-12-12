import { useEffect, useMemo, useRef, useState } from 'react';
import { makeRevisionId } from '../../application/revisions';
import { withRunCases } from '../../application/runCases';
import { formatLocalTimestamp } from '../../formats/localTime';
import type { ExperimentNote } from '../../formats/projectJson';
import { useAnalysisStore } from '../../state/analysis';
import { useProjectStore } from '../../state/project';
import { useRevisionStore } from '../../state/revisionStore';
import { Select } from '../kit/Controls';
import { Button } from '../kit/Fields';
import { C } from '../kit/theme';

const links = [
  ['revisionId', 'Revision'],
  ['linkedFlightId', 'Linked flight'],
  ['evidenceId', 'Evidence'],
  ['caseId', 'Case'],
] as const;

type Draft = Omit<ExperimentNote, 'id' | 'createdAt' | 'updatedAt'>;
const fieldStyle = { background: C.sunken, border: `1px solid ${C.line}`, color: C.fg };

function commitNotes(label: string, experimentNotes: ExperimentNote[]) {
  const { project, editProject } = useProjectStore.getState();
  editProject({ label, key: makeRevisionId('note-edit'), project: { ...project, experimentNotes } });
}

export function ExperimentNotes() {
  const project = useProjectStore(s => s.project);
  const revisions = useRevisionStore(s => s.ledger.revisions);
  const history = useAnalysisStore(s => s.history);
  const notes = project.experimentNotes ?? [];
  const [editor, setEditor] = useState<{ original?: ExperimentNote; draft: Draft } | null>(null);
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null);
  const target = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusNoteId) return;
    target.current?.focus();
    setFocusNoteId(null);
  }, [focusNoteId]);

  const needsCases = !!editor || notes.some(note => note.caseId);
  const options = useMemo(() => {
    let cases = project.cases;
    try {
      if (needsCases) cases = withRunCases(project, history).cases;
    } catch {
      // An unexportable session run must not block access to saved notes.
    }
    const evidence = new Map(project.evidenceRefs.map(r => [r.id, r.sourceFile ?? r.kind]));
    for (const entry of project.ledger) evidence.set(entry.id, entry.title);
    return {
      revisionId: new Map(revisions.map(r => [r.id, r.label])),
      linkedFlightId: new Map(project.linkedFlights?.map(f => [f.id, f.link.log.logName])),
      evidenceId: evidence,
      caseId: new Map(cases.map(c => [c.id, `${c.kind} · ${formatLocalTimestamp(c.createdAt)}`])),
    };
  }, [project, history, revisions, needsCases]);

  const stale = editor?.original && !notes.includes(editor.original);
  function save() {
    if (!editor || stale || !editor.draft.title.trim()) return;
    const { original, draft } = editor;
    const now = new Date().toISOString();
    const note: ExperimentNote = {
      ...draft, title: draft.title.trim(),
      id: original?.id ?? makeRevisionId('note'),
      createdAt: original?.createdAt ?? now, updatedAt: now,
    };
    commitNotes(original ? 'Edit experiment note' : 'Add experiment note',
      original ? notes.map(n => n === original ? note : n) : [note, ...notes]);
    setFocusNoteId(note.id);
    setEditor(null);
  }

  return (
    <section aria-label="Experiment notes" className="space-y-2 rounded-md p-2.5 text-[11.5px]"
      style={{ background: C.panel, border: `1px solid ${C.line}` }}>
      <div className="flex items-center justify-between">
        <strong>Experiment notes ({notes.length})</strong>
        <Button small disabled={!!editor} onClick={() => setEditor({ draft: { title: '', body: '' } })}>Add note</Button>
      </div>
      {editor && (
        <form className="space-y-2" onSubmit={event => { event.preventDefault(); save(); }}>
          <input autoFocus aria-label="Note title" placeholder="Note title" className="w-full rounded p-1.5"
            style={fieldStyle} value={editor.draft.title}
            onChange={e => setEditor({ ...editor, draft: { ...editor.draft, title: e.target.value } })} />
          <textarea aria-label="Note body" placeholder="What changed and why?" className="w-full rounded p-1.5"
            rows={4} style={fieldStyle} value={editor.draft.body}
            onChange={e => setEditor({ ...editor, draft: { ...editor.draft, body: e.target.value } })} />
          {links.map(([key, label]) => {
            const value = editor.draft[key] ?? '';
            return (
              <label key={key} className="grid grid-cols-[6rem_minmax(0,1fr)] items-center">
                {label}
                <Select ariaLabel={label} value={value} onChange={id => {
                  const draft = { ...editor.draft };
                  if (id) draft[key] = id;
                  else delete draft[key];
                  setEditor({ ...editor, draft });
                }}>
                  <option value="">None</option>
                  {value && !options[key].has(value) && <option value={value}>Missing · {value}</option>}
                  {Array.from(options[key], ([id, name]) => <option key={id} value={id}>{name} · {id}</option>)}
                </Select>
              </label>
            );
          })}
          {stale && <p role="alert">This note changed while editing. Cancel and reopen it to continue.</p>}
          <Button small primary type="submit" disabled={!!stale || !editor.draft.title.trim()}>Save note</Button>
          <Button small onClick={() => setEditor(null)}>Cancel</Button>
        </form>
      )}
      {notes.map(note => (
        <article key={note.id} ref={focusNoteId === note.id ? target : undefined} tabIndex={-1}
          aria-label={note.title} className="space-y-1 rounded p-2 [overflow-wrap:anywhere]" style={fieldStyle}>
          <strong>{note.title}</strong>
          <div style={{ color: C.dim }}>Updated {formatLocalTimestamp(note.updatedAt)}</div>
          <p className="whitespace-pre-wrap">{note.body}</p>
          {links.map(([key, label]) => {
            const id = note[key];
            if (!id) return null;
            const name = options[key].get(id);
            return <div key={key} style={{ color: name === undefined ? C.warn : C.muted }}>
              {name === undefined ? `Missing ${label.toLowerCase()} · ${id}` : `${label} · ${name} · ${id}`}
            </div>;
          })}
          <Button small disabled={!!editor} onClick={() => setEditor({ original: note, draft: note })}>Edit note</Button>
          <Button small disabled={!!editor} onClick={() => commitNotes('Delete experiment note', notes.filter(n => n !== note))}>
            Delete note
          </Button>
        </article>
      ))}
    </section>
  );
}
