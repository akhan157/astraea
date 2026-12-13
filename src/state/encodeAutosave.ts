import { encode, type WorkingData } from './workingSessionCodec';

/** Offload expensive validation and JSON generation before opening the atomic
 * storage transaction. Small edits and explicit flushes avoid worker startup. */
export async function encodeAutosave(snapshot: WorkingData, revision: number): Promise<string> {
  const rows = snapshot.project.cases.reduce((n, entry) => n + (entry.telemetry?.length ?? 0), 0);
  if (typeof Worker === 'undefined' || rows < 4000) return encode(snapshot, revision);

  let worker: Worker | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let result: string | null;
  try {
    worker = new Worker(new URL('./workingSessionWorker.ts', import.meta.url), { type: 'module' });
    const encoder = worker;
    result = await new Promise<string | null>((resolve, reject) => {
      timeout = setTimeout(reject, 5000);
      encoder.onmessage = event => resolve(event.data);
      encoder.onerror = event => { event.preventDefault(); reject(); };
      encoder.onmessageerror = () => reject();
      encoder.postMessage({ snapshot, revision });
    });
  } catch {
    // Unsupported workers, blocked scripts, and failed loads must not disable recovery.
    return encode(snapshot, revision);
  } finally {
    clearTimeout(timeout);
    worker?.terminate();
  }
  if (typeof result !== 'string') throw new Error('Invalid working session');
  return result;
}
