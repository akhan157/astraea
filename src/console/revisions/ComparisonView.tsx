import { useState } from 'react';
import { saveProjectTo } from '../../io/files';
import { Button } from '../kit/Fields';
import { formatMetric, formatDelta } from './comparisonFormat';
import { comparisonReport } from './comparisonReport';
import type { SnapshotComparison, VerificationCheckDeltaRow } from '../../application/revisions';
import type { VerdictStatus } from '../../application/verificationVerdict';
import { describeEngineIdentity } from '../../engine/identity';
import { C } from '../kit/theme';

function showValue(value: unknown): string {
  return value === undefined ? 'unset' : JSON.stringify(value);
}

const CHECK_STATUS_META: Record<VerdictStatus, { label: string; color: string }> = {
  pass: { label: 'Pass', color: C.ok },
  fail: { label: 'Fail', color: C.bad },
  caution: { label: 'Caution', color: C.warn },
  unknown: { label: 'Unknown', color: C.unknown },
  info: { label: 'Info', color: C.muted },
  invalid: { label: 'Run invalid', color: C.bad },
  'n/a': { label: 'N/A', color: C.dim },
  'needs-run': { label: 'Needs run', color: C.unknown },
};

function formatCheckStatus(status: VerdictStatus | null, recorded: boolean): { label: string; color: string } {
  if (status !== null) return CHECK_STATUS_META[status];
  return recorded ? { label: '—', color: C.dim } : { label: 'Not recorded', color: C.dim };
}

function formatCheckChange(change: VerificationCheckDeltaRow['change']): { label: string; color: string } {
  switch (change) {
    case 'changed':
      return { label: 'Changed', color: C.warn };
    case 'added':
      return { label: 'Added', color: C.accent };
    case 'removed':
      return { label: 'Removed', color: C.muted };
    case 'unchanged':
      return { label: 'Unchanged', color: C.dim };
    default:
      return { label: 'Unavailable', color: C.dim };
  }
}

export function ComparisonView({ comparison }: { comparison: SnapshotComparison }) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  async function download(format: 'html' | 'md') {
    setSaving(true);
    setMessage('');
    try {
      const report = comparisonReport(comparison, format);
      const result = await saveProjectTo(report.filename, report.content, report.mime, { enforceExt: format });
      setMessage(result.via === 'cancelled' ? 'Save cancelled.' : `Exported ${result.name}`);
    } catch {
      setMessage('Could not save the comparison report. Try another location.');
    } finally {
      setSaving(false);
    }
  }

  const { verification } = comparison;
  const verificationComparable =
    verification.baselineRecorded
    && verification.variantRecorded
    && verification.baselineEvaluated
    && verification.variantEvaluated;

  return (
    <div className="space-y-2 rounded-md p-2.5 text-[11.5px]" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{comparison.baselineLabel}</strong>
        <span style={{ color: C.dim }}>→</span>
        <strong>{comparison.variantLabel}</strong>
        <span className="ml-auto font-geist-mono text-[10.5px]" style={{ color: C.muted }}>
          {comparison.partCounts.added} added · {comparison.partCounts.removed} removed · {comparison.partCounts.modified} modified
        </span>
      </div>

      {comparison.freshnessWarning && (
        <div role="status" className="rounded px-2 py-1 text-[11px]" style={{ background: 'rgba(245,181,68,0.12)', color: C.warn }}>
          {comparison.freshnessWarning}
        </div>
      )}

      <div>
        <div className="mb-1 text-[11px] font-medium" style={{ color: C.muted }}>Input differences</div>
        {comparison.inputChanges.length === 0 ? (
          <p style={{ color: C.dim }}>No input differences between these snapshots.</p>
        ) : (
          <ul className="max-h-36 space-y-0.5 overflow-auto">
            {comparison.inputChanges.map((change) => (
              <li key={change.id}>
                <span>{change.label}</span>:{' '}
                <code style={{ color: C.muted }}>{showValue(change.from)}</code> → <code>{showValue(change.to)}</code>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <div className="mb-1 text-[11px] font-medium" style={{ color: C.muted }}>Recorded results & metrics</div>
        <table className="w-full text-left text-[11px]" aria-label="Snapshot metric comparison">
          <thead>
            <tr style={{ color: C.dim }}>
              <th className="py-0.5 font-normal">Metric</th>
              <th className="py-0.5 font-normal">Baseline</th>
              <th className="py-0.5 font-normal">Target</th>
              <th className="py-0.5 font-normal">Delta</th>
            </tr>
          </thead>
          <tbody>
            {comparison.metricDeltas.map((row) => (
              <tr key={row.id} style={{ borderTop: `1px solid ${C.line}` }}>
                <td className="py-0.5">{row.label}</td>
                <td className="py-0.5 font-geist-mono">{formatMetric(row.baseline, row.unit)}</td>
                <td className="py-0.5 font-geist-mono">{formatMetric(row.variant, row.unit)}</td>
                <td className="py-0.5 font-geist-mono" style={{ color: row.status === 'compared' ? C.fg : C.dim }}>
                  {row.status === 'compared' ? formatDelta(row.delta, row.unit) : (row.unavailableReason ?? 'needs fresh run')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-1.5 pt-1" style={{ borderTop: `1px solid ${C.line}` }}>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-medium" style={{ color: C.muted }}>Verification checks</span>
          <span
            className="rounded px-1.5 py-0.5 font-geist-mono text-[10px]"
            style={{
              background: C.panel,
              border: `1px solid ${verification.rulesetChanged ? C.warn : C.line}`,
              color: verification.rulesetChanged ? C.warn : C.muted,
            }}
          >
            {verification.rulesetChanged
              ? `Ruleset: ${verification.baselineRulesetLabel} → ${verification.variantRulesetLabel}`
              : `Ruleset: ${verification.variantRulesetLabel}`}
          </span>
          {verificationComparable && (
            <span className="ml-auto font-geist-mono text-[10.5px]" style={{ color: verification.changedCount > 0 ? C.warn : C.dim }}>
              {verification.changedCount === 0
                ? 'No check status changes'
                : `${verification.changedCount} check ${verification.changedCount === 1 ? 'change' : 'changes'}`}
            </span>
          )}
        </div>

        {verification.note && (
          <div role="status" className="rounded px-2 py-1 text-[11px]" style={{ background: 'rgba(245,181,68,0.10)', color: C.warn }}>
            {verification.note}
          </div>
        )}

        {verification.checkRows.length === 0 ? (
          <p className="text-[11px]" style={{ color: C.dim }}>No verification checks recorded for comparison.</p>
        ) : (
          <table className="w-full text-left text-[11px]" aria-label="Verification check comparison">
            <thead>
              <tr style={{ color: C.dim }}>
                <th className="py-0.5 font-normal">Check</th>
                <th className="py-0.5 font-normal">Baseline</th>
                <th className="py-0.5 font-normal">Target</th>
                <th className="py-0.5 font-normal">Status</th>
              </tr>
            </thead>
            <tbody>
              {verification.checkRows.map((row) => {
                const baseMeta = formatCheckStatus(row.baselineStatus, verification.baselineRecorded && verification.baselineEvaluated);
                const varMeta = formatCheckStatus(row.variantStatus, verification.variantRecorded && verification.variantEvaluated);
                const changeMeta = formatCheckChange(row.change);
                return (
                  <tr key={row.key} data-verification-check-row={row.key} style={{ borderTop: `1px solid ${C.line}` }}>
                    <td className="py-0.5">{row.label}</td>
                    <td className="py-0.5 font-geist-mono" style={{ color: baseMeta.color }}>{baseMeta.label}</td>
                    <td className="py-0.5 font-geist-mono" style={{ color: varMeta.color }}>{varMeta.label}</td>
                    <td className="py-0.5 font-geist-mono" style={{ color: changeMeta.color }}>{changeMeta.label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid grid-cols-1 gap-1 pt-1 font-geist-mono text-[10.5px] md:grid-cols-2" style={{ color: C.muted, borderTop: `1px solid ${C.line}` }}>
        <div>Baseline engine: {describeEngineIdentity(comparison.baselineEvidence.engineIdentity)}</div>
        <div>Target engine: {describeEngineIdentity(comparison.variantEvidence.engineIdentity)}</div>
        <div>
          Baseline evidence: {comparison.baselineEvidence.evidenceRefs.length} refs · {comparison.baselineEvidence.ledgerCount} ledger · {comparison.baselineEvidence.savedCaseCount} runs
        </div>
        <div>
          Target evidence: {comparison.variantEvidence.evidenceRefs.length} refs · {comparison.variantEvidence.ledgerCount} ledger · {comparison.variantEvidence.savedCaseCount} runs
        </div>
      </div>
      <div role="group" aria-label="Share comparison" className="space-y-1 pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
        <p style={{ color: C.muted }}>
          Reports include names, dates, changed inputs, results, verification and evidence counts.
          Review names before sharing. Raw logs, GPS fields and project files are excluded.
          Open HTML in a browser to print.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button small disabled={saving} onClick={() => void download('html')}>Download HTML</Button>
          <Button small disabled={saving} onClick={() => void download('md')}>Download Markdown</Button>
        </div>
        <div role="status">{message}</div>
      </div>
    </div>
  );
}
