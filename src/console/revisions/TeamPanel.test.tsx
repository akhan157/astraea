// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { projectContentHash } from '../../application/revisions';
import { readProject, writeProject, validateTeam, type ProjectTeam, type TeamReview } from '../../formats/projectJson';
import { exportableProject, serializeProject, useProjectStore } from '../../state/project';
import { configureRevisionStorage, resetRevisionStoreForTests, useRevisionStore } from '../../state/revisionStore';
import { resetConsoleState } from '../testFixtures';
import { TeamPanel } from './TeamPanel';

const store = useProjectStore.getState;
const revisions = useRevisionStore.getState;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const base: ProjectTeam = { name: 'Campus', owner: 'May', contributors: ['Kim'], history: [], reviews: [] };
const request: TeamReview = { id: 'a', revisionId: 'ref', contentHash: '123abcd0', at: '2026-01-02T00:00:00.000Z',
  author: 'Kim', body: 'Please check the notes', kind: 'request-changes' };
const approve = { ...request, id: 'b', kind: 'approve' as const };
const resolve = { ...request, id: 'c', kind: 'resolve' as const, replyTo: 'a' };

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

it('creates an undoable team, tracks contributor changes and rejects duplicate names', () => {
  render(<TeamPanel />);
  click('Set up team');
  change('Team name', 'Campus');
  change('Your name as project owner', 'May');
  change('Contributors (one per line, excluding owner)', 'Kim\nＭay');
  click('Save team');
  expect(screen.getByRole('alert').textContent).toContain('once');
  change('Contributors (one per line, excluding owner)', 'Kim');
  click('Save team');
  expect(readProject(serializeProject()).team).toMatchObject({ owner: 'May', contributors: ['Kim'] });
  change('Your name', 'Kim');
  click('Edit team');
  change('Contributors (one per line, excluding owner)', 'Kim\nAlex');
  click('Save team');
  expect(store().project.team?.history.at(-1)).toMatchObject({ author: 'Kim', action: 'Added Alex' });
  act(() => store().undo());
  expect(store().project.team?.contributors).toEqual(['Kim']);
  act(() => store().undo());
  expect(store().project.team).toBeUndefined();
});

it('isolates team metadata from engineering inputs and keeps reviews across checkpoint restore', () => {
  const before = exportableProject();
  const project = { ...before, team: base };
  expect(projectContentHash(project)).toBe(projectContentHash(before));
  expect(JSON.parse(writeProject(project)).schemaVersion).toBe('1.15.0');
  expect(JSON.parse(writeProject(before)).schemaVersion).toBe('1.13.0');
  useProjectStore.setState({ project });
  const snap = revisions().saveCheckpoint({ label: 'First' })!;
  expect(readProject(snap.projectJson).team).toBeUndefined();
  const team = { ...base, reviews: [{ ...request, revisionId: snap.id, contentHash: snap.contentHash }] };
  useProjectStore.setState({ project: { ...project, team } });
  expect(revisions().restoreRevision(snap.id, { force: true }).ok).toBe(true);
  expect(readProject(serializeProject()).team).toEqual(team);
});

it('checks reply identity and decision order while retaining historical references', () => {
  for (const reviews of [[request, approve], [request, request], [resolve], [request, { ...resolve, contentHash: 'other' }],
    [request, resolve, { ...resolve, id: 'd' }], [{ ...approve, kind: 'unknown' }], [{ ...approve, body: ' ' }]]) {
    expect(() => validateTeam({ ...base, reviews })).toThrow();
  }
  for (const reviews of [[request, resolve, approve], [request, { ...approve, revisionId: 'other' }]]) {
    const team = { ...base, reviews };
    expect(readProject(writeProject({ ...exportableProject(), team })).team).toEqual(team);
  }
});

it('requires confirmation to remove the team and permits undo', () => {
  useProjectStore.setState({ project: { ...store().project, team: base } });
  render(<TeamPanel />);
  fireEvent.click(screen.getByText(/Contributor history/));
  click('Remove team details');
  click('Keep team');
  expect(store().project.team).toEqual(base);
  click('Remove team details');
  click('Remove team and reviews');
  expect(JSON.parse(serializeProject()).schemaVersion).toBe('1.13.0');
  act(() => store().undo());
  expect(store().project.team).toEqual(base);
});
