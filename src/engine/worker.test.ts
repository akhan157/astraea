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
