// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRevisionSnapshot } from '../../application/revisions';
import { useProjectStore } from '../../state/project';
import { resetRevisionStoreForTests, useRevisionStore } from '../../state/revisionStore';
import { resetConsoleState } from '../testFixtures';
import { useOnboardingStore } from './onboardingState';
import { ProjectTimelineBrowser } from './ProjectTimelineBrowser';
import { buildTimeline, type TimelineProject } from './projectTimeline';

const createdAt = '2026-02-02T23:00:00Z';

beforeEach(() => {
  localStorage.clear();
  resetConsoleState();
  resetRevisionStoreForTests();
});
afterEach(() => {
  cleanup();
  useOnboardingStore.setState({ interfaceMode: 'essentials' });
});

function fixture() {
  const ledger = structuredClone(useRevisionStore.getState().ledger);
  ledger.variants = ledger.variants.map(v => ({ ...v, createdAt: '2026-02-04T00:00:00Z' }));
  const project: TimelineProject = { ...useProjectStore.getState().project };
  const snapshot = createRevisionSnapshot({
    project, variantId: ledger.activeVariantId, parentId: null, id: 'rev1', label: 'Before review',
    createdAt, note: 'Check the source file',
  });
  snapshot.evidence.linkedRunKey = 'shared';
  snapshot.evidence.evidenceRefs = [{ id: 'e1', kind: 'altimetry', createdAt }];
  project.cases = [
    { id: 'first', createdAt, kind: 'flight', motorRecordId: 'm', summary: { inputKey: 'shared', name: 'Baseline' } },
    { id: 'older', createdAt: 'unknown', kind: 'flight', motorRecordId: 'm' },
  ];
  project.linkedFlights = [{ id: 'flight-1', samples: [], link: {
    version: 1, linkedAt: createdAt, previous: [], keyMatch: 'matched',
    revision: { revisionId: snapshot.id, label: snapshot.label, variantId: snapshot.variantId, variantName: 'Main',
      createdAt, contentHash: snapshot.contentHash, vehicleName: 'Example', linkedRunKey: 'shared', revisionApogeeM: null },
    log: { logName: 'Field.csv', source: 'csv', sourceSha256: 'unavailable', sampleCount: 0, firstS: 0, lastS: 0 },
    prediction: { runToken: 1, runKey: 'shared', runLabel: 'Run', validity: 'UNKNOWN', runFinishedAt: null,
      dragCalibration: null, points: [], events: [], apogeeM: 0, apogeeS: 0 },
  } }];
  project.ledger = [{ id: 'e1', kind: 'altimeter-csv', title: 'Field data', createdAt, review: 'accepted',
    rawText: 'private samples', note: null, sourceFileName: null, sha256Hex: 'unavailable',
    sampleCount: 3, unitsNote: '', processingSteps: [], linkedRunKey: null }];
  project.evidenceRefs = [{ id: 'e1', createdAt, kind: 'altimetry' }];
  project.experimentNotes = [{ id: 'n1', title: 'Review', body: 'Follow up', createdAt: '2026-02-03T02:00:00+02:00',
    updatedAt: createdAt, revisionId: 'rev1', caseId: 'gone', evidenceId: 'e1', linkedFlightId: 'flight-1' }];
  return { project, ledger: { ...ledger, revisions: [snapshot] } };
}

it('groups by UTC, carries variant matches through links and excludes raw samples', () => {
  const { project, ledger } = fixture();
  project.evidenceRefs.push({ id: 'standalone', createdAt, kind: 'altimetry' });
  const rows = buildTimeline(project, ledger);
  expect(rows.filter(row => row.id === 'e1')).toHaveLength(1);
  expect(rows.find(row => row.kind === 'reference')?.id).toBe('standalone');
  expect(rows.find(row => row.kind === 'revision')?.links.some(link => link.target?.kind === 'ledger' && link.id === 'e1')).toBe(true);
  expect(rows.map(r => r.kind)).toEqual(['variant', 'note', 'revision', 'flight', 'case', 'ledger', 'reference', 'case']);
  expect(rows.find(r => r.kind === 'note')?.day).toBe('2026-02-03');
  expect(rows.at(-1)?.day).toBe('Unknown date');
  expect(rows.filter(r => r.search.includes('main'))).toHaveLength(6);
  expect(rows.some(r => r.search.includes('private samples'))).toBe(false);
  expect(rows.find(r => r.kind === 'revision')?.search).toContain('check the source file');
});

it('filters, follows references and returns keyboard focus without replacing the project', async () => {
  const user = userEvent.setup();
  const { project, ledger } = fixture();
  useProjectStore.setState({ project });
  useRevisionStore.setState({ ledger });
  useOnboardingStore.setState({ interfaceMode: 'research' });
  const onSelect = vi.fn();
  render(<ProjectTimelineBrowser onSelect={onSelect} />);
  await user.selectOptions(screen.getByLabelText('Filter by variant'), 'Main');
  expect(screen.queryByText('older')).toBeNull();
  await user.selectOptions(screen.getByLabelText('Record type'), 'Saved case');
  expect(screen.getByText('Baseline · first')).toBeTruthy();
  expect(screen.queryByText('Field.csv')).toBeNull();
  await user.click(screen.getByText('Clear filters'));
  await user.type(screen.getByRole('searchbox'), 'FOLLOW up');
  const result = screen.getByRole('button', { name: /Review/ });
  result.focus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Missing Saved case · gone')).toBeTruthy();
  expect(screen.getByText('Record ID and provenance').parentElement?.hasAttribute('open')).toBe(true);
  await user.click(screen.getByText('Linked flight · Field.csv'));
  expect(onSelect).toHaveBeenLastCalledWith({ kind: 'flight', id: 'flight-1' });
  expect(screen.getByText('Prediction key: matched')).toBeTruthy();
  await user.click(screen.getByText('Back to results'));
  expect(document.activeElement).toBe(result);
  expect(useProjectStore.getState().project).toBe(project);
});
