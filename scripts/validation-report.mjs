#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { audit } from '../src/evidence/validation/audit.mjs';
import { canonicalJson } from '../src/evidence/validation/canonical.mjs';
import { metricInfo } from '../src/evidence/validation/metrics.mjs';

const usage = 'Usage: node scripts/validation-report.mjs REPORT.json [PLAN_DIGEST [ORIGINAL_DIGEST]]';

// Keep user-supplied text inside a literal GFM table cell, including pipes,
// line breaks, backticks and direction overrides.
function cell(value) {
  if (value == null) return '—';
  if (Array.isArray(value)) return '[' + value.map(cell).join(', ') + ']';
  if (typeof value === 'number') return String(Number(value.toPrecision(5)));
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (['eligible', 'excluded', 'inside', 'outside', 'unknown', 'indeterminate'].includes(value)) return value;
  if (typeof value !== 'string') return String(value);
  const literal = value.replace(/[\\`|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    c => '\\u{' + c.codePointAt(0).toString(16) + '}');
  return '` ' + literal + ' `';
}

const metric = key => {
  const { label, unit } = metricInfo(key);
  return label + ' (' + unit + ')';
};

function render(report, planDigest, originalDigest) {
  const { plan, digest, observations, corrections } = report;
  if (!Array.isArray(corrections)) throw new Error('Expected an audit corrections array');
  const replay = audit(plan, planDigest ?? digest, observations, corrections);
  if (originalDigest !== undefined && originalDigest !== replay.originalDigest) {
    throw new Error('Original observation digest mismatch');
  }
  if (canonicalJson(report) !== canonicalJson(replay)) throw new Error('Report differs from audit replay');

  const { rows, excluded } = replay;
  const lines = [
    '# Validation audit — ' + plan.kind,
    '',
    '**Private by default.** Review identifiers, sources, timestamps, hashes, reviewer names and free text before sharing.',
    '',
    'Audit replay matched. Plan digest ' + (planDigest ? 'checked against supplied value' : 'from report only') +
      '. Original observation digest ' + (originalDigest ? 'checked against supplied value' : 'from report only') + '.',
    'Replay does not authenticate files, timestamps or correction approvals.',
    '',
    '- Scorer ' + cell(plan.scorer) + ' · sealed ' + cell(plan.sealedAt) + ' · nominal interval level ' + plan.nominal,
    '- Plan SHA-256 ' + cell(replay.digest),
    '- Original observations SHA-256 ' + cell(replay.originalDigest),
    '- Eligibility rule ' + cell(plan.eligibilityRule),
    '- Flights ' + plan.flights.length + ' total, ' + observations.length + ' eligible, ' + excluded.length + ' excluded',
    '',
  ];

  function table(title, headers, records) {
    lines.push(title, '');
    if (!records.length) {
      lines.push('None.', '');
      return;
    }
    const row = cells => '| ' + cells.join(' | ') + ' |';
    lines.push(row(headers), row(headers.map(() => '---')));
    for (const record of records) lines.push(row(record.map(cell)));
    lines.push('');
  }

  table('## Eligibility and exclusions', ['Flight', 'Decision', 'Reason', 'Held out', 'Vehicle', 'Type', 'Source'],
    plan.flights.map(f => [f.flightId, f.eligible ? 'eligible' : 'excluded', f.reason, f.heldOut ?? 'unknown',
      f.vehicle, f.flightType, f.source]));
  table('## File provenance', ['Flight', 'Engine', 'Engine SHA-256', 'Input SHA-256'],
    plan.flights.map(f => [f.flightId, f.engine, f.engineSha256, f.inputSha256]));
  table('## Original observations', ['Flight', 'Sensor', 'Opened', 'Log SHA-256'],
    observations.map(o => [o.flightId, o.sensor, o.openedAt, o.logSha256]));
  table('## Corrections', ['Flight', 'Metric', 'Replacement or missing reason', 'Reason', 'Reviewer', 'Reviewed'],
    corrections.map(c => [c.flightId, metric(c.metric), c.value.missing ?? c.value, c.reason, c.reviewer, c.at]));

  lines.push('Errors are prediction minus observation. Values use up to five significant digits. Brackets show ranges. A dash means unavailable or inapplicable.',
    'Phase summaries include all eligible flights. Percentage errors use only supported metrics with observations excluding zero.',
    '',
    'Coverage is a fraction of unambiguous held-out readings with intervals. Partial overlaps are indeterminate.',
    'Bias includes indeterminate readings. Mean width includes missing held-out readings. Relative width excludes zero predictions.',
    'Small samples (n < 10) and correlated flights limit interpretation of Wilson bounds. Landing distance is radial, not geographic coverage.',
    '');

  for (const view of ['original', 'corrected']) {
    if (view === 'corrected' && !corrections.length) break;
    lines.push(view === 'original' ? '## Original results' : '## Corrected results', '');
    table('### Measurements and missing data',
      ['Flight', 'Metric', 'Prediction', 'Interval', 'Observed', 'Missing reason', 'Error', 'Error %', 'Status'],
      rows.map(r => {
        const score = r[view];
        return [r.flightId, metric(r.metric), r.predicted, r.interval, score?.observed,
          view === 'original' ? r.missingReason : r.correctedMissingReason, score?.error, score?.errorPct, score?.interval];
      }));
    table('### Phase errors',
      ['Dimension', 'Group', 'Phase', 'Metric', 'Predicted', 'Scored', 'Missing', 'Mean error', 'Mean absolute error',
        '% n', 'Mean error %', 'Mean absolute error %'],
      replay[view].phases.map(p => [p.dimension, p.group, p.phase, metric(p.metric), p.predicted, p.scored, p.missing,
        p.meanError, p.meanAbsError, p.pctN, p.meanErrorPct, p.meanAbsErrorPct]));
    table('### Interval coverage and uncertainty',
      ['Dimension', 'Group', 'Metric', 'Held out', 'Development', 'Unknown', 'Missing', 'Inside', 'Outside',
        'Indeterminate', 'n', 'Coverage', 'Wilson 95%', 'Small sample', 'Bias', 'Mean width', 'Mean relative width %'],
      replay[view].intervals.map(i => [i.dimension, i.group, metric(i.metric), i.heldOut, i.notHeldOut,
        i.heldOutUnknown, i.missing, i.inside, i.outside, i.indeterminate, i.n, i.coverage, i.wilson95,
        i.smallSample, i.bias, i.meanWidth, i.meanRelWidthPct]));
  }
  return lines.join('\n');
}

const args = process.argv.slice(2);
try {
  if (args.length === 1 && args[0] === '--help') console.log(usage);
  else {
    if (!args.length || args.length > 3) throw new Error(usage);
    const [file, planDigest, originalDigest] = args;
    const report = JSON.parse(readFileSync(file, 'utf8'));
    process.stdout.write(render(report, planDigest, originalDigest));
  }
} catch (error) {
  const diagnostics = [usage, 'Prediction seal mismatch', 'Original observation digest mismatch',
    'Report differs from audit replay', 'Expected an audit corrections array'];
  console.error(diagnostics.includes(error.message) ? error.message : 'Cannot read or verify audit report');
  process.exitCode = 1;
}
