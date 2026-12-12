#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { audit, seal } from '../src/evidence/validation/audit.mjs';
import { parseTimestamp, predictionDigest, sha256File } from '../src/evidence/validation/canonical.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const named = value => typeof value === 'string' && value.trim().length > 0;

function scorerDigest() {
  const sources = ['scripts/validation-audit.mjs', ...['audit', 'canonical', 'metrics']
    .map(name => 'src/evidence/validation/' + name + '.mjs')];
  return predictionDigest(Object.fromEntries(sources.map(path =>
    [path, sha256File(new URL('../' + path, import.meta.url))])));
}

// Only fixed diagnostics can reach stderr. Parser, scorer and OS errors can contain private data.
let stage = 'arguments';
function check(condition) {
  if (!condition) throw new Error();
}

function index(rows, expected) {
  check(Array.isArray(rows) && rows.length === expected.length);
  const byId = new Map(rows.map(row => [row.flightId, row]));
  check(expected.every(f => byId.has(f.flightId)));
  return byId;
}

function time(value) {
  const t = parseTimestamp(value);
  check(t !== null && !/\.\d{4}/.test(value));
  return t;
}

function verify(planPath, receiptPath, observationsPath, filesPath) {
  stage = 'plan seal';
  const plan = read(planPath);
  const receipt = read(receiptPath);
  check(seal(plan) === receipt.planDigest);
  const sealedAt = time(plan.sealedAt);
  stage = 'custodian declaration';
  check(named(receipt.custodian) && receipt.independent === true);
  stage = 'scorer identity. Check the recorded scorer revision and LF line endings';
  check(receipt.scorer === plan.scorer && receipt.scorerSha256 === scorerDigest());

  stage = 'original observations';
  const observations = read(observationsPath);
  const { originalDigest } = audit(plan, receipt.planDigest, observations);
  const eligible = plan.flights.filter(f => f.eligible);
  const originals = index(observations, eligible);
  stage = 'disclosure records';
  const releases = index(receipt.disclosures, eligible);
  const received = time(receipt.receivedAt);
  check(sealedAt <= received);
  for (const { flightId } of eligible) {
    const release = releases.get(flightId);
    const original = originals.get(flightId);
    const disclosed = time(release.disclosedAt);
    check(received < disclosed && disclosed <= time(original.openedAt));
    check(release.logSha256 === original.logSha256);
  }

  stage = 'local file inventory';
  const files = index(read(filesPath), plan.flights);
  function match(role, path, digest) {
    stage = role + ' file';
    check(named(path));
    const local = resolve(dirname(filesPath), path);
    const stat = statSync(local);
    check(stat.isFile() && stat.size > 0 && sha256File(local) === digest);
  }
  for (const f of plan.flights) {
    const row = files.get(f.flightId);
    match('input', row.input, f.inputSha256);
    match('engine', row.engine, f.engineSha256);
    if (!f.eligible) {
      stage = 'excluded flight inventory';
      check(!Object.hasOwn(row, 'log'));
    }
  }
  for (const { flightId } of eligible) {
    match('log', files.get(flightId).log, originals.get(flightId).logSha256);
  }
  return { evidenceMatches: true, kind: plan.kind, planDigest: receipt.planDigest,
    scorerSha256: receipt.scorerSha256, receiptDigest: predictionDigest(receipt), originalDigest,
    eligible: eligible.length, excluded: plan.flights.length - eligible.length };
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'scorer' && !args.length) console.log(scorerDigest());
  else if (command === 'verify' && args.length === 4) console.log(JSON.stringify(verify(...args)));
  else {
    console.error('Expected scorer or verify PLAN RECEIPT OBSERVATIONS FILES');
    process.exitCode = 1;
  }
} catch {
  console.error('Custody verification failed at ' + stage);
  process.exitCode = 1;
}
