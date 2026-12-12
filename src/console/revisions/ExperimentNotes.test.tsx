// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildFlightLink } from '../../evidence/flightLink';
import { InvalidProjectError, readProject, writeProject } from '../../formats/projectJson';
import { exportableProject, serializeProject, useProjectStore } from '../../state/project';
import { configureRevisionStorage, resetRevisionStoreForTests, useRevisionStore } from '../../state/revisionStore';
import { resetConsoleState } from '../testFixtures';
import { ExperimentNotes } from './ExperimentNotes';

const now = '2026-01-01T00:00:00.000Z';
const note = { id: 'n1', title: 'Trial', body: 'Line one\n<em>literal</em>', createdAt: now, updatedAt: now };
const store = useProjectStore.getState;
const revisions = useRevisionStore.getState;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  resetConsoleState();
  configureRevisionStorage(null);
  resetRevisionStoreForTests();
});

afterEach(() => {
  cleanup();
  configureRevisionStorage(undefined);
  resetConsoleState();
});

it('keeps older envelopes unchanged and validates note fields on both read and write', () => {
  const project = exportableProject();
  const previous = readProject(JSON.stringify({ ...project, schemaVersion: '1.13.0' }));
  expect(JSON.parse(writeProject(previous)).schemaVersion).toBe('1.13.0');
  const annotated = writeProject({ ...previous, experimentNotes: [note] });
  expect(JSON.parse(annotated).schemaVersion).toBe('1.14.0');
  expect(writeProject(readProject(annotated))).toBe(annotated);
  expect(readProject(writeProject(previous))).not.toHaveProperty('experimentNotes');
  for (const experimentNotes of [null, {}, [null], [note, note], [{ ...note, id: '' }],
    [{ ...note, body: 2 }], [{ ...note, updatedAt: 'yesterday' }], [{ ...note, caseId: {} }]]) {
    const invalid = { ...project, experimentNotes };
    expect(() => readProject(JSON.stringify(invalid))).toThrow(InvalidProjectError);
    expect(() => writeProject(invalid as typeof project)).toThrow(InvalidProjectError);
  }
  const extra = { ...note, extra: 'discard' };
  expect(readProject(writeProject({ ...project, experimentNotes: [extra] })).experimentNotes).toEqual([note]);
});

it('saves all four links and makes each note action independently undoable', () => {
  const revision = revisions().saveCheckpoint({ label: 'Baseline' })!;
  const samples = [{ timeS: 0, altitudeM: 0 }, { timeS: 1, altitudeM: 2 }];
  const link = buildFlightLink({
    revision, variantName: null, now, sourceSha256: 'unavailable',
    log: { name: 'trial.csv', source: 'csv', samples },
    prediction: {
      runToken: 1, runKey: 'r', runLabel: 'Run', validity: 'PASS', runFinishedAt: now,
      dragCalibration: null, apogeeM: 2, apogeeS: 1, events: [],
      points: samples.map(s => ({ t: s.timeS, alt: s.altitudeM, vz: null })),
    },
  });
  const project = exportableProject();
  useProjectStore.setState({ project: {
    ...project, linkedFlights: [{ id: 'flight-1', link, samples }],
    evidenceRefs: [{ id: 'e1', kind: 'altimetry', createdAt: now }],
    cases: [{ id: 'c1', kind: 'flight', createdAt: now, motorRecordId: project.motorRecords[0].id }],
  } });
  render(<ExperimentNotes />);
  click('Add note');
  change('Note title', note.title);
  change('Note body', note.body);
  change('Revision', revision.id);
  change('Linked flight', 'flight-1');
  change('Evidence', 'e1');
  change('Case', 'c1');
  click('Save note');
  expect(store().file.kind).toBe('dirty-unsaved');
  const saved = readProject(serializeProject()).experimentNotes![0];
  expect(saved).toMatchObject({ title: note.title, body: note.body, revisionId: revision.id,
    linkedFlightId: 'flight-1', evidenceId: 'e1', caseId: 'c1' });
  expect(document.activeElement).toBe(screen.getByRole('article'));
  act(() => { revisions().deleteRevision(revision.id); });
  expect(screen.getByText(/Missing revision/)).toBeTruthy();
  click('Edit note');
  change('Note title', 'Updated');
  change('Evidence', '');
  click('Save note');
  expect(store().project.experimentNotes![0]).toMatchObject({ id: saved.id, createdAt: saved.createdAt,
    title: 'Updated', revisionId: revision.id });
  expect(store().project.experimentNotes![0].evidenceId).toBeUndefined();
  click('Delete note');
  expect(store().project.experimentNotes).toEqual([]);
  act(() => store().undo());
  expect(screen.getByText('Updated')).toBeTruthy();
  act(() => store().undo());
  expect(store().project.experimentNotes).toEqual([saved]);
  act(() => store().undo());
  expect(store().project.experimentNotes).toBeUndefined();
  act(() => store().redo());
  expect(store().project.experimentNotes).toEqual([saved]);
});

it('retains current notes on restore and never resurrects removed notes', () => {
  useProjectStore.setState({ project: { ...store().project, experimentNotes: [note] } });
  const snapshot = revisions().saveCheckpoint({ label: 'Before' })!;
  expect(JSON.parse(snapshot.projectJson)).not.toHaveProperty('experimentNotes');
  expect(readProject(serializeProject()).experimentNotes).toEqual([note]);
  for (const experimentNotes of [[{ ...note, body: 'After' }], [], undefined]) {
    useProjectStore.setState({ project: { ...store().project, experimentNotes } });
    expect(revisions().restoreRevision(snapshot.id, { force: true }).ok).toBe(true);
    expect(store().project.experimentNotes).toEqual(experimentNotes);
  }
});

it('reopens dangling references visibly and preserves them through a body edit', () => {
  const linked = { ...note, revisionId: 'r', linkedFlightId: 'flight-2', caseId: 'c', evidenceId: 'e' };
  const project = readProject(writeProject({ ...exportableProject(), experimentNotes: [linked] }));
  useProjectStore.setState({ project });
  render(<ExperimentNotes />);
  expect(screen.getAllByText(/^Missing /)).toHaveLength(4);
  expect(screen.getByText(/<em>literal<\/em>/)).toBeTruthy();
  click('Edit note');
  change('Note body', 'Revisited');
  click('Save note');
  expect(readProject(serializeProject()).experimentNotes![0]).toMatchObject({
    ...linked, updatedAt: expect.any(String), body: 'Revisited',
  });
});
