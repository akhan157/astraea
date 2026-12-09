/**
 * Pure quality, DPR, and cube-size math shared between the lightweight
 * `Viewport` shell and the lazy-loaded Three.js `ViewportScene`.
 */
import { VIEWCUBE_MARGIN, VIEWCUBE_SIZE } from './overlays';

export type ViewPreset = 'iso' | 'side' | 'top' | 'aft';

export interface CubeSize { margin: number; size: number; scale: number }
export const FULL_CUBE: CubeSize = { margin: VIEWCUBE_MARGIN, size: VIEWCUBE_SIZE, scale: 1 };
/** 70% cube at laptop width; the reserved box and margin scale with it. */
export const COMPACT_CUBE: CubeSize = { margin: Math.round(VIEWCUBE_MARGIN * 0.7), size: Math.round(VIEWCUBE_SIZE * 0.7), scale: 0.7 };

/**
 * Supersampling ceiling. The shared renderer's drawing buffer is resized with
 * the Canvas dpr, so the picture is rendered above the display's own ratio and
 * downsampled by the browser: that is what sharpens a 1x laptop panel. Capped at
 * 2 so a high-ratio panel or a small GPU is never asked for more fill than that.
 */
const MAX_DPR = 2;

/** The display's own ratio, clamped to the range the viewport will ever use. */
export function deviceDpr(): number {
  const raw = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  return Math.min(MAX_DPR, Math.max(1, Number.isFinite(raw) && raw > 0 ? raw : 1));
}

/**
 * Supersampling never asks for more drawing-buffer pixels than this. A 1x
 * ultrawide at 2x would otherwise allocate ~13 Mpx with 4x MSAA before the
 * quality monitor ever sees a frame.
 */
export const PIXEL_BUDGET = 8_000_000;
/** Highest quality level: the top rung of the ladder `renderDpr` builds. */
export const MAX_QUALITY = 2;

/**
 * Render ratio for a quality level (0 = the display's own ratio, 2 = best).
 * The ladder is the native ratio, then 1.5 and 2 where they exceed it: whole
 * and half steps resample cleanly, where 1.1 or 1.9 blur. Rungs that would
 * exceed `PIXEL_BUDGET` for the canvas's CSS area are dropped; the native ratio
 * is always allowed.
 */
export function renderDpr(level: number, native: number, cssArea: number): number {
  const base = Math.min(MAX_DPR, Math.max(1, Number.isFinite(native) && native > 0 ? native : 1));
  const ladder = [base, ...[1.5, MAX_DPR].filter((ratio) => ratio > base + 1e-6)];
  const fits = ladder.filter((ratio, index) => index === 0 || !(cssArea > 0) || ratio * ratio * cssArea <= PIXEL_BUDGET);
  const wanted = Number.isFinite(level) ? Math.round(level) : MAX_QUALITY;
  return fits[Math.min(fits.length - 1, Math.max(0, wanted))];
}

/** Fast windows in a row needed before quality climbs one level. */
export const CLIMB_AFTER = 3;

export interface QualityState { level: number; fast: number }

/**
 * Next quality state from one window of real frame intervals (seconds). A
 * window below ~45 fps drops one level at once; climbing needs `CLIMB_AFTER`
 * consecutive windows above ~55 fps, so a borderline GPU settles instead of
 * reallocating the drawing buffer back and forth.
 */
export function nextQuality(state: QualityState, meanInterval: number): QualityState {
  if (!Number.isFinite(meanInterval) || meanInterval <= 0) return state;
  if (meanInterval > 1 / 45) return { level: Math.max(0, state.level - 1), fast: 0 };
  if (meanInterval < 1 / 55) {
    const fast = state.fast + 1;
    if (fast >= CLIMB_AFTER && state.level < MAX_QUALITY) return { level: state.level + 1, fast: 0 };
    return { level: state.level, fast: Math.min(fast, CLIMB_AFTER) };
  }
  return { level: state.level, fast: 0 };
}
