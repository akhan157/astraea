import { useMemo } from 'react';
import type { RocketVehicle } from '../../core/types';
import type { Design } from '../design';
import { diffDesigns } from '../diff';
import { C } from '../kit/theme';
import { Range, Select } from '../kit/Controls';
import {
  buildLiveComparisonSubject,
  compareSubjects,
  subjectFromSnapshot,
  type RevisionSnapshot,
} from '../../application/revisions';
import { exportableProject } from '../../state/project';
import { captureCurrentLiveRun } from '../../state/revisionStore';
import { describeEngineIdentity } from '../../engine/identity';

export function ComparePanel({
  design,
  checkpoint,
  checkpointNumber,
  blend,
  onBlend,
  onClose,
  savedRevisions = [],
  variantNames,
  selectedRevisionId = null,
  onSelectRevisionId,
}: {
  design: Design;
  checkpoint: RocketVehicle | null;
  checkpointNumber: number;
  blend: number;
  onBlend: (value: number) => void;
  onClose: () => void;
  savedRevisions?: RevisionSnapshot[];
  variantNames?: ReadonlyMap<string, string>;
  selectedRevisionId?: string | null;
  onSelectRevisionId?: (id: string | null) => void;
}) {
  const selectedSnapshot = useMemo(
    () => (selectedRevisionId ? savedRevisions.find((r) => r.id === selectedRevisionId) ?? null : null),
    [savedRevisions, selectedRevisionId],
  );

  const snapshotComparison = useMemo(() => {
    if (!selectedSnapshot) return null;
    try {
      const base = subjectFromSnapshot(selectedSnapshot);
      const current = buildLiveComparisonSubject(exportableProject(), captureCurrentLiveRun());
      return compareSubjects(base, current);
    } catch {
      return null;
    }
  }, [selectedSnapshot, design]);

  const changes = useMemo(
    () => (snapshotComparison ? snapshotComparison.inputChanges : checkpoint ? diffDesigns({ ...design, vehicle: checkpoint }, design) : []),
    [snapshotComparison, checkpoint, design],
  );
  const count = (kind: 'added' | 'removed' | 'modified'): number =>
    new Set(
      changes
        .filter((change) => (kind === 'modified' ? change.field !== 'added' && change.field !== 'removed' : change.field === kind))
        .map((change) => change.partId ?? change.id),
    ).size;
  const show = (value: unknown): string => (value === undefined ? 'unset' : JSON.stringify(value));
  const hasOverlay = snapshotComparison !== null || checkpoint !== null;

  return (
    <section
      aria-label="Revision comparison"
      className="max-h-60 shrink-0 overflow-auto px-4 py-3 text-[11.5px]"
      style={{ background: C.panel, borderBottom: `1px solid ${C.line}` }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <strong>
          {selectedSnapshot
            ? `Saved revision: ${selectedSnapshot.label}`
            : `Prior edit checkpoint ${checkpointNumber || '—'}`}
        </strong>
        {savedRevisions.length > 0 && onSelectRevisionId && (
          <label className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: C.muted }}>
            Compare against
            <Select
              ariaLabel="Compare against"
              value={selectedRevisionId ?? ''}
              onChange={(val) => onSelectRevisionId(val || null)}
            >
              <option value="">Prior edit checkpoint {checkpointNumber || '—'}</option>
              {savedRevisions.map((rev) => (
                <option key={rev.id} value={rev.id}>
                  [{variantNames?.get(rev.variantId) ?? 'Variant'}] {rev.label}
                </option>
              ))}
            </Select>
          </label>
        )}
        <button
          type="button"
          className="ml-auto rounded px-2 py-1 hover:bg-[var(--c-hover)]"
          style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
          onClick={onClose}
        >
          Close comparison
        </button>
      </div>
      {!hasOverlay ? (
        <p style={{ color: C.muted }}>No prior revision exists yet. No comparison overlay is drawn.</p>
      ) : (
        <>
          <p>{count('added')} added · {count('removed')} removed · {count('modified')} modified</p>
          <label className="flex items-center gap-3">
            {selectedSnapshot ? 'Saved revision' : 'Checkpoint'}{' '}
            <Range
              ariaLabel="Comparison blend"
              className="min-w-32 flex-1"
              min={0}
              max={100}
              value={blend}
              onChange={(value) => onBlend(Math.max(0, Math.min(100, value)))}
            />{' '}
            Current {blend}%
          </label>
          {snapshotComparison?.freshnessWarning && (
            <p role="status" className="mt-1 text-[11px]" style={{ color: C.warn }}>
              {snapshotComparison.freshnessWarning}
            </p>
          )}
          {snapshotComparison && (
            <p className="mt-1 font-geist-mono text-[10.5px]" style={{ color: C.dim }}>
              Saved engine: {describeEngineIdentity(snapshotComparison.baselineEvidence.engineIdentity)} · Evidence refs: {snapshotComparison.baselineEvidence.evidenceRefs.length} · Saved runs: {snapshotComparison.baselineEvidence.savedCaseCount}
            </p>
          )}
          {changes.length === 0 ? (
            <p>No differences from this {selectedSnapshot ? 'saved revision' : 'checkpoint'}.</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {changes.map((change) => (
                <li key={change.id}>
                  <span>{change.label}</span>: <code style={{ color: C.muted }}>{show(change.from)}</code> → <code>{show(change.to)}</code>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
