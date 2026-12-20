/**
 * Canopy Drag Presets, Diameter-Basis Transparency, Knacke Opening Shock &
 * Per-Section Competition Landing Safety Checks (Astraea 2.2 Wave 1).
 *
 * Open-literature sources:
 * - T. W. Knacke, "Parachute Recovery Systems Design Manual", NWC TP 6575 (1992),
 *   Table 5-2 (drag coefficients, projected-to-nominal diameter ratios, opening-force
 *   factor C_x, and filling-time factor n_f).
 * - NASA University Student Launch Initiative (USLI) Handbook (§2.14 / §3):
 *   75 ft·lbf (101.686 J) maximum kinetic energy per independently tethered
 *   recovery section at landing; >= 52 ft/s (15.85 m/s) effective rail exit speed.
 * - IREC Design, Test, and Evaluation Guide (DTEG REV P1 §5.3, §6.3–6.4):
 *   drogue descent 20–40 m/s, main deploy <= 457 m AGL (1500 ft), landing speed
 *   < 11 m/s, effective rail exit speed >= 25 m/s.
 *   (Verify current competition revision before flight.)
 *
 * Scientific honesty rule (AUDIT-B1-descent-rate.md):
 * Raw `.ork` parachute entries are NEVER silently rescaled in the flight solver.
 * Instead, users choose an explicit diameter basis (`nominal-flat` vs `projected-inflated`)
 * and preset here, with the equivalent Cd·A calculation fully transparent.
 */

export type CanopyPresetId =
  | 'flat-circular'
  | 'elliptical'
  | 'toroidal-iris'
  | 'cruciform'
  | 'streamer';

/**
 * Diameter basis convention used to report a parachute's `diameter` and `cd`:
 * - `nominal-flat`: laid-flat canopy diameter D_0 (OpenRocket & Knacke default;
 *   Cd_0 is referenced to S_0 = pi * D_0^2 / 4).
 * - `projected-inflated`: inflated mouth/projected diameter D_p (used by several
 *   commercial HPR toroidal/elliptical vendors quoting Cd_p ~ 1.5–2.2 on S_p = pi * D_p^2 / 4).
 */
export type CanopyDiameterBasis = 'nominal-flat' | 'projected-inflated';

export interface CanopyPreset {
  id: CanopyPresetId;
  label: string;
  /** Recommended Cd referenced to laid-flat nominal area S_0 = pi * D_0^2 / 4. */
  nominalCd: number;
  /** Recommended Cd referenced to inflated projected area S_p = pi * D_p^2 / 4. */
  projectedCd: number;
  /** Typical inflated projected-to-nominal diameter ratio D_p / D_0 (Knacke Table 5-2). */
  projectedDiameterRatio: number;
  /** Screening Knacke opening-force factor C_x (dimensionless). */
  openingShockCx: number;
  /** Screening Knacke filling-distance factor n_f = V * t_f / D_0. */
  fillingFactorNf: number;
  /** Brief provenance / applicability note. */
  note: string;
}

export const CANOPY_PRESETS: Record<CanopyPresetId, CanopyPreset> = {
  'flat-circular': {
    id: 'flat-circular',
    label: 'Flat Circular (Standard)',
    nominalCd: 0.75,
    projectedCd: 1.67,
    projectedDiameterRatio: 0.67,
    openingShockCx: 1.2,
    fillingFactorNf: 4.0,
    note: 'Knacke Table 5-2 flat circular canopy (D_p/D_0 ≈ 0.67, Cd_0 ≈ 0.75). OpenRocket default convention.',
  },
  elliptical: {
    id: 'elliptical',
    label: 'Elliptical / Hemispherical',
    nominalCd: 0.85,
    projectedCd: 1.4,
    projectedDiameterRatio: 0.78,
    openingShockCx: 1.25,
    fillingFactorNf: 4.0,
    note: 'Typical HPR hemispherical/elliptical chute (Cd_0 ≈ 0.85 on laid-flat area; Cd_p ≈ 1.4 on projected mouth).',
  },
  'toroidal-iris': {
    id: 'toroidal-iris',
    label: 'Toroidal / Annular (Iris)',
    nominalCd: 0.97,
    projectedCd: 2.2,
    projectedDiameterRatio: 0.66,
    openingShockCx: 1.35,
    fillingFactorNf: 3.5,
    note: 'High-drag annular/toroidal canopy (e.g., Fruity Chutes Iris Ultra: published size is projected/inflated diameter D_p paired with projected Cd_p ≈ 2.2 on S_p, invariant with laid-flat Cd_0 ≈ 0.97 on D_0 ≈ D_p / 0.66).',
  },
  cruciform: {
    id: 'cruciform',
    label: 'Cruciform (Cross / X-Form)',
    nominalCd: 0.72,
    projectedCd: 1.28,
    projectedDiameterRatio: 0.75,
    openingShockCx: 1.15,
    fillingFactorNf: 4.5,
    note: 'Low-oscillation cruciform canopy (Knacke Table 5-2: Cd_0 ≈ 0.60–0.85, low opening shock).',
  },
  streamer: {
    id: 'streamer',
    label: 'Streamer (10:1 Strip)',
    nominalCd: 0.6,
    projectedCd: 0.6,
    projectedDiameterRatio: 1.0,
    openingShockCx: 1.0,
    fillingFactorNf: 1.0,
    note: 'Equivalent circular-area representation of a 10:1 fluttering streamer (Cd ≈ 0.55–0.65).',
  },
};

export const CANOPY_PRESET_LIST: readonly CanopyPreset[] = Object.values(CANOPY_PRESETS);

/**
 * Convert a user-entered canopy diameter and Cd under an explicit diameter basis
 * into the equivalent laid-flat OpenRocket/Astraea `(diameterM, cd)` pair and
 * drag area `Cd·A` (m²).
 *
 * Notice that `Cd·A = Cd_0 * S_0 = Cd_p * S_p` is invariant when the diameter and
 * Cd share the SAME basis. A classic HPR error is pairing a laid-flat nominal
 * diameter `D_0` with a vendor projected `Cd_p = 2.2` (which overstates `Cd·A`
 * by `(D_0 / D_p)^2 ≈ 2.25×` and under-predicts descent speed by ~33%).
 */
export function resolveCanopyDragArea(
  diameterM: number,
  cd: number,
  basis: CanopyDiameterBasis,
  presetId: CanopyPresetId = 'flat-circular',
): {
  dragAreaM2: number;
  equivalentNominalDiameterM: number;
  equivalentNominalCd: number;
  projectedDiameterM: number;
} {
  if (!(diameterM > 0) || !Number.isFinite(diameterM)) {
    throw new Error('resolveCanopyDragArea: diameterM must be positive finite');
  }
  if (!(cd > 0) || !Number.isFinite(cd)) {
    throw new Error('resolveCanopyDragArea: cd must be positive finite');
  }
  const ratio = CANOPY_PRESETS[presetId].projectedDiameterRatio;
  if (basis === 'nominal-flat') {
    const area0 = Math.PI * 0.25 * diameterM * diameterM;
    return {
      dragAreaM2: cd * area0,
      equivalentNominalDiameterM: diameterM,
      equivalentNominalCd: cd,
      projectedDiameterM: diameterM * ratio,
    };
  }
  // Input diameter is projected mouth diameter D_p and cd is Cd_p referenced to S_p:
  const areaP = Math.PI * 0.25 * diameterM * diameterM;
  const dragAreaM2 = cd * areaP;
  const nominalDiameterM = diameterM / ratio;
  const nominalArea = Math.PI * 0.25 * nominalDiameterM * nominalDiameterM;
  return {
    dragAreaM2,
    equivalentNominalDiameterM: nominalDiameterM,
    equivalentNominalCd: dragAreaM2 / nominalArea,
    projectedDiameterM: diameterM,
  };
}

/**
 * Screening Knacke canopy filling time t_f = clamp(n_f * D_0 / max(|V_rel|, 5), 0.4, 3.5) s.
 * Matches `crates/astraea-core/src/six_dof.rs::knacke_filling_time_s` for n_f = 4.0.
 */
export function estimateKnackeFillingTimeS(
  nominalDiameterM: number,
  deploymentSpeedMps: number,
  fillingFactorNf = 4.0,
): number {
  const v = Math.max(Math.abs(deploymentSpeedMps), 5.0);
  const raw = (fillingFactorNf * Math.max(nominalDiameterM, 0)) / v;
  return Math.max(0.4, Math.min(3.5, raw));
}

/**
 * Screening Knacke peak opening shock force F_x = 0.5 * rho * V^2 * (Cd*A) * C_x (N).
 * Engineering model estimate only — does not replace shock-cord tensile testing.
 */
export function estimateKnackeOpeningShockN(
  airDensityKgM3: number,
  deploymentSpeedMps: number,
  dragAreaM2: number,
  openingShockCx = 1.2,
): number {
  if (!(airDensityKgM3 > 0) || !(dragAreaM2 >= 0) || !(openingShockCx > 0)) return 0;
  return 0.5 * airDensityKgM3 * deploymentSpeedMps * deploymentSpeedMps * dragAreaM2 * openingShockCx;
}

export interface RecoverySectionInput {
  id: string;
  name: string;
  /** Dry retained mass of this independently tethered section at touchdown (kg). */
  massKg: number;
}

export interface SectionLandingCheck {
  id: string;
  name: string;
  massKg: number;
  landingVelocityMps: number;
  kineticEnergyJ: number;
  kineticEnergyFtLbf: number;
  /** 2027 NASA USLI requirement: <= 75 ft·lbf (101.686 J) per independent tethered section. */
  passesUsli75FtLbf: boolean;
  /** Astraea default LPR/MPR gate: <= 20 J. */
  passesDefault20J: boolean;
}

export interface CompetitionRecoveryAudit {
  landingVelocityMps: number;
  landingVelocityFps: number;
  drogueVelocityMps: number | null;
  drogueVelocityFps: number | null;
  /** 2027 IREC DTEG REV P1 §6.4 landing speed gate: < 11 m/s. */
  passesIrecMainSpeed: boolean;
  /** 2027 IREC DTEG REV P1 §6.3 drogue descent window: 20–40 m/s, null if single-deploy. */
  passesIrecDrogueWindow: boolean | null;
  /** 2027 IREC DTEG REV P1 §6.4 main deploy altitude gate: <= 457 m AGL (null if omitted). */
  passesIrecMainDeployAlt: boolean | null;
  /** True only if EVERY independently tethered section is <= 75 ft·lbf (101.686 J). */
  passesUsliAllSections: boolean;
  maxSectionKineticEnergyJ: number;
  maxSectionKineticEnergyFtLbf: number;
  sections: SectionLandingCheck[];
}

export const JOULES_PER_FT_LBF = 1.3558179483314004;
export const USLI_MAX_SECTION_KE_FT_LBF = 75.0;
export const USLI_MAX_SECTION_KE_J = USLI_MAX_SECTION_KE_FT_LBF * JOULES_PER_FT_LBF;
export const USLI_MIN_RAIL_EXIT_MPS = 52.0 * 0.3048; // 15.8496 m/s (52 ft/s)
export const IREC_MIN_RAIL_EXIT_MPS = 25.0;
export const MPS_PER_FPS = 0.3048;
export const IREC_MAX_LANDING_SPEED_MPS = 11.0;
export const IREC_DROGUE_MIN_MPS = 20.0;
export const IREC_DROGUE_MAX_MPS = 40.0;
export const IREC_MAX_MAIN_DEPLOY_AGL_M = 457.0;

/**
 * Evaluate per-section landing kinetic energy (2027 NASA USLI 75 ft·lbf/section)
 * and 2027 IREC DTEG REV P1 (§6.3–6.4) drogue/main/landing envelopes.
 *
 * Fail-closed: throws RangeError on empty `sections`, negative/non-finite masses,
 * non-finite velocities, or negative/non-finite deployment altitude.
 */
export function evaluateSectionLandingSafety(
  sections: readonly RecoverySectionInput[],
  landingVelocityMps: number,
  drogueVelocityMps: number | null = null,
  mainDeployAltitudeAglM: number | null = null,
): CompetitionRecoveryAudit {
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new RangeError('evaluateSectionLandingSafety: at least one recovery section is required');
  }
  if (!Number.isFinite(landingVelocityMps)) {
    throw new RangeError(`evaluateSectionLandingSafety: landingVelocityMps must be finite (got ${landingVelocityMps})`);
  }
  if (drogueVelocityMps !== null && !Number.isFinite(drogueVelocityMps)) {
    throw new RangeError(`evaluateSectionLandingSafety: drogueVelocityMps must be finite when present (got ${drogueVelocityMps})`);
  }
  if (mainDeployAltitudeAglM !== null && (!Number.isFinite(mainDeployAltitudeAglM) || mainDeployAltitudeAglM < 0)) {
    throw new RangeError(
      `evaluateSectionLandingSafety: mainDeployAltitudeAglM must be finite and nonnegative (got ${mainDeployAltitudeAglM})`,
    );
  }
  const vMain = Math.abs(landingVelocityMps);
  const vMainFps = vMain / MPS_PER_FPS;
  const vDrogue = drogueVelocityMps === null ? null : Math.abs(drogueVelocityMps);
  const vDrogueFps = vDrogue === null ? null : vDrogue / MPS_PER_FPS;

  const evaluated: SectionLandingCheck[] = sections.map((sec) => {
    if (!Number.isFinite(sec.massKg) || sec.massKg < 0) {
      throw new RangeError(
        `evaluateSectionLandingSafety: section '${sec.id}' massKg must be finite and nonnegative (got ${sec.massKg})`,
      );
    }
    const m = sec.massKg;
    const keJ = 0.5 * m * vMain * vMain;
    const keFtLbf = keJ / JOULES_PER_FT_LBF;
    return {
      id: sec.id,
      name: sec.name,
      massKg: m,
      landingVelocityMps: vMain,
      kineticEnergyJ: keJ,
      kineticEnergyFtLbf: keFtLbf,
      passesUsli75FtLbf: keFtLbf <= USLI_MAX_SECTION_KE_FT_LBF,
      passesDefault20J: keJ <= 20.0,
    };
  });

  const maxSectionKineticEnergyJ = evaluated.reduce((mx, s) => Math.max(mx, s.kineticEnergyJ), 0);
  const maxSectionKineticEnergyFtLbf = maxSectionKineticEnergyJ / JOULES_PER_FT_LBF;

  return {
    landingVelocityMps: vMain,
    landingVelocityFps: vMainFps,
    drogueVelocityMps: vDrogue,
    drogueVelocityFps: vDrogueFps,
    passesIrecMainSpeed: vMain < IREC_MAX_LANDING_SPEED_MPS,
    passesIrecDrogueWindow:
      vDrogue === null
        ? null
        : vDrogue >= IREC_DROGUE_MIN_MPS && vDrogue <= IREC_DROGUE_MAX_MPS,
    passesIrecMainDeployAlt:
      mainDeployAltitudeAglM === null ? null : mainDeployAltitudeAglM <= IREC_MAX_MAIN_DEPLOY_AGL_M,
    passesUsliAllSections: evaluated.every((s) => s.passesUsli75FtLbf),
    maxSectionKineticEnergyJ,
    maxSectionKineticEnergyFtLbf,
    sections: evaluated,
  };
}
