/**
 * Motor record policy shared by every import path (file, ThrustCurve, derived).
 *
 * Pure functions over the project's motor records so the policy is testable
 * without a store:
 *  - ids are normalized (`normalizeMotorId`; blank falls back to
 *    `imported_motor`);
 *  - stored motors are copies, never aliases of the caller's object;
 *  - an import whose normalized id is taken by a DIFFERENT designation is
 *    suffixed `_2`, `_3`, ... so an existing record is never silently
 *    overwritten, and a certified record is never shadowed;
 *  - re-importing the same designation anywhere in that id family replaces it
 *    in place (idempotent), so `key_2` never leaks a `key_3`.
 */
import type { MotorRecord } from '../formats/projectJson';
import type { MotorSpec } from '../propulsion/motorDatabase';
import { CERTIFIED_MOTORS, normalizeMotorId } from '../propulsion/motorDatabase';

/** A copy of a motor that shares no mutable state with the caller's object. */
export function copyMotor(motor: MotorSpec): MotorSpec {
  return { ...motor, thrustCurve: motor.thrustCurve.map((p) => ({ ...p })) };
}

/**
 * The id an imported motor lands on given the records already in the
 * project. Certified ids are always taken (never replaced or shadowed).
 */
export function importMotorKey(motor: MotorSpec, records: ReadonlyArray<MotorRecord>): string {
  const byId = new Map<string, MotorRecord>();
  for (const rec of records) byId.set(normalizeMotorId(rec.id), rec);
  const base = normalizeMotorId(motor.id);
  const taken = (id: string): boolean => byId.has(id) || CERTIFIED_MOTORS[id] !== undefined;
  if (!taken(base)) return base;
  // Scan the family the allocator could have minted for the same designation.
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}_${n}`;
    if (!taken(candidate)) break;
    const rec = byId.get(candidate);
    if (rec !== undefined && rec.provenance.source !== 'certified' && rec.motor.designation === motor.designation) {
      return candidate;
    }
  }
  let n = 2;
  while (taken(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

export interface PlannedMotorImport {
  key: string;
  replacesExisting: boolean;
}

/**
 * Compute the exact target keys and replacement flags for a batch of imported
 * motors, accounting for certified ids, historical pins, and earlier items in
 * the same batch. Shared between `addMotorRecords` and the Motor import preview.
 */
export function planMotorImportKeys(
  motorsToImport: ReadonlyArray<MotorSpec>,
  existingRecords: ReadonlyArray<MotorRecord>,
  pinnedIds: ReadonlySet<string>,
): PlannedMotorImport[] {
  let existing = [...existingRecords];
  const existingIds = new Set(existing.map((r) => normalizeMotorId(r.id)));
  const batchKeys = new Set<string>();
  const plans: PlannedMotorImport[] = [];
  for (const motor of motorsToImport) {
    const occupied = existing.map((entry) => (pinnedIds.has(entry.id) || batchKeys.has(entry.id))
      ? { ...entry, provenance: { ...entry.provenance, source: 'certified' as const } } : entry);
    const key = importMotorKey(motor, occupied);
    const replacesExisting = existingIds.has(key) && !batchKeys.has(key);
    const stub: MotorRecord = {
      id: key,
      motor: copyMotor(motor),
      provenance: { source: 'import' },
    };
    existing = [...existing.filter((r) => r.id !== key), stub];
    batchKeys.add(key);
    plans.push({ key, replacesExisting });
  }
  return plans;
}

/** Records keyed by normalized id; `overlay` wins over `base` (the store's resolution order). */
export function mergeMotorRecords(
  base: ReadonlyArray<MotorRecord>,
  overlay: Readonly<Record<string, MotorRecord>>,
): MotorRecord[] {
  const out = new Map<string, MotorRecord>();
  for (const rec of base) out.set(normalizeMotorId(rec.id), rec);
  for (const [id, rec] of Object.entries(overlay)) out.set(normalizeMotorId(id), rec);
  return [...out.values()];
}
