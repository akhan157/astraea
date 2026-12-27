import { describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import {
  StageRendererStore,
  createStageRendererHost,
  makeStageRendererHost,
  type StageRendererHost,
} from './stageRenderer';

function fakeHost(far: boolean, initiallyLost = false) {
  let lost = initiallyLost;
  const rawForce = vi.fn(() => { lost = true; });
  const dispose = vi.fn();
  const remove = vi.fn();
  const canvas = { remove } as unknown as HTMLCanvasElement;
  const renderer = {
    forceContextLoss: rawForce,
    dispose,
    getContext: () => ({ isContextLost: () => lost }),
  } as unknown as THREE.WebGLRenderer;
  const host = makeStageRendererHost(far, () => ({ canvas, renderer }))!;
  return { host, canvas, renderer, rawForce, dispose, remove, setLost: (v: boolean) => { lost = v; } };
}

describe('makeStageRendererHost', () => {
  it('suppresses R3F unmount forceContextLoss while preserving explicit idempotent release', () => {
    const { host, renderer, rawForce, dispose, remove } = fakeHost(false);
    // R3F unmount calls renderer.forceContextLoss(); must be a no-op on shared host.
    renderer.forceContextLoss();
    expect(rawForce).not.toHaveBeenCalled();

    host.release();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(rawForce).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);

    // Second release is idempotent.
    host.release();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(rawForce).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('skips rawForce when context is already lost', () => {
    const { host, rawForce, dispose } = fakeHost(true, true);
    host.release();
    expect(rawForce).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('returns null when WebGLRenderer construction throws', () => {
    expect(makeStageRendererHost(false, () => { throw new Error('no GL'); })).toBeNull();
  });
});

describe('StageRendererStore', () => {
  it('reuses separate standard and far renderer hosts across view switches', () => {
    const created: ReturnType<typeof fakeHost>[] = [];
    const factory = vi.fn((far: boolean): StageRendererHost => {
      const f = fakeHost(far);
      created.push(f);
      return f.host;
    });
    const store = new StageRendererStore(factory);

    const std1 = store.acquire(false);
    const std2 = store.acquire(false);
    const far1 = store.acquire(true);
    const far2 = store.acquire(true);

    expect(std1).toBe(std2);
    expect(far1).toBe(far2);
    expect(std1).not.toBe(far1);
    expect(factory).toHaveBeenCalledTimes(2);

    // Recreates only a slot whose context was lost.
    created[0].setLost(true);
    const std3 = store.acquire(false);
    expect(std3).not.toBe(std1);
    expect(created[0].dispose).toHaveBeenCalledTimes(1);
    expect(store.acquire(true)).toBe(far1);
    expect(factory).toHaveBeenCalledTimes(3);

    store.dropAll();
    expect(store.peek(false)).toBeNull();
    expect(store.peek(true)).toBeNull();
  });

  it('returns null in non-DOM environments', () => {
    if (typeof document === 'undefined') {
      expect(createStageRendererHost(false)).toBeNull();
    }
  });
});
