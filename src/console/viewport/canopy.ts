/**
 * The parachute open at a moment of flight playback (P3 polish): after the run's
 * recorded drogue event the drogue's canopy, after its main event the main's.
 *
 * Which chute is the drogue and which the main comes from the same rule the
 * engine flew (`sim/parachuteRoles.ts`), and the open moments come only from
 * the run's own recorded events, so the drawing never shows a canopy the run
 * did not deploy. The drawing is schematic in placement (the canopy sits above
 * the rocket on a riser and shroud lines); only the diameter is to scale.
 */
import type { RocketComponent } from '../../core/types';
import { resolveRecoveryChutes } from '../../sim/parachuteRoles';
import type { Vector } from './framing';

export interface OpenCanopy {
  role: 'drogue' | 'main';
  /** Canopy diameter, metres (to scale in the drawing). */
  diameterM: number;
  name: string;
}

export type CanopyDeployPhase = 'ejection' | 'line-stretch' | 'inflating' | 'open';

export interface CanopyAnimationProfile {
  phase: CanopyDeployPhase;
  /** 0..1: riser & shroud-line extraction from rocket to deployed height. */
  lineExtension: number;
  /** ~0.12..1.06 → 1.00: radial inflation with realistic opening overshoot. */
  inflation: number;
  /** ~1.45 → 1.00: elongated reefed sleeve compressing into hemispherical dome. */
  verticalStretch: number;
  /** ~0.68..1.03 → 1.00: lower skirt flaring ahead of crown during blossom. */
  skirtFlare: number;
  /** 0..1 while the brief ejection-charge ring expands & dissipates, else null. */
  puffProgress: number | null;
  /** Gentle deterministic canopy breathing multiplier once open (~0.985..1.015). */
  breathe: number;
  /** Deterministic damped pendulum sway angles (radians) around X and Z. */
  swayX: number;
  swayZ: number;
}

export interface CanopyAnimationState extends OpenCanopy, CanopyAnimationProfile {
  /** Timestamp of the recorded deployment event (seconds). */
  deployedAtS: number;
  /** Elapsed time since the recorded deployment event (seconds, >= 0). */
  elapsedS: number;
  /** When main deploys after drogue, the outgoing drogue trails & fades smoothly. */
  previousDrogue: {
    diameterM: number;
    name: string;
    /** 1 at main deploy, fading cleanly to 0 over DROGUE_HANDOFF_S. */
    fade: number;
    elapsedS: number;
  } | null;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/** Duration (s) over which the outgoing drogue trails aside & fades during main deployment. */
export const DROGUE_HANDOFF_S = 0.9;

/**
 * Deterministic multi-stage parachute opening curve from elapsed seconds after
 * the recorded deployment event. Pure function of `elapsedS` and `role`, so
 * scrubbing forward or backward is smooth and exact at any timestamp.
 *
 * Timeline (scaled slightly faster for smaller drogues, slightly more stately for mains):
 * - 0.00–0.12 s: ejection charge puff + packed sleeve leaves recovery bay
 * - 0.12–0.34 s: line stretch (riser & shrouds pull taut while canopy stays reefed)
 * - 0.30–1.10 s: canopy blossom (skirt flares first, elastic overshoot ~1.06×, settles to 1.00×)
 * - > 1.10 s:    steady descent (subtle aerodynamic breathing + gentle damped pendulum sway)
 */
export function canopyAnimationProfile(elapsedS: number, role: 'drogue' | 'main'): CanopyAnimationProfile {
  const e = Math.max(0, Number.isFinite(elapsedS) ? elapsedS : 0);
  // Larger main canopies take slightly longer to extract and blossom than compact drogues.
  const scale = role === 'main' ? 1.15 : 0.85;
  const u = e / scale;

  // 1. Ejection & line stretch (0 → 0.36 normalized seconds)
  const rawExt = clamp01(u / 0.36);
  // Cubic ease-out with slight snap as lines come taut.
  const lineExtension = 1 - Math.pow(1 - rawExt, 3);

  // 2. Radial inflation: tightly reefed (~0.13) during extraction, rapid blossom 0.24..0.88,
  //    brief aerodynamic overshoot (~1.06) settling cleanly to 1.00 by ~1.35.
  const reefed = 0.13;
  const bloom = smoothstep(0.22, 0.84, u);
  const overshoot = u > 0.45
    ? 0.075 * Math.sin(Math.min(1, (u - 0.45) / 0.55) * Math.PI) * Math.exp(-Math.max(0, u - 0.78) * 3.8)
    : 0;
  const inflation = reefed + (1 - reefed) * bloom + overshoot;

  // 3. Reefed sleeve starts tall & narrow, compresses to hemisphere as air fills it.
  const verticalStretch = 1.48 - 0.48 * smoothstep(0.24, 0.92, u);

  // 4. Lower skirt flares outward slightly ahead of the crown during inflation.
  const skirtLead = smoothstep(0.18, 0.68, u);
  const skirtFlare = 0.68 + 0.32 * skirtLead + 0.04 * Math.sin(clamp01((u - 0.25) / 0.6) * Math.PI) * (1 - smoothstep(0.85, 1.25, u));

  // 5. Ejection-charge puff ring expands and fades cleanly over the first 0.50 s.
  const puffProgress = u < 0.5 ? clamp01(u / 0.5) : null;

  // 6. Gentle steady-state aerodynamic canopy breathing once inflated.
  const openBlend = smoothstep(0.85, 1.35, u);
  const breathe = 1 + openBlend * 0.016 * Math.sin(e * 2.4);

  // 7. Damped pendulum sway: brief opening snatch oscillation damping to calm ~2.6° descent sway.
  const snatch = Math.exp(-u * 1.4) * smoothstep(0.22, 0.45, u);
  const steadyAmp = 0.045 * openBlend; // ~2.6 deg
  const swayX = (snatch * 0.11 + steadyAmp) * Math.sin(e * 1.35 + (role === 'main' ? 0.4 : 0));
  const swayZ = (snatch * 0.07 + steadyAmp * 0.72) * Math.cos(e * 1.05 + (role === 'main' ? 1.1 : 0.3));

  const phase: CanopyDeployPhase =
    u < 0.14 ? 'ejection'
      : u < 0.34 ? 'line-stretch'
        : u < 1.05 ? 'inflating'
          : 'open';

  return {
    phase,
    lineExtension,
    inflation,
    verticalStretch,
    skirtFlare,
    puffProgress,
    breathe,
    swayX,
    swayZ,
  };
}

/** The canopy open at playback time `t`, or null before the first deployment or with no chute. */
export function canopyAt(
  events: readonly { kind: string; t: number }[],
  t: number | null | undefined,
  components: readonly RocketComponent[],
): OpenCanopy | null {
  if (t === null || t === undefined || !Number.isFinite(t)) return null;
  const chutes = resolveRecoveryChutes(components);
  if (!chutes.ok) return null;
  const main = events.find((e) => e.kind === 'main');
  if (main !== undefined && t >= main.t && chutes.main !== null) {
    return { role: 'main', diameterM: chutes.main.diameter, name: chutes.main.name };
  }
  const drogue = events.find((e) => e.kind === 'apogee_drogue');
  if (drogue !== undefined && t >= drogue.t && chutes.drogue !== null) {
    return { role: 'drogue', diameterM: chutes.drogue.diameter, name: chutes.drogue.name };
  }
  return null;
}

/**
 * Full animated canopy state at playback time `t`, driven strictly by the run's
 * recorded deployment timestamps and the same drogue/main role resolution as `canopyAt`.
 */
export function canopyStateAt(
  events: readonly { kind: string; t: number }[],
  t: number | null | undefined,
  components: readonly RocketComponent[],
): CanopyAnimationState | null {
  if (t === null || t === undefined || !Number.isFinite(t)) return null;
  const chutes = resolveRecoveryChutes(components);
  if (!chutes.ok) return null;

  const main = events.find((e) => e.kind === 'main');
  const drogue = events.find((e) => e.kind === 'apogee_drogue');

  if (main !== undefined && t >= main.t && chutes.main !== null) {
    const elapsedS = Math.max(0, t - main.t);
    const profile = canopyAnimationProfile(elapsedS, 'main');
    const hadDrogue = drogue !== undefined && drogue.t <= main.t && chutes.drogue !== null && chutes.drogue.id !== chutes.main.id;
    const previousDrogue = hadDrogue && elapsedS < DROGUE_HANDOFF_S
      ? {
          diameterM: chutes.drogue!.diameter,
          name: chutes.drogue!.name,
          fade: 1 - smoothstep(0.15, DROGUE_HANDOFF_S, elapsedS),
          elapsedS: Math.max(0, t - drogue!.t),
        }
      : null;
    return {
      role: 'main',
      diameterM: chutes.main.diameter,
      name: chutes.main.name,
      deployedAtS: main.t,
      elapsedS,
      ...profile,
      previousDrogue,
    };
  }

  if (drogue !== undefined && t >= drogue.t && chutes.drogue !== null) {
    const elapsedS = Math.max(0, t - drogue.t);
    const profile = canopyAnimationProfile(elapsedS, 'drogue');
    return {
      role: 'drogue',
      diameterM: chutes.drogue.diameter,
      name: chutes.drogue.name,
      deployedAtS: drogue.t,
      elapsedS,
      ...profile,
      previousDrogue: null,
    };
  }

  return null;
}

/** Shroud lines drawn from the riser confluence to the scalloped canopy rim. */
export const CANOPY_LINES = 12;

export interface CanopyGeometry {
  /** Canopy radius, metres. */
  radius: number;
  /** Height of the canopy rim above the rocket's middle, metres. */
  rimY: number;
}

/**
 * Where the canopy is drawn, relative to the rocket's middle (the pose pivot),
 * in world axes (up = +Y). The rim sits one canopy radius above the sphere that
 * contains the rocket in every attitude, so no pose can poke through it.
 */
export function canopyGeometry(diameterM: number, envelopeRadiusM: number): CanopyGeometry {
  const radius = Math.max(diameterM, 1e-3) / 2;
  return { radius, rimY: envelopeRadiusM + radius };
}

/** Points on the drawn canopy (rim ring and dome top), relative to the rocket's middle, for framing. */
export function canopyPoints(geometry: CanopyGeometry, samples = 16): Vector[] {
  const points: Vector[] = [{ x: 0, y: geometry.rimY + geometry.radius, z: 0 }];
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    points.push({ x: Math.cos(a) * geometry.radius, y: geometry.rimY, z: Math.sin(a) * geometry.radius });
  }
  return points;
}
