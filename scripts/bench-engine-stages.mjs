// Node 22.18+. Pass saved WASM files in commit order. All versions get
// identical inputs in rotating order. Compare every result outside timing.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { instantiateEngine } from '../src/engine/core.ts';

const paths = process.argv.slice(2);
if (paths.length < 2) throw new Error('Pass two or more release WASM paths');
const engines = await Promise.all(paths.map(async path => instantiateEngine(await readFile(path))));
const fixture = new URL('../crates/astraea-engine/tests/fixtures/telemetry-parity.json', import.meta.url);
const { vehicle, motor, cases } = JSON.parse(await readFile(fixture, 'utf8'));
const options = { ...cases[1].options, flightDragSource: 'calibrated' };
const fixed = { vehicle, motor, options };
const chunk = (i) => ({ req: {
  ...fixed, sigmas: { impulsePctSigma: 3 }, seed: 42, version: 'per-run-v2',
  nRuns: 100, runStart: i * 3, runEnd: i * 3 + 3,
} });
const tasks = [
  ['summary', 'flight_summary', () => ({ vehicle, motor, options: cases[1].options })],
  ['changing input', 'flight_summary', i => ({ ...fixed, options: { ...options, windSpeedSurface: 1 + i / 10 } })],
  ['same input', 'flight_summary', () => fixed],
  ['full after preview', 'simulate_flight', () => fixed],
  ['successive chunks', 'run_ensemble_chunk', chunk],
];
for (const [name, cmd, makeArgs] of tasks) {
  const samples = engines.map(() => []);
  for (let i = 0; i < 14; i++) {
    const args = makeArgs(i);
    let first;
    for (let j = 0; j < engines.length; j++) {
      const k = (i + j) % engines.length;
      const start = performance.now();
      const result = engines[k].call(cmd, args);
      const elapsed = performance.now() - start;
      first ??= result;
      assert.deepStrictEqual(result, first);
      if (i >= 3) samples[k].push(elapsed);
    }
  }
  console.log(name, 'median ms (11 samples)');
  samples.forEach((times, k) => console.log(basename(paths[k]), times.sort((a, b) => a - b)[5].toFixed(3)));
}
