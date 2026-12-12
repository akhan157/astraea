import { useState } from 'react';
import { useProjectStore } from '../../state/project';
import { downloadUnreadableLibraryData, SAVE_COPY_AS_FILE, saveProjectToFile, type ProjectStatus } from '../../state/projectIo';
import type { SavedProjectSummary } from '../../state/projectLibrary';
import { downloadPreservedWorkingSession, useRecoveryNote } from '../../state/workingSession';
import { C } from '../kit/theme';
import { fileStateLabel } from './projectFileStatus';
import { ProjectTimelineBrowser } from './ProjectTimelineBrowser';
import type { TimelineSelection } from './projectTimeline';
import { ProjectList } from './ProjectList';

const PIN_KEY = 'astraea.dashboard.pins.v1';
let sessionPins: string[] | undefined;

function readPins(): string[] {
  if (sessionPins) return sessionPins;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

interface Props {
  onTimelineSelect?: (item: TimelineSelection) => void;
  busy: boolean;
  projects: SavedProjectSummary[];
  temporary: boolean | null;
  libraryError: string;
  unreadable: boolean;
  unsaved: boolean;
  onContinue: () => void;
  onStart: () => void;
  onOpen: (entry: SavedProjectSummary) => void;
  onDelete: (entry: SavedProjectSummary) => void;
}

const button = 'min-h-9 rounded-md px-3 font-medium hover:bg-[var(--c-hover)]';

export function ProjectDashboard({ onTimelineSelect, busy, projects, temporary, libraryError, unreadable, unsaved, onContinue, onStart, onOpen, onDelete }: Props) {
  const [timeline, setTimeline] = useState(false);
  const name = useProjectStore(s => s.project.vehicle.name);
  const file = useProjectStore(s => s.file);
  const recovery = useRecoveryNote();
  const [status, setStatus] = useState<ProjectStatus | null>(null);
  const [ids, setIds] = useState(readPins);
  const toggle = (id: string) => {
    const next = projects.map(p => p.id).filter(key => key === id ? !ids.includes(key) : ids.includes(key));
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(next));
      sessionPins = undefined;
    } catch {
      sessionPins = next;
    }
    setIds(next);
  };

  return (
    <div className="space-y-4 text-xs">
      <section className="space-y-2 rounded-lg p-3" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
        <h2 style={{ color: C.muted }}>Current project</h2>
        <p className="break-words text-base font-semibold">{name || 'Untitled'}</p>
        {unsaved && <p style={{ color: C.changed }}>Unsaved edits</p>}
        <p>Browser copy · {fileStateLabel(file)}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} style={{ background: C.accent, color: C.accentFg }} onClick={onContinue}>Continue editing</button>
          <button type="button" className={button} aria-expanded={timeline} onClick={() => setTimeline(!timeline)}>
            {timeline ? 'Back to dashboard' : 'Project timeline'}
          </button>
          <button type="button" className={button} style={{ border: `1px solid ${C.lineStrong}` }}
            onClick={() => void saveProjectToFile().then(setStatus)}>{SAVE_COPY_AS_FILE}</button>
        </div>
        {status && <p role="status" style={{ color: status.kind === 'error' ? C.bad : C.muted }}>{status.message}</p>}
      </section>
      {timeline ? <ProjectTimelineBrowser onSelect={onTimelineSelect} /> : <>
        <section className="space-y-1">
          <h2 className="font-semibold">Session recovery</h2>
          <p style={{ color: recovery.tone === 'error' ? C.bad : C.muted }}>
            {recovery.message ?? (recovery.preserved ? 'A previous session was kept separately.' : 'No pending recovery notices.')}
          </p>
          {recovery.preserved && (
            <div>
              {!recovery.preserved.durable && <p style={{ color: C.warn }}>Temporary recovery copy. Download it before closing this tab.</p>}
              <button type="button" className="py-2 underline" onClick={() => void downloadPreservedWorkingSession()}>Download kept copy</button>
            </div>
          )}
        </section>
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Browser library</h2>
            <button type="button" className="py-2 underline" onClick={onStart}>New project or import…</button>
          </div>
          {temporary === true && <p role="status" style={{ color: C.warn }}>Temporary library. Copies last only in this tab. Open each project you want to keep and save a file before closing.</p>}
          {temporary === false && <p style={{ color: C.muted }}>Saved in this browser. Clearing site data removes these copies.</p>}
          {sessionPins && <p style={{ color: C.warn }}>Pins are temporary in this tab.</p>}
          {libraryError && <p role="alert" style={{ color: C.bad }}>{libraryError}</p>}
          {unreadable && <button type="button" className="underline" onClick={() => void downloadUnreadableLibraryData().then(setStatus)}>Download unreadable library data</button>}
          {projects.length > 0
            ? <ProjectList busy={busy} projects={projects} pins={{ ids, toggle }} onOpen={onOpen} onDelete={onDelete} />
            : !libraryError && <p>{temporary === null ? 'Loading projects…' : 'No saved projects yet. Choose Project → Save to library to add a named copy.'}</p>}
        </section>
      </>}
    </div>
  );
}
