/**
 * Built-up flight drag display helpers (accuracy bundle).
 *
 * The admission rule and its refusal text live in
 * `src/application/flightAdmission.ts` so the bridge can enforce the same
 * selection × opt-in pairing as the Console store without importing Console
 * code. They are re-exported here for the existing display call sites and
 * tests. `builtUpDragWasRefused` is the lane's single engine-prose check: it
 * reads `runManifest.axialDrag` only to tell a refused shape from a used one,
 * never to decide what was sent.
 */
import type { DispatchedPhysicsOptions } from '../../application/caseResolver';

export {
  builtUpDragRefusalText,
  legacyAeroModelFlightRefusalText,
} from '../../application/flightAdmission';

/** The warning shown before a refused run's verbatim engine drag-source line. */
export const BUILT_UP_DRAG_REFUSED = 'Built-up drag was requested but not used for this rocket.';

/**
 * True when this run asked for built-up flight drag and the engine did not fly
 * it (a shape the method refuses). The engine always emits `axialDrag`; a
 * supported run's line starts with `calibrated `.
 */
export function builtUpDragWasRefused(
  physics: DispatchedPhysicsOptions | undefined,
  manifest: Record<string, string> | undefined,
): boolean {
  if (physics?.flightDragSource === undefined) return false;
  return builtUpDragStatus(manifest) === 'refused';
}

/** Only recorded strings can be displayed as drag provenance. */
export function axialDragText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

const STAGE_CLAUSE_PREFIX = /^(stage\s+\d+):\s*/i;

function singleClauseStatus(body: string): 'used' | 'refused' | 'unknown' {
  if (body.startsWith('calibrated build-up axial drag')) return 'used';
  if (body.startsWith('legacy 25-station Mach drag tables') && body.includes('; legacy drag used (refused: ')) return 'refused';
  return 'unknown';
}

export interface StagedAxialDragClause {
  stage: string;
  body: string;
  status: 'used' | 'refused' | 'unknown';
}

/**
 * Splits a multi-stage `axialDrag` manifest string (`stage 1: ... | stage 2: ...`)
 * into per-stage provenance clauses. Returns null for single-stage strings.
 */
export function parseStagedAxialDrag(text: string): StagedAxialDragClause[] | null {
  const parts = text.split('|').map((s) => s.trim());
  if (parts.length === 0 || !parts.every((p) => STAGE_CLAUSE_PREFIX.test(p))) return null;
  return parts.map((p) => {
    const match = p.match(STAGE_CLAUSE_PREFIX)!;
    const rawStage = match[1];
    const stage = rawStage.charAt(0).toUpperCase() + rawStage.slice(1).toLowerCase();
    const body = p.slice(match[0].length).trim();
    return { stage, body, status: singleClauseStatus(body) };
  });
}

/** Unknown text establishes neither a flown model nor a recorded refusal. */
export function builtUpDragStatus(manifest: Record<string, unknown> | undefined): 'used' | 'refused' | 'unknown' {
  const text = manifest?.axialDrag;
  if (typeof text !== 'string') return 'unknown';
  const direct = singleClauseStatus(text);
  if (direct !== 'unknown') return direct;
  const staged = parseStagedAxialDrag(text);
  if (staged === null) return 'unknown';
  if (staged.some((c) => c.status === 'unknown')) return 'unknown';
  if (staged.some((c) => c.status === 'refused')) return 'refused';
  return 'used';
}
