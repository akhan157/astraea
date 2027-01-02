/**
 * Mission intent: the name, launch-site label and target apogee the design is
 * judged against. They live in the project document so a saved project reopens
 * with the goal it was saved with. SI throughout; the site label is free text
 * (coordinates are `Workspace.site`).
 */

export interface Mission {
  name: string;
  /** Human launch-site label, e.g. "Huntsville, AL". */
  site: string;
  /** Target apogee above the launch site, meters. Absent until the user sets one. */
  targetApogeeM?: number;
  /** Allowed apogee deviation from targetApogeeM, percent. Absent = default 5%. */
  apogeeTolerancePct?: number;
}

export const DEFAULT_APOGEE_TOLERANCE_PCT = 5;

export function apogeeTolerancePctOf(mission: Pick<Mission, 'apogeeTolerancePct'>): number {
  return mission.apogeeTolerancePct ?? DEFAULT_APOGEE_TOLERANCE_PCT;
}

export const DEFAULT_MISSION: Mission = {
  name: 'Untitled mission',
  site: 'Unspecified site',
};

/**
 * What a project saved before missions were stored is given. Older versions
 * flew every such project against 1,000 m, so its record keeps that number.
 */
export const LEGACY_DEFAULT_MISSION: Mission = { ...DEFAULT_MISSION, targetApogeeM: 1000 };

/** Fail-closed reader for a stored mission: every field typed; optional fields may be absent. */
export function parseMission(value: unknown): Mission {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('mission must be an object');
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.name !== 'string') throw new Error('mission.name must be a string');
  if (typeof raw.site !== 'string') throw new Error('mission.site must be a string');
  const out: Mission = { name: raw.name, site: raw.site };
  if (raw.targetApogeeM !== undefined) {
    const target = raw.targetApogeeM;
    if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) {
      throw new Error('mission.targetApogeeM must be a positive finite number');
    }
    out.targetApogeeM = target;
  }
  if (raw.apogeeTolerancePct !== undefined) {
    const tol = raw.apogeeTolerancePct;
    if (typeof tol !== 'number' || !Number.isFinite(tol) || tol <= 0 || tol > 100) {
      throw new Error('mission.apogeeTolerancePct must be a finite number in (0, 100]');
    }
    out.apogeeTolerancePct = tol;
  }
  return out;
}
