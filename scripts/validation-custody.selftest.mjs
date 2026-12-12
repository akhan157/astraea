import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { seal } from '../src/evidence/validation/audit.mjs';
import { predictionDigest, sha256Hex } from '../src/evidence/validation/canonical.mjs';

const cli = fileURLToPath(new URL('./validation-custody.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
const scorerSha256 = run('scorer').stdout.trim();
assert.match(scorerSha256, /^[a-f0-9]{64}$/);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'private-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, data) => writeFileSync(join(dir, name), data);
  const engine = Buffer.from([0, 255, 13, 10]);
  write('engine', engine);
  write('input', 'private-input');
  write('log', 'private-log');
  const flight = {
    flightId: 'private-A', source: 'fixture', vehicle: 'demo', engine: 'test', flightType: 'example',
    engineSha256: sha256Hex(engine), inputSha256: sha256Hex('private-input'), eligible: true,
    reason: 'complete', heldOut: true, predictions: { apogeeM: { value: 100 } },
  };
  const plan = {
    kind: 'synthetic', sealedAt: '2026-01-01T00:00:00Z', eligibilityRule: 'complete',
    scorer: 'phase-errors-v1', nominal: 0.9,
    flights: [flight, { ...flight, flightId: 'private-B', eligible: false, reason: 'excluded' }],
  };
  const logSha256 = sha256Hex('private-log');
  const receipt = {
    custodian: 'private-reviewer', independent: true, planDigest: seal(plan), scorer: plan.scorer,
    scorerSha256, receivedAt: '2026-01-01T00:01:00Z',
    disclosures: [{ flightId: flight.flightId, logSha256, disclosedAt: '2025-12-31T19:02:00-05:00' }],
  };
  const observations = [{ flightId: flight.flightId, sensor: 'private-sensor', logSha256,
    openedAt: '2026-01-01T00:02:00Z', values: { apogeeM: 12345678 } }];
  const files = [
    { flightId: 'private-B', input: 'input', engine: 'engine' },
    { flightId: flight.flightId, input: 'input', engine: 'engine', log: 'log' },
  ];
  function verify() {
    const paths = [plan, receipt, observations, files].map((data, i) => {
      const name = ['plan.json', 'receipt.json', 'observations.json', 'files.json'][i];
      write(name, JSON.stringify(data));
      return join(dir, name);
    });
    return run('verify', ...paths);
  }
  return { dir, plan, receipt, observations, files, write, verify };
}

test('binds the seal, scorer, receipt and original observations without exposing evidence', t => {
  const { receipt, observations, verify } = fixture(t);
  const result = verify();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), {
    kind: 'synthetic', evidenceMatches: true, eligible: 1, excluded: 1,
    scorerSha256, planDigest: receipt.planDigest, receiptDigest: predictionDigest(receipt),
    originalDigest: predictionDigest(observations),
  });
});

const cases = {
  'changed prediction': f => f.plan.flights[0].predictions.apogeeM.value++,
  'missing custodian': f => delete f.receipt.custodian,
  'no independence declaration': f => delete f.receipt.independent,
  'different scorer': f => f.receipt.scorer = 'unknown',
  'different source': f => f.receipt.scorerSha256 = '0'.repeat(64),
  'receipt before seal': f => f.receipt.receivedAt = '2025-12-31T23:59Z',
  'receipt at disclosure': f => f.receipt.receivedAt = '2026-01-01T00:02Z',
  'opening before disclosure': f => f.observations[0].openedAt = '2026-01-01T00:01Z',
  'invalid date': f => f.receipt.receivedAt = '2025-12-32T00:01Z',
  'missing zone': f => f.receipt.receivedAt = '2026-01-01T00:01',
  'missing disclosure': f => f.receipt.disclosures.pop(),
  'different log commitment': f => f.receipt.disclosures[0].logSha256 = '0'.repeat(64),
  'missing observation': f => f.observations.pop(),
  'missing metric': f => delete f.observations[0].values.apogeeM,
  'missing excluded input': f => delete f.files[0].input,
  'duplicate inventory ID': f => f.files[0] = f.files[1],
  'unexpected disclosure': f => f.receipt.disclosures.push({ flightId: 'private-B' }),
  'excluded log': f => f.files[0].log = 'log',
  'unavailable log': f => f.files[1].log = 'private-missing',
  'changed input': f => f.write('input', 'changed'),
  'changed engine': f => f.write('engine', 'changed'),
  'changed log': f => f.write('log', 'changed'),
};
for (const [name, mutate] of Object.entries(cases)) {
  test('rejects ' + name, t => {
    const f = fixture(t);
    mutate(f);
    const result = f.verify();
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Custody verification failed at /);
    assert.doesNotMatch(result.stderr, /private|12345678/);
  });
}

test('reports unsupported timestamp precision during the seal check', t => {
  const f = fixture(t);
  f.plan.sealedAt = '2026-01-01T00:00:00.0001Z';
  f.receipt.planDigest = seal(f.plan);
  assert.match(f.verify().stderr, /failed at plan seal/);
});

test('custody digests anchor the original audit and Markdown replay', t => {
  const f = fixture(t);
  const verified = f.verify();
  assert.equal(verified.status, 0, verified.stderr);
  const { planDigest, originalDigest } = JSON.parse(verified.stdout);
  const command = (script, ...args) => {
    const file = fileURLToPath(new URL(script, import.meta.url));
    const result = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const score = command('./validation-audit.mjs', 'score', join(f.dir, 'plan.json'), planDigest, join(f.dir, 'observations.json'));
  assert.equal(JSON.parse(score).originalDigest, originalDigest);
  f.write('score.json', score);
  const markdown = command('./validation-report.mjs', join(f.dir, 'score.json'), planDigest, originalDigest);
  assert.match(markdown, /synthetic/);
  assert.equal(markdown.split('checked against supplied value').length - 1, 2);
});
