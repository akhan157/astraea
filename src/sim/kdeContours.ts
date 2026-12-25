/**
 * 2D Anisotropic Gaussian KDE Iso-Probability Contours (50/85/90/99%),
 * Mahalanobis Diagnostic, Variance Attribution & Conditional Polygon Containment
 * (Astraea 2.2 Wave 2).
 *
 * Scientific honesty & statistical rigor:
 * - Contours represent the simulated Monte Carlo ensemble distribution (labeled
 *   `Engineering model` until full n >= 20 independent prospective confirmation).
 * - Multi-lobed wind-shear or dual-deploy distributions are captured naturally
 *   by the 2D KDE rather than forced into a single Gaussian ellipse or circle.
 * - Waiver/keep-out polygon containment fractions are strictly conditional on
 *   the modeled branch and cannot approve a flight.
 */

import type { LandingPoint } from './monteCarlo';
import { containmentCheck } from './waiverContainment';

export interface Point2D {
  x: number;
  y: number;
}

export interface KdeContourLevel {
  /** Nominal probability mass level in percent (e.g., 50, 85, 90, 99). */
  levelPct: number;
  /** KDE density threshold corresponding to this level. */
  densityThreshold: number;
  /** One or more closed polygons (each array of {x, y} meters ENU) enclosing this level. */
  polygons: Point2D[][];
  /** Total enclosed area across all polygons (m²). */
  areaM2: number;
  /** Total enclosed area (km²). */
  areaKm2: number;
  /** Fraction of ensemble samples with density >= densityThreshold (in [0, 1]). */
  empiricalSampleCapture: number;
}

export interface MahalanobisDiagnostic {
  mean: Point2D;
  covXX: number;
  covXY: number;
  covYY: number;
  /** Semi-major axis (1σ, m). */
  sigma1M: number;
  /** Semi-minor axis (1σ, m). */
  sigma2M: number;
  /** Orientation of semi-major axis counterclockwise from +X East (deg). */
  thetaDeg: number;
  /** 90% chi-squared (df=2, s = -2 ln(0.1) = 4.60517) ellipse area (m²). */
  ellipse90AreaM2: number;
  /** Circular empirical R90 radius (m) and area pi * R90^2 (m²). */
  circularR90M: number;
  circularR90AreaM2: number;
}

export interface KdeContourResult {
  sampleCount: number;
  /** Bandwidth scaling multiplier applied to Scott's rule (`n^(-1/6)`). */
  wideningScale: number;
  /** Anisotropic 2x2 bandwidth covariance H = (h * kWiden)^2 * Cov_emp (with regularization floor). */
  bandwidthCov: { xx: number; xy: number; yy: number };
  /** Grid specification used for density evaluation and marching squares. */
  grid: { minX: number; maxX: number; minY: number; maxY: number; nx: number; ny: number };
  /** Iso-probability contour levels in ascending order (default: 50, 85, 90, 99%). */
  levels: KdeContourLevel[];
  /** Parametric Mahalanobis & circular R90 diagnostic (secondary reference only). */
  mahalanobis: MahalanobisDiagnostic;
}

export interface KdeOptions {
  /** Nominal levels in percent (default `[50, 85, 90, 99]`). */
  levelsPct?: readonly number[];
  /** Development widening multiplier applied to Scott's bandwidth (default `1.0`). */
  wideningScale?: number;
  /** Grid resolution along each axis (default `64`, clamped `[24, 128]`). */
  gridResolution?: number;
  /** Minimum isotropic bandwidth floor in meters (default `5.0 m`). */
  minBandwidthM?: number;
}

const DEFAULT_LEVELS = [50, 85, 90, 99] as const;

/** Signed shoelace area of a 2D polygon (m²). */
export function polygonAreaM2(poly: readonly Point2D[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(0.5 * sum);
}

/** Ray-casting point-in-polygon check (inclusive of edges). */
export function isPointInPolygon(pt: Point2D, poly: readonly Point2D[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const cross = (xi - xj) * (pt.y - yj) - (pt.x - xj) * (yi - yj);
    if (
      Math.abs(cross) <= 1e-12 &&
      pt.x >= Math.min(xi, xj) - 1e-12 &&
      pt.x <= Math.max(xi, xj) + 1e-12 &&
      pt.y >= Math.min(yi, yj) - 1e-12 &&
      pt.y <= Math.max(yi, yj) + 1e-12
    ) {
      return true;
    }
    if ((yi > pt.y) !== (yj > pt.y)) {
      const xInt = ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi;
      if (pt.x < xInt) inside = !inside;
    }
  }
  return inside;
}

/**
 * Evaluate whether a point lies inside a KDE iso-density contour level using
 * even-odd ring parity across all extracted loops (so interior holes in ring /
 * bimodal distributions are accurately classified as OUTSIDE!).
 */
export function isPointInKdeContour(pt: Point2D, level: KdeContourLevel): boolean {
  let inside = false;
  for (const poly of level.polygons) {
    if (isPointInPolygon(pt, poly)) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Net enclosed area across a set of nested/disjoint closed contour rings (m²):
 * polygons at even nesting depth (0, 2, ...) are outer shells (+area), while
 * polygons at odd nesting depth (1, 3, ...) are holes (-area).
 */
export function netContourAreaM2(polygons: readonly Point2D[][]): number {
  let total = 0;
  for (let i = 0; i < polygons.length; i++) {
    const poly = polygons[i];
    if (poly.length < 3) continue;
    const area = polygonAreaM2(poly);
    // Test a vertex of `poly` against every strictly larger polygon to find nesting depth
    const samplePt = poly[0];
    let depth = 0;
    for (let j = 0; j < polygons.length; j++) {
      if (i === j) continue;
      if (polygonAreaM2(polygons[j]) > area && isPointInPolygon(samplePt, polygons[j])) {
        depth++;
      }
    }
    total += depth % 2 === 0 ? area : -area;
  }
  return Math.max(0, total);
}

/**
 * Marching-squares iso-contour segment extraction & closed loop stitching.
 * Grid values are stored row-major `grid[iy * nx + ix]`.
 * Padding the grid with zero outer rings guarantees every positive threshold
 * closes cleanly into closed polygons without clipped open segments.
 */
function extractClosedContours(
  values: Float64Array,
  nx: number,
  ny: number,
  xs: Float64Array,
  ys: Float64Array,
  threshold: number,
): Point2D[][] {
  // Edges: 0 = bottom (0->1), 1 = right (1->2), 2 = top (3->2), 3 = left (0->3)
  // Corners: c0=(ix,iy), c1=(ix+1,iy), c2=(ix+1,iy+1), c3=(ix,iy+1)
  const interp = (v0: number, v1: number, p0: number, p1: number): number => {
    const d = v1 - v0;
    if (Math.abs(d) < 1e-18) return 0.5 * (p0 + p1);
    const t = Math.max(0, Math.min(1, (threshold - v0) / d));
    return p0 + t * (p1 - p0);
  };

  interface Seg {
    a: Point2D;
    b: Point2D;
    used: boolean;
  }
  const segs: Seg[] = [];

  for (let iy = 0; iy < ny - 1; iy++) {
    const y0 = ys[iy];
    const y1 = ys[iy + 1];
    for (let ix = 0; ix < nx - 1; ix++) {
      const v0 = values[iy * nx + ix];
      const v1 = values[iy * nx + ix + 1];
      const v2 = values[(iy + 1) * nx + ix + 1];
      const v3 = values[(iy + 1) * nx + ix];

      let mask = 0;
      if (v0 >= threshold) mask |= 1;
      if (v1 >= threshold) mask |= 2;
      if (v2 >= threshold) mask |= 4;
      if (v3 >= threshold) mask |= 8;
      if (mask === 0 || mask === 15) continue;

      const x0 = xs[ix];
      const x1 = xs[ix + 1];
      const edgePt = (e: number): Point2D => {
        switch (e) {
          case 0:
            return { x: interp(v0, v1, x0, x1), y: y0 };
          case 1:
            return { x: x1, y: interp(v1, v2, y0, y1) };
          case 2:
            return { x: interp(v3, v2, x0, x1), y: y1 };
          default:
            return { x: x0, y: interp(v0, v3, y0, y1) };
        }
      };

      const addPair = (eA: number, eB: number) => {
        segs.push({ a: edgePt(eA), b: edgePt(eB), used: false });
      };

      switch (mask) {
        case 1:
        case 14:
          addPair(3, 0);
          break;
        case 2:
        case 13:
          addPair(0, 1);
          break;
        case 3:
        case 12:
          addPair(3, 1);
          break;
        case 4:
        case 11:
          addPair(1, 2);
          break;
        case 5: {
          const avg = 0.25 * (v0 + v1 + v2 + v3);
          if (avg >= threshold) {
            addPair(3, 2);
            addPair(0, 1);
          } else {
            addPair(3, 0);
            addPair(1, 2);
          }
          break;
        }
        case 6:
        case 9:
          addPair(0, 2);
          break;
        case 7:
        case 8:
          addPair(3, 2);
          break;
        case 10: {
          const avg = 0.25 * (v0 + v1 + v2 + v3);
          if (avg >= threshold) {
            addPair(3, 0);
            addPair(1, 2);
          } else {
            addPair(3, 2);
            addPair(0, 1);
          }
          break;
        }
      }
    }
  }

  // Stitch segments into closed polygons via spatial key quantization
  const quant = (p: Point2D) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
  const adj = new Map<string, number[]>();
  for (let i = 0; i < segs.length; i++) {
    const ka = quant(segs[i].a);
    const kb = quant(segs[i].b);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka)!.push(i);
    adj.get(kb)!.push(i);
  }

  const polygons: Point2D[][] = [];
  for (let start = 0; start < segs.length; start++) {
    if (segs[start].used) continue;
    segs[start].used = true;
    const loop: Point2D[] = [segs[start].a, segs[start].b];
    const startKey = quant(segs[start].a);
    let curKey = quant(segs[start].b);

    let guard = 0;
    while (curKey !== startKey && guard++ < segs.length + 2) {
      const candidates = adj.get(curKey);
      if (!candidates) break;
      let nextIdx = -1;
      for (const idx of candidates) {
        if (!segs[idx].used) {
          nextIdx = idx;
          break;
        }
      }
      if (nextIdx < 0) break;
      segs[nextIdx].used = true;
      const ka = quant(segs[nextIdx].a);
      const nextPt = ka === curKey ? segs[nextIdx].b : segs[nextIdx].a;
      loop.push(nextPt);
      curKey = quant(nextPt);
    }
    if (loop.length >= 4 && curKey === startKey) {
      loop.pop(); // drop duplicate closing vertex
    }
    if (loop.length >= 3 && polygonAreaM2(loop) > 1e-6) {
      polygons.push(loop);
    }
  }

  // Sort largest polygon first for deterministic ordering
  polygons.sort((a, b) => polygonAreaM2(b) - polygonAreaM2(a));
  return polygons;
}

/**
 * Compute 2D anisotropic Gaussian KDE iso-probability contours (`50/85/90/99%`)
 * alongside a parametric Mahalanobis + circular R90 diagnostic.
 *
 * Fail-closed: throws RangeError on `< 3` samples, non-finite coordinates, or
 * non-positive `wideningScale`.
 */
export function computeKdeContours(
  landings: readonly LandingPoint[],
  options: KdeOptions = {},
): KdeContourResult {
  if (!Array.isArray(landings) || landings.length < 3) {
    throw new RangeError(`computeKdeContours: at least 3 landing points required (got ${landings?.length ?? 0})`);
  }
  for (let i = 0; i < landings.length; i++) {
    if (!Number.isFinite(landings[i].x) || !Number.isFinite(landings[i].y)) {
      throw new RangeError(`computeKdeContours: non-finite landing point at index ${i}`);
    }
  }
  const wideningScale = options.wideningScale ?? 1.0;
  if (!Number.isFinite(wideningScale) || wideningScale <= 0) {
    throw new RangeError(`computeKdeContours: wideningScale must be positive finite (got ${wideningScale})`);
  }
  const minBw = options.minBandwidthM ?? 5.0;
  if (!Number.isFinite(minBw) || minBw <= 0) {
    throw new RangeError(`computeKdeContours: minBandwidthM must be positive finite (got ${minBw})`);
  }
  const levelsPct = [...(options.levelsPct ?? DEFAULT_LEVELS)].sort((a, b) => a - b);
  for (const lv of levelsPct) {
    if (!Number.isFinite(lv) || lv <= 0 || lv >= 100) {
      throw new RangeError(`computeKdeContours: contour level must be in (0, 100) (got ${lv})`);
    }
  }
  const res = Math.max(24, Math.min(128, Math.round(options.gridResolution ?? 64)));

  const n = landings.length;
  let meanX = 0;
  let meanY = 0;
  for (const p of landings) {
    meanX += p.x;
    meanY += p.y;
  }
  meanX /= n;
  meanY /= n;

  let ax2 = 0;
  let axy = 0;
  let ay2 = 0;
  const rads = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dx = landings[i].x - meanX;
    const dy = landings[i].y - meanY;
    ax2 += dx * dx;
    axy += dx * dy;
    ay2 += dy * dy;
    rads[i] = Math.hypot(dx, dy);
  }
  const inv = 1 / (n - 1);
  const covXX = ax2 * inv;
  const covXY = axy * inv;
  const covYY = ay2 * inv;

  const mid = 0.5 * (covXX - covYY);
  const hyp = Math.hypot(mid, covXY);
  const lambda1 = Math.max(0, 0.5 * (covXX + covYY) + hyp);
  const lambda2 = Math.max(0, 0.5 * (covXX + covYY) - hyp);
  const sigma1M = Math.sqrt(lambda1);
  const sigma2M = Math.sqrt(lambda2);
  const thetaDeg = 0.5 * Math.atan2(2 * covXY, covXX - covYY) * (180 / Math.PI);

  rads.sort();
  const r90Idx = Math.max(0, Math.min(n - 1, Math.ceil(0.9 * n) - 1));
  const circularR90M = rads[r90Idx];
  const circularR90AreaM2 = Math.PI * circularR90M * circularR90M;
  // 2D chi-squared 90% contour radius factor: sqrt(-2 ln(0.1)) => area = pi * s * sigma1 * sigma2
  const ellipse90AreaM2 = Math.PI * (-2 * Math.log(0.1)) * sigma1M * sigma2M;

  // Silverman (1986, §6.4.1) variance-preserving 2D Gaussian KDE:
  // Naive convolution with bandwidth H = h^2 * Cov inflates the KDE covariance to
  // (1 + h^2) * Cov (+20% at n=120, +33% at n=27), bloating 90% contour areas and
  // pushing empirical capture to ~96–97%. Shrinking kernel centers toward the mean
  // by c = 1 / sqrt(1 + h_s^2) with kernel covariance (h_s^2 / (1 + h_s^2)) * Cov
  // preserves the exact sample covariance at wideningScale = 1.0 while keeping
  // multi-modal and ring shapes intact; wideningScale > 1.0 then scales linear
  // spread cleanly by wideningScale.
  const hScott = Math.pow(n, -1 / 6);
  const hSmooth = wideningScale <= 1.0 ? hScott * wideningScale : hScott;
  const hSmooth2 = hSmooth * hSmooth;
  const shrinkBase = 1 / Math.sqrt(1 + hSmooth2);
  const expand = wideningScale > 1.0 ? wideningScale : 1.0;
  const centerScale = expand * shrinkBase;
  const bwScale = (expand * expand * hSmooth2) / (1 + hSmooth2);
  const reg = minBw * minBw;
  const bwXX = covXX * bwScale + reg;
  const bwXY = covXY * bwScale;
  const bwYY = covYY * bwScale + reg;
  const det = bwXX * bwYY - bwXY * bwXY;
  const invXX = bwYY / det;
  const invXY = -bwXY / det;
  const invYY = bwXX / det;
  const normConst = 1 / (n * 2 * Math.PI * Math.sqrt(det));

  const kx = new Float64Array(n);
  const ky = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    kx[i] = meanX + centerScale * (landings[i].x - meanX);
    ky[i] = meanY + centerScale * (landings[i].y - meanY);
  }

  // Bounding box covering both raw samples and expanded kernel centers + 4.5-sigma margin
  let rawMinX = Infinity;
  let rawMaxX = -Infinity;
  let rawMinY = Infinity;
  let rawMaxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const px = landings[i].x;
    const py = landings[i].y;
    if (px < rawMinX) rawMinX = px;
    if (px > rawMaxX) rawMaxX = px;
    if (py < rawMinY) rawMinY = py;
    if (py > rawMaxY) rawMaxY = py;
    const cx = kx[i];
    const cy = ky[i];
    if (cx < rawMinX) rawMinX = cx;
    if (cx > rawMaxX) rawMaxX = cx;
    if (cy < rawMinY) rawMinY = cy;
    if (cy > rawMaxY) rawMaxY = cy;
  }
  const padX = Math.max(4.5 * Math.sqrt(bwXX), 0.15 * (rawMaxX - rawMinX), 25);
  const padY = Math.max(4.5 * Math.sqrt(bwYY), 0.15 * (rawMaxY - rawMinY), 25);
  const minX = rawMinX - padX;
  const maxX = rawMaxX + padX;
  const minY = rawMinY - padY;
  const maxY = rawMaxY + padY;

  const nx = res;
  const ny = res;
  const xs = new Float64Array(nx);
  const ys = new Float64Array(ny);
  const dx = (maxX - minX) / (nx - 1);
  const dy = (maxY - minY) / (ny - 1);
  for (let ix = 0; ix < nx; ix++) xs[ix] = minX + ix * dx;
  for (let iy = 0; iy < ny; iy++) ys[iy] = minY + iy * dy;

  // Exact 6-sigma support bounds: for positive-definite 2x2 covariance bw,
  // q = d^T bw^-1 d < 36 implies |dx| < 6 * sqrt(bwXX) and |dy| < 6 * sqrt(bwYY).
  const cutX = 6.000001 * Math.sqrt(bwXX);
  const cutY = 6.000001 * Math.sqrt(bwYY);
  const invDx = 1 / dx;
  const invDy = 1 / dy;
  const twoInvXY = 2 * invXY;

  const values = new Float64Array(nx * ny);
  for (let i = 0; i < n; i++) {
    const cx = kx[i];
    const cy = ky[i];
    const ix0 = Math.max(1, Math.floor((cx - cutX - minX) * invDx));
    const ix1 = Math.min(nx - 2, Math.ceil((cx + cutX - minX) * invDx));
    const iy0 = Math.max(1, Math.floor((cy - cutY - minY) * invDy));
    const iy1 = Math.min(ny - 2, Math.ceil((cy + cutY - minY) * invDy));
    for (let iy = iy0; iy <= iy1; iy++) {
      const ddy = ys[iy] - cy;
      const ddyTerm = ddy * ddy * invYY;
      const crossTerm = ddy * twoInvXY;
      const rowOff = iy * nx;
      for (let ix = ix0; ix <= ix1; ix++) {
        const ddx = xs[ix] - cx;
        const q = ddx * (ddx * invXX + crossTerm) + ddyTerm;
        if (q < 36) {
          values[rowOff + ix] += Math.exp(-0.5 * q);
        }
      }
    }
  }

  let totalMass = 0;
  const cellArea = dx * dy;
  // Sort interior cell densities descending to compute exact cumulative probability mass thresholds
  const sortedDens = new Float64Array((nx - 2) * (ny - 2));
  let idx = 0;
  for (let iy = 1; iy < ny - 1; iy++) {
    const rowOff = iy * nx;
    for (let ix = 1; ix < nx - 1; ix++) {
      const d = values[rowOff + ix] * normConst;
      values[rowOff + ix] = d;
      totalMass += d * cellArea;
      sortedDens[idx++] = d;
    }
  }
  sortedDens.sort(); // ascending; iterate backwards for descending cumulative mass

  const sampleDens = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const px = landings[i].x;
    const py = landings[i].y;
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const ddx = px - kx[j];
      if (ddx <= -cutX || ddx >= cutX) continue;
      const ddy = py - ky[j];
      if (ddy <= -cutY || ddy >= cutY) continue;
      const q = ddx * ddx * invXX + ddx * ddy * twoInvXY + ddy * ddy * invYY;
      if (q < 36) {
        sum += Math.exp(-0.5 * q);
      }
    }
    sampleDens[i] = sum * normConst;
  }

  const levels: KdeContourLevel[] = levelsPct.map((levelPct) => {
    const targetMass = (levelPct / 100) * totalMass;
    let accum = 0;
    let threshold = sortedDens[0];
    for (let k = sortedDens.length - 1; k >= 0; k--) {
      accum += sortedDens[k] * cellArea;
      threshold = sortedDens[k];
      if (accum >= targetMass) break;
    }
    const polygons = extractClosedContours(values, nx, ny, xs, ys, threshold);
    const areaM2 = netContourAreaM2(polygons);
    const captured = sampleDens.filter((d) => d >= threshold).length;
    return {
      levelPct,
      densityThreshold: threshold,
      polygons,
      areaM2,
      areaKm2: areaM2 / 1e6,
      empiricalSampleCapture: captured / n,
    };
  });

  return {
    sampleCount: n,
    wideningScale,
    bandwidthCov: { xx: bwXX, xy: bwXY, yy: bwYY },
    grid: { minX, maxX, minY, maxY, nx, ny },
    levels,
    mahalanobis: {
      mean: { x: meanX, y: meanY },
      covXX,
      covXY,
      covYY,
      sigma1M,
      sigma2M,
      thetaDeg,
      ellipse90AreaM2,
      circularR90M,
      circularR90AreaM2,
    },
  };
}

/**
 * Exact Clopper–Pearson binomial confidence interval for `k` successes out of `n`
 * trials, plus one-sided lower confidence bound (e.g., 80% one-sided for Gate 0).
 */
export function clopperPearsonCI(
  k: number,
  n: number,
  twoSidedAlpha = 0.05,
  oneSidedLowerAlpha = 0.2,
): {
  rate: number;
  ci95Low: number;
  ci95High: number;
  oneSidedLower80: number;
} {
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(k) || k < 0 || k > n) {
    throw new RangeError(`clopperPearsonCI: invalid k=${k}, n=${n}`);
  }
  const binomCdf = (p: number, m: number): number => {
    if (p <= 0) return m >= 0 ? 1 : 0;
    if (p >= 1) return m >= n ? 1 : 0;
    let sum = 0;
    let logC = 0;
    const lp = Math.log(p);
    const lq = Math.log(1 - p);
    for (let i = 0; i <= m; i++) {
      if (i > 0) logC += Math.log(n - i + 1) - Math.log(i);
      sum += Math.exp(logC + i * lp + (n - i) * lq);
    }
    return sum;
  };
  const solveLower = (alpha: number): number => {
    if (k === 0) return 0;
    let lo = 0;
    let hi = k / n;
    for (let it = 0; it < 64; it++) {
      const mid = 0.5 * (lo + hi);
      // P(X >= k | p) = 1 - P(X <= k-1 | p) == alpha
      const tail = 1 - binomCdf(mid, k - 1);
      if (tail < alpha) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };
  const solveUpper = (alpha: number): number => {
    if (k === n) return 1;
    let lo = k / n;
    let hi = 1;
    for (let it = 0; it < 64; it++) {
      const mid = 0.5 * (lo + hi);
      // P(X <= k | p) == alpha
      const tail = binomCdf(mid, k);
      if (tail > alpha) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };
  return {
    rate: k / n,
    ci95Low: solveLower(twoSidedAlpha / 2),
    ci95High: solveUpper(twoSidedAlpha / 2),
    oneSidedLower80: solveLower(oneSidedLowerAlpha),
  };
}

export interface VarianceAttributionFactor {
  name: string;
  /** Marginal R² contribution to total horizontal landing variance Var(X) + Var(Y), in [0, 1]. */
  varianceShare: number;
  /** Normalized share summing to 1.0 across active factors. */
  normalizedShare: number;
}

/**
 * Decompose horizontal landing variance `Var(x) + Var(y)` across Monte Carlo
 * perturbation draws via marginal linear-regression R² on each factor.
 * Exact first-order Sobol share holds for independent orthogonal Gaussian draws
 * under an approximately linear response; `unclampedSumShares > 1` flags
 * correlated/collinear factors cleanly without hiding collinearity.
 */
export function computeVarianceAttribution(
  landings: readonly LandingPoint[],
  factors: Record<string, readonly number[]>,
): {
  totalVarianceM2: number;
  explainedFraction: number;
  unclampedSumShares: number;
  factors: VarianceAttributionFactor[];
} {
  const n = landings.length;
  if (n < 3) {
    throw new RangeError(`computeVarianceAttribution: at least 3 samples required (got ${n})`);
  }
  let mx = 0;
  let my = 0;
  for (const p of landings) {
    mx += p.x;
    my += p.y;
  }
  mx /= n;
  my /= n;
  let varX = 0;
  let varY = 0;
  for (const p of landings) {
    varX += (p.x - mx) ** 2;
    varY += (p.y - my) ** 2;
  }
  const totalVar = (varX + varY) / (n - 1);
  if (!(totalVar > 1e-12)) {
    return {
      totalVarianceM2: 0,
      explainedFraction: 0,
      unclampedSumShares: 0,
      factors: Object.keys(factors).map((name) => ({ name, varianceShare: 0, normalizedShare: 0 })),
    };
  }

  const raw: { name: string; share: number }[] = [];
  for (const [name, vals] of Object.entries(factors)) {
    if (vals.length !== n) {
      throw new RangeError(`computeVarianceAttribution: factor '${name}' length ${vals.length} != ${n}`);
    }
    let mf = 0;
    for (const v of vals) mf += v;
    mf /= n;
    let sff = 0;
    let sfx = 0;
    let sfy = 0;
    for (let i = 0; i < n; i++) {
      const df = vals[i] - mf;
      sff += df * df;
      sfx += df * (landings[i].x - mx);
      sfy += df * (landings[i].y - my);
    }
    if (!(sff > 1e-18)) {
      raw.push({ name, share: 0 });
      continue;
    }
    // Explained sum of squares in X and Y: (sfx^2 + sfy^2) / sff
    const ess = (sfx * sfx + sfy * sfy) / sff;
    const share = Math.max(0, Math.min(1, ess / (varX + varY)));
    raw.push({ name, share });
  }
  const sumShares = raw.reduce((s, r) => s + r.share, 0);
  const out: VarianceAttributionFactor[] = raw
    .map((r) => ({
      name: r.name,
      varianceShare: r.share,
      normalizedShare: sumShares > 1e-12 ? r.share / sumShares : 0,
    }))
    .sort((a, b) => b.varianceShare - a.varianceShare);

  return {
    totalVarianceM2: totalVar,
    explainedFraction: Math.min(1, sumShares),
    unclampedSumShares: sumShares,
    factors: out,
  };
}

export interface ConditionalPolygonContainment {
  branchLabel: string;
  /** Always explicit: conditional simulation fraction only, never flight approval. */
  disclaimer: string;
  totalLandings: number;
  waiverInsideFraction: number | null;
  waiverBreachCount: number | null;
  keepOuts: Array<{
    id: string;
    name: string;
    insideKeepOutFraction: number;
    insideKeepOutCount: number;
  }>;
}

/**
 * Evaluate conditional simulation fractions against an optional waiver boundary
 * polygon and zero or more keep-out hazard polygons (e.g., roads, spectator zones).
 */
export function evaluateConditionalPolygonContainment(
  branchLabel: string,
  landings: readonly LandingPoint[],
  waiverPolygon?: readonly Point2D[],
  keepOutPolygons: readonly { id: string; name: string; polygon: readonly Point2D[] }[] = [],
): ConditionalPolygonContainment {
  const waiver = waiverPolygon ? containmentCheck(landings, waiverPolygon) : null;
  const keepOuts = keepOutPolygons.map((ko) => {
    const check = containmentCheck(landings, ko.polygon);
    const insideCount = landings.length - check.breaching.length;
    return {
      id: ko.id,
      name: ko.name,
      insideKeepOutFraction: check.containmentPct,
      insideKeepOutCount: insideCount,
    };
  });
  return {
    branchLabel,
    disclaimer:
      'Conditional simulation fraction for this modeled branch only (Engineering model); does not represent Part 450 E_c or flight approval.',
    totalLandings: landings.length,
    waiverInsideFraction: waiver ? waiver.containmentPct : null,
    waiverBreachCount: waiver ? waiver.breaching.length : null,
    keepOuts,
  };
}
