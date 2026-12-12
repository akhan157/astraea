// Node 22.18+ after building the engine. Each trial uses a fresh pool.
// Worker initialization is included, module compilation is shared.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { instantiateEngine } from '../src/engine/core.ts';

if (!isMainThread) {
  const engine = await instantiateEngine(workerData.module);
  parentPort.on('message', range => {
    parentPort.postMessage(engine.call('run_ensemble_chunk', { req: { ...workerData.base, ...range } }));
  });
} else {
  const module = await WebAssembly.compile(await readFile(new URL('../src/engine/astraea_engine.wasm', import.meta.url)));
  const fixture = new URL('../crates/astraea-engine/tests/fixtures/telemetry-parity.json', import.meta.url);
  const { vehicle, motor, cases } = JSON.parse(await readFile(fixture, 'utf8'));
  const nRuns = Number(process.argv[2] ?? 50);
  const base = { vehicle, motor, options: { ...cases[1].options, flightDragSource: 'calibrated' },
    sigmas: { impulsePctSigma: 3 }, seed: 42, version: 'per-run-v2', nRuns };
  let reference;
  const sizes = [...new Set([25, ...[7, 11, 15].map(n => Math.ceil(nRuns / n))])];
  const results = sizes.map(() => []);
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < sizes.length; j++) {
      const k = (i + j) % sizes.length;
      const size = sizes[k];
      const workers = [];
      const start = performance.now();
      try {
        const tasks = [];
        for (let runStart = 0; runStart < nRuns; runStart += size) {
          const worker = new Worker(new URL(import.meta.url), { workerData: { module, base } });
          workers.push(worker);
          worker.postMessage({ runStart, runEnd: Math.min(nRuns, runStart + size) });
          tasks.push(once(worker, 'message'));
        }
        const chunks = await Promise.all(tasks);
        results[k].push(performance.now() - start);
        const runs = chunks.flatMap(([chunk]) => chunk.runs);
        reference ??= runs;
        assert.deepStrictEqual(runs, reference);
      } finally {
        await Promise.all(workers.map(worker => worker.terminate()));
      }
    }
  }
  sizes.forEach((size, k) => console.log({ nRuns, size, workers: Math.ceil(nRuns/size), medianMs: results[k].sort((a,b) => a-b)[2] }));
}
