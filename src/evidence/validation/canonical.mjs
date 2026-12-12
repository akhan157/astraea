/**
 * Hashing and timestamp helpers for prospective validation records.
 *
 * Plain ESM (no build step) so the audit runs offline with `node` alone.
 * Nothing here touches the simulation engine.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Deterministic JSON: object keys sorted, `undefined` members dropped,
 * non-finite numbers rejected. Used to digest sealed predictions so that
 * key order or whitespace cannot change the seal.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new TypeError('canonicalJson: non-finite number');
    }
    if (value === undefined) throw new TypeError('canonicalJson: undefined value');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

/** @param {string | Uint8Array} data */
export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

/** @param {string} path */
export const sha256File = (path) => sha256Hex(readFileSync(path));

/** Lower-case 64-character hex SHA-256 digest. */
export const isSha256 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse a full ISO-8601 timestamp with an explicit zone. Date-only strings
 * are rejected: a calendar day cannot prove that a prediction preceded an
 * observation made the same day.
 * @param {unknown} s
 * @returns {number | null} epoch milliseconds
 */
export function parseTimestamp(s) {
  if (typeof s !== 'string' || !TIMESTAMP.test(s)) return null;
  const day = s.slice(0, 10);
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day || s.slice(11, 13) > '23') return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

/**
 * Digest of a flight's sealed prediction metrics. Record authors compute this
 * when sealing the complete plan and the audit recomputes it.
 * @param {Record<string, unknown>} metrics
 */
export const predictionDigest = (metrics) => sha256Hex(canonicalJson(metrics));
