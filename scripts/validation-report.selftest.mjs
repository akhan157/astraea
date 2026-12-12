import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { audit, seal } from '../src/evidence/validation/audit.mjs';

function fixture(intervals = true) {
  const flights = [true, false, null, null].map((heldOut, index) => ({
    flightId: 'F' + index, heldOut, eligible: index !== 3, reason: index === 3 ? 'No input' : 'Complete',
    engine: 'sample', source: 'fixture', vehicle: 'demo', flightType: 'example',
    inputSha256: 'a'.repeat(64), engineSha256: 'b'.repeat(64),
    predictions: {
      apogeeM: intervals ? { value: 100, interval: [90, 110] } : { value: 100 },
      landingDistanceM: { value: 5 },
    },
  }));
  const plan = {
    kind: 'synthetic', scorer: 'phase-errors-v1', nominal: 0.9, flights,
    eligibilityRule: 'Complete inputs', sealedAt: '2026-01-01T00:00:00Z',
  };
  const observations = flights.slice(0, 3).map(({ flightId }) => ({
    flightId, sensor: 'example', openedAt: '2026-01-02T00:00:00Z', logSha256: 'c'.repeat(64),
    values: { apogeeM: 120, landingDistanceM: { missing: 'gap|`\n# injected' } },
  }));
  const edits = intervals ? [{
    flightId: 'F0', metric: 'apogeeM', value: [109, 111], reviewer: 'Example reviewer',
    reason: 'Rechecked range', at: '2026-01-03T00:00:00Z',
  }] : [];
  return audit(plan, seal(plan), observations, edits);
}

function run(report, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'validation-report-'));
  try {
    const file = join(dir, 'report.json');
    writeFileSync(file, JSON.stringify(report));
    const script = fileURLToPath(new URL('./validation-report.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script, file, ...args], { encoding: 'utf8' });
    assert.ifError(result.error);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('renders both views, provenance, exclusions, missing data and held-out uncertainty', () => {
  const report = fixture();
  const result = run(report, report.digest, report.originalDigest);
  assert.equal(result.status, 0, result.stderr);
  const md = result.stdout;
  assert.equal(md, run(report, report.digest, report.originalDigest).stdout);
  for (const text of [report.digest, report.originalDigest, 'c'.repeat(64), 'No input', 'Example reviewer',
    'Rechecked range', 'Private by default', 'Wilson 95%', 'checked against supplied value',
    'gap\\u{7c}\\u{60}\\u{a}# injected', 'Landing distance from pad (m)', '[-20, -20]']) {
    assert.ok(md.includes(text), text);
  }
  const [original, corrected] = md.split('## Corrected results');
  assert.match(original, /Apogee \(m\).* 1 \| 1 \| 1 \| 0 \| 0 \| 1 \| 0 \| 1 \| 0 \| \[/);
  assert.match(corrected, /Apogee \(m\).* 1 \| 1 \| 1 \| 0 \| 0 \| 0 \| 1 \| 0 \| — \| — /);
  assert.match(corrected, /\[-11, -9\]/);
});

test('labels internal replay and handles an uncorrected report without intervals', () => {
  const result = run(fixture(false));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /from report only/);
  assert.match(result.stdout, /Interval coverage and uncertainty\n\nNone\./);
  assert.doesNotMatch(result.stdout, /Corrected results/);
});

test('refuses stale or modified evidence and summaries before writing Markdown', () => {
  for (const mutate of [
    r => { r.plan.nominal = 0.5; },
    r => { r.originalDigest = 'd'.repeat(64); },
    r => { r.observations[0].values.apogeeM = 101; },
    r => { r.corrections[0].value = 100; },
    r => { r.rows = []; },
    r => { r.excluded = []; },
    r => { r.corrected.intervals[0].n = 1; },
    r => { r.original.phases[0].missing = 1; },
  ]) {
    const report = JSON.parse(JSON.stringify(fixture()));
    mutate(report);
    const result = run(report);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /seal mismatch|differs from audit replay/);
  }
});

test('rejects incorrect external digests even with a consistent report', () => {
  const report = fixture();
  assert.match(run(report, '0'.repeat(64)).stderr, /seal mismatch/);
  assert.match(run(report, report.digest, '0'.repeat(64)).stderr, /observation digest mismatch/);
});

test('keeps private paths and identifiers out of errors and limits display precision', () => {
  const report = fixture();
  assert.doesNotMatch(run(report).stdout, /\.\d{7,}/);
  report.plan.flights[0].flightId = 'private-id';
  delete report.plan.flights[0].vehicle;
  const failure = run(report);
  assert.equal(failure.status, 1);
  assert.doesNotMatch(failure.stderr, /private-id|validation-report-/);
});
