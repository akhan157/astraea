/**
 * Synchronous access to one instance of the Astraea engine (Rust
 * `crates/astraea-engine` compiled to WebAssembly).
 *
 * The boundary is JSON text through linear memory: the host allocates two
 * buffers (command name, arguments), calls `engine_call`, and reads the reply
 * `{"ok": …}` or `{"error": "…"}`. An engine error rejects with the engine's
 * message; a WebAssembly trap (a Rust panic) poisons the instance, and the
 * caller must create a new one — `EngineInstance.poisoned` says so.
 *
 * Workers own one instance each; Node tests instantiate the same file
 * directly, so the bytes the app ships are the bytes the tests exercise.
 */

interface EngineExports {
  memory: WebAssembly.Memory;
  engine_alloc(len: number): number;
  engine_free(ptr: number, len: number): void;
  engine_call(cmdPtr: number, cmdLen: number, argsPtr: number, argsLen: number): void;
  engine_call_packed_v1?: EngineExports['engine_call'];
  engine_samples_ptr(): number;
  engine_samples_len(): number;
  engine_reply_ptr(): number;
  engine_reply_len(): number;
}

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}

export interface WireReply {
  json: string;
  samples?: Float64Array<ArrayBuffer>;
}

export interface EngineInstance {
  callWire(cmd: string, args?: Record<string, unknown>): WireReply;
  call<T>(cmd: string, args?: Record<string, unknown>): T;
  /** Decoded wire envelope for forwarding across a worker boundary. */
  callJson(cmd: string, args?: Record<string, unknown>): string;
  /** True after a trap: the instance's memory may be inconsistent. */
  readonly poisoned: boolean;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function write(e: EngineExports, bytes: Uint8Array): number {
  const ptr = e.engine_alloc(bytes.length);
  new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
  return ptr;
}

export function engineFromInstance(instance: WebAssembly.Instance): EngineInstance {
  const e = instance.exports as unknown as EngineExports;
  let poisoned = false;
  function invoke(cmd: string, args: Record<string, unknown> = {}, packed = false): WireReply {
    if (poisoned) throw new EngineError('engine: instance is unusable after an internal failure');
    const cmdBytes = encoder.encode(cmd);
    const argBytes = encoder.encode(JSON.stringify(args));
    try {
      const cmdPtr = write(e, cmdBytes);
      const argPtr = write(e, argBytes);
      const call = packed && e.engine_call_packed_v1 ? e.engine_call_packed_v1 : e.engine_call;
      call(cmdPtr, cmdBytes.length, argPtr, argBytes.length);
      e.engine_free(cmdPtr, cmdBytes.length);
      e.engine_free(argPtr, argBytes.length);
      const json = decoder.decode(new Uint8Array(e.memory.buffer, e.engine_reply_ptr(), e.engine_reply_len()));
      const count = packed && e.engine_call_packed_v1 ? e.engine_samples_len() : 0;
      // WASM owns linear memory. Transfer only a private copy of the samples.
      if (count) return { json, samples: new Float64Array(e.memory.buffer, e.engine_samples_ptr(), count).slice() };
      return { json };
    } catch (err) {
      poisoned = true;
      throw new EngineError(`engine: internal failure in ${cmd}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return {
    get poisoned() {
      return poisoned;
    },
    callWire: (cmd, args) => invoke(cmd, args, true),
    callJson: (cmd, args) => invoke(cmd, args).json,
    call<T>(cmd: string, args?: Record<string, unknown>): T {
      const text = invoke(cmd, args).json;
      try {
        return parseReply<T>(text);
      } catch (err) {
        if (err instanceof EngineError) throw err;
        poisoned = true;
        throw new EngineError(`engine: internal failure in ${cmd}: invalid reply`);
      }
    },
  };
}

export function parseReply<T>(text: string, samples?: Float64Array): T {
  const reply = JSON.parse(text);
  if (typeof reply?.error === 'string') throw new EngineError(reply.error);
  if (!Object.hasOwn(reply, 'ok')) throw new Error('invalid engine reply');
  if (samples !== undefined) {
    // engine_call_packed_v1. Rebuild the public DTO only on the receiving side.
    const stride = 26;
    if (!(samples instanceof Float64Array) || !samples.length || samples.length % stride ||
        samples.length > 5000 * stride || !Array.isArray(reply.ok?.telemetry) || reply.ok.telemetry.length) {
      throw new Error('invalid packed telemetry');
    }
    const a = samples;
    for (let i = 0; i < a.length; i += stride) {
      reply.ok.telemetry.push({
        time: a[i], position: { x: a[i + 1], y: a[i + 2], z: a[i + 3] },
        velocity: { x: a[i + 4], y: a[i + 5], z: a[i + 6] },
        speed: a[i + 7], mach: a[i + 8], altitude: a[i + 9], acceleration: a[i + 10],
        angularVelocity: { p: a[i + 11], q: a[i + 12], r: a[i + 13] },
        angleOfAttackDeg: a[i + 14], q: { w: a[i + 15], x: a[i + 16], y: a[i + 17], z: a[i + 18] },
        pitchDeg: a[i + 19], rollDeg: a[i + 20], yawDeg: a[i + 21], drag: a[i + 22],
        thrust: a[i + 23], mass: a[i + 24], dynamicPressure: a[i + 25],
      });
    }
  }
  return reply.ok as T;
}

export async function instantiateEngine(source: BufferSource | WebAssembly.Module): Promise<EngineInstance> {
  const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
  return engineFromInstance(await WebAssembly.instantiate(module, {}));
}
