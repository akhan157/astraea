/**
 * Engine worker: one WebAssembly engine instance off the UI thread.
 *
 * Protocol (structured clone):
 *   in  { type: 'init', module: WebAssembly.Module }
 *   in  { type: 'call', id, cmd, args }
 *   out { type: 'reply', id, json, samples? } | { type: 'reply', id, error }
 *
 * A trap poisons the instance; the worker rebuilds it from the same compiled
 * module before the next call, so one bad input never disables the engine.
 */
import { engineFromInstance, type EngineInstance } from './core';

let provideModule: (module: WebAssembly.Module) => void = () => undefined;
const module = new Promise<WebAssembly.Module>((resolve) => {
  provideModule = resolve;
});
let engine: EngineInstance | null = null;

async function ready(): Promise<EngineInstance> {
  if (!engine || engine.poisoned) engine = engineFromInstance(await WebAssembly.instantiate(await module, {}));
  return engine;
}

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data as
    | { type: 'init'; module: WebAssembly.Module }
    | { type: 'call'; id: number; cmd: string; args: Record<string, unknown> };
  if (msg.type === 'init') {
    provideModule(msg.module);
    return;
  }
  try {
    // Forward the existing JSON so postMessage never clones the parsed object graph.
    const reply = (await ready()).callWire(msg.cmd, msg.args);
    const message = { type: 'reply', id: msg.id, ...reply };
    if (reply.samples) self.postMessage(message, { transfer: [reply.samples.buffer] });
    else self.postMessage(message);
  } catch (err) {
    self.postMessage({ type: 'reply', id: msg.id, error: err instanceof Error ? err.message : String(err) });
  }
};
