/**
 * Scoring arithmetic for validation records: per-metric errors, interval
 * status, held-out interval coverage and grouped phase-error summaries.
 *
 * Observations may be a single number or an audited range `[lo, hi]`; every
 * derived error is therefore carried as a range (equal ends for a point).
 * Error convention matches the existing blind scorers: predicted − observed,
 * so a positive error is an over-prediction.
 */

export const METRIC_INFO = Object.freeze({
  apogeeM: { label: 'Apogee', phase: 'ascent', unit: 'm', pct: true },
  timeToApogeeS: { label: 'Time to apogee', phase: 'ascent', unit: 's', pct: true },
  drogueDescentMps: { label: 'Drogue descent rate', phase: 'drogue descent', unit: 'm/s', pct: true },
  mainDescentMps: { label: 'Main descent rate', phase: 'main descent', unit: 'm/s', pct: true },
  landingDistanceM: { label: 'Landing distance from pad', phase: 'landing', unit: 'm', pct: false },
});

/** @param {string} key */
export const metricInfo = (key) => METRIC_INFO[key] ?? { label: key, phase: 'other', unit: '', pct: false };

export const GROUP_DIMENSIONS = Object.freeze(['engine', 'vehicle', 'source', 'flightType']);

/**
 * @param {unknown} v number or [lo, hi]
 * @returns {[number, number] | null}
 */
export function toRange(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v];
  if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    return [Math.min(v[0], v[1]), Math.max(v[0], v[1])];
  }
  return null;
}

/**
 * Wilson score interval for a binomial proportion. Preferred over the normal
 * approximation because validation samples are small.
 */
export function wilsonInterval(k, n, z = 1.959963984540054) {
  if (!(n > 0)) return null;
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/**
 * @param {unknown} interval predicted interval
 * @param {[number, number] | null} obs observed range
 * @returns {'inside' | 'outside' | 'indeterminate' | null}
 */
export function intervalStatus(interval, obs) {
  const iv = toRange(interval);
  if (!iv || !obs) return null;
  if (obs[0] >= iv[0] && obs[1] <= iv[1]) return 'inside';
  if (obs[1] < iv[0] || obs[0] > iv[1]) return 'outside';
  return 'indeterminate';
}

/**
 * Score one predicted metric against an observation.
 * @returns {null | { observed: [number, number], error: [number, number], errorPct: [number, number] | null, interval: string | null }}
 */
export function scoreValue(predicted, interval, observed, info = { pct: false }) {
  const obs = toRange(observed);
  if (!obs || !Number.isFinite(predicted)) return null;
  const error = [predicted - obs[1], predicted - obs[0]];
  let errorPct = null;
  if (info.pct && (obs[0] > 0 || obs[1] < 0)) {
    const a = (100 * (predicted - obs[0])) / obs[0];
    const b = (100 * (predicted - obs[1])) / obs[1];
    errorPct = [Math.min(a, b), Math.max(a, b)];
  }
  return { observed: obs, error, errorPct, interval: intervalStatus(interval, obs) };
}

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const meanRange = (ranges) => (ranges.length ? [mean(ranges.map((r) => r[0])), mean(ranges.map((r) => r[1]))] : null);
/** |range|: the smallest and largest magnitude the range can take. */
const absRange = (r) => (r[0] <= 0 && r[1] >= 0 ? [0, Math.max(-r[0], r[1])] : [Math.min(Math.abs(r[0]), Math.abs(r[1])), Math.max(Math.abs(r[0]), Math.abs(r[1]))]);

/**
 * @typedef {object} ScoreRow
 * @property {string} flightId
 * @property {string} engine
 * @property {string} vehicle
 * @property {string} source
 * @property {string} flightType
 * @property {boolean | null} heldOut
 * @property {string} metric
 * @property {number} predicted
 * @property {[number, number] | null} interval
 * @property {ReturnType<typeof scoreValue>} original
 * @property {ReturnType<typeof scoreValue>} corrected
 * @property {string | null} missingReason
 * @property {string | null} correctedMissingReason
 */

/**
 * Phase errors and missing observations by metric, overall and grouped by
 * engine, vehicle, source and flight type.
 * @param {ScoreRow[]} rows eligible flights only
 * @param {'original' | 'corrected'} view
 */
export function summarizePhaseErrors(rows, view) {
  const out = [];
  for (const dimension of ['all', ...GROUP_DIMENSIONS]) {
    const groups = new Map();
    for (const r of rows) {
      const group = dimension === 'all' ? 'all' : String(r[dimension] ?? '(unspecified)');
      const key = `${r.metric}\u0000${group}`;
      if (!groups.has(key)) groups.set(key, { metric: r.metric, group, rows: [] });
      groups.get(key).rows.push(r);
    }
    for (const { metric, group, rows: gRows } of groups.values()) {
      const info = metricInfo(metric);
      const scored = gRows.filter((r) => r[view]);
      const missingReasons = Object.create(null);
      for (const r of gRows) {
        if (r[view]) continue;
        const reason = (view === 'original' ? r.missingReason : r.correctedMissingReason) ?? 'no reason recorded';
        missingReasons[reason] = (missingReasons[reason] ?? 0) + 1;
      }
      const errors = scored.map((r) => r[view].error);
      const pcts = scored.map((r) => r[view].errorPct).filter(Boolean);
      out.push({
        dimension,
        group,
        metric,
        phase: info.phase,
        unit: info.unit,
        predicted: gRows.length,
        scored: scored.length,
        missing: gRows.length - scored.length,
        missingReasons,
        meanError: meanRange(errors),
        meanAbsError: meanRange(errors.map(absRange)),
        meanErrorPct: meanRange(pcts),
        meanAbsErrorPct: meanRange(pcts.map(absRange)),
        pctN: pcts.length,
      });
    }
  }
  return out;
}

/**
 * Interval coverage on held-out flights (rows with `heldOut === true`),
 * overall and by flight type, with sample size, Wilson 95% bounds, bias and
 * interval width. Flights whose held-out status is unknown are counted but
 * never pooled into coverage.
 * @param {ScoreRow[]} rows eligible flights only
 * @param {'original' | 'corrected'} view
 * @param {number | null} nominal declared interval level, e.g. 0.9
 */
export function summarizeCoverage(rows, view, nominal) {
  const withInterval = rows.filter((r) => r.interval);
  const out = [];
  for (const dimension of ['all', 'flightType']) {
    const groups = new Map();
    for (const r of withInterval) {
      const group = dimension === 'all' ? 'all' : String(r.flightType ?? '(unspecified)');
      const key = `${r.metric}\u0000${group}`;
      if (!groups.has(key)) groups.set(key, { metric: r.metric, group, rows: [] });
      groups.get(key).rows.push(r);
    }
    for (const { metric, group, rows: gRows } of groups.values()) {
      const held = gRows.filter((r) => r.heldOut === true);
      const scored = held.filter((r) => r[view] && r[view].interval);
      const inside = scored.filter((r) => r[view].interval === 'inside').length;
      const outside = scored.filter((r) => r[view].interval === 'outside').length;
      const indeterminate = scored.length - inside - outside;
      const n = inside + outside;
      const widths = held.map((r) => r.interval[1] - r.interval[0]);
      const relWidths = held.filter((r) => r.predicted !== 0).map((r) => (100 * (r.interval[1] - r.interval[0])) / Math.abs(r.predicted));
      out.push({
        dimension,
        group,
        metric,
        nominal: Number.isFinite(nominal) ? nominal : null,
        heldOut: held.length,
        notHeldOut: gRows.filter((r) => r.heldOut === false).length,
        heldOutUnknown: gRows.filter((r) => r.heldOut !== true && r.heldOut !== false).length,
        missing: held.length - scored.length,
        n,
        inside,
        outside,
        indeterminate,
        coverage: n ? inside / n : null,
        wilson95: wilsonInterval(inside, n),
        bias: meanRange(scored.map((r) => r[view].error)),
        meanWidth: widths.length ? mean(widths) : null,
        meanRelWidthPct: relWidths.length ? mean(relWidths) : null,
        smallSample: n < 10,
      });
    }
  }
  return out;
}
