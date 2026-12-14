import { writeProject, type ProjectEnvelope } from '../formats/projectJson';
import type { LoadedLog } from '../console/evidence/loadedLog';
import type { FlightLog } from '../console/evidence/SimFlightOverlay';

/** Hard UTF-8 storage/read cap. Oversize work stays in memory, never truncated. */
export const WORKING_SESSION_MAX_BYTES = 32 * 1024 * 1024;
type StoredLog = Omit<LoadedLog, 'epoch' | 'log'> & { log: Omit<LoadedLog['log'], 'originalBytes'> & { originalBytes: number[] } };
export interface WorkingData { browserRevision?: number; edited?: boolean; project: ProjectEnvelope; loaded: StoredLog | null; flights: FlightLog[] }
export interface RecordV1 { browserRevision?: number; edited?: boolean; version: 1; revision: number; at: string; project: string; loaded: StoredLog | null; flights: FlightLog[] }
export const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
export function assert(ok: unknown): asserts ok { if (!ok) throw new Error('Invalid working session'); }
function samples(value: unknown): void {
  assert(Array.isArray(value) && value.length > 0);
  for (const point of value) assert(point && Number.isFinite(point.timeS) && Number.isFinite(point.altitudeM) && (point.velocityMs === undefined || Number.isFinite(point.velocityMs)));
}
export function validateExtras(record: RecordV1): void {
  assert(record.browserRevision === undefined || (Number.isSafeInteger(record.browserRevision) && record.browserRevision > 0));
  assert(Array.isArray(record.flights));
  const ids = new Set<string>();
  for (const flight of record.flights) {
    assert(flight && typeof flight.id === 'string' && !ids.has(flight.id) && typeof flight.name === 'string' && ['csv', 'gpx'].includes(flight.source) && typeof flight.sourceText === 'string' && Number.isFinite(flight.apogeeM) && Number.isFinite(flight.apogeeS));
    ids.add(flight.id); samples(flight.samples);
  }
  if (record.loaded !== null) {
    const entry = record.loaded;
    assert(entry && typeof entry.csvText === 'string' && (entry.sourceName === null || typeof entry.sourceName === 'string'));
    assert(entry.unitOverrides && typeof entry.unitOverrides === 'object' && !Array.isArray(entry.unitOverrides) && Object.keys(entry.unitOverrides).every(key => ['time', 'altitude'].includes(key)));
    const units = entry.unitOverrides as Record<string, unknown>;
    assert((units.time === undefined || ['s', 'ms'].includes(String(units.time))) && (units.altitude === undefined || ['m', 'ft'].includes(String(units.altitude))));
    assert(entry.log && typeof entry.log.hasVelocity === 'boolean'); samples(entry.log.samples);
    assert(Array.isArray(entry.log.originalBytes) && entry.log.originalBytes.every(b => Number.isInteger(b) && b >= 0 && b <= 255));
    const p = entry.log.provenance;
    assert(p && (p.sourceFileName === null || typeof p.sourceFileName === 'string') && /^(unavailable|[0-9a-f]{64})$/.test(p.sha256Hex) && Number.isInteger(p.rowCount) && p.rowCount >= 0 && Number.isInteger(p.skippedLineCount) && p.skippedLineCount >= 0 && ['altos-csv', 'generic-csv'].includes(p.dialect) && typeof p.timeUnitAssumption === 'string' && typeof p.altitudeUnitAssumption === 'string');
  }
}
export function encode(data: WorkingData, revision: number, at = new Date().toISOString()): string {
  assert(Number.isSafeInteger(revision));
  // The internal copy is nested in JSON. Avoid indenting and escaping every telemetry row.
  const next: RecordV1 = { browserRevision: data.browserRevision, edited: data.edited, version: 1, revision, at, project: writeProject(data.project, 0), loaded: data.loaded, flights: data.flights.map(({ link: _link, ...flight }) => flight) };
  validateExtras(next);
  const text = JSON.stringify(next);
  if (bytes(text) > WORKING_SESSION_MAX_BYTES) throw new Error('Working session exceeds 32 MiB');
  return text;
}
