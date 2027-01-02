/** The sums behind the descent diagram. */
export interface DescentEvent { kind: string; t: number; altitude: number }
export interface Leg<E extends DescentEvent = DescentEvent> { from: E; to: E; seconds: number; /** Average downward speed, m/s. */ rate: number }

const FALL = ['apogee_drogue', 'main', 'touchdown'];

/** The stretches between opening one parachute and the next, down to a recorded touchdown. */
export function legsOf<E extends DescentEvent>(events: readonly E[]): Leg<E>[] {
  const stops = FALL.flatMap((k) => events.filter((e) => e.kind === k).slice(0, 1)).sort((a, b) => a.t - b.t);
  return stops.slice(1).flatMap((to, i) => {
    const from = stops[i], seconds = to.t - from.t;
    return seconds > 0.05 ? [{ from, to, seconds, rate: (from.altitude - to.altitude) / seconds }] : [];
  });
}

export interface Box { x: number; y: number; w: number; h: number }
/** Keeps each label where it was asked for unless it would cover an earlier one; then it takes the nearest clear height. */
export function placeLabels(boxes: readonly Box[], width: number, height: number): Box[] {
  const done: Box[] = [];
  for (const b of boxes) {
    const x = Math.max(0, Math.min(width - b.w, b.x));
    const clear = (y: number) => y >= 0 && y + b.h <= height && done.every((o) => x >= o.x + o.w + 8 || x + b.w + 8 <= o.x || y >= o.y + o.h + 3 || y + b.h + 3 <= o.y);
    let y = Math.max(0, Math.min(height - b.h, b.y));
    for (let d = 0; d <= height; d += 4) {
      if (clear(b.y - d)) { y = b.y - d; break; }
      if (clear(b.y + d)) { y = b.y + d; break; }
    }
    done.push({ ...b, x, y });
  }
  return done;
}
