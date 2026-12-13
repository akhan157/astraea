// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRevisionSnapshot } from '../../application/revisions';
import { exportableProject } from '../../state/project';
import { downloadText } from '../../io/files';
import { TeamReport } from './TeamReport';
import { handoffHtml, handoffMarkdown, handoffSections, type TeamReportProps } from './teamHandoff';

vi.mock('../../io/files', () => ({ downloadText: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const at = '2026-07-17T14:30:00Z';
const project = exportableProject();
project.vehicle = { ...project.vehicle, name: 'PRIVATE_PROJECT' };
const snapshot = createRevisionSnapshot({
  project, id: 'r1', label: 'Baseline', createdAt: at, note: 'PRIVATE_NOTE', variantId: 'main', parentId: null,
});
const review = { revisionId: 'r1', contentHash: snapshot.contentHash, author: 'Mia', at };
const props: TeamReportProps = {
  projectName: 'A & B </title><script>alert(1)</script>',
  revisions: [snapshot],
  team: {
    name: 'Crew', owner: 'Mia', contributors: ['Ren'],
    history: [{ author: 'Ren', at, action: 'Joined <img src=x>' }],
    reviews: [
      { ...review, id: 'a', kind: 'approve', body: 'Reviewed' },
      { ...review, id: 'b', kind: 'request-changes', body: 'Check again', contentHash: 'old' },
      { ...review, id: 'c', kind: 'resolve', body: 'Done', revisionId: 'r2', replyTo: 'a' },
      { ...review, id: 'd', kind: 'comment', body: 'Hello\n# ![x](https://example.org)', replyTo: 'a' },
    ],
  },
};

it('binds discussion and replies to the exact snapshot and retains orphan records', () => {
  const sections = handoffSections(props);
  expect(sections[1].entries.map(entry => entry.text)).toEqual(['Reviewed', props.team.reviews[3].body]);
  expect(sections[1].entries[1].heading).toContain('Reply to a');
  expect(sections[2].title).toBe('Unlinked reviews');
  expect(sections[2].entries[0].heading).toContain('Content hash mismatch · Revision r1 · Content hash old');
  expect(sections[2].entries[1].heading).toContain('Missing snapshot · Revision r2');
  expect(sections[2].entries[1].heading).toContain('Missing reply target a');
});

it('previews and downloads the same limited fields with inert user markup', () => {
  render(<TeamReport {...props} />);
  const group = screen.getByRole('group', { name: 'Team handoff' });
  expect(group.textContent).toContain('private information');
  fireEvent.click(screen.getByText('Preview handoff contents'));
  const preview = screen.getByRole('region', { name: 'Handoff contents' });
  expect(preview.textContent).toContain(props.projectName);
  expect(downloadText).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Export printable HTML' }));
  fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' }));
  const [[htmlName, html, htmlMime], [mdName, md, mdMime]] = vi.mocked(downloadText).mock.calls;
  expect([htmlName, htmlMime, mdName, mdMime]).toEqual(['team-handoff.html', 'text/html', 'team-handoff.md', 'text/markdown']);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.title).toContain(props.projectName);
  expect(doc.querySelector('script,img,link,iframe')).toBeNull();
  expect(html).toContain('@media print');
  expect(md).toContain(String.raw`Hello<br>\# \!\[x\]\(https&#58;//example.org\)`);
  expect(md).not.toMatch(/<img|<script/);
  for (const text of [group.textContent!, doc.body.textContent!, md]) {
    expect(text).not.toContain('PRIVATE_');
    for (const value of ['never flight approval', 'Baseline', 'Team approval recorded', 'Unlinked reviews', 'Joined', at]) {
      expect(text).toContain(value);
    }
  }
});

it('reports empty history and snapshot lists in either format', () => {
  const sections = handoffSections({ ...props, revisions: [], team: { ...props.team, history: [], reviews: [] } });
  for (const report of [handoffHtml(sections), handoffMarkdown(sections)]) {
    expect(report).toContain('No saved snapshots.');
    expect(report).toContain('No history recorded.');
  }
});

it('announces download errors without exposing exception details', () => {
  vi.mocked(downloadText).mockImplementationOnce(() => { throw new Error('PRIVATE_PATH'); });
  render(<TeamReport {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' }));
  expect(screen.getByRole('status').textContent).toContain('Could not download Markdown');
  expect(screen.getByRole('status').textContent).not.toContain('PRIVATE_PATH');
});

it('reports a reopened decision as pending after resolution until approval is renewed', () => {
  const reviews = [
    props.team.reviews[0],
    { ...props.team.reviews[1], contentHash: snapshot.contentHash },
    { ...props.team.reviews[2], revisionId: 'r1', replyTo: 'b' },
  ];
  const sections = handoffSections({ ...props, team: { ...props.team, reviews } });
  expect(sections[1].details).toContain('Team review pending');
});

it('detaches approval if a valid embedded project changes under the same id and hash', () => {
  const edited = JSON.parse(snapshot.projectJson);
  edited.vehicle.name = 'Replacement';
  const sections = handoffSections({ ...props, revisions: [{ ...snapshot, projectJson: JSON.stringify(edited) }] });
  expect(sections[1].entries).toEqual([]);
  expect(sections[1].details).not.toContain('Approved for team review');
  expect(sections[2].entries[0].heading).toContain('Content hash mismatch');
});
