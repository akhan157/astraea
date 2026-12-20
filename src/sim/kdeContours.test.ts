import { describe, expect, it } from 'vitest';
import {
  clopperPearsonCI,
  computeKdeContours,
  computeVarianceAttribution,
  evaluateConditionalPolygonContainment,
  isPointInKdeContour,
  polygonAreaM2,
} from './kdeContours';
import type { LandingPoint } from './monteCarlo';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng: () => number): number {
  const u1 = 1 - rng();
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

describe('Wave 2 2D KDE iso-probability contours, Clopper-Pearson CI & variance attribution', () => {
  it('produces monotonic 50/85/90/99% closed contours tighter than circular R90 on elongated shear clouds', () => {
    const rng = mulberry32(42);
    const pts: LandingPoint[] = [];
    // Elongated downwind ellipse (sigma_x = 400 m downwind, sigma_y = 60 m crosswind)
    for (let i = 0; i < 400; i++) {
      pts.push({
        x: 600 + 400 * gaussian(rng),
        y: -100 + 60 * gaussian(rng),
      });
    }
    const kde = computeKdeContours(pts, { gridResolution: 64, wideningScale: 1.0 });
    expect(kde.levels.map((l) => l.levelPct)).toEqual([50, 85, 90, 99]);

    // Areas must be strictly increasing with probability mass
    for (let i = 1; i < kde.levels.length; i++) {
      expect(kde.levels[i].areaM2).toBeGreaterThan(kde.levels[i - 1].areaM2);
      expect(kde.levels[i].polygons.length).toBeGreaterThanOrEqual(1);
    }

    // Center mean must lie inside every contour level
    for (const lv of kde.levels) {
      expect(isPointInKdeContour(kde.mahalanobis.mean, lv)).toBe(true);
    }

    // Elongated cloud: 90% KDE area must be dramatically smaller than circular pi * R90^2!
    const lv90 = kde.levels.find((l) => l.levelPct === 90)!;
    expect(lv90.areaM2).toBeLessThan(0.5 * kde.mahalanobis.circularR90AreaM2);
    expect(lv90.empiricalSampleCapture).toBeGreaterThan(0.82);
  });

  it('preserves sample variance without Scott-rule area bloat on isotropic clouds and widens cleanly at 1.5x', () => {
    const rng = mulberry32(20261218);
    const pts: LandingPoint[] = [];
    for (let i = 0; i < 120; i++) {
      pts.push({
        x: 200 + 300 * gaussian(rng),
        y: -50 + 300 * gaussian(rng),
      });
    }
    const kde10 = computeKdeContours(pts, { gridResolution: 64, wideningScale: 1.0 });
    const kde15 = computeKdeContours(pts, { gridResolution: 64, wideningScale: 1.5 });
    const lv90_10 = kde10.levels.find((l) => l.levelPct === 90)!;
    const lv90_15 = kde15.levels.find((l) => l.levelPct === 90)!;

    // Variance-preserving Silverman shrinkage removes the +20–34% Scott bloat on isotropic clouds
    const ratio = lv90_10.areaM2 / kde10.mahalanobis.circularR90AreaM2;
    expect(ratio).toBeGreaterThan(0.80);
    expect(ratio).toBeLessThan(1.12);
    // Empirical capture at 90% level sits near 90% (not bloated to 97%)
    expect(lv90_10.empiricalSampleCapture).toBeGreaterThanOrEqual(0.84);
    expect(lv90_10.empiricalSampleCapture).toBeLessThanOrEqual(0.95);
    // wideningScale = 1.5 expands linear spread by 1.5x (~2.25x area)
    expect(lv90_15.areaM2 / lv90_10.areaM2).toBeGreaterThan(2.0);
    expect(lv90_15.areaM2 / lv90_10.areaM2).toBeLessThan(2.5);
  });

  it('captures multi-lobed bimodal distributions with multiple polygons at 50% level', () => {
    const rng = mulberry32(99);
    const pts: LandingPoint[] = [];
    for (let i = 0; i < 150; i++) {
      pts.push({ x: -300 + 25 * gaussian(rng), y: 0 + 25 * gaussian(rng) });
      pts.push({ x: 300 + 25 * gaussian(rng), y: 0 + 25 * gaussian(rng) });
    }
    const kde = computeKdeContours(pts, { gridResolution: 64, wideningScale: 0.65 });
    const lv50 = kde.levels.find((l) => l.levelPct === 50)!;
    expect(lv50.polygons.length).toBeGreaterThanOrEqual(2);
    expect(isPointInKdeContour({ x: -300, y: 0 }, lv50)).toBe(true);
    expect(isPointInKdeContour({ x: 300, y: 0 }, lv50)).toBe(true);
    expect(isPointInKdeContour({ x: 0, y: 0 }, lv50)).toBe(false);
  });

  it('subtracts interior hole area and excludes interior holes in ring-shaped KDE contours', () => {
    const pts: LandingPoint[] = [];
    // 200-point circular ring at radius 1000 m around origin -> empty hole in center!
    for (let i = 0; i < 200; i++) {
      const ang = (2 * Math.PI * i) / 200;
      pts.push({ x: 1000 * Math.cos(ang), y: 1000 * Math.sin(ang) });
    }
    const kde = computeKdeContours(pts, { gridResolution: 64, wideningScale: 0.45 });
    const lv90 = kde.levels.find((l) => l.levelPct === 90)!;
    expect(lv90.polygons.length).toBeGreaterThanOrEqual(2);
    // Empty center of ring MUST be classified OUTSIDE (even-odd ring parity)
    expect(isPointInKdeContour({ x: 0, y: 0 }, lv90)).toBe(false);
    // Point on the ring MUST be classified INSIDE
    expect(isPointInKdeContour({ x: 1000, y: 0 }, lv90)).toBe(true);
    // Net area MUST be strictly less than unsigned sum of outer + inner rings (hole subtracted!)
    const unsignedSum = lv90.polygons.reduce((s, p) => s + polygonAreaM2(p), 0);
    expect(lv90.areaM2).toBeLessThan(unsignedSum * 0.92);
  });

  it('computes exact Clopper-Pearson 95% CI and 80% one-sided lower bound for Gate 0', () => {
    // 9/10: exact 95% CI is [0.5550, 0.9975], one-sided 80% lower bound is 0.7290 (< 0.75 at 9/10, >= 0.75 at 10/10)
    const ci9 = clopperPearsonCI(9, 10);
    expect(ci9.rate).toBeCloseTo(0.9, 10);
    expect(ci9.ci95Low).toBeCloseTo(0.555, 2);
    expect(ci9.ci95High).toBeCloseTo(0.9975, 3);
    expect(ci9.oneSidedLower80).toBeCloseTo(0.729, 3);

    const ci10 = clopperPearsonCI(10, 10);
    expect(ci10.ci95Low).toBeCloseTo(0.6915, 3);
    expect(ci10.ci95High).toBe(1);
    expect(ci10.oneSidedLower80).toBeGreaterThan(0.8);
  });

  it('decomposes variance attribution across independent perturbation factors accurately', () => {
    const rng = mulberry32(7);
    const windU: number[] = [];
    const chuteCd: number[] = [];
    const impulse: number[] = [];
    const landings: LandingPoint[] = [];
    for (let i = 0; i < 500; i++) {
      const w = gaussian(rng);
      const c = gaussian(rng);
      const imp = gaussian(rng);
      windU.push(w);
      chuteCd.push(c);
      impulse.push(imp);
      // Wind contributes 80% of variance, chute 16%, impulse 4%
      landings.push({
        x: 100 * w + 40 * c + 20 * imp,
        y: 20 * w,
      });
    }
    const attr = computeVarianceAttribution(landings, { windU, chuteCd, impulse });
    expect(attr.explainedFraction).toBeGreaterThan(0.95);
    expect(attr.factors[0].name).toBe('windU');
    expect(attr.factors[0].normalizedShare).toBeGreaterThan(0.75);
    expect(attr.factors[1].name).toBe('chuteCd');
  });

  it('evaluates conditional waiver & keep-out polygon containment with explicit non-approval disclaimer', () => {
    const landings: LandingPoint[] = [
      { x: 0, y: 0 },
      { x: 50, y: 50 },
      { x: 500, y: 500 }, // outside waiver
      { x: 10, y: 10 }, // inside keep-out
    ];
    const waiver = [
      { x: -200, y: -200 },
      { x: 200, y: -200 },
      { x: 200, y: 200 },
      { x: -200, y: 200 },
    ];
    const spectator = [
      { x: 5, y: 5 },
      { x: 20, y: 5 },
      { x: 20, y: 20 },
      { x: 5, y: 20 },
    ];
    expect(polygonAreaM2(waiver)).toBeCloseTo(160_000, 6);
    const res = evaluateConditionalPolygonContainment('Nominal Sustainer', landings, waiver, [
      { id: 'spectator', name: 'Spectator Line', polygon: spectator },
    ]);
    expect(res.waiverInsideFraction).toBeCloseTo(0.75, 10);
    expect(res.waiverBreachCount).toBe(1);
    expect(res.keepOuts[0].insideKeepOutCount).toBe(1);
    expect(res.keepOuts[0].insideKeepOutFraction).toBeCloseTo(0.25, 10);
    expect(res.disclaimer).toContain('Engineering model');
    expect(res.disclaimer).toContain('not represent Part 450');
  });

  it('verifies Silverman (1986) variance-preserving 2D KDE covariance numerically', () => {
    // Anisotropic correlated 2D cloud (n = 120, non-zero correlation rho ~ 0.65)
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < 120; i++) {
      const a = ((i * 37) % 120) / 120 - 0.5;
      const b = ((i * 73) % 120) / 120 - 0.5;
      pts.push({ x: 300 * a + 100 * b, y: 180 * a + 90 * b });
    }
    const kde1 = computeKdeContours(pts, { wideningScale: 1.0, minBandwidthM: 0.001 });
    const kde15 = computeKdeContours(pts, { wideningScale: 1.5, minBandwidthM: 0.001 });
    const h = Math.pow(pts.length, -1 / 6);
    const h2 = h * h;
    // Exact Silverman shrinkage factor c^2 = 1/(1+h^2), bandwidth cov H = (h^2/(1+h^2)) * Cov_emp
    // Total KDE mixture covariance = c^2 * Cov_emp + H = Cov_emp at wideningScale = 1.0
    const c2 = 1 / (1 + h2);
    const mixXX = c2 * kde1.mahalanobis.covXX + kde1.bandwidthCov.xx;
    const mixXY = c2 * kde1.mahalanobis.covXY + kde1.bandwidthCov.xy;
    const mixYY = c2 * kde1.mahalanobis.covYY + kde1.bandwidthCov.yy;
    expect(mixXX).toBeCloseTo(kde1.mahalanobis.covXX, 4);
    expect(mixXY).toBeCloseTo(kde1.mahalanobis.covXY, 4);
    expect(mixYY).toBeCloseTo(kde1.mahalanobis.covYY, 4);
    // Positive-definite bandwidth covariance (det > 0, trace > 0)
    const det = kde1.bandwidthCov.xx * kde1.bandwidthCov.yy - kde1.bandwidthCov.xy ** 2;
    expect(det).toBeGreaterThan(0);
    // Correlation preserved
    const rEmp = kde1.mahalanobis.covXY / Math.sqrt(kde1.mahalanobis.covXX * kde1.mahalanobis.covYY);
    const rMix = mixXY / Math.sqrt(mixXX * mixYY);
    expect(rMix).toBeCloseTo(rEmp, 5);
    // wideningScale = 1.5 scales total linear spread by 1.5 (variance by 2.25)
    const mix15XX = 1.5 * 1.5 * c2 * kde15.mahalanobis.covXX + kde15.bandwidthCov.xx;
    expect(mix15XX / kde15.mahalanobis.covXX).toBeCloseTo(2.25, 4);
  });

  it('reconciles Gate 0 pilot binomial criteria (>= 75% one-sided 80% Clopper-Pearson LCB)', () => {
    // 9/10 yields 80% one-sided LCB = 66.3% (< 75%), so pilot requires 10/10 or 11/12!
    expect(clopperPearsonCI(9, 10).oneSidedLower80).toBeLessThan(0.75);
    expect(clopperPearsonCI(10, 10).oneSidedLower80).toBeGreaterThanOrEqual(0.75);
    expect(clopperPearsonCI(11, 12).oneSidedLower80).toBeGreaterThanOrEqual(0.75);
    expect(clopperPearsonCI(10, 12).oneSidedLower80).toBeLessThan(0.75);
  });
});
