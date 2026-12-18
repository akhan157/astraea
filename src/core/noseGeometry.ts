/**
 * Shared analytical & numerical geometry for extended nosecone profiles:
 * - LV-Haack (Haack series with C = 1/3)
 * - Power Law (r(x) = R * (x/L)^n, n in [0, 1], default 0.5)
 * - Secant Ogive (circular arc through (0, 0) and (L, R) of radius
 *   rho = k * rho_tan, k >= 1.0, default 1.5; k = 1 equals tangent ogive
 *   and k -> infinity approaches conical).
 *
 * Mirrors `crates/astraea-core/src/nose_geometry.rs` verbatim so mass
 * properties, Barrowman CP, 3D viewport meshes, STEP export, and aerodynamic
 * profile radii coincide.
 */

import type { NoseconeShape } from './types';

export const DEFAULT_POWER_LAW_EXPONENT = 0.5;
export const DEFAULT_OGIVE_RADIUS_RATIO = 1.5;

/** Positive half of 16-point Gauss-Legendre quadrature nodes and weights on [-1, 1]. */
const GL16_HALF: ReadonlyArray<readonly [number, number]> = [
  [0.09501250983763744, 0.1894506104550685],
  [0.28160355077925891, 0.18260341504492359],
  [0.45801677765722739, 0.16915651939500254],
  [0.61787624440264375, 0.14959598881657673],
  [0.75540440835500303, 0.12462897125553387],
  [0.86563120238783174, 0.09515851168249278],
  [0.94457502307323258, 0.06225352393864789],
  [0.98940093499164993, 0.027152459411754095],
];

export function resolvePowerLawExponent(raw: number | undefined): number {
  const n = raw ?? DEFAULT_POWER_LAW_EXPONENT;
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new Error(`vehicle geometry: power-law shapeParameter must be finite in [0, 1] (got ${n})`);
  }
  return n;
}

export function resolveOgiveRadiusRatio(raw: number | undefined): number {
  const k = raw ?? DEFAULT_OGIVE_RADIUS_RATIO;
  if (!Number.isFinite(k) || k < 1) {
    throw new Error(`vehicle geometry: secant ogive ogiveRadiusRatio must be finite and >= 1.0 (got ${k})`);
  }
  return k;
}

export function lvHaackRadius(baseRadius: number, u: number): number {
  const t = Math.min(1, Math.max(0, u));
  const theta = Math.acos(Math.min(1, Math.max(-1, 1 - 2 * t)));
  const sinTh = Math.sin(theta);
  const val = Math.max(0, theta - Math.sin(2 * theta) / 2 + (1 / 3) * sinTh * sinTh * sinTh);
  return (baseRadius / Math.sqrt(Math.PI)) * Math.sqrt(val);
}

export function lvHaackVolumeAndCgFrac(): { volFrac: number; cgFrac: number } {
  return { volFrac: 9 / 16, cgFrac: 2 / 3 };
}

export function lvHaackCpFrac(): number {
  return 7 / 16;
}

export function powerLawRadius(baseRadius: number, n: number, u: number): number {
  const t = Math.min(1, Math.max(0, u));
  const exp = Math.min(1, Math.max(0, n));
  if (exp === 0) return t === 0 ? 0 : baseRadius;
  return baseRadius * Math.pow(t, exp);
}

export function powerLawVolumeAndCgFrac(n: number): { volFrac: number; cgFrac: number } {
  const exp = Math.min(1, Math.max(0, n));
  return {
    volFrac: 1 / (2 * exp + 1),
    cgFrac: (2 * exp + 1) / (2 * exp + 2),
  };
}

export function powerLawCpFrac(n: number): number {
  const exp = Math.min(1, Math.max(0, n));
  return (2 * exp) / (2 * exp + 1);
}

/** Monotonic curvature-ratio blend weight w(k) = 1 - 1/k in [0, 1). */
export function secantOgiveBlendWeight(k: number): number {
  if (!Number.isFinite(k)) return 1;
  return 1 - 1 / Math.max(1, k);
}

/** Threshold above which secant ogive evaluates the exact conical limit directly (prevents rho^2 overflow). */
export const SECANT_OGIVE_CONE_LIMIT_K = 1e6;

function secantOgiveCircle(
  length: number,
  baseRadius: number,
  k: number,
): { rho: number; xC: number; yNeg: number } {
  const l = length;
  const r = baseRadius;
  const kEff = Math.max(1, k, r / l);
  const chord = Math.hypot(l, r);
  const rhoTan = (0.5 * chord) * (chord / r);
  const rho = kEff * rhoTan;
  const q = (0.5 * chord) / rho;
  const h = rho * Math.sqrt(Math.max(0, 1 - q * q));
  const xC = 0.5 * l + h * (r / chord);
  const yNeg = Math.max(0, h * (l / chord) - 0.5 * r);
  return { rho, xC, yNeg };
}

/**
 * Exact rationalized secant ogive profile radius r(x) for x in [0, L].
 * Uses the exact conical limit for k >= SECANT_OGIVE_CONE_LIMIT_K and
 * overflow-free Math.hypot below it, satisfying r(0) = 0, r(L) = R,
 * tangent ogive at k = 1, and exact cone as k -> infinity.
 */
export function secantOgiveRadius(
  length: number,
  baseRadius: number,
  k: number,
  x: number,
): number {
  if (!(length > 0) || !(baseRadius > 0)) return 0;
  const xc = Math.min(length, Math.max(0, x));
  if (xc === 0) return 0;
  if (xc === length) return baseRadius;
  if (!Number.isFinite(k) || k >= SECANT_OGIVE_CONE_LIMIT_K) {
    return baseRadius * (xc / length);
  }
  const { xC, yNeg } = secantOgiveCircle(length, baseRadius, k);
  const num = xc * (2 * xC - xc);
  const rad = Math.hypot(yNeg, Math.sqrt(Math.max(0, num)));
  const denom = rad + yNeg;
  if (denom > 0) {
    return Math.min(baseRadius, Math.max(0, num / denom));
  }
  return baseRadius * (xc / length);
}

export interface SecantOgiveProperties {
  volume: number;
  solidCg: number;
  solidCgFrac: number;
  wettedArea: number;
  planformArea: number;
  planformCentroid: number;
  cpFraction: number;
}

/** 16-point Gauss-Legendre volume, CG, wetted area, planform, and Barrowman CP fraction. */
export function secantOgiveProperties(
  length: number,
  baseRadius: number,
  k: number,
): SecantOgiveProperties {
  const l = length;
  const rBase = baseRadius;
  if (!(l > 0) || !(rBase > 0)) {
    return {
      volume: 0,
      solidCg: 0.5 * Math.max(0, l),
      solidCgFrac: 0.5,
      wettedArea: 0,
      planformArea: 0,
      planformCentroid: 0.5 * Math.max(0, l),
      cpFraction: 0.5,
    };
  }
  if (!Number.isFinite(k) || k >= SECANT_OGIVE_CONE_LIMIT_K) {
    return {
      volume: (Math.PI / 3) * rBase * rBase * l,
      solidCg: 0.75 * l,
      solidCgFrac: 0.75,
      wettedArea: Math.PI * rBase * Math.hypot(l, rBase),
      planformArea: rBase * l,
      planformCentroid: (2 / 3) * l,
      cpFraction: 2 / 3,
    };
  }
  const { rho, xC, yNeg } = secantOgiveCircle(l, rBase, k);

  let intR = 0;
  let intXR = 0;
  let intR2 = 0;
  let intXR2 = 0;
  let intWetted = 0;

  const halfL = 0.5 * l;
  for (const [node, weight] of GL16_HALF) {
    const w = halfL * weight;
    for (const sign of [-1, 1]) {
      const x = halfL * (1 + sign * node);
      const num = x * (2 * xC - x);
      const rad = Math.hypot(yNeg, Math.sqrt(Math.max(0, num)));
      const denom = rad + yNeg;
      const r = denom > 0 ? Math.min(rBase, Math.max(0, num / denom)) : rBase * (x / l);
      const dsDx = rad > 0 ? rho / rad : 1;

      const r2 = r * r;
      intR += w * r;
      intXR += w * x * r;
      intR2 += w * r2;
      intXR2 += w * x * r2;
      intWetted += w * r * dsDx;
    }
  }

  const volume = Math.PI * intR2;
  const solidCg = intR2 > 0 ? intXR2 / intR2 : 0.5 * l;
  const wettedArea = 2 * Math.PI * intWetted;
  const planformArea = 2 * intR;
  const planformCentroid = intR > 0 ? intXR / intR : 0.5 * l;
  const cylVol = Math.PI * rBase * rBase * l;
  const cpFraction = cylVol > 0 ? 1 - volume / cylVol : 0.5;

  return {
    volume,
    solidCg,
    solidCgFrac: l > 0 ? solidCg / l : 0.5,
    wettedArea,
    planformArea,
    planformCentroid,
    cpFraction,
  };
}

/** Unified nosecone profile radius r(x) for all eight supported profiles. */
export function evaluateNoseconeRadius(
  shape: NoseconeShape,
  length: number,
  baseRadius: number,
  x: number,
  opts?: { shapeParameter?: number; ogiveRadiusRatio?: number },
): number {
  const xc = Math.min(length, Math.max(0, x));
  const t = length > 0 ? xc / length : 0;
  switch (shape) {
    case 'conical':
      return baseRadius * t;
    case 'ogive': {
      if (!(length > 0) || !(baseRadius > 0)) return 0;
      if (xc <= 0 && length >= baseRadius) return 0;
      if (xc >= length) return baseRadius;
      const rho = (baseRadius * baseRadius + length * length) / (2 * baseRadius);
      const b = rho - baseRadius;
      if (b >= 0) {
        if (!Number.isFinite(rho)) return baseRadius * t;
        const dx = length - xc;
        const rad = Math.sqrt(Math.max(0, rho * rho - dx * dx));
        const denom = rad + b;
        // Rationalized form avoids catastrophic cancellation near x = 0 where
        // sqrt(rho^2 - L^2) - (rho - R) can underflow to -1e-16 in IEEE-754.
        return denom > 0 ? Math.min(baseRadius, (xc * (2 * length - xc)) / denom) : 0;
      }
      // Blunt ogive (L < R): preserve the continuous non-zero tip limit R - L^2/R
      // matching crates/astraea-core/src/aero.rs.
      const dx = length - xc;
      const rad = Math.sqrt(Math.max(0, rho * rho - dx * dx));
      return Math.min(baseRadius, Math.max(0, rad - b));
    }
    case 'parabolic':
      return baseRadius * (2 * t - t * t);
    case 'vonkarman': {
      const theta = Math.acos(Math.max(-1, Math.min(1, 1 - 2 * t)));
      const val = Math.max(0, theta - Math.sin(2 * theta) / 2);
      return (baseRadius / Math.sqrt(Math.PI)) * Math.sqrt(val);
    }
    case 'elliptical': {
      const invT = 1 - t;
      return baseRadius * Math.sqrt(Math.max(0, 1 - invT * invT));
    }
    case 'lvhaack':
      return lvHaackRadius(baseRadius, t);
    case 'powerlaw':
      return powerLawRadius(baseRadius, opts?.shapeParameter ?? DEFAULT_POWER_LAW_EXPONENT, t);
    case 'secantogive':
      return secantOgiveRadius(
        length,
        baseRadius,
        opts?.ogiveRadiusRatio ?? DEFAULT_OGIVE_RADIUS_RATIO,
        xc,
      );
    default:
      throw new RangeError(`unknown nosecone shape '${String(shape)}'`);
  }
}
