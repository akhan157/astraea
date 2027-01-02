/** Where the rocket is between recorded samples, and how fast playback runs. Drawing only: every number shown stays as recorded. */
import type { Vec } from '../studio/stage';

/** A smooth curve through the samples, so slow playback does not kink at each one. */
export function curveAt(times: readonly number[], path: readonly Vec[], t: number): Vec {
  const n = path.length;
  if (t <= times[0]) return path[0];
  if (t >= times[n - 1]) return path[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
  const h = times[hi] - times[lo];
  if (h <= 1e-9) return path[lo];
  const k = (t - times[lo]) / h, k2 = k * k, k3 = k2 * k;
  const slope = (i: number, a: number) => {
    const p = Math.max(0, i - 1), q = Math.min(n - 1, i + 1);
    return (path[q][a] - path[p][a]) / Math.max(1e-9, times[q] - times[p]);
  };
  return [0, 1, 2].map((a) =>
    (2 * k3 - 3 * k2 + 1) * path[lo][a] + (k3 - 2 * k2 + k) * h * slope(lo, a)
    + (3 * k2 - 2 * k3) * path[hi][a] + (k3 - k2) * h * slope(hi, a)) as Vec;
}

const EVENTS = ['liftoff', 'burnout', 'apogee_drogue', 'main', 'touchdown'];

/** Auto speed: real time around the moments worth watching, quicker through the long coast and descent between them. */
export function autoSpeed(events: readonly { kind: string; t: number }[], t: number, end: number): number {
  const fast = Math.max(4, Math.min(20, end / 12));
  let k = 1;
  for (const at of [0, ...events.filter((e) => EVENTS.includes(e.kind)).map((e) => e.t)]) {
    const away = t < at ? (at - t - 0.8) / 2 : (t - at - 3) / 2;
    k = Math.min(k, Math.max(0, Math.min(1, away)));
  }
  return 1 + (fast - 1) * k;
}

export const ease = (k: number): number => { const c = Math.max(0, Math.min(1, k)); return c * c * (3 - 2 * c); };
