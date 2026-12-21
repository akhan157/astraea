/**
 * Competition and certification rulesets for the Verify stage.
 *
 * Every threshold names the document it comes from. Rules change every year:
 * the citations name the edition the numbers were read from, and the Verify
 * stage tells the team to confirm them against their own year's handbook. A
 * threshold a ruleset does not set is `undefined` and is not checked.
 */

export type RulesetId = 'generic' | 'nasa-sl' | 'irec-10k' | 'irec-30k' | 'tripoli-l1' | 'tripoli-l2' | 'tripoli-l3' | 'custom';

/** Rulesets whose minimum static-margin requirement is specified at rail exit / departure. */
export const RAIL_EXIT_MARGIN_RULESETS: ReadonlySet<RulesetId> = new Set(['nasa-sl', 'irec-10k', 'irec-30k']);

export interface RulesetThresholds {
  /** Minimum speed at rail departure, m/s. */
  railExitMinMps?: number;
  /** Minimum static margin at rail exit, calibers. */
  marginMinCal?: number;
  /** Maximum static margin, calibers (over-stable warning). */
  marginMaxCal?: number;
  /** Maximum drift radius from the pad, m. */
  driftMaxM?: number;
  /** Maximum descent time apogee → landing, s. */
  descentTimeMaxS?: number;
  /** Maximum landing speed under the main, m/s. */
  landingSpeedMaxMps?: number;
  /** Maximum landing kinetic energy of any independent or tethered section, J. */
  sectionEnergyMaxJ?: number;
  /** Target apogee band, m AGL (reported, not pass/fail unless both set). */
  apogeeMinM?: number;
  apogeeMaxM?: number;
}

export interface Ruleset {
  id: RulesetId;
  label: string;
  /** Source document and edition the numbers were read from. */
  source: string;
  thresholds: RulesetThresholds;
  /** One line per threshold: where it comes from. */
  citations: Partial<Record<keyof RulesetThresholds, string>>;
}

const FT = 0.3048;
const FTLBF = 1.3558179483;

export const RULESETS: Readonly<Record<Exclude<RulesetId, 'custom'>, Ruleset>> = {
  generic: {
    id: 'generic',
    label: 'Generic safety screens',
    source: 'Astraea defaults (no competition rules)',
    thresholds: { marginMinCal: 1.0, marginMaxCal: 3.0, landingSpeedMaxMps: 35 * FT },
    citations: {
      marginMinCal: 'Common hobby practice: at least 1 caliber of static margin.',
      marginMaxCal: 'Above about 3 calibers a rocket weathercocks strongly into the wind (screen, not a rule).',
      landingSpeedMaxMps: 'Tripoli Level 1 certification landing limit, 35 ft/s.',
    },
  },
  'nasa-sl': {
    id: 'nasa-sl',
    label: 'NASA Student Launch',
    source: 'NASA Student Launch Handbook (2025–2026 edition), Vehicle and Recovery Requirements',
    thresholds: {
      railExitMinMps: 52 * FT, marginMinCal: 2.0, driftMaxM: 2500 * FT, descentTimeMaxS: 90,
      sectionEnergyMaxJ: 75 * FTLBF, apogeeMinM: 4000 * FT, apogeeMaxM: 6000 * FT,
    },
    citations: {
      railExitMinMps: 'Velocity at rail exit of at least 52 ft/s.',
      marginMinCal: 'Static stability margin of at least 2.0 at rail exit (evaluated from loaded liftoff margin as proxy; confirm rail-exit depletion).',
      driftMaxM: 'Recovery area: drift no more than 2,500 ft from the pad.',
      descentTimeMaxS: 'Descent time from apogee to landing no more than 90 s.',
      sectionEnergyMaxJ: 'Each independent or tethered section lands with no more than 75 ft-lbf of kinetic energy.',
      apogeeMinM: 'Declared target apogee between 4,000 and 6,000 ft AGL.',
    },
  },
  'irec-10k': {
    id: 'irec-10k',
    label: 'IREC / Spaceport America Cup 10k',
    source: 'Spaceport America Cup Design, Test & Evaluation Guide (2025 edition)',
    thresholds: { railExitMinMps: 100 * FT, marginMinCal: 1.5, landingSpeedMaxMps: 30 * FT, apogeeMinM: 8000 * FT, apogeeMaxM: 12000 * FT },
    citations: {
      railExitMinMps: 'Launch rail departure velocity of at least 100 ft/s.',
      marginMinCal: 'Static margin of at least 1.5 calibers at rail departure (evaluated from loaded liftoff margin as proxy; confirm rail-exit depletion).',
      landingSpeedMaxMps: 'Main parachute descent rate below 30 ft/s.',
      apogeeMinM: '10,000 ft AGL category target (scoring is relative to the target, not a pass/fail band).',
    },
  },
  'irec-30k': {
    id: 'irec-30k',
    label: 'IREC / Spaceport America Cup 30k',
    source: 'Spaceport America Cup Design, Test & Evaluation Guide (2025 edition)',
    thresholds: { railExitMinMps: 100 * FT, marginMinCal: 1.5, landingSpeedMaxMps: 30 * FT, apogeeMinM: 25000 * FT, apogeeMaxM: 35000 * FT },
    citations: {
      railExitMinMps: 'Launch rail departure velocity of at least 100 ft/s.',
      marginMinCal: 'Static margin of at least 1.5 calibers at rail departure (evaluated from loaded liftoff margin as proxy; confirm rail-exit depletion).',
      landingSpeedMaxMps: 'Main parachute descent rate below 30 ft/s.',
      apogeeMinM: '30,000 ft AGL category target (scoring is relative to the target, not a pass/fail band).',
    },
  },
  'tripoli-l1': {
    id: 'tripoli-l1', label: 'Tripoli Level 1 certification', source: 'Tripoli Rocketry Association certification guidance; NFPA 1127',
    thresholds: { railExitMinMps: 45 * FT, marginMinCal: 1.0, landingSpeedMaxMps: 35 * FT },
    citations: {
      railExitMinMps: 'Widely used minimum safe launcher-departure speed of 45 ft/s (NFPA 1127 requires a launcher long enough for stable flight).',
      marginMinCal: 'At least 1 caliber of static margin.',
      landingSpeedMaxMps: 'Certification flight landing limit, 35 ft/s.',
    },
  },
  'tripoli-l2': {
    id: 'tripoli-l2', label: 'Tripoli Level 2 certification', source: 'Tripoli Rocketry Association certification guidance; NFPA 1127',
    thresholds: { railExitMinMps: 45 * FT, marginMinCal: 1.0, landingSpeedMaxMps: 35 * FT },
    citations: {
      railExitMinMps: 'Widely used minimum safe launcher-departure speed of 45 ft/s.',
      marginMinCal: 'At least 1 caliber of static margin.',
      landingSpeedMaxMps: 'Certification flight landing limit, 35 ft/s.',
    },
  },
  'tripoli-l3': {
    id: 'tripoli-l3', label: 'Tripoli Level 3 certification', source: 'Tripoli Rocketry Association Level 3 requirements; NFPA 1127',
    thresholds: { railExitMinMps: 45 * FT, marginMinCal: 1.0, landingSpeedMaxMps: 35 * FT },
    citations: {
      railExitMinMps: 'Widely used minimum safe launcher-departure speed of 45 ft/s.',
      marginMinCal: 'At least 1 caliber of static margin.',
      landingSpeedMaxMps: 'Landing at a speed that does not damage the vehicle; 35 ft/s used as the screen. Confirm with your TAP.',
    },
  },
};

export function rulesetOf(id: RulesetId | undefined, custom?: RulesetThresholds): Ruleset {
  if (id === 'custom') return { id: 'custom', label: 'Custom', source: 'Team-defined requirements', thresholds: custom ?? {}, citations: {} };
  return RULESETS[id ?? 'generic'] ?? RULESETS.generic;
}

/**
 * `caution` is for screens that are not rules: exceeding one is safe to fly but
 * worth a look (an over-stable margin), the same verdict the Verify stability
 * gate gives for the same value.
 */
export type CheckStatus = 'pass' | 'fail' | 'caution' | 'unknown' | 'info';

export interface RuleCheck {
  id: keyof RulesetThresholds | 'apogee';
  label: string;
  value: number | null;
  unit: 'm/s' | 'cal' | 'm' | 's' | 'J';
  threshold: string;
  min?: number;
  max?: number;
  status: CheckStatus;
  citation?: string;
}

export interface RuleInputs {
  railExitMps?: number;
  marginAtRailExitCal?: number;
  driftM?: number;
  descentTimeS?: number;
  /** Vertical descent rate at touchdown; total speed only for runs that never recorded it. */
  landingSpeedMps?: number;
  /** Largest section landing energy, J. */
  maxSectionEnergyJ?: number;
  apogeeM?: number;
}

const finite = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v);

/** Evaluate a ruleset against flight results; thresholds the ruleset does not set are skipped. */
export function evaluateRuleset(rs: Ruleset, x: RuleInputs): RuleCheck[] {
  const t = rs.thresholds;
  const out: RuleCheck[] = [];
  const atLeast = (id: keyof RulesetThresholds, label: string, v: number | undefined, min: number | undefined, unit: RuleCheck['unit']) => {
    if (min === undefined) return;
    out.push({ id, label, value: finite(v) ? v : null, unit, threshold: `≥ ${min.toFixed(unit === 'cal' ? 2 : 1)} ${unit}`, min, status: !finite(v) ? 'unknown' : v >= min ? 'pass' : 'fail', citation: rs.citations[id] });
  };
  const atMost = (id: keyof RulesetThresholds, label: string, v: number | undefined, max: number | undefined, unit: RuleCheck['unit'], over: 'fail' | 'caution' = 'fail') => {
    if (max === undefined) return;
    out.push({ id, label, value: finite(v) ? v : null, unit, threshold: `≤ ${max.toFixed(unit === 'cal' ? 2 : 1)} ${unit}`, max, status: !finite(v) ? 'unknown' : v <= max ? 'pass' : over, citation: rs.citations[id] });
  };
  atLeast('railExitMinMps', 'Rail exit speed', x.railExitMps, t.railExitMinMps, 'm/s');
  const marginMinLabel = RAIL_EXIT_MARGIN_RULESETS.has(rs.id)
    ? 'Static margin (liftoff proxy; rule is rail exit)'
    : 'Static margin (liftoff, motor loaded)';
  atLeast('marginMinCal', marginMinLabel, x.marginAtRailExitCal, t.marginMinCal, 'cal');
  // Over-stable is a screen, not a rule: safe to fly, so caution (as the Verify stability gate says), never fail.
  atMost('marginMaxCal', 'Static margin, over-stable screen (liftoff)', x.marginAtRailExitCal, t.marginMaxCal, 'cal', 'caution');
  atMost('driftMaxM', 'Drift from pad', x.driftM, t.driftMaxM, 'm');
  atMost('descentTimeMaxS', 'Descent time', x.descentTimeS, t.descentTimeMaxS, 's');
  atMost('landingSpeedMaxMps', 'Descent rate at touchdown', x.landingSpeedMps, t.landingSpeedMaxMps, 'm/s');
  atMost('sectionEnergyMaxJ', 'Largest section landing energy', x.maxSectionEnergyJ, t.sectionEnergyMaxJ, 'J');
  if (t.apogeeMinM !== undefined && t.apogeeMaxM !== undefined) {
    const v = x.apogeeM;
    out.push({ id: 'apogee', label: 'Apogee in target band', value: finite(v) ? v : null, unit: 'm', threshold: `${t.apogeeMinM.toFixed(0)}–${t.apogeeMaxM.toFixed(0)} m`, min: t.apogeeMinM, max: t.apogeeMaxM, status: !finite(v) ? 'unknown' : v >= t.apogeeMinM && v <= t.apogeeMaxM ? 'pass' : 'info', citation: rs.citations.apogeeMinM });
  }
  return out;
}

/* ───────────── per-section recovery mass and energy ───────────── */

export interface SectionPart { id: string; name: string; type: string; mass: number }

export interface RecoverySection {
  name: string;
  ids: string[];
  massKg: number;
  energyJ: number | null;
}

/**
 * Split the airframe into recovery sections. A new section starts at the nose
 * cone and at every body tube, unless that tube is listed in `joined` (it is
 * coupled to the section ahead and descends as one piece). Parts inside a tube
 * (fins, chutes, internal structure, mass items) belong to that tube's section.
 * The burned-out motor case mass goes to the section holding the motor mount
 * (the last section when none is flagged).
 */
export function recoverySections(
  parts: readonly SectionPart[],
  joined: ReadonlySet<string>,
  motorDryMassKg: number,
  motorMountId: string | undefined,
  landingSpeedMps: number | undefined,
): RecoverySection[] {
  const sections: RecoverySection[] = [];
  for (const p of parts) {
    const starts = p.type === 'nosecone' || (p.type === 'bodytube' && !joined.has(p.id));
    if (starts || sections.length === 0) sections.push({ name: p.name, ids: [], massKg: 0, energyJ: null });
    const s = sections[sections.length - 1];
    s.ids.push(p.id);
    s.massKg += p.mass;
  }
  if (motorDryMassKg > 0 && sections.length > 0) {
    const holder = sections.find((s) => motorMountId !== undefined && s.ids.includes(motorMountId)) ?? sections[sections.length - 1];
    holder.massKg += motorDryMassKg;
  }
  for (const s of sections) s.energyJ = finite(landingSpeedMps) ? 0.5 * s.massKg * landingSpeedMps * landingSpeedMps : null;
  return sections;
}
