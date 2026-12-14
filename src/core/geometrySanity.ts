/**
 * Pure, UI-agnostic part-sizing geometry sanity & soft slider-bounds contract.
 *
 * Separates:
 *  - Hard invalidations (`severity: 'error'`): physically impossible or
 *    non-finite geometry (non-positive dimensions, ID >= OD, motor wider/longer
 *    than mount/host tube, fin root chord longer than host body tube,
 *    impossible wall thickness or transition geometry).
 *  - Physical realism / modeled-envelope warnings (`severity: 'warning'`):
 *    extreme proportions that remain geometrically constructible but leave
 *    typical slender-body / aeroelastic modeling envelopes (e.g., giant fin
 *    span-to-diameter, extreme fin AR or t/c, stubby/needle vehicle or nose
 *    fineness, steep > 30° transitions or > 3× diameter jumps, > 20 m parts).
 *
 * Also derives scale-aware soft min/max slider bounds (`recommendedPartBounds`)
 * so airframe editor sliders stay physically sensible without blocking
 * deliberate overrides.
 */
import type {
  BodyTubeComponent,
  InternalComponent,
  RocketComponent,
  RocketVehicle,
} from './types';
import type { MotorSpec } from '../propulsion/motorDatabase';

export type GeometryFindingSeverity = 'error' | 'warning';

export type GeometryFindingCode =
  | 'non-finite-dimension'
  | 'non-positive-dimension'
  | 'tube-id-exceeds-od'
  | 'hollow-wall-invalid'
  | 'transition-geometry-invalid'
  | 'fin-root-exceeds-tube'
  | 'fin-planform-invalid'
  | 'motor-exceeds-mount-bore'
  | 'motor-exceeds-host-length'
  | 'extreme-part-dimension'
  | 'extreme-fin-span-ratio'
  | 'extreme-fin-aspect-ratio'
  | 'extreme-fin-thickness-ratio'
  | 'extreme-vehicle-fineness'
  | 'extreme-nose-fineness'
  | 'extreme-transition-angle'
  | 'extreme-transition-diameter-ratio';

export interface GeometryFinding {
  severity: GeometryFindingSeverity;
  code: GeometryFindingCode;
  componentId?: string;
  componentName?: string;
  field?: string;
  message: string;
}

export interface GeometrySanityReport {
  /** True when there are zero hard errors (`!hasErrors`). Warnings still allow explicit override. */
  valid: boolean;
  hasErrors: boolean;
  hasWarnings: boolean;
  findings: GeometryFinding[];
}

export interface PartFieldBounds {
  min: number;
  max: number;
  /** Optional suggested slider step in SI units. */
  step?: number;
}

export type PartBoundsMap = Record<string, PartFieldBounds>;

/** Canonical physical-realism warning thresholds (exported for tests & UI tooltips). */
export const GEOMETRY_SANITY_LIMITS = Object.freeze({
  maxSinglePartM: 20,
  maxFinSpanToDiameter: 4,
  minFinAspectRatio: 0.2,
  maxFinAspectRatio: 6.0,
  minFinThicknessToChord: 0.004,
  maxFinThicknessToChord: 0.25,
  minVehicleFineness: 4,
  maxVehicleFineness: 40,
  minNoseFineness: 0.5,
  maxNoseFineness: 12,
  maxTransitionHalfAngleDeg: 30,
  maxTransitionDiameterRatio: 3,
});

const EPS = 1e-9;
const ANNULAR_INTERNAL_PARTS = new Set<InternalComponent['part']>([
  'innertube',
  'tubecoupler',
  'centeringring',
  'bulkhead',
  'engineblock',
]);

function fmtMm(m: number): string {
  return `${(m * 1000).toFixed(1)} mm`;
}

function fmtM(m: number): string {
  return m >= 1 ? `${m.toFixed(2)} m` : fmtMm(m);
}

/** Reference body diameter (max positive body tube OD, falling back to nose/transition diameter). */
function referenceDiameterOf(vehicle: RocketVehicle): number {
  let maxTube = 0;
  let maxAny = 0;
  for (const c of vehicle.components) {
    if (c.type === 'bodytube' && Number.isFinite(c.outerDiameter) && c.outerDiameter > maxTube) {
      maxTube = c.outerDiameter;
    } else if (c.type === 'nosecone' && Number.isFinite(c.baseDiameter) && c.baseDiameter > maxAny) {
      maxAny = c.baseDiameter;
    } else if (c.type === 'transition') {
      if (Number.isFinite(c.foreDiameter) && c.foreDiameter > maxAny) maxAny = c.foreDiameter;
      if (Number.isFinite(c.aftDiameter) && c.aftDiameter > maxAny) maxAny = c.aftDiameter;
    }
  }
  return maxTube > 0 ? maxTube : maxAny;
}

/** Total external axial length (sum of positive nosecone, bodytube, and transition lengths). */
function totalAxialLengthOf(vehicle: RocketVehicle): number {
  let total = 0;
  for (const c of vehicle.components) {
    if ((c.type === 'nosecone' || c.type === 'bodytube' || c.type === 'transition') && Number.isFinite(c.length) && c.length > 0) {
      total += c.length;
    }
  }
  return total;
}

/** Find the host body tube for a child component (last body tube preceding it, else first/last body tube). */
function hostBodyTubeFor(vehicle: RocketVehicle, componentId: string): BodyTubeComponent | null {
  let lastTube: BodyTubeComponent | null = null;
  let firstTube: BodyTubeComponent | null = null;
  for (const c of vehicle.components) {
    if (c.type === 'bodytube') {
      if (firstTube === null) firstTube = c;
      lastTube = c;
    }
    if (c.id === componentId) {
      return lastTube ?? firstTube;
    }
  }
  return lastTube ?? firstTube;
}

/** Evaluate physical sanity and geometric validity of a rocket vehicle and optional motor. */
export function evaluateGeometrySanity(
  vehicle: RocketVehicle,
  motor?: MotorSpec | null,
): GeometrySanityReport {
  const findings: GeometryFinding[] = [];

  const push = (
    severity: GeometryFindingSeverity,
    code: GeometryFindingCode,
    message: string,
    meta?: { component?: RocketComponent; field?: string },
  ): void => {
    findings.push({
      severity,
      code,
      ...(meta?.component ? { componentId: meta.component.id, componentName: meta.component.name } : {}),
      ...(meta?.field ? { field: meta.field } : {}),
      message,
    });
  };

  const checkPositive = (comp: RocketComponent, field: string, value: number, label: string): boolean => {
    if (!Number.isFinite(value)) {
      push('error', 'non-finite-dimension', `${comp.name}: ${label} must be finite.`, { component: comp, field });
      return false;
    }
    if (value <= 0) {
      push('error', 'non-positive-dimension', `${comp.name}: ${label} must be positive (got ${value}).`, { component: comp, field });
      return false;
    }
    return true;
  };

  const checkNonNegative = (comp: RocketComponent, field: string, value: number, label: string): boolean => {
    if (!Number.isFinite(value)) {
      push('error', 'non-finite-dimension', `${comp.name}: ${label} must be finite.`, { component: comp, field });
      return false;
    }
    if (value < 0) {
      push('error', 'non-positive-dimension', `${comp.name}: ${label} cannot be negative (got ${value}).`, { component: comp, field });
      return false;
    }
    return true;
  };

  const checkPartScale = (comp: RocketComponent, field: string, value: number, label: string): void => {
    if (Number.isFinite(value) && value > GEOMETRY_SANITY_LIMITS.maxSinglePartM) {
      push(
        'warning',
        'extreme-part-dimension',
        `${comp.name}: ${label} (${value.toFixed(1)} m) exceeds ${GEOMETRY_SANITY_LIMITS.maxSinglePartM} m.`,
        { component: comp, field },
      );
    }
  };

  const refDiameter = referenceDiameterOf(vehicle);
  let activeTube: BodyTubeComponent | null = null;
  let aftTube: BodyTubeComponent | null = null;

  for (const c of vehicle.components) {
    if (c.type === 'bodytube') {
      activeTube = c;
      aftTube = c;
    }

    switch (c.type) {
      case 'nosecone': {
        const lenOk = checkPositive(c, 'length', c.length, 'length');
        const diaOk = checkPositive(c, 'baseDiameter', c.baseDiameter, 'base diameter');
        if (lenOk) checkPartScale(c, 'length', c.length, 'length');
        if (diaOk) checkPartScale(c, 'baseDiameter', c.baseDiameter, 'base diameter');

        if (c.isHollow) {
          const wallOk = checkPositive(c, 'wallThickness', c.wallThickness, 'wall thickness');
          if (wallOk && diaOk && c.wallThickness >= c.baseDiameter / 2 - EPS) {
            push(
              'error',
              'hollow-wall-invalid',
              `${c.name}: hollow wall thickness (${fmtMm(c.wallThickness)}) must be less than base radius (${fmtMm(c.baseDiameter / 2)}).`,
              { component: c, field: 'wallThickness' },
            );
          }
        } else {
          checkNonNegative(c, 'wallThickness', c.wallThickness, 'wall thickness');
        }

        if (c.tipRadius !== undefined) {
          const tipOk = checkNonNegative(c, 'tipRadius', c.tipRadius, 'tip radius');
          if (tipOk && diaOk && c.tipRadius >= c.baseDiameter / 2) {
            push(
              'error',
              'non-positive-dimension',
              `${c.name}: tip radius (${fmtMm(c.tipRadius)}) must be smaller than base radius (${fmtMm(c.baseDiameter / 2)}).`,
              { component: c, field: 'tipRadius' },
            );
          }
        }

        if (lenOk && diaOk) {
          const fineness = c.length / c.baseDiameter;
          if (fineness < GEOMETRY_SANITY_LIMITS.minNoseFineness || fineness > GEOMETRY_SANITY_LIMITS.maxNoseFineness) {
            push(
              'warning',
              'extreme-nose-fineness',
              `${c.name}: nose-cone fineness L/D = ${fineness.toFixed(2)} is outside typical ${GEOMETRY_SANITY_LIMITS.minNoseFineness}–${GEOMETRY_SANITY_LIMITS.maxNoseFineness} range.`,
              { component: c, field: 'length' },
            );
          }
        }
        break;
      }

      case 'bodytube': {
        const lenOk = checkPositive(c, 'length', c.length, 'length');
        const odOk = checkPositive(c, 'outerDiameter', c.outerDiameter, 'outer diameter');
        const idOk = checkNonNegative(c, 'innerDiameter', c.innerDiameter, 'inner diameter');
        if (lenOk) checkPartScale(c, 'length', c.length, 'length');
        if (odOk) checkPartScale(c, 'outerDiameter', c.outerDiameter, 'outer diameter');
        if (odOk && idOk && c.innerDiameter >= c.outerDiameter - EPS) {
          push(
            'error',
            'tube-id-exceeds-od',
            `${c.name}: inner diameter (${fmtMm(c.innerDiameter)}) must be strictly smaller than outer diameter (${fmtMm(c.outerDiameter)}).`,
            { component: c, field: 'innerDiameter' },
          );
        }
        break;
      }

      case 'transition': {
        const lenOk = checkPositive(c, 'length', c.length, 'length');
        const foreOk = checkPositive(c, 'foreDiameter', c.foreDiameter, 'fore diameter');
        const aftOk = checkPositive(c, 'aftDiameter', c.aftDiameter, 'aft diameter');
        if (lenOk) checkPartScale(c, 'length', c.length, 'length');
        if (foreOk) checkPartScale(c, 'foreDiameter', c.foreDiameter, 'fore diameter');
        if (aftOk) checkPartScale(c, 'aftDiameter', c.aftDiameter, 'aft diameter');

        if (c.isHollow) {
          const wallOk = checkPositive(c, 'wallThickness', c.wallThickness, 'wall thickness');
          if (wallOk && foreOk && aftOk) {
            const minRadius = Math.min(c.foreDiameter, c.aftDiameter) / 2;
            if (c.wallThickness >= minRadius - EPS) {
              push(
                'error',
                'transition-geometry-invalid',
                `${c.name}: hollow transition wall thickness (${fmtMm(c.wallThickness)}) meets or exceeds smallest radius (${fmtMm(minRadius)}).`,
                { component: c, field: 'wallThickness' },
              );
            }
          }
        } else {
          checkNonNegative(c, 'wallThickness', c.wallThickness, 'wall thickness');
        }

        if (lenOk && foreOk && aftOk) {
          const halfAngleDeg = Math.atan(Math.abs(c.foreDiameter - c.aftDiameter) / (2 * c.length)) * (180 / Math.PI);
          if (halfAngleDeg > GEOMETRY_SANITY_LIMITS.maxTransitionHalfAngleDeg) {
            push(
              'warning',
              'extreme-transition-angle',
              `${c.name}: transition half-angle (${halfAngleDeg.toFixed(1)}°) exceeds ${GEOMETRY_SANITY_LIMITS.maxTransitionHalfAngleDeg}° (severe flow separation).`,
              { component: c, field: 'length' },
            );
          }
          const ratio = Math.max(c.foreDiameter, c.aftDiameter) / Math.min(c.foreDiameter, c.aftDiameter);
          if (ratio > GEOMETRY_SANITY_LIMITS.maxTransitionDiameterRatio) {
            push(
              'warning',
              'extreme-transition-diameter-ratio',
              `${c.name}: diameter ratio (${ratio.toFixed(2)}×) exceeds ${GEOMETRY_SANITY_LIMITS.maxTransitionDiameterRatio}×.`,
              { component: c, field: 'aftDiameter' },
            );
          }
        }
        break;
      }

      case 'trapezoidfinset': {
        if (!Number.isFinite(c.finCount) || c.finCount < 1 || !Number.isInteger(c.finCount)) {
          push('error', 'non-positive-dimension', `${c.name}: fin count must be a positive integer (got ${c.finCount}).`, { component: c, field: 'finCount' });
        }
        const rcOk = checkPositive(c, 'rootChord', c.rootChord, 'root chord');
        const tcOk = checkNonNegative(c, 'tipChord', c.tipChord, 'tip chord');
        const spanOk = checkPositive(c, 'span', c.span, 'span');
        const thkOk = checkPositive(c, 'thickness', c.thickness, 'thickness');
        if (!Number.isFinite(c.sweepLength)) {
          push('error', 'non-finite-dimension', `${c.name}: sweep length must be finite.`, { component: c, field: 'sweepLength' });
        }
        if (!Number.isFinite(c.axialOffset)) {
          push('error', 'non-finite-dimension', `${c.name}: axial offset must be finite.`, { component: c, field: 'axialOffset' });
        }

        if (rcOk) checkPartScale(c, 'rootChord', c.rootChord, 'root chord');
        if (tcOk) checkPartScale(c, 'tipChord', c.tipChord, 'tip chord');
        if (spanOk) checkPartScale(c, 'span', c.span, 'span');

        if (rcOk && activeTube && Number.isFinite(activeTube.length) && activeTube.length > 0 && c.rootChord > activeTube.length + EPS) {
          push(
            'error',
            'fin-root-exceeds-tube',
            `${c.name}: root chord (${fmtM(c.rootChord)}) exceeds host tube '${activeTube.name}' length (${fmtM(activeTube.length)}).`,
            { component: c, field: 'rootChord' },
          );
        }

        if (spanOk && refDiameter > 0 && c.span > GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter * refDiameter + EPS) {
          push(
            'warning',
            'extreme-fin-span-ratio',
            `${c.name}: fin span (${fmtM(c.span)}) exceeds ${GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter}× body diameter (${fmtM(refDiameter)}).`,
            { component: c, field: 'span' },
          );
        }
        if (rcOk && tcOk && spanOk && c.rootChord + c.tipChord > 0) {
          const ar = (2 * c.span) / (c.rootChord + c.tipChord);
          if (ar < GEOMETRY_SANITY_LIMITS.minFinAspectRatio || ar > GEOMETRY_SANITY_LIMITS.maxFinAspectRatio) {
            push(
              'warning',
              'extreme-fin-aspect-ratio',
              `${c.name}: fin aspect ratio (${ar.toFixed(2)}) is outside typical ${GEOMETRY_SANITY_LIMITS.minFinAspectRatio}–${GEOMETRY_SANITY_LIMITS.maxFinAspectRatio} range.`,
              { component: c, field: 'span' },
            );
          }
        }
        if (rcOk && thkOk) {
          const tOverC = c.thickness / c.rootChord;
          if (tOverC < GEOMETRY_SANITY_LIMITS.minFinThicknessToChord || tOverC > GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord) {
            push(
              'warning',
              'extreme-fin-thickness-ratio',
              `${c.name}: thickness-to-chord ratio (${(tOverC * 100).toFixed(2)}%) is outside typical ${(GEOMETRY_SANITY_LIMITS.minFinThicknessToChord * 100).toFixed(1)}–${(GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord * 100).toFixed(0)}% range.`,
              { component: c, field: 'thickness' },
            );
          }
        }
        break;
      }

      case 'ellipticalfinset': {
        if (!Number.isFinite(c.finCount) || c.finCount < 1 || !Number.isInteger(c.finCount)) {
          push('error', 'non-positive-dimension', `${c.name}: fin count must be a positive integer (got ${c.finCount}).`, { component: c, field: 'finCount' });
        }
        const rcOk = checkPositive(c, 'rootChord', c.rootChord, 'root chord');
        const spanOk = checkPositive(c, 'span', c.span, 'span');
        const thkOk = checkPositive(c, 'thickness', c.thickness, 'thickness');
        if (!Number.isFinite(c.axialOffset)) {
          push('error', 'non-finite-dimension', `${c.name}: axial offset must be finite.`, { component: c, field: 'axialOffset' });
        }
        if (rcOk) checkPartScale(c, 'rootChord', c.rootChord, 'root chord');
        if (spanOk) checkPartScale(c, 'span', c.span, 'span');

        if (rcOk && activeTube && Number.isFinite(activeTube.length) && activeTube.length > 0 && c.rootChord > activeTube.length + EPS) {
          push(
            'error',
            'fin-root-exceeds-tube',
            `${c.name}: root chord (${fmtM(c.rootChord)}) exceeds host tube '${activeTube.name}' length (${fmtM(activeTube.length)}).`,
            { component: c, field: 'rootChord' },
          );
        }
        if (spanOk && refDiameter > 0 && c.span > GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter * refDiameter + EPS) {
          push(
            'warning',
            'extreme-fin-span-ratio',
            `${c.name}: fin span (${fmtM(c.span)}) exceeds ${GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter}× body diameter (${fmtM(refDiameter)}).`,
            { component: c, field: 'span' },
          );
        }
        if (rcOk && spanOk) {
          const ar = (4 * c.span) / (Math.PI * c.rootChord);
          if (ar < GEOMETRY_SANITY_LIMITS.minFinAspectRatio || ar > GEOMETRY_SANITY_LIMITS.maxFinAspectRatio) {
            push(
              'warning',
              'extreme-fin-aspect-ratio',
              `${c.name}: fin aspect ratio (${ar.toFixed(2)}) is outside typical ${GEOMETRY_SANITY_LIMITS.minFinAspectRatio}–${GEOMETRY_SANITY_LIMITS.maxFinAspectRatio} range.`,
              { component: c, field: 'span' },
            );
          }
        }
        if (rcOk && thkOk) {
          const tOverC = c.thickness / c.rootChord;
          if (tOverC < GEOMETRY_SANITY_LIMITS.minFinThicknessToChord || tOverC > GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord) {
            push(
              'warning',
              'extreme-fin-thickness-ratio',
              `${c.name}: thickness-to-chord ratio (${(tOverC * 100).toFixed(2)}%) is outside typical ${(GEOMETRY_SANITY_LIMITS.minFinThicknessToChord * 100).toFixed(1)}–${(GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord * 100).toFixed(0)}% range.`,
              { component: c, field: 'thickness' },
            );
          }
        }
        break;
      }

      case 'freeformfinset': {
        if (!Number.isFinite(c.finCount) || c.finCount < 1 || !Number.isInteger(c.finCount)) {
          push('error', 'non-positive-dimension', `${c.name}: fin count must be a positive integer (got ${c.finCount}).`, { component: c, field: 'finCount' });
        }
        const thkOk = checkPositive(c, 'thickness', c.thickness, 'thickness');
        if (!Number.isFinite(c.axialOffset)) {
          push('error', 'non-finite-dimension', `${c.name}: axial offset must be finite.`, { component: c, field: 'axialOffset' });
        }
        if (!Array.isArray(c.points) || c.points.length < 3) {
          push('error', 'fin-planform-invalid', `${c.name}: freeform fin planform needs at least 3 points.`, { component: c, field: 'points' });
          break;
        }
        let pointsFinite = true;
        let maxY = -Infinity;
        let minX = Infinity;
        let maxX = -Infinity;
        for (const pt of c.points) {
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
            pointsFinite = false;
            break;
          }
          if (pt.y > maxY) maxY = pt.y;
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
        }
        if (!pointsFinite) {
          push('error', 'non-finite-dimension', `${c.name}: freeform fin points must be finite.`, { component: c, field: 'points' });
          break;
        }
        const rootChord = maxX - minX;
        const span = maxY;
        if (!(rootChord > 0) || !(span > 0)) {
          push('error', 'fin-planform-invalid', `${c.name}: freeform fin planform must have positive root chord and span.`, { component: c, field: 'points' });
          break;
        }
        checkPartScale(c, 'points', rootChord, 'root chord');
        checkPartScale(c, 'points', span, 'span');
        if (activeTube && Number.isFinite(activeTube.length) && activeTube.length > 0 && rootChord > activeTube.length + EPS) {
          push(
            'error',
            'fin-root-exceeds-tube',
            `${c.name}: root chord (${fmtM(rootChord)}) exceeds host tube '${activeTube.name}' length (${fmtM(activeTube.length)}).`,
            { component: c, field: 'points' },
          );
        }
        if (refDiameter > 0 && span > GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter * refDiameter + EPS) {
          push(
            'warning',
            'extreme-fin-span-ratio',
            `${c.name}: fin span (${fmtM(span)}) exceeds ${GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter}× body diameter (${fmtM(refDiameter)}).`,
            { component: c, field: 'points' },
          );
        }
        if (thkOk) {
          const tOverC = c.thickness / rootChord;
          if (tOverC < GEOMETRY_SANITY_LIMITS.minFinThicknessToChord || tOverC > GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord) {
            push(
              'warning',
              'extreme-fin-thickness-ratio',
              `${c.name}: thickness-to-chord ratio (${(tOverC * 100).toFixed(2)}%) is outside typical ${(GEOMETRY_SANITY_LIMITS.minFinThicknessToChord * 100).toFixed(1)}–${(GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord * 100).toFixed(0)}% range.`,
              { component: c, field: 'thickness' },
            );
          }
        }
        break;
      }

      case 'masscomponent': {
        checkPositive(c, 'mass', c.mass, 'mass');
        checkPositive(c, 'length', c.length, 'length');
        if (!Number.isFinite(c.axialOffset)) {
          push('error', 'non-finite-dimension', `${c.name}: axial offset must be finite.`, { component: c, field: 'axialOffset' });
        }
        if (c.widthM !== undefined) checkPositive(c, 'widthM', c.widthM, 'width');
        if (c.heightM !== undefined) checkPositive(c, 'heightM', c.heightM, 'height');
        break;
      }

      case 'parachute': {
        checkPositive(c, 'diameter', c.diameter, 'diameter');
        checkPositive(c, 'cd', c.cd, 'drag coefficient');
        checkNonNegative(c, 'mass', c.mass, 'mass');
        if (!Number.isFinite(c.axialOffset)) {
          push('error', 'non-finite-dimension', `${c.name}: axial offset must be finite.`, { component: c, field: 'axialOffset' });
        }
        if (c.packedLengthM !== undefined) checkPositive(c, 'packedLengthM', c.packedLengthM, 'packed length');
        if (c.packedDiameterM !== undefined) checkPositive(c, 'packedDiameterM', c.packedDiameterM, 'packed diameter');
        break;
      }

      case 'internal': {
        checkPositive(c, 'length', c.length, 'length');
        if (!Number.isFinite(c.axialOffset)) {
          push('error', 'non-finite-dimension', `${c.name}: axial offset must be finite.`, { component: c, field: 'axialOffset' });
        }
        if (ANNULAR_INTERNAL_PARTS.has(c.part)) {
          const odOk = c.outerDiameter === undefined ? false : checkPositive(c, 'outerDiameter', c.outerDiameter, 'outer diameter');
          const idOk = c.innerDiameter === undefined ? false : checkNonNegative(c, 'innerDiameter', c.innerDiameter, 'inner diameter');
          if (odOk && idOk && c.innerDiameter! >= c.outerDiameter! - EPS) {
            push(
              'error',
              'tube-id-exceeds-od',
              `${c.name}: inner diameter (${fmtMm(c.innerDiameter!)}) must be strictly smaller than outer diameter (${fmtMm(c.outerDiameter!)}).`,
              { component: c, field: 'innerDiameter' },
            );
          }
        } else if (c.mass !== undefined) {
          checkPositive(c, 'mass', c.mass, 'mass');
        }
        break;
      }
    }
  }

  // Whole-vehicle fineness check (L / D).
  const totalLength = totalAxialLengthOf(vehicle);
  if (totalLength > 0 && refDiameter > 0) {
    const fineness = totalLength / refDiameter;
    if (fineness < GEOMETRY_SANITY_LIMITS.minVehicleFineness || fineness > GEOMETRY_SANITY_LIMITS.maxVehicleFineness) {
      push(
        'warning',
        'extreme-vehicle-fineness',
        `Vehicle fineness L/D = ${fineness.toFixed(1)} is outside typical ${GEOMETRY_SANITY_LIMITS.minVehicleFineness}–${GEOMETRY_SANITY_LIMITS.maxVehicleFineness} slender-body range.`,
      );
    }
  }

  // Motor fit check against dedicated inner mount, flagged body-tube mount, or aft body tube fallback.
  if (motor) {
    const innerMount = vehicle.components.find(
      (c): c is InternalComponent => c.type === 'internal' && c.part === 'innertube' && c.isMotorMount === true,
    );
    const bodyMount = vehicle.components.find(
      (c): c is BodyTubeComponent => c.type === 'bodytube' && c.isMotorMount === true,
    );
    const mountComp: InternalComponent | BodyTubeComponent | null = innerMount ?? bodyMount ?? aftTube;

    if (mountComp) {
      const mountBore = mountComp.innerDiameter;
      if (Number.isFinite(motor.diameter) && motor.diameter > 0 && mountBore !== undefined && Number.isFinite(mountBore)) {
        if (motor.diameter > mountBore + EPS) {
          push(
            'error',
            'motor-exceeds-mount-bore',
            `Motor '${motor.designation}' diameter (${fmtMm(motor.diameter)}) exceeds '${mountComp.name}' inner diameter (${fmtMm(mountBore)}).`,
            { component: mountComp, field: 'innerDiameter' },
          );
        }
      }

      if (Number.isFinite(motor.length) && motor.length > 0) {
        const hostTube = mountComp.type === 'internal' ? hostBodyTubeFor(vehicle, mountComp.id) : mountComp;
        const mountLength = Number.isFinite(mountComp.length) && mountComp.length > 0 ? mountComp.length : 0;
        const hostLength = hostTube && Number.isFinite(hostTube.length) && hostTube.length > 0 ? hostTube.length : 0;
        const limitingLength = mountComp.type === 'internal'
          ? Math.max(mountLength, hostLength)
          : hostLength;

        if (limitingLength > 0 && motor.length > limitingLength + EPS) {
          push(
            'error',
            'motor-exceeds-host-length',
            `Motor '${motor.designation}' length (${fmtM(motor.length)}) exceeds host tube '${(hostTube ?? mountComp).name}' length (${fmtM(limitingLength)}).`,
            { component: hostTube ?? mountComp, field: 'length' },
          );
        } else if (totalLength > 0 && motor.length > totalLength + EPS) {
          push(
            'error',
            'motor-exceeds-host-length',
            `Motor '${motor.designation}' length (${fmtM(motor.length)}) exceeds total vehicle length (${fmtM(totalLength)}).`,
            { component: mountComp, field: 'length' },
          );
        }
      }
    } else if (Number.isFinite(motor.length) && totalLength > 0 && motor.length > totalLength + EPS) {
      push(
        'error',
        'motor-exceeds-host-length',
        `Motor '${motor.designation}' length (${fmtM(motor.length)}) exceeds total vehicle length (${fmtM(totalLength)}).`,
      );
    }
  }

  const hasErrors = findings.some((f) => f.severity === 'error');
  const hasWarnings = findings.some((f) => f.severity === 'warning');
  return {
    valid: !hasErrors,
    hasErrors,
    hasWarnings,
    findings,
  };
}

function makeRange(min: number, max: number, step?: number): PartFieldBounds {
  const safeMin = Number.isFinite(min) ? min : 0.001;
  const safeMax = Number.isFinite(max) && max > safeMin ? max : safeMin * 2 + 0.01;
  return step !== undefined ? { min: safeMin, max: safeMax, step } : { min: safeMin, max: safeMax };
}

/**
 * Derive scale-aware soft UI slider min/max bounds for a component from the
 * rocket's overall scale so airframe editors stay physically sensible while
 * allowing explicit typed overrides with warnings.
 */
export function recommendedPartBounds(
  component: RocketComponent,
  vehicle: RocketVehicle,
): PartBoundsMap {
  const rawRefD = referenceDiameterOf(vehicle);
  const D = rawRefD > 0 ? rawRefD : 0.054;
  const rawLen = totalAxialLengthOf(vehicle);
  const L = rawLen > 0 ? rawLen : Math.max(0.5, D * 12);
  const hostTube = hostBodyTubeFor(vehicle, component.id);
  const hostLen = hostTube && Number.isFinite(hostTube.length) && hostTube.length > 0 ? hostTube.length : Math.max(0.2, D * 6);
  const hostId = hostTube && Number.isFinite(hostTube.innerDiameter) && hostTube.innerDiameter > 0
    ? hostTube.innerDiameter
    : Math.max(0.01, D * 0.94);

  switch (component.type) {
    case 'nosecone': {
      const baseD = Number.isFinite(component.baseDiameter) && component.baseDiameter > 0 ? component.baseDiameter : D;
      return {
        length: makeRange(
          Math.max(0.01, baseD * GEOMETRY_SANITY_LIMITS.minNoseFineness),
          Math.min(GEOMETRY_SANITY_LIMITS.maxSinglePartM, baseD * GEOMETRY_SANITY_LIMITS.maxNoseFineness),
          0.005,
        ),
        baseDiameter: makeRange(
          Math.max(0.01, D * 0.25),
          Math.min(2.0, Math.max(D * 3, 0.3)),
          0.001,
        ),
        wallThickness: makeRange(
          0.0005,
          Math.max(0.002, Math.min(0.05, baseD * 0.25)),
          0.0005,
        ),
      };
    }

    case 'bodytube': {
      const od = Number.isFinite(component.outerDiameter) && component.outerDiameter > 0 ? component.outerDiameter : D;
      return {
        length: makeRange(
          Math.max(0.02, od * 0.5),
          Math.min(GEOMETRY_SANITY_LIMITS.maxSinglePartM, Math.max(od * 30, L * 1.5, 2.0)),
          0.005,
        ),
        outerDiameter: makeRange(
          Math.max(0.01, D * 0.25),
          Math.min(2.0, Math.max(D * 3, 0.3)),
          0.001,
        ),
        innerDiameter: makeRange(
          Math.max(0.005, od * 0.5),
          Math.max(0.006, od - 0.0005),
          0.0005,
        ),
      };
    }

    case 'transition': {
      const fore = Number.isFinite(component.foreDiameter) && component.foreDiameter > 0 ? component.foreDiameter : D;
      const aft = Number.isFinite(component.aftDiameter) && component.aftDiameter > 0 ? component.aftDiameter : D * 0.75;
      const maxD = Math.max(fore, aft);
      const minD = Math.min(fore, aft);
      const minLenFor30Deg = Math.abs(fore - aft) / (2 * Math.tan((GEOMETRY_SANITY_LIMITS.maxTransitionHalfAngleDeg * Math.PI) / 180));
      return {
        length: makeRange(
          Math.max(0.01, minLenFor30Deg, maxD * 0.25),
          Math.min(GEOMETRY_SANITY_LIMITS.maxSinglePartM, Math.max(maxD * 8, 1.0)),
          0.005,
        ),
        foreDiameter: makeRange(
          Math.max(0.01, D * 0.35),
          Math.min(2.0, Math.max(D * 3, 0.3)),
          0.001,
        ),
        aftDiameter: makeRange(
          Math.max(0.01, D * 0.35),
          Math.min(2.0, Math.max(D * 3, 0.3)),
          0.001,
        ),
        wallThickness: makeRange(
          0.0005,
          Math.max(0.002, Math.min(0.05, minD * 0.25)),
          0.0005,
        ),
      };
    }

    case 'trapezoidfinset': {
      const rc = Number.isFinite(component.rootChord) && component.rootChord > 0 ? component.rootChord : Math.min(hostLen, D * 2);
      const minRc = Math.min(hostLen * 0.5, Math.max(0.01, D * 0.3));
      const maxRc = Math.max(minRc + 0.01, Math.min(hostLen, Math.max(D * 6, rc * 1.5)));
      return {
        finCount: makeRange(3, 8, 1),
        rootChord: makeRange(minRc, maxRc, 0.002),
        tipChord: makeRange(0, Math.max(0.02, Math.min(hostLen, rc * 1.5)), 0.002),
        span: makeRange(
          Math.max(0.01, D * 0.25),
          Math.min(GEOMETRY_SANITY_LIMITS.maxSinglePartM, Math.max(D * GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter, 0.1)),
          0.002,
        ),
        sweepLength: makeRange(-Math.max(0.05, rc), Math.max(0.1, rc * 2.5), 0.002),
        thickness: makeRange(
          Math.max(0.0005, rc * GEOMETRY_SANITY_LIMITS.minFinThicknessToChord),
          Math.max(0.004, Math.min(0.05, rc * GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord)),
          0.0005,
        ),
        axialOffset: makeRange(0, Math.max(0.01, hostLen - Math.min(hostLen * 0.95, rc)), 0.002),
      };
    }

    case 'ellipticalfinset': {
      const rc = Number.isFinite(component.rootChord) && component.rootChord > 0 ? component.rootChord : Math.min(hostLen, D * 2);
      const minRc = Math.min(hostLen * 0.5, Math.max(0.01, D * 0.3));
      const maxRc = Math.max(minRc + 0.01, Math.min(hostLen, Math.max(D * 6, rc * 1.5)));
      return {
        finCount: makeRange(3, 8, 1),
        rootChord: makeRange(minRc, maxRc, 0.002),
        span: makeRange(
          Math.max(0.01, D * 0.25),
          Math.min(GEOMETRY_SANITY_LIMITS.maxSinglePartM, Math.max(D * GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter, 0.1)),
          0.002,
        ),
        thickness: makeRange(
          Math.max(0.0005, rc * GEOMETRY_SANITY_LIMITS.minFinThicknessToChord),
          Math.max(0.004, Math.min(0.05, rc * GEOMETRY_SANITY_LIMITS.maxFinThicknessToChord)),
          0.0005,
        ),
        axialOffset: makeRange(0, Math.max(0.01, hostLen - Math.min(hostLen * 0.95, rc)), 0.002),
      };
    }

    case 'freeformfinset': {
      return {
        finCount: makeRange(3, 8, 1),
        thickness: makeRange(0.0005, Math.max(0.004, Math.min(0.05, D * 0.25)), 0.0005),
        axialOffset: makeRange(0, Math.max(0.01, hostLen), 0.002),
      };
    }

    case 'masscomponent': {
      return {
        mass: makeRange(0.001, Math.max(5, D * 100), 0.01),
        length: makeRange(0.005, Math.max(0.05, hostLen), 0.005),
        axialOffset: makeRange(0, Math.max(0.01, hostLen), 0.005),
      };
    }

    case 'parachute': {
      return {
        diameter: makeRange(Math.max(0.1, D * 2), Math.min(10, Math.max(D * 40, 1.5)), 0.02),
        cd: makeRange(0.5, 2.2, 0.05),
        mass: makeRange(0.001, Math.max(2, D * 40), 0.005),
        axialOffset: makeRange(0, Math.max(0.01, hostLen), 0.005),
      };
    }

    case 'internal': {
      const odMax = Math.max(0.01, hostId);
      const currentOd = component.outerDiameter !== undefined && Number.isFinite(component.outerDiameter) && component.outerDiameter > 0
        ? Math.min(odMax, component.outerDiameter)
        : odMax;
      return {
        length: makeRange(0.002, Math.max(0.05, hostLen), 0.002),
        outerDiameter: makeRange(0.005, odMax, 0.001),
        innerDiameter: makeRange(0, Math.max(0.004, currentOd - 0.0005), 0.0005),
        axialOffset: makeRange(0, Math.max(0.01, hostLen), 0.005),
      };
    }
  }
}
