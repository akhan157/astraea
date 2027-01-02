import { hasCurrentFlight, type SnapshotComparison, type SnapshotEvidence } from '../../application/revisions';
import { describeEngineIdentity } from '../../engine/identity';
import { FIELD_LABELS, type Change } from '../diff';
import { formatDelta, formatMetric } from './comparisonFormat';

interface Section {
  title: string;
  notes: string[];
  columns: string[];
  rows: string[][];
}

const title = 'Astraea comparison report';

function evidenceSummary(e: SnapshotEvidence): string {
  return `${e.evidenceRefs.length} references · ${e.ledgerCount} ledger entries · ${e.savedCaseCount} saved runs`;
}

// Diffs can carry arbitrary imported fields and complete structured payloads.
// Only export recognized scalar inputs, never stringify the underlying objects.
function inputRow(change: Change): string[] {
  const { field, label, from, to } = change;
  if (!Object.hasOwn(FIELD_LABELS, field) && !['added', 'removed', 'staging'].includes(field)) {
    return ['Other input changed', 'Withheld', 'Withheld'];
  }
  function value(v: unknown): string {
    if (v === undefined) return 'Unset';
    if (v === null) return 'None';
    if (field === 'motorCurve' || typeof v === 'object') return 'Details omitted';
    return String(v);
  }
  return [label, value(from), value(to)];
}

function sections(c: SnapshotComparison, generated: string): Section[] {
  const { baselineEvidence: a, variantEvidence: b, verification: v, partCounts } = c;
  const baselineFresh = hasCurrentFlight(c.baselineMetrics, a);
  const variantFresh = hasCurrentFlight(c.variantMetrics, b);
  const freshness = (e: SnapshotEvidence, current: boolean) =>
    current ? 'current' : e.runFreshness === 'current' ? 'needs fresh run' : e.runFreshness;
  const warnings = [`Generated ${generated}`];
  if (c.freshnessWarning) warnings.push(c.freshnessWarning);
  if (c.engineComparison === 'unknown') warnings.push('Engine identity could not be confirmed for both runs.');
  if (c.engineComparison === 'different' && (!baselineFresh || !variantFresh)) {
    warnings.push('Warning — engine identities differ.');
  }
  const saved = (date: string | null) => date === null ? 'Live working design' : `Saved ${date}`;
  const check = (status: string | null, recorded: boolean, evaluated: boolean) =>
    !recorded ? 'Not recorded' : !evaluated ? 'Not evaluated' : status ?? 'Absent';

  return [
    {
      title: 'Comparison',
      notes: warnings,
      columns: ['Source', 'Baseline', 'Target'],
      rows: [
        ['Name', c.baselineLabel, c.variantLabel],
        ['Revision', saved(c.baselineSavedAt), saved(c.variantSavedAt)],
        ['Run freshness', freshness(a, baselineFresh), freshness(b, variantFresh)],
      ],
    },
    {
      title: 'Changed inputs',
      notes: c.inputChanges.length
        ? [`${partCounts.added} added · ${partCounts.removed} removed · ${partCounts.modified} modified`]
        : ['No input differences.'],
      columns: ['Input', 'Baseline', 'Target'],
      rows: c.inputChanges.map(inputRow),
    },
    {
      title: 'Recorded results and metrics',
      notes: ['Deltas are target minus baseline. A dash means the value is unavailable.'],
      columns: ['Metric', 'Baseline', 'Target', 'Delta'],
      rows: c.metricDeltas.map(r => {
        const flight = ['apogee', 'maxMach', 'railExitSpeed', 'descentRate', 'landingSpeed', 'descentTime', 'drift', 'maxSectionEnergy'].includes(r.id);
        if (flight && (!baselineFresh || !variantFresh)) {
          return [r.label, formatMetric(baselineFresh ? r.baseline : null, r.unit),
            formatMetric(variantFresh ? r.variant : null, r.unit), 'needs fresh run'];
        }
        return [r.label, formatMetric(r.baseline, r.unit), formatMetric(r.variant, r.unit),
          r.status === 'compared' ? formatDelta(r.delta, r.unit) : r.unavailableReason ?? 'Unavailable'];
      }),
    },
    {
      title: 'Verification',
      notes: [
        `Ruleset — ${v.baselineRulesetLabel} → ${v.variantRulesetLabel}`,
        ...(v.note ? [v.note] : []),
        ...(v.baselineEvaluated && v.variantEvaluated
          ? [`Check changes — ${v.changedCount}`]
          : []),
        ...(v.checkRows.length ? [] : ['No verification checks recorded for comparison.']),
      ],
      columns: ['Check', 'Baseline', 'Target', 'Change'],
      rows: v.checkRows.map(r => [
        r.label, check(r.baselineStatus, v.baselineRecorded, v.baselineEvaluated),
        check(r.variantStatus, v.variantRecorded, v.variantEvaluated), r.change,
      ]),
    },
    {
      title: 'Provenance',
      notes: [],
      columns: ['Record', 'Baseline', 'Target'],
      rows: [
        ['Engine', describeEngineIdentity(a.engineIdentity), describeEngineIdentity(b.engineIdentity)],
        ['Flight model', a.flightModelId, b.flightModelId],
        ['Aerodynamic model', a.aeroModelId, b.aeroModelId],
        ['Calibration', a.calibrationActive ? 'Active' : 'Inactive', b.calibrationActive ? 'Active' : 'Inactive'],
        ['Evidence', evidenceSummary(a), evidenceSummary(b)],
      ],
    },
    {
      title: 'Limitations',
      notes: [
        'This summary uses existing results. It does not rerun simulations or certify flight safety.',
        'Only recognized scalar inputs are shown in detail. Raw logs, GPS fields, source files and full project records are excluded.',
      ],
      columns: [], rows: [],
    },
  ];
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function markdownText(text: string): string {
  return escapeHtml(text.replace(/\s+/g, ' ').trim()).replace(/[\\`*_{}[\]()|!~]/g, '\\$&');
}

function markdownSection({ title, notes, columns, rows }: Section): string {
  const line = (cells: string[]) => `| ${cells.map(markdownText).join(' | ')} |`;
  const table = rows.length ? [line(columns), line(columns.map(() => '---')), ...rows.map(line)].join('\n') : '';
  return [`## ${title}`, ...notes.map(markdownText), table].filter(Boolean).join('\n\n');
}

function htmlSection({ title, notes, columns, rows }: Section): string {
  const heading = `<h2>${title}</h2>${notes.map(n => `<p>${escapeHtml(n)}</p>`).join('')}`;
  if (!rows.length) return heading;
  const headers = columns.map(c => `<th scope="col">${escapeHtml(c)}</th>`).join('');
  const body = rows.map(([key, ...cells]) => `<tr><th scope="row">${escapeHtml(key)}</th>${
    cells.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')
  }</tr>`).join('\n');
  return `${heading}<table aria-label="${title}"><thead><tr>${headers}</tr></thead><tbody>${body}</tbody></table>`;
}

export function comparisonReport(comparison: SnapshotComparison, format: 'html' | 'md', now = new Date()) {
  const generated = now.toISOString();
  const filename = `astraea-comparison-${generated.slice(0, 10)}.${format}`;
  const parts = sections(comparison, generated);
  if (format === 'md') {
    return { filename, mime: 'text/markdown', content: `# ${title}\n\n${parts.map(markdownSection).join('\n\n')}\n` };
  }
  const content = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${title}</title>
<style>
body{max-width:60rem;margin:auto;padding:4%;font:1rem/1.5 system-ui,sans-serif;color:#152637;overflow-wrap:anywhere}
h2{margin:1.6em 0 .4em;color:#164e63;font-size:1.2em}p{margin:.5em 0}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-variant-numeric:tabular-nums}
th,td{text-align:left;vertical-align:top;border-bottom:1px solid #98abba;padding:.45em}
thead{background:#e4f2f6}
@page{margin:16mm}
@media print{body{font-size:10pt;padding:0;color:black}h1,h2,thead{break-after:avoid}tr,p{break-inside:avoid}thead{display:table-header-group}}
</style></head><body><main><h1>${title}</h1>
${parts.map(htmlSection).join('\n')}
</main></body></html>`;
  return { filename, mime: 'text/html', content };
}
