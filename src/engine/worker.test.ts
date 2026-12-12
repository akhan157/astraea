import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { parseReply } from './core';

afterEach(() => vi.unstubAllGlobals());

it('forwards WASM envelopes for calls queued before initialization and after an error', async () => {
  const bytes = readFileSync(fileURLToPath(new URL('./astraea_engine.wasm', import.meta.url)));
  const module = await WebAssembly.compile(new Uint8Array(bytes));
  const postMessage = vi.fn();
  const worker = { postMessage, onmessage: async (_event: { data: unknown }) => {} };
  vi.stubGlobal('self', worker);
  await import('./worker');
  const pending = worker.onmessage({ data: { type: 'call', id: 1, cmd: 'unknown', args: {} } });
  await worker.onmessage({ data: { type: 'init', module } });
  await pending;
  expect(postMessage).toHaveBeenCalledWith({ type: 'reply', id: 1, json: expect.any(String) });
  expect(() => parseReply(postMessage.mock.calls[0][0].json)).toThrow(/unknown command/);

  await worker.onmessage({ data: { type: 'call', id: 2, cmd: 'ingredient_library', args: {} } });
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'reply', id: 2, json: expect.any(String) });
  expect(parseReply(postMessage.mock.calls[1][0].json)).toBeDefined();
});

it('preserves every sample and optional field across a transferred buffer and cache hits', async () => {
  const { instantiateEngine } = await import('./core');
  const bytes = readFileSync(fileURLToPath(new URL('./astraea_engine.wasm', import.meta.url)));
  const module = await WebAssembly.compile(new Uint8Array(bytes));
  const { vehicle, motor, cases } = JSON.parse(new TextDecoder().decode(readFileSync(
    fileURLToPath(new URL('../../crates/astraea-engine/tests/fixtures/telemetry-parity.json', import.meta.url)),
  )));
  const engine = await instantiateEngine(module);
  for (const c of [cases[0], cases[1], cases[0]]) {
    const args = { vehicle, motor, options: { ...c.options, flightDragSource: 'calibrated' } };
    engine.callWire('flight_summary', args);
    const request = { ...args, reportMomentArmHistory: true };
    const wire = engine.callWire('simulate_flight', request);
    expect(wire.samples?.length).toBeGreaterThan(0);
    const transferred = structuredClone(wire, { transfer: [wire.samples!.buffer] });
    expect(wire.samples!.byteLength).toBe(0);
    const fresh = await instantiateEngine(module);
    expect(parseReply(transferred.json, transferred.samples)).toStrictEqual(fresh.call('simulate_flight', request));
    expect(engine.callWire('unknown').samples).toBeUndefined();
  }
});

it('rejects malformed telemetry instead of accepting partial rows', () => {
  expect(() => parseReply('{"ok":{"telemetry":[]}}', new Float64Array(25))).toThrow(/invalid packed/);
  expect(() => parseReply('{"ok":{"telemetry":[1]}}', new Float64Array(26))).toThrow(/invalid packed/);
});
