import { isSha256, parseTimestamp, predictionDigest } from './canonical.mjs';
import { METRIC_INFO, scoreValue, summarizeCoverage, summarizePhaseErrors, toRange } from './metrics.mjs';

const requireThat = (condition, message) => {
  if (!condition) throw new Error(message);
};
const named = value => typeof value === 'string' && value.trim().length > 0;
const object = value => value && typeof value === 'object' && !Array.isArray(value);

function indexFlights(flights) {
  requireThat(Array.isArray(flights) && flights.length, 'Expected a nonempty flight list');
  const index = new Map();
  for (const flight of flights) {
    requireThat(named(flight?.flightId) && !index.has(flight.flightId), 'Missing or duplicate flight ID');
    index.set(flight.flightId, flight);
  }
  return index;
}

export function seal(plan) {
  requireThat(['prospective', 'retrospective', 'synthetic'].includes(plan.kind), 'Declare the cohort kind');
  requireThat(parseTimestamp(plan.sealedAt) !== null && named(plan.eligibilityRule), 'Missing seal time or eligibility rule');
  requireThat(plan.scorer === 'phase-errors-v1', 'Unsupported scorer');
  requireThat(Number.isFinite(plan.nominal) && plan.nominal > 0 && plan.nominal < 1, 'Invalid interval level');
  for (const [id, f] of indexFlights(plan.flights)) {
    requireThat([f.source, f.engine, f.vehicle, f.flightType, f.reason].every(named), id + ' missing metadata');
    requireThat(isSha256(f.engineSha256) && isSha256(f.inputSha256), id + ' invalid engine or input hash');
    requireThat(typeof f.eligible === 'boolean' && [true, false, null].includes(f.heldOut), id + ' missing eligibility or holdout status');
    if (!f.eligible) continue;
    requireThat(object(f.predictions) && Object.keys(f.predictions).length, id + ' missing predictions');
    for (const [key, p] of Object.entries(f.predictions)) {
      requireThat(Object.hasOwn(METRIC_INFO, key) && Number.isFinite(p?.value), id + ' invalid metric ' + key);
      if (p.interval !== undefined) {
        requireThat(Array.isArray(p.interval) && toRange(p.interval) && p.interval[0] <= p.interval[1], id + ' invalid interval');
      }
    }
  }
  return predictionDigest(plan);
}

function observation(entry, id) {
  if (object(entry) && named(entry.missing)) return { value: null, reason: entry.missing };
  requireThat(toRange(entry), id + ' requires a measurement or a missing reason');
  return { value: entry, reason: null };
}

export function audit(plan, digest, observations, corrections = []) {
  requireThat(isSha256(digest) && seal(plan) === digest, 'Prediction seal mismatch');
  const flights = indexFlights(plan.flights);
  const originals = indexFlights(observations);
  const edits = new Map();
  for (const [id, record] of originals) {
    const f = flights.get(id);
    requireThat(f?.eligible && named(record.sensor) && isSha256(record.logSha256), id + ' unexpected flight or missing measurement source');
    const opened = parseTimestamp(record.openedAt);
    requireThat(opened !== null, id + ' invalid opening time');
    if (plan.kind === 'prospective') requireThat(opened > parseTimestamp(plan.sealedAt), id + ' log opened before seal');
    requireThat(object(record.values) && Object.keys(record.values).every(k => Object.hasOwn(f.predictions, k)), id + ' unexpected measurement');
  }
  for (const edit of corrections) {
    const original = originals.get(edit.flightId);
    const key = JSON.stringify([edit.flightId, edit.metric]);
    requireThat(original && Object.hasOwn(original.values, edit.metric) && !edits.has(key), 'Unexpected or duplicate correction');
    requireThat(named(edit.reason) && named(edit.reviewer) && parseTimestamp(edit.at) > parseTimestamp(original.openedAt), 'Missing correction attribution or invalid time');
    edits.set(key, edit);
  }
  const rows = [];
  for (const [id, f] of flights) {
    if (!f.eligible) continue;
    const record = originals.get(id);
    requireThat(record, id + ' missing original record');
    for (const [metric, p] of Object.entries(f.predictions)) {
      const edit = edits.get(JSON.stringify([id, metric]));
      const first = observation(record.values[metric], id);
      const latest = edit ? observation(edit.value, id) : first;
      const score = entry => scoreValue(p.value, p.interval, entry.value, METRIC_INFO[metric]);
      rows.push({
        flightId: id, engine: f.engine + ' ' + f.engineSha256, vehicle: f.vehicle, source: f.source,
        flightType: f.flightType, heldOut: f.heldOut, metric, predicted: p.value, interval: p.interval ?? null,
        original: score(first), corrected: score(latest), missingReason: first.reason, correctedMissingReason: latest.reason,
      });
    }
  }
  const summarize = view => ({
    phases: summarizePhaseErrors(rows, view),
    intervals: summarizeCoverage(rows, view, plan.nominal),
  });
  return { plan, digest, observations, originalDigest: predictionDigest(observations), corrections, rows,
    excluded: plan.flights.filter(f => !f.eligible), original: summarize('original'), corrected: summarize('corrected') };
}
