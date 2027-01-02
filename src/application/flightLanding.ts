/**
 * Shared landing-availability rule for retained flight records. It answers one
 * question only: does this record carry a nominal touchdown with no explicit
 * timeout, so landing and recorded-descent values may be presented as landing
 * results? It is not a landing-safety, flight-validity or approval claim.
 */
export type LandingAvailability = { available: true } | { available: false; reason: string };

export type LandingRecord = {
  summary: { landingNominal: boolean };
  terminationReason?: 'touchdown' | 'timeout';
};

export type LandingAvailabilityInput = LandingRecord & {
  summary: { landingNominal: boolean; validity?: string };
};

export type BoosterLandingRecord = {
  terminated?: boolean;
} | null | undefined;

/** Availability from the retained result, not a claim of parachute success or flight approval. */
export function landingAvailability(run: LandingAvailabilityInput): LandingAvailability {
  if (run.summary.validity === 'FAIL') return { available: false, reason: 'flight run failed validity checks' };
  if (run.terminationReason === 'timeout') return { available: false, reason: 'run stopped on its time limit' };
  if (run.summary.landingNominal !== true) return { available: false, reason: 'no nominal touchdown' };
  return { available: true };
}

/**
 * The speed a landing limit is judged on: the vertical descent rate. Results from
 * before it was reported fall back to total speed, which is never lower.
 */
export function touchdownDescentRate(res: { landingVelocity: number; landingDescentRate?: number }): number {
  return res.landingDescentRate ?? res.landingVelocity;
}

/** Availability of jettisoned booster landing metrics (requires ground termination). */
export function boosterLandingAvailability(booster: BoosterLandingRecord): LandingAvailability {
  if (!booster) return { available: false, reason: 'no booster trajectory' };
  if (booster.terminated !== true) return { available: false, reason: 'booster did not reach ground before time limit' };
  return { available: true };
}
