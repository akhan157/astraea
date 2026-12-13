import { afterEach, expect, it, vi } from 'vitest';
import { createMemoryBackend } from '../formats/projectJson';
import { largeProject } from '../io/largeProject.fixture';
import { encodeAutosave } from './encodeAutosave';
import { encode, type WorkingData } from './workingSessionCodec';
import { StaleWorkingSessionError, workingSessionSlot } from './workingSession';

const snapshot = (count = 1): WorkingData => ({ project: largeProject(count), loaded: null, flights: [] });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps small autosaves and explicit flushes independent of worker startup', async () => {
  const worker = vi.fn();
  vi.stubGlobal('Worker', worker);
  await encodeAutosave(snapshot(0), 1);
  await workingSessionSlot(createMemoryBackend()).save(snapshot());
  expect(worker).not.toHaveBeenCalled();
});

it('falls back to the same validated format when worker startup is blocked', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', class { constructor() { throw new Error('blocked'); } });
  const data = snapshot();
  expect(await encodeAutosave(data, 3)).toEqual(encode(data, 3));
});

it('terminates a stalled worker and falls back before committing', async () => {
  vi.useFakeTimers();
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class { postMessage() {} terminate = terminate; });
  const data = snapshot();
  const pending = encodeAutosave(data, 2);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await pending).toEqual(encode(data, 2));
  expect(terminate).toHaveBeenCalledOnce();
});

it('checks the observed bytes after a competing save during encoding', async () => {
  const storage = createMemoryBackend();
  const slot = workingSessionSlot(storage);
  const terminate = vi.fn();
  let finish!: () => void;
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    onmessage!: (event: { data: string }) => void;
    postMessage({ snapshot, revision }: { snapshot: WorkingData; revision: number }) {
      finish = () => this.onmessage({ data: encode(snapshot, revision) });
    }
  });
  const pending = slot.save(snapshot(), true);
  await workingSessionSlot(storage).save(snapshot(0));
  const newer = storage.read();
  finish();
  await expect(pending).rejects.toBeInstanceOf(StaleWorkingSessionError);
  expect(storage.read()).toBe(newer);
  expect(terminate).toHaveBeenCalledOnce();
});

it('leaves the previous bytes intact when the worker rejects a snapshot', async () => {
  const storage = createMemoryBackend();
  const slot = workingSessionSlot(storage);
  await slot.save(snapshot(0));
  const previous = storage.read();
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: null }) => void;
    postMessage() { this.onmessage({ data: null }); }
    terminate() {}
  });
  await expect(slot.save(snapshot(), true)).rejects.toThrow('Invalid working session');
  expect(storage.read()).toBe(previous);
});
