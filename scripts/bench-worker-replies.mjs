// Node 22.18+ after node scripts/build-engine.mjs. To compare against a
// previous build, pass the path to its .wasm as the first argument.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { instantiateEngine, parseReply } from '../src/engine/core.ts';

if (!isMainThread) {
  const engines = await Promise.all(workerData.map(async path => instantiateEngine(await readFile(path))));
  let cached, packedReply;
  parentPort.on('message', ({ cmd, args, raw, index, replay, packed }) => {
    const engine = engines[index];
    if (packed) {
      const wire = replay ? (packedReply ??= engine.callWire(cmd, args)) : engine.callWire(cmd, args);
      const samples = replay ? wire.samples?.slice() : wire.samples;
      parentPort.postMessage({ json: wire.json, samples }, samples ? [samples.buffer] : []);
      return;
    }
    if (replay) {
      cached ??= engine.callJson(cmd, args);
      parentPort.postMessage(raw ? cached : parseReply(cached));
      return;
    }
    const reply = raw ? engine.callJson(cmd, args) : engine.call(cmd, args);
    parentPort.postMessage(reply);
  });
  parentPort.postMessage('ready');
} else {
  const current = fileURLToPath(new URL('../src/engine/astraea_engine.wasm', import.meta.url));
  const fixture = JSON.parse(await readFile(new URL('../crates/astraea-engine/tests/fixtures/telemetry-parity.json', import.meta.url), 'utf8'));
  const { vehicle, motor, cases } = fixture;
  const modes = [
    ...(process.argv[2] ? [{ label: 'baseline + clone', path: process.argv[2], raw: false }] : []),
    { label: 'current + clone', path: current, raw: false },
    { label: 'current + text', path: current, raw: true },
    { label: 'current + packed', path: current, packed: true },
  ];
  // Alternate builds on the same worker to avoid comparing different core speeds.
  const worker = new Worker(new URL(import.meta.url), { workerData: modes.map(m => m.path) });
  try {
    await once(worker, 'message');
    for (const [cmd, args, replay] of [
      ['aggregate_mass', { vehicle }],
      ['simulate_flight', { vehicle, motor, options: cases[1].options }],
      // Replay one decoded JSON envelope to isolate transfer and parsing.
      ['simulate_flight', { vehicle, motor, options: cases[1].options }, true],
    ]) {
      const active = replay ? modes.slice(-3) : modes;
      const times = active.map(() => []);
      let reference;
      for (let i = 0; i < 51; i++) {
        for (let j = 0; j < active.length; j++) {
          const k = (i + j) % active.length;
          const { raw, packed } = active[k];
          const start = performance.now();
          worker.postMessage({ cmd, args, raw, packed, index: modes.indexOf(active[k]), replay });
          const [reply] = await once(worker, 'message');
          const value = packed ? parseReply(reply.json, reply.samples) : raw ? parseReply(reply) : reply;
          const elapsed = performance.now() - start;
          if (i === 0) {
            reference ??= value;
            assert.deepStrictEqual(value, reference);
          }
          if (i >= 10) times[k].push(elapsed);
        }
      }
      console.log(replay ? 'reply only' : cmd, JSON.stringify(reference).length, 'JSON characters');
      active.forEach(({ label }, k) => console.log(label, times[k].sort((a, b) => a - b)[20].toFixed(3), 'ms median'));
    }
  } finally {
    await worker.terminate();
  }
}
