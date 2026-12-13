import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { audit, seal } from '../../src/evidence/validation/audit.mjs';

const script = name => fileURLToPath(new URL(name, import.meta.url));
const fixture = JSON.parse(execFileSync(process.execPath, [script('phase-example.mjs')]));
const run = (saved, ...args) => spawnSync(process.execPath, [script('phase-coverage.mjs'), '-', ...args],
  { input: JSON.stringify(saved), encoding: 'utf8' });
function read(saved, ...args) {
  const result = run(saved, ...args);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
const metric = (rows, key) => rows.find(r => r.metric === key);

test('accounts for all candidates and separates views and denominators', () => {
  const result = read(fixture, fixture.digest, fixture.originalDigest);
  assert.equal(result.kind, 'synthetic');
  assert.match(result.warning, /no independent validation/);
  assert.deepEqual(result.digestChecks, { plan: 'supplied', original: 'supplied' });
  assert.deepEqual([result.candidates, result.eligible, result.excluded], [8, 7, 1]);
  const { original, corrected } = result.cohorts[0];
  const a = metric(original, 'apogeeM');
  assert.deepEqual([a.phase, a.available, a.missing, a.withoutInterval], ['ascent', 6, 1, 1]);
  const i = a.intervals;
  assert.deepEqual([i.heldOut, i.notHeldOut, i.heldOutUnknown], [4, 1, 1]);
  assert.deepEqual([i.inside, i.outside, i.indeterminate, i.missing], [1, 1, 1, 1]);
  assert.deepEqual([i.n, i.coverage, i.biasN, i.meanWidth, i.status], [2, 0.5, 3, 20, 'small-sample']);
  assert.deepEqual(i.wilson95, fixture.original.intervals[0].wilson95);
  assert.deepEqual(i.bias, fixture.original.intervals[0].bias);
  assert.equal(metric(corrected, 'apogeeM').intervals.coverage, 1);
  assert.deepEqual(metric(original, 'timeToApogeeS').meanError, [-1, -1]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-0|fixture reviewer|fixture gap|fixture edit/);
});

test('no prediction, no interval and only ambiguous ranges remain distinct', () => {
  const { original } = read(fixture).cohorts[0];
  const main = metric(original, 'mainDescentMps');
  assert.deepEqual([main.unpredicted, main.available, main.intervals.indeterminate], [6, 1, 1]);
  assert.equal(metric(original, 'drogueDescentMps').unpredicted, 7);
  assert.equal(metric(original, 'timeToApogeeS').withoutInterval, 7);
  for (const { intervals: i } of original.filter(r => r.metric !== 'apogeeM')) {
    assert.deepEqual([i.n, i.coverage, i.wilson95, i.status], [0, null, null, 'insufficient']);
  }
});

test('partitions every metric by cohort, preserving build identity and placeholder metadata', () => {
  const { cohorts } = read(fixture);
  assert.equal(cohorts.filter(c => c.dimension === 'engine').length, 2);
  const missing = cohorts.find(c => c.missingMetadata);
  assert.deepEqual([missing.dimension, missing.group, missing.original[0].eligible], ['flightType', null, 3]);
  for (const dimension of ['engine', 'source', 'flightType', 'vehicle']) {
    const groups = cohorts.filter(c => c.dimension === dimension);
    for (const overall of cohorts[0].original) {
      const rows = groups.map(c => metric(c.original, overall.metric));
      for (const key of ['eligible', 'predicted', 'available', 'missing', 'unpredicted']) {
        assert.equal(rows.reduce((sum, r) => sum + r[key], 0), overall[key]);
      }
      assert.equal(rows.reduce((sum, r) => sum + r.intervals.n, 0), overall.intervals.n);
    }
  }
});

test('no edits produces only the original view', () => {
  const { plan, digest, observations } = fixture;
  assert.ok(read(audit(plan, digest, observations)).cohorts.every(c => !('corrected' in c)));
});

test('rejects changed evidence, incomplete reports and bad anchors without leaking details', () => {
  const changed = structuredClone(fixture);
  changed.rows[0].original.error = [0, 0];
  const invalid = structuredClone(fixture);
  delete invalid.plan.flights[0].vehicle;
  for (const result of [run(changed), run(invalid), run({ ...fixture, corrections: {} }),
    run(fixture, '0'.repeat(64)), run(fixture, fixture.digest, '0'.repeat(64))]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), 'Cannot read or verify audit report');
  }
});

test('unknown engine labels preserve distinct build digests', () => {
  const { plan, observations } = structuredClone(fixture);
  for (const f of plan.flights) f.engine = 'unknown';
  const engines = read(audit(plan, seal(plan), observations)).cohorts.filter(c => c.dimension === 'engine');
  assert.deepEqual(engines.map(c => c.group), ['a'.repeat(64), 'b'.repeat(64)]);
  assert.ok(engines.every(c => c.missingMetadata));
});
