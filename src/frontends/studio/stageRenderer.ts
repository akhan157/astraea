/**
 * Shared WebGL renderer hosts for the Studio / Flightline `<Stage>` component.
 *
 * Browsers cap live WebGL contexts per page (WebKit: 16), and WebKit keeps lost
 * contexts in that count until destroyed or GC'd. Mounting a fresh R3F `<Canvas>`
 * on every view switch (Shape / Inside / Flight), simulation re-run, Full-width
 * toggle, or Classic ↔ Flightline switch accumulates contexts and hits that cap.
 *
 * Because `logarithmicDepthBuffer` is a WebGLRenderer constructor flag (used by
 * FlightView's `far` terrain stage and disabled for Shape/Inside), we maintain at
 * most two lazy renderer slots (`standard` and `far`) for the life of the page.
 * R3F's caller-provided renderer unmount calls `forceContextLoss()`; we suppress
 * that on the shared renderer and keep the real loss method inside `release()`.
 */
import * as THREE from 'three';

export interface StageRendererHost {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  far: boolean;
  /** Idempotent: detaches the canvas, loses the context if live, and disposes the renderer. */
  release: () => void;
}

export type StageRendererFactory = (far: boolean) => StageRendererHost | null;

export function makeStageRendererHost(
  far: boolean,
  createRenderer: () => { canvas: HTMLCanvasElement; renderer: THREE.WebGLRenderer },
): StageRendererHost | null {
  let created: { canvas: HTMLCanvasElement; renderer: THREE.WebGLRenderer };
  try {
    created = createRenderer();
  } catch {
    return null;
  }
  const { canvas, renderer } = created;
  const rawForceContextLoss = renderer.forceContextLoss.bind(renderer);
  renderer.forceContextLoss = () => undefined;

  let released = false;
  return {
    canvas,
    renderer,
    far,
    release: () => {
      if (released) return;
      released = true;
      try {
        canvas.remove();
      } catch {
        /* canvas may already be detached */
      }
      try {
        if (!renderer.getContext().isContextLost()) rawForceContextLoss();
      } catch {
        /* context may already be lost */
      }
      try {
        renderer.dispose();
      } catch {
        /* best-effort cleanup */
      }
    },
  };
}

export function createStageRendererHost(far: boolean): StageRendererHost | null {
  if (typeof document === 'undefined') return null;
  return makeStageRendererHost(far, () => {
    const canvas = document.createElement('canvas');
    canvas.dataset.stageCanvas = far ? 'far' : 'standard';
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;';
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: far,
    });
    return { canvas, renderer };
  });
}

export class StageRendererStore {
  private readonly slots: { standard: StageRendererHost | null; far: StageRendererHost | null } = {
    standard: null,
    far: null,
  };

  constructor(private readonly factory: StageRendererFactory) {}

  acquire(far: boolean): StageRendererHost | null {
    const key = far ? 'far' : 'standard';
    const existing = this.slots[key];
    if (existing !== null) {
      let lost = false;
      try {
        lost = existing.renderer.getContext().isContextLost();
      } catch {
        lost = true;
      }
      if (!lost) return existing;
      this.drop(far);
    }
    const created = this.factory(far);
    this.slots[key] = created;
    return created;
  }

  peek(far: boolean): StageRendererHost | null {
    return this.slots[far ? 'far' : 'standard'];
  }

  drop(far: boolean): void {
    const key = far ? 'far' : 'standard';
    const host = this.slots[key];
    this.slots[key] = null;
    host?.release();
  }

  dropAll(): void {
    this.drop(false);
    this.drop(true);
  }
}

export const stageRenderers = new StageRendererStore(createStageRendererHost);

export const ensureStageRenderer = (far: boolean): StageRendererHost | null => stageRenderers.acquire(far);
export const releaseStageRenderer = (far: boolean): void => stageRenderers.drop(far);
export const releaseAllStageRenderers = (): void => stageRenderers.dropAll();
