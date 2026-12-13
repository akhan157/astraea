import { readFileSync } from 'node:fs';
import { audit } from '../../src/evidence/validation/audit.mjs';
import { canonicalJson } from '../../src/evidence/validation/canonical.mjs';
import { GROUP_DIMENSIONS, METRIC_INFO, summarizeCoverage, summarizePhaseErrors } from '../../src/evidence/validation/metrics.mjs';

const usage = 'node scripts/research/phase-coverage.mjs REPORT.json|- [PLAN_DIGEST [ORIGINAL_DIGEST]]';

// validation-report is CLI-only. Apply its replay checks to the same in-memory snapshot.
function verify(saved, planDigest, originalDigest) {
  if (!Array.isArray(saved.corrections)) throw new Error();
  const replay = audit(saved.plan, planDigest ?? saved.digest, saved.observations, saved.corrections);
  if (originalDigest !== undefined && originalDigest !== replay.originalDigest) throw new Error();
  if (canonicalJson(saved) !== canonicalJson(replay)) throw new Error();
  return replay;
}

function summarize(rows, eligible, view, nominal) {
  // Reuse the scorer's overall summary within each cohort, including its bias population.
  const errors = summarizePhaseErrors(rows, view).filter(p => p.dimension === 'all');
  const intervals = summarizeCoverage(rows, view, nominal).filter(i => i.dimension === 'all');
  return Object.entries(METRIC_INFO).map(([metric, { phase, unit }]) => {
    const predictions = rows.filter(r => r.metric === metric);
    const error = errors.find(p => p.metric === metric);
    const available = error?.scored ?? 0;
    const summary = intervals.find(i => i.metric === metric);
    const { dimension, group, ...coverage } = summary ?? {
      heldOut: 0, notHeldOut: 0, heldOutUnknown: 0, missing: 0, indeterminate: 0,
      inside: 0, outside: 0, n: 0, coverage: null, wilson95: null, bias: null,
      meanWidth: null, meanRelWidthPct: null, smallSample: true, nominal, metric,
    };
    return {
      phase, metric, unit, eligible, unpredicted: eligible - predictions.length,
      predicted: predictions.length, available, missing: predictions.length - available,
      meanError: error?.meanError ?? null, meanAbsError: error?.meanAbsError ?? null,
      withoutInterval: predictions.filter(r => !r.interval).length,
      intervals: {
        ...coverage, biasN: coverage.n + coverage.indeterminate,
        status: !coverage.n ? 'insufficient' : coverage.smallSample ? 'small-sample' : 'descriptive',
      },
    };
  });
}

function report(replay, anchors) {
  const { plan, rows, excluded, corrections } = replay;
  const cohorts = [];
  // Each eligible flight has at least one prediction. Keep engine builds distinct.
  const flights = new Map(plan.flights.map(f => [f.flightId, f]));
  for (const dimension of ['all', ...GROUP_DIMENSIONS]) {
    const groups = new Map();
    const missingGroups = new Set();
    for (const row of rows) {
      let group = 'all';
      if (dimension !== 'all') {
        const label = flights.get(row.flightId)[dimension].trim().toLowerCase();
        group = ['(unspecified)', 'unknown', 'n/a'].includes(label) ? null : row[dimension];
      }
      if (group === null) {
        // Preserve build identity even when the label is unknown.
        if (dimension === 'engine') group = flights.get(row.flightId).engineSha256;
        missingGroups.add(group);
      }
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(row);
    }
    for (const [group, members] of groups) {
      const ids = new Set(members.map(r => r.flightId));
      const cohort = {
        dimension, group, missingMetadata: missingGroups.has(group),
        original: summarize(members, ids.size, 'original', plan.nominal),
      };
      if (corrections.length) cohort.corrected = summarize(members, ids.size, 'corrected', plan.nominal);
      cohorts.push(cohort);
    }
  }
  return {
    kind: plan.kind, scorer: plan.scorer, nominal: plan.nominal,
    warning: 'Private descriptive replay only. Synthetic data provide no independent validation.',
    digestChecks: anchors, candidates: plan.flights.length, excluded: excluded.length,
    eligible: plan.flights.length - excluded.length, corrections: corrections.length, cohorts,
  };
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') console.log(usage);
else if (!args.length || args.length > 3) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    const [file, plan, original] = args;
    const saved = JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'));
    const replay = verify(saved, plan, original);
    console.log(JSON.stringify(report(replay, {
      plan: plan === undefined ? 'embedded' : 'supplied',
      original: original === undefined ? 'embedded' : 'supplied',
    }), null, 2));
  } catch {
    console.error('Cannot read or verify audit report');
    process.exitCode = 1;
  }
}
