// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  buildLiveComparisonSubject, compareSnapshots, compareSubjects, createRevisionSnapshot, subjectFromSnapshot,
} from '../../application/revisions';
import { exportableProject } from '../../state/project';
import * as files from '../../io/files';
import { ComparisonView } from './ComparisonView';
import { comparisonReport } from './comparisonReport';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function saved(label: string, createdAt = '2026-01-01T10:00:00Z') {
  return createRevisionSnapshot({ project: exportableProject(), variantId: 'main', parentId: null, label, createdAt });
}

describe('comparison reports', () => {
  it.each(['md', 'html'] as const)('preserves saved dates, recorded deltas and warnings in %s', format => {
    const a = saved('First');
    const b = saved('Second', '2026-02-01T10:00:00Z');
    a.evidence.engineIdentity = { kind: 'test-engine', sha256: null };
    b.evidence.engineIdentity = { kind: 'production-rust-wasm', sha256: 'f'.repeat(64) };
    const comparison = compareSnapshots(a, b);
    comparison.inputChanges.push({ field: 'length', id: 'x', input: 'geometry', label: 'Length', from: 2, to: 4 });
    comparison.metricDeltas.push({ id: 'test', label: 'Example', baseline: 1, variant: 2, delta: 3.25, unit: 'm', status: 'compared' });
    Object.assign(comparison.verification, {
      baselineRecorded: true, variantRecorded: true, baselineEvaluated: true, variantEvaluated: true,
      note: 'Ruleset changed', changedCount: 1, checkRows: [{ key: 'test', label: 'Example check', baselineStatus: 'pass', variantStatus: 'fail', change: 'changed' }],
    });
    const { content } = comparisonReport(comparison, format);
    for (const value of ['First', 'Second', a.createdAt, b.createdAt, 'Length', '+3.25 m', 'Example check',
      'pass', 'fail', 'changed', 'Ruleset changed', 'needs fresh run', 'engine identities differ', 'f'.repeat(64), 'Limitations']) {
      expect(content).toContain(value);
    }
  });

  it('keeps legacy verification gaps and uncertain engine provenance explicit', () => {
    const baseline = saved('Legacy');
    delete baseline.verification;
    const comparison = compareSnapshots(baseline, saved('Recent'));
    const { content } = comparisonReport(comparison, 'md');
    expect(content).toContain('Verification checks were not recorded for: Legacy');
    expect(content).toContain('Engine identity could not be confirmed');
    expect(content).not.toContain('Check changes — 0');
  });

  it('escapes labels and excludes private evidence, unknown fields and structured values', () => {
    const comparison = compareSnapshots(saved('A | <img src=x>'), saved('B'));
    comparison.variantLabel = '[link](javascript:x)\n## heading';
    comparison.baselineEvidence.linkedRunKey = 'PRIVATE';
    comparison.baselineEvidence.evidenceRefs = [{ kind: 'GPS', id: 'PRIVATE', sourceFile: 'PRIVATE.csv', createdAt: '' }];
    comparison.inputChanges.push(
      { field: 'token', id: '1', input: 'launch', label: 'PRIVATE', from: 'PRIVATE', to: 'PRIVATE' },
      { field: 'windTable', id: '2', input: 'launch', label: 'Wind', from: { gps: 'PRIVATE' }, to: [] },
    );
    const html = comparisonReport(comparison, 'html').content;
    const md = comparisonReport(comparison, 'md').content;
    for (const content of [html, md]) {
      expect(content).not.toMatch(/PRIVATE|<img/);
      expect(content).toContain('&lt;img src=x&gt;');
    }
    expect(md).toContain('A \\|');
    expect(md).not.toMatch(/\]\(javascript|\n## heading/);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('script,img,a')).toBeNull();
    expect(doc.querySelector('th[scope=row]')).toBeTruthy();
    expect(html).toContain('@media print');
  });

  it('exports the saved versus live view and announces cancellation and failure', async () => {
    const comparison = compareSubjects(subjectFromSnapshot(saved('Before')), buildLiveComparisonSubject(exportableProject()));
    const save = vi.spyOn(files, 'saveProjectTo').mockResolvedValueOnce({ via: 'cancelled', name: null })
      .mockRejectedValueOnce(new Error('private path'));
    render(<ComparisonView comparison={comparison} />);
    fireEvent.click(screen.getByRole('button', { name: 'Download HTML' }));
    await screen.findByText('Save cancelled.');
    fireEvent.click(screen.getByRole('button', { name: 'Download Markdown' }));
    await screen.findByText(/Could not save/);
    expect(save.mock.calls.map(call => call[2])).toEqual(['text/html', 'text/markdown']);
    for (const [name, content] of save.mock.calls) {
      expect(name).toMatch(/^astraea-comparison-.*\.(html|md)$/);
      expect(content).toContain('Live working design');
      expect(content).toContain('Before');
    }
  });
});

it.each(['md', 'html'] as const)('rechecks freshness before exporting cached flight rows in %s', format => {
  const comparison = compareSnapshots(saved('Before'), saved('After'));
  comparison.baselineMetrics.resultsFresh = comparison.variantMetrics.resultsFresh = true;
  comparison.baselineEvidence.runFreshness = 'stale';
  comparison.variantEvidence.runFreshness = 'current';
  comparison.variantEvidence.linkedRunKey = ' ';
  Object.assign(comparison.metricDeltas[0], { baseline: 1234, variant: 5678, delta: 4444, status: 'compared' });
  const { content } = comparisonReport(comparison, format);
  expect(content).not.toMatch(/1234 m|5678 m|4444 m/);
  expect(content).toContain('needs fresh run');
  expect(content).toContain('stale');
});
