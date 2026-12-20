/**
 * Astraea Solid Propellant Grain Regression (geometry lane).
 *
 * Webbed sampling of the analytic grain geometries (docs/grain-geometry-
 * survey.md, C10 build set): BATES (cylindrical core), star (analytic
 * perimeter approximation), end burner (constant disc), rod & tube (two
 * concentric circles), moon burner (offset circle, then circle∩case
 * crescent), and C-slot (grown core circle plus receding slot walls). At
 * each burned web depth the open port area, instantaneous burning surface,
 * and remaining propellant volume are computed from exact (piecewise)
 * analytic geometry. The star uses
 *     P = 2*pi*valleyRadius + 2*points*(outerRadius - valleyRadius)
 * (tip of each star point reaches the outer case). Web depth advances by
 * `webStep` meters per sample starting at zero; the burn-rate coefficient is
 * the constant linear burn rate (m/s) of the Saint-Robert's-law
 * r = a*Pc^n restricted to n = 0, i.e. the per-step time increment is
 * webStep/burnRateCoeff and the rate feeds chamberPressure directly.
 *
 * IMPORTANT: `burnRateCoeff` is a VALIDATED, time-axis-only input. The
 * geometry trace returned by the regress* functions is a function of the
 * burned web depth only — portArea, burnArea and volumeRemaining are computed
 * purely from geometry and do NOT depend on burnRateCoeff. The coefficient
 * only maps web depth to a wall-clock time increment (webStep/burnRateCoeff);
 * it never alters the shape or scale of the geometry trace.
 *
 * SI throughout: meters, meters^2, meters^3, and (chamberPressure) Pa.
 * Fail-closed: every geometry/ballistics input is validated; non-finite or
 * non-positive values throw RangeError, and chamberPressure additionally
 * throws on a non-finite/overflow result.
 */

/** BATES (cylindrical core) grain geometry. */
export interface BatesGrain {
  outerDiameter: number; // m
  length: number; // m
  coreDiameter: number; // m, central bore diameter
  inhibitedEnds: boolean; // true: end faces coated, only the core surface burns
}

/** Star grain geometry; star points reach from the valley radius to the case. */
export interface StarGrain {
  outerDiameter: number; // m
  length: number; // m
  points: number; // number of star points, integer >= 3
  valleyRadius: number; // m, radius of the valley circle between star points
}

/** One geometry sample per burned web depth. */
export interface GrainRegressionTrace {
  webBurned: number[]; // m, per-sample burned web, starts at 0
  portArea: number[]; // m^2, open bore cross-section at that web
  burnArea: number[]; // m^2, instantaneous burning surface at that web
  volumeRemaining: number[]; // m^3, propellant volume left at that web
}

function requirePositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`grain regression: ${name} must be finite and > 0, got ${value}`);
  }
}

/**
 * Hard cap on web regression sample count to prevent unbounded allocation
 * or event-loop starvation when a caller passes a tiny `webStep`.
 */
export const MAX_WEB_SAMPLES = 20_000;

/**
 * Web depths at which geometry is sampled: 0, webStep, 2*webStep, ... plus a
 * final sample clamped exactly onto the full web so the trace always reaches
 * burnout (remaining volume 0).
 */
function webSamples(maxWeb: number, webStep: number): number[] {
  const rawCount = Math.ceil(maxWeb / webStep);
  const sampleCount = Math.max(1, rawCount) + 1;
  if (!Number.isFinite(rawCount) || sampleCount > MAX_WEB_SAMPLES) {
    throw new RangeError(
      `grain regression: webStep (${webStep} m) yields ${sampleCount} samples for maxWeb ${maxWeb} m (exceeds cap of ${MAX_WEB_SAMPLES}); increase webStep`,
    );
  }
  const count = Math.max(1, rawCount);
  const samples: number[] = new Array(sampleCount);
  for (let i = 0; i <= count; i++) {
    const w = i * webStep;
    samples[i] = w < maxWeb ? w : maxWeb;
  }
  return samples;
}

/**
 * Samples a Bates grain every `webStep` meters of burned web. The burning
 * surface is the bore lateral wall plus, unless the ends are inhibited, both
 * annular end faces; the outer surface is always case-bonded/inhibited. Full
 * web is (outerDiameter - coreDiameter)/2.
 *
 * @param burnRateCoeff constant linear burn rate in m/s (used for the
 *   per-step time increment webStep/burnRateCoeff and for chamberPressure)
 */
export function regressBates(
  grain: BatesGrain,
  webStep: number,
  burnRateCoeff: number,
): GrainRegressionTrace {
  requirePositive(webStep, 'webStep');
  requirePositive(burnRateCoeff, 'burnRateCoeff');
  requirePositive(grain.outerDiameter, 'grain.outerDiameter');
  requirePositive(grain.coreDiameter, 'grain.coreDiameter');
  requirePositive(grain.length, 'grain.length');
  if (grain.outerDiameter <= grain.coreDiameter) {
    throw new RangeError(
      `grain regression: outerDiameter must exceed coreDiameter, got ${grain.outerDiameter} <= ${grain.coreDiameter}`,
    );
  }

  const outerR = grain.outerDiameter / 2;
  const coreR = grain.coreDiameter / 2;
  const radialWeb = outerR - coreR;
  const maxWeb = grain.inhibitedEnds ? radialWeb : Math.min(radialWeb, grain.length / 2);
  const ws = webSamples(maxWeb, webStep);
  const count = ws.length;

  const webBurned: number[] = new Array(count);
  const portArea: number[] = new Array(count);
  const burnArea: number[] = new Array(count);
  const volumeRemaining: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const w = ws[i];
    const coreRw = Math.min(outerR, coreR + w);
    const portR2 = coreRw * coreRw;
    const annulusArea = Math.max(0, Math.PI * (outerR * outerR - portR2));
    const currentLen = grain.inhibitedEnds ? grain.length : Math.max(0, grain.length - 2 * w);
    webBurned[i] = w;
    portArea[i] = Math.PI * portR2;
    burnArea[i] =
      currentLen > 0
        ? 2 * Math.PI * coreRw * currentLen + (grain.inhibitedEnds ? 0 : 2 * annulusArea)
        : 0;
    volumeRemaining[i] = annulusArea * currentLen;
  }
  volumeRemaining[count - 1] = 0;

  return { webBurned, portArea, burnArea, volumeRemaining };
}

/**
 * Samples a star grain every `webStep` meters of burned web using the
 * analytic perimeter approximation
 *     P(w) = 2*pi*(valleyRadius + w) + 2*points*(outerRadius - valleyRadius - w)
 * i.e. a circle expanding from the valley radius plus N radial point sides
 * eroding toward the case at the same rate. The bore cross-section is
 * approximated as the circle of radius (valleyRadius + w). Full web is
 * (outerDiameter/2 - valleyRadius): the star points reach the case at
 * ignition and the grain is consumed when the circle reaches the case.
 *
 * @param burnRateCoeff constant linear burn rate in m/s (per-step time
 *   increment webStep/burnRateCoeff; feeds chamberPressure)
 */
export function regressStar(
  grain: StarGrain,
  webStep: number,
  burnRateCoeff: number,
): GrainRegressionTrace {
  requirePositive(webStep, 'webStep');
  requirePositive(burnRateCoeff, 'burnRateCoeff');
  requirePositive(grain.outerDiameter, 'grain.outerDiameter');
  requirePositive(grain.length, 'grain.length');
  requirePositive(grain.valleyRadius, 'grain.valleyRadius');
  if (!Number.isInteger(grain.points) || grain.points < 3) {
    throw new RangeError(`grain regression: points must be an integer >= 3, got ${grain.points}`);
  }

  const outerR = grain.outerDiameter / 2;
  if (outerR <= grain.valleyRadius) {
    throw new RangeError(
      `grain regression: outerDiameter/2 must exceed valleyRadius, got ${outerR} <= ${grain.valleyRadius}`,
    );
  }
  const maxWeb = outerR - grain.valleyRadius;
  const ws = webSamples(maxWeb, webStep);
  const count = ws.length;

  const webBurned: number[] = new Array(count);
  const portArea: number[] = new Array(count);
  const burnArea: number[] = new Array(count);
  const volumeRemaining: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const w = ws[i];
    const burnedR = grain.valleyRadius + w;
    const portR2 = burnedR * burnedR;
    const perimeter = 2 * Math.PI * burnedR + 2 * grain.points * (outerR - burnedR);
    webBurned[i] = w;
    portArea[i] = Math.PI * portR2;
    burnArea[i] = perimeter * grain.length;
    volumeRemaining[i] = Math.PI * (outerR * outerR - portR2) * grain.length;
  }

  return { webBurned, portArea, burnArea, volumeRemaining };
}

/**
 * Samples an end-burning grain every `webStep` meters of burned web. The
 * grain is a solid right cylinder whose aft face is the single burning
 * surface; the lateral surface and the other end face are inhibited. The
 * burning face is a disc of constant area pi*(outerDiameter/2)^2 for the
 * whole burn (a perfectly flat trace) and there is no port, so portArea is
 * zero at every sample. Full web is the grain length: the flame front
 * travels down the axis and the grain is consumed at w = length. This is
 * the Warp9-style long-burn geometry (AeroTech I49/G69/I59, sugar EX
 * motors): constant disc area is neutral and the web is the longest one a
 * grain can offer.
 *
 * @param outerDiameter grain diameter (m)
 * @param length grain length (m); equals the full web
 * @param webStep web sampling interval (m)
 * @param burnRateCoeff constant linear burn rate in m/s (used for the
 *   per-step time increment webStep/burnRateCoeff and for chamberPressure)
 */
export function regressEndBurner(
  outerDiameter: number,
  length: number,
  webStep: number,
  burnRateCoeff: number,
): GrainRegressionTrace {
  requirePositive(webStep, 'webStep');
  requirePositive(burnRateCoeff, 'burnRateCoeff');
  requirePositive(outerDiameter, 'outerDiameter');
  requirePositive(length, 'length');

  const outerR = outerDiameter / 2;
  const faceArea = Math.PI * outerR * outerR;
  const ws = webSamples(length, webStep);
  const count = ws.length;

  const webBurned: number[] = new Array(count);
  const portArea: number[] = new Array(count);
  const burnArea: number[] = new Array(count);
  const volumeRemaining: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const w = ws[i];
    webBurned[i] = w;
    portArea[i] = 0;
    burnArea[i] = faceArea;
    volumeRemaining[i] = faceArea * (length - w);
  }
  // The last sample IS burnout (webSamples clamps onto the full web): exact
  // zero in the model, so pin it against float cancellation noise.
  volumeRemaining[count - 1] = 0;

  return { webBurned, portArea, burnArea, volumeRemaining };
}

/**
 * Samples a rod-and-tube grain every `webStep` meters of burned web. A
 * case-bonded propellant tube burns on its inner bore (radius grows) while a
 * central solid rod burns on its outer surface (radius shrinks) — two
 * concentric circles regressing at the same linear rate; ends are inhibited
 * (lateral surfaces only). While the rod lasts the combined perimeter
 *     2*pi*L*((coreR + w) + (rodR - w)) = 2*pi*L*(coreR + rodR)
 * is exactly constant, so the burn is perfectly neutral, and the port is the
 * annular gap between bore and rod. Full web is
 * (outerDiameter - coreDiameter)/2: the tube reaches the case. rodDiameter
 * must not exceed the tube web (outerDiameter - coreDiameter) so that rod and
 * tube burn out together and the grain is fully consumed — matched webs, as
 * in Nakka's Paradigm.
 *
 * @param burnRateCoeff constant linear burn rate in m/s (per-step time
 *   increment webStep/burnRateCoeff; feeds chamberPressure)
 */
export function regressRodTube(
  outerDiameter: number,
  length: number,
  coreDiameter: number,
  rodDiameter: number,
  webStep: number,
  burnRateCoeff: number,
): GrainRegressionTrace {
  requirePositive(webStep, 'webStep');
  requirePositive(burnRateCoeff, 'burnRateCoeff');
  requirePositive(outerDiameter, 'outerDiameter');
  requirePositive(coreDiameter, 'coreDiameter');
  requirePositive(rodDiameter, 'rodDiameter');
  requirePositive(length, 'length');
  if (outerDiameter <= coreDiameter) {
    throw new RangeError(
      `grain regression: outerDiameter must exceed coreDiameter, got ${outerDiameter} <= ${coreDiameter}`,
    );
  }
  if (coreDiameter <= rodDiameter) {
    throw new RangeError(
      `grain regression: coreDiameter must exceed rodDiameter, got ${coreDiameter} <= ${rodDiameter}`,
    );
  }
  if (rodDiameter > outerDiameter - coreDiameter) {
    throw new RangeError(
      `grain regression: rodDiameter must fit in the tube web (<= outerDiameter - coreDiameter), got ${rodDiameter} > ${outerDiameter - coreDiameter}`,
    );
  }

  const outerR = outerDiameter / 2;
  const coreR = coreDiameter / 2;
  const rodR = rodDiameter / 2;
  const maxWeb = outerR - coreR;
  const ws = webSamples(maxWeb, webStep);
  const count = ws.length;

  const webBurned: number[] = new Array(count);
  const portArea: number[] = new Array(count);
  const burnArea: number[] = new Array(count);
  const volumeRemaining: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const w = ws[i];
    const boreR = coreR + w;
    const rodRem = Math.max(rodR - w, 0);
    const boreArea = Math.PI * boreR * boreR;
    const rodArea = Math.PI * rodRem * rodRem;
    webBurned[i] = w;
    portArea[i] = Math.min(boreArea - rodArea, Math.PI * outerR * outerR);
    burnArea[i] = 2 * Math.PI * (boreR + rodRem) * length;
    volumeRemaining[i] = (Math.PI * (outerR * outerR - boreR * boreR) + rodArea) * length;
  }
  // The last sample IS burnout (webSamples clamps onto the full web): exact
  // zero in the model, so pin it against float cancellation noise.
  volumeRemaining[count - 1] = 0;

  return { webBurned, portArea, burnArea, volumeRemaining };
}

/**
 * Samples a moon-burner (offset-core) grain every `webStep` meters of burned
 * web. The port is a circle of radius coreDiameter/2 whose center is offset
 * `offset` from the case axis. It regresses concentrically until it contacts
 * the case, then the case clips it and the leftover port rim is the arc of
 * the grown circle that lies inside the case (the crescent). The burn
 * surface is the port rim only, so the trace is progressive (2*pi*L*r) up to
 * the contact web and regressive (the shrinking inside-arc) after it — the
 * surveyed "hump". Approximation, documented: end faces are inhibited; the
 * exposed case arc and the corner slivers where the port circle crosses the
 * case carry no burning surface (they are gone-or-case the instant the
 * circle contacts the case). Full web is (outerDiameter/2 + offset -
 * coreDiameter/2): the far side of the case is consumed last. offset is
 * required to leave the initial port fully inside the case
 * (offset + coreDiameter/2 <= outerDiameter/2).
 *
 * @param burnRateCoeff constant linear burn rate in m/s (per-step time
 *   increment webStep/burnRateCoeff; feeds chamberPressure)
 */
export function regressMoonBurner(
  outerDiameter: number,
  length: number,
  coreDiameter: number,
  offset: number,
  webStep: number,
  burnRateCoeff: number,
): GrainRegressionTrace {
  requirePositive(webStep, 'webStep');
  requirePositive(burnRateCoeff, 'burnRateCoeff');
  requirePositive(outerDiameter, 'outerDiameter');
  requirePositive(coreDiameter, 'coreDiameter');
  requirePositive(offset, 'offset');
  requirePositive(length, 'length');
  if (outerDiameter <= coreDiameter) {
    throw new RangeError(
      `grain regression: outerDiameter must exceed coreDiameter, got ${outerDiameter} <= ${coreDiameter}`,
    );
  }
  const outerR = outerDiameter / 2;
  const coreR = coreDiameter / 2;
  if (offset + coreR > outerR) {
    throw new RangeError(
      `grain regression: offset + coreDiameter/2 must not exceed outerDiameter/2 (port starts inside the case), got ${offset} + ${coreR} > ${outerR}`,
    );
  }

  const maxWeb = outerR + offset - coreR;
  const ws = webSamples(maxWeb, webStep);
  const count = ws.length;

  const webBurned: number[] = new Array(count);
  const portArea: number[] = new Array(count);
  const burnArea: number[] = new Array(count);
  const volumeRemaining: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const w = ws[i];
    const r = coreR + w; // grown port radius
    const contactWeb = outerR - offset - coreR; // case contact at r = outerR - offset
    const free = w <= contactWeb;
    let rimArc: number;
    let lensArea: number;
    if (free) {
      rimArc = 2 * Math.PI * r;
      lensArea = Math.PI * r * r;
    } else {
      // Circle of radius r, center offset d from the case center, clipped by
      // the case circle of radius outerR. Let sigma be the half-angle of the
      // port rim arc that lies OUTSIDE the case. sin^2(sigma/2) = (1+C)/2
      // with C = cos of the inside half-angle, evaluated in asin form:
      // acos is ill-conditioned at the tangency (C -> -1) and would inflate
      // a 1-ulp roundoff into a macroscopic arc error on the first contact
      // sample. Rim = (2*pi - 2*sigma)*r, and the crescent lens uses the
      // inside half-angle (pi - sigma).
      const cosCut = (r * r + offset * offset - outerR * outerR) / (2 * offset * r);
      const sigmaHalved = Math.asin(Math.sqrt(Math.max(0, (1 + Math.max(-1, Math.min(1, cosCut))) / 2)));
      const sigma = 2 * sigmaHalved;
      rimArc = 2 * r * (Math.PI - sigma);
      // Lens area of the two-circle intersection (crescent): standard
      // closed form, clamped for tangency numerics.
      const a1 = r * r * (Math.PI - sigma);
      const a2 =
        outerR *
        outerR *
        Math.acos(Math.max(-1, Math.min(1, (offset * offset + outerR * outerR - r * r) / (2 * offset * outerR))));
      const a3 =
        0.5 *
        Math.sqrt(
          Math.max(0, (-offset + r + outerR) * (offset + r - outerR) * (offset - r + outerR) * (offset + r + outerR)),
        );
      lensArea = a1 + a2 - a3;
    }
    webBurned[i] = w;
    portArea[i] = Math.min(lensArea, Math.PI * outerR * outerR);
    burnArea[i] = rimArc * length;
    volumeRemaining[i] = Math.max(0, Math.PI * outerR * outerR - portArea[i]) * length;
  }
  // The last sample IS burnout (webSamples clamps onto the full web): exact
  // zero in the model, so pin it against float cancellation noise.
  volumeRemaining[count - 1] = 0;

  return { webBurned, portArea, burnArea, volumeRemaining };
}

/**
 * Samples a C-slot ("C" grain) every `webStep` meters of burned web. The
 * grain is a case-bonded cylinder of radius outerDiameter/2 with a circular
 * core (coreDiameter) and a rectangular slot of width slotWidth cut through
 * from the core to the case along one radius — the AeroTech hobbyline
 * "slotted" geometry. Model, per docs/internal/grain-geometry-survey.md (lines and
 * circular arcs): the core circle grows and the slot walls recede as
 * parallel lines. In the exact parallel-curve construction the convex
 * corner-rounding arcs of the survey's verbal model are absorbed: the grown
 * core circle swallows the mouth corners and the case clips the wall ends,
 * so the burning perimeter is the grown core circle minus its slot mouth,
 * plus the two slot walls
 *     P(w) = (2*pi - 2*theta)*rho + 2*(sqrt(R^2-h^2) - sqrt(rho^2-h^2))
 * with rho = coreR + w, h = slotWidth/2 + w, sin(theta) = h/rho, R =
 * outerRadius. Ends are inhibited; slotWidth must be smaller than
 * coreDiameter (the slot opens out of the core circle). Character surveyed
 * from TRF: a small ignition spike then a continuous (mildly regressive)
 * decrease for thick-web hobby grains. Full web is (outerDiameter -
 * coreDiameter)/2.
 *
 * @param burnRateCoeff constant linear burn rate in m/s (per-step time
 *   increment webStep/burnRateCoeff; feeds chamberPressure)
 */
export function regressCSlot(
  outerDiameter: number,
  length: number,
  coreDiameter: number,
  slotWidth: number,
  webStep: number,
  burnRateCoeff: number,
): GrainRegressionTrace {
  requirePositive(webStep, 'webStep');
  requirePositive(burnRateCoeff, 'burnRateCoeff');
  requirePositive(outerDiameter, 'outerDiameter');
  requirePositive(coreDiameter, 'coreDiameter');
  requirePositive(slotWidth, 'slotWidth');
  requirePositive(length, 'length');
  if (coreDiameter >= outerDiameter) {
    throw new RangeError(
      `grain regression: coreDiameter must be smaller than outerDiameter, got ${coreDiameter} >= ${outerDiameter}`,
    );
  }
  if (slotWidth >= coreDiameter) {
    throw new RangeError(
      `grain regression: slotWidth must be smaller than coreDiameter, got ${slotWidth} >= ${coreDiameter}`,
    );
  }

  const outerR = outerDiameter / 2;
  const coreR = coreDiameter / 2;
  const slotHalf = slotWidth / 2;
  const maxWeb = outerR - coreR;
  const ws = webSamples(maxWeb, webStep);
  const count = ws.length;

  const webBurned: number[] = new Array(count);
  const portArea: number[] = new Array(count);
  const burnArea: number[] = new Array(count);
  const volumeRemaining: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const w = ws[i];
    const rho = coreR + w; // grown core radius
    const h = slotHalf + w; // grown slot half-width
    const xCore = Math.sqrt(rho * rho - h * h); // wall inner end on the grown core
    const xWall = Math.sqrt(outerR * outerR - h * h); // wall outer end on the case
    const theta = Math.asin(Math.min(1, h / rho));
    webBurned[i] = w;
    burnArea[i] = (2 * (Math.PI - 2 * theta) * rho + 2 * (xWall - xCore)) * length;
    // Area of the open region (grown core disc UNION widened slot, clipped
    // to the case): disc area plus the slot wedge beyond the mouth minus the
    // mouth chamfer where disc and slot overlap. Cancels to exactly pi*R^2
    // at burnout.
    const port =
      Math.PI * rho * rho +
      h * xWall +
      outerR * outerR * Math.asin(Math.min(1, h / outerR)) -
      h * xCore -
      rho * rho * theta;
    portArea[i] = Math.min(port, Math.PI * outerR * outerR);
    volumeRemaining[i] = Math.max(0, Math.PI * outerR * outerR - portArea[i]) * length;
  }
  // The last sample IS burnout (webSamples clamps onto the full web): exact
  // zero in the model, so pin it against float cancellation noise.
  volumeRemaining[count - 1] = 0;

  return { webBurned, portArea, burnArea, volumeRemaining };
}

/**
 * Equilibrium chamber pressure (Pa) of the quasi-steady mass balance
 * m_dot = rho * A_b * r, Pc = m_dot * c* / A_t. The mass flow is open-closed:
 * burn rate r is supplied as the instantaneous linear regression rate.
 *
 * @param burnArea burning surface area (m^2)
 * @param burnRate linear burn rate (m/s) at that surface
 * @param propDensity propellant density (kg/m^3)
 * @param cstar characteristic velocity c* (m/s)
 * @param throatArea nozzle throat area (m^2)
 */
export function chamberPressure(
  burnArea: number,
  burnRate: number,
  propDensity: number,
  cstar: number,
  throatArea: number,
): number {
  requirePositive(burnArea, 'burnArea');
  requirePositive(burnRate, 'burnRate');
  requirePositive(propDensity, 'propDensity');
  requirePositive(cstar, 'cstar');
  requirePositive(throatArea, 'throatArea');
  const massFlow = propDensity * burnArea * burnRate; // kg/s
  const pc = (massFlow * cstar) / throatArea; // Pa
  // Fail-closed on the result, not just the inputs: an intermediate overflow
  // (finite inputs, non-finite product) or an over-wide pressure must throw
  // rather than silently emit an incoherent value.
  if (!Number.isFinite(pc) || pc <= 0) {
    throw new RangeError(
      `grain regression: chamberPressure produced a non-finite or non-positive result (${pc} Pa) from finite positive inputs`,
    );
  }
  return pc;
}

// ---------------------------------------------------------------------------
// 2.1 Pressure-coupled Saint-Robert BATES ballistics (r = a * Pc^n)
// ---------------------------------------------------------------------------

const INCH_TO_M = 0.0254;
const PSI_TO_PA = 6894.757293168;
const STANDARD_GRAVITY = 9.80665;
const DEFAULT_AMBIENT_PRESSURE_PA = 101325;

/**
 * Convert a Saint-Robert burn-rate coefficient from mm/(s·MPa^n) to SI m/(s·Pa^n).
 */
export function saintRobertSiFromMmPerSecMpaN(aMmPerSecMpaN: number, exponentN: number): number {
  requirePositive(aMmPerSecMpaN, 'aMmPerSecMpaN');
  requireSaintRobertExponent(exponentN);
  return aMmPerSecMpaN * 1e-3 * Math.pow(1e-6, exponentN);
}

/**
 * Convert a Saint-Robert burn-rate coefficient from in/(s·psi^n) to SI m/(s·Pa^n).
 */
export function saintRobertSiFromImperial(aInPerSecPsiN: number, exponentN: number): number {
  requirePositive(aInPerSecPsiN, 'aInPerSecPsiN');
  requireSaintRobertExponent(exponentN);
  return aInPerSecPsiN * INCH_TO_M * Math.pow(PSI_TO_PA, -exponentN);
}

function requireSaintRobertExponent(n: number): void {
  if (!Number.isFinite(n) || n < 0 || n >= 1) {
    throw new RangeError(
      `grain regression: Saint-Robert burnRateExponent n must satisfy 0 <= n < 1 for stable pressure equilibrium, got ${n}`,
    );
  }
}

function requireUnitEfficiency(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new RangeError(`grain regression: ${name} must be finite in (0, 1], got ${value}`);
  }
}

/**
 * Quasi-steady equilibrium chamber pressure (Pa) for Saint-Robert's burn-rate law
 * `r = a * Pc^n` coupled to choked nozzle mass balance:
 *
 *   rho_p * A_b * a * Pc^n = Pc * A_t / (eta_cstar * c*)
 *   => Pc = (a * rho_p * (A_b / A_t) * eta_cstar * c*)^(1 / (1 - n))
 *
 * Strictly requires `0 <= n < 1` (n >= 1 is dynamically unstable in a fixed-throat
 * solid rocket motor and fails closed with RangeError).
 */
export function coupledChamberPressure(
  burnArea: number,
  throatArea: number,
  propDensity: number,
  cstar: number,
  burnRateCoeffSi: number,
  burnRateExponent: number,
  cstarEfficiency: number = 1.0,
): number {
  requirePositive(burnArea, 'burnArea');
  requirePositive(throatArea, 'throatArea');
  requirePositive(propDensity, 'propDensity');
  requirePositive(cstar, 'cstar');
  requirePositive(burnRateCoeffSi, 'burnRateCoeffSi');
  requireSaintRobertExponent(burnRateExponent);
  requireUnitEfficiency(cstarEfficiency, 'cstarEfficiency');

  const kn = burnArea / throatArea;
  const base = burnRateCoeffSi * propDensity * kn * cstar * cstarEfficiency;
  const pc = Math.pow(base, 1 / (1 - burnRateExponent));
  if (!Number.isFinite(pc) || pc <= 0) {
    throw new RangeError(
      `grain regression: coupledChamberPressure produced a non-finite or non-positive result (${pc} Pa)`,
    );
  }
  return pc;
}

export interface NozzleExpansionResult {
  exitMach: number;
  exitPressurePa: number;
  cfIdeal: number;
  cfVacuum: number;
  flowSeparationRisk: boolean; // Summerfield criterion: Pe < 0.4 * Pa
}

/**
 * Supersonic 1D isentropic nozzle expansion solution for a given specific heat
 * ratio `gamma > 1` and expansion ratio `Ae / At >= 1`.
 */
export function isentropicNozzleExpansion(
  gamma: number,
  expansionRatio: number,
  chamberPressurePa: number,
  ambientPressurePa: number = DEFAULT_AMBIENT_PRESSURE_PA,
): NozzleExpansionResult {
  if (!Number.isFinite(gamma) || gamma <= 1) {
    throw new RangeError(`grain regression: gamma must be finite and > 1, got ${gamma}`);
  }
  if (!Number.isFinite(expansionRatio) || expansionRatio < 1) {
    throw new RangeError(
      `grain regression: expansionRatio must be finite and >= 1, got ${expansionRatio}`,
    );
  }
  requirePositive(chamberPressurePa, 'chamberPressurePa');
  if (!Number.isFinite(ambientPressurePa) || ambientPressurePa < 0) {
    throw new RangeError(
      `grain regression: ambientPressurePa must be finite and >= 0, got ${ambientPressurePa}`,
    );
  }

  const gp1 = gamma + 1;
  const gm1 = gamma - 1;
  const areaExp = gp1 / (2 * gm1);

  const areaRatioAtMach = (m: number): number =>
    (1 / m) * Math.pow((2 / gp1) * (1 + 0.5 * gm1 * m * m), areaExp);

  let exitMach = 1.0;
  if (expansionRatio > 1 + 1e-12) {
    let lo = 1.0;
    let hi = 2.0;
    while (areaRatioAtMach(hi) < expansionRatio && hi < 200) {
      hi *= 2;
    }
    if (areaRatioAtMach(hi) < expansionRatio) {
      throw new RangeError(
        `grain regression: expansionRatio ${expansionRatio} exceeds supersonic Mach bracket`,
      );
    }
    for (let iter = 0; iter < 100; iter++) {
      const mid = 0.5 * (lo + hi);
      const ar = areaRatioAtMach(mid);
      if (Math.abs(ar - expansionRatio) <= 1e-12 * expansionRatio) {
        exitMach = mid;
        break;
      }
      if (ar < expansionRatio) lo = mid;
      else hi = mid;
      exitMach = mid;
    }
  }

  const peOverPc = Math.pow(1 + 0.5 * gm1 * exitMach * exitMach, -gamma / gm1);
  const exitPressurePa = chamberPressurePa * peOverPc;
  const gammaFactor =
    ((2 * gamma * gamma) / gm1) * Math.pow(2 / gp1, gp1 / gm1);
  const momentumTerm = Math.sqrt(Math.max(0, gammaFactor * (1 - Math.pow(peOverPc, gm1 / gamma))));
  const cfVacuum = momentumTerm + peOverPc * expansionRatio;
  const cfIdeal = Math.max(0, momentumTerm + ((exitPressurePa - ambientPressurePa) / chamberPressurePa) * expansionRatio);

  return {
    exitMach,
    exitPressurePa,
    cfIdeal,
    cfVacuum,
    flowSeparationRisk: ambientPressurePa > 0 && exitPressurePa < 0.4 * ambientPressurePa,
  };
}

export interface CoupledBatesPropellantPreset {
  id: 'apcp_standard' | 'knsu' | 'kndx';
  label: string;
  source: string;
  burnRateCoeffSi: number; // m / (s * Pa^n)
  burnRateCoeffMmMpa: number; // mm / (s * MPa^n) for human display/input
  burnRateExponent: number; // dimensionless n in [0, 1)
  propDensity: number; // kg/m^3
  cstar: number; // m/s (theoretical)
  gamma: number; // chamber/effective specific heat ratio
  cstarEfficiency: number; // typical combustion efficiency eta_c*
  cfEfficiency: number; // typical nozzle efficiency eta_Cf
}

/**
 * Curated solid-propellant presets sourced from OpenMotor and Richard Nakka's
 * experimental solid rocket propellant characterization (2.1 Labs cross-check).
 */
export const COUPLED_BATES_PRESETS: Record<
  CoupledBatesPropellantPreset['id'],
  CoupledBatesPropellantPreset
> = {
  apcp_standard: {
    id: 'apcp_standard',
    label: 'APCP Composite (68/18/14)',
    source: 'Standard AP/Al/HTPB composite (OpenMotor / BurnSim baseline)',
    burnRateCoeffMmMpa: 6.49, // ~0.036 in/(s*psi^0.35)
    burnRateCoeffSi: saintRobertSiFromMmPerSecMpaN(6.49, 0.35),
    burnRateExponent: 0.35,
    propDensity: 1750,
    cstar: 1545,
    gamma: 1.18,
    cstarEfficiency: 0.95,
    cfEfficiency: 0.94,
  },
  knsu: {
    id: 'knsu',
    label: 'KNSU (65/35 Sucrose)',
    source: 'Nakka KNSU characterization (0.1–10 MPa) / OpenMotor KNSU',
    burnRateCoeffMmMpa: 8.26,
    burnRateCoeffSi: saintRobertSiFromMmPerSecMpaN(8.26, 0.319),
    burnRateExponent: 0.319,
    propDensity: 1795, // 95% of 1889 kg/m^3 TMD
    cstar: 918,
    gamma: 1.133,
    cstarEfficiency: 0.95,
    cfEfficiency: 0.95,
  },
  kndx: {
    id: 'kndx',
    label: 'KNDX (65/35 Dextrose)',
    source: 'Nakka KNDX characterization / OpenMotor KNDX',
    burnRateCoeffMmMpa: 5.13,
    burnRateCoeffSi: saintRobertSiFromMmPerSecMpaN(5.13, 0.222),
    burnRateExponent: 0.222,
    propDensity: 1785, // 95% of 1879 kg/m^3 TMD
    cstar: 912,
    gamma: 1.131,
    cstarEfficiency: 0.95,
    cfEfficiency: 0.95,
  },
};

export interface CoupledBatesSpec {
  grain: BatesGrain;
  grainCount: number; // integer >= 1 (identical stacked BATES segments)
  webStep: number; // m
  throatDiameter: number; // m
  expansionRatio: number; // Ae / At >= 1
  burnRateCoeffSi: number; // a in m/(s * Pa^n)
  burnRateExponent: number; // n in [0, 1)
  propDensity: number; // kg/m^3
  cstar: number; // m/s
  gamma: number; // > 1
  cstarEfficiency?: number; // default 0.95
  cfEfficiency?: number; // default 0.94
  ambientPressurePa?: number; // default 101325
}

export interface CoupledBatesResult {
  timeS: number[];
  webBurnedM: number[];
  burnAreaM2: number[];
  kn: number[];
  chamberPressurePa: number[];
  burnRateMps: number[];
  massFlowKgps: number[];
  thrustN: number[];
  volumeRemainingM3: number[];
  /** Summary metrics */
  fullWebM: number;
  throatAreaM2: number;
  propellantMassKg: number;
  integratedPropellantMassKg: number;
  burnTimeS: number;
  initialKn: number;
  peakKn: number;
  averagePressurePa: number;
  peakPressurePa: number;
  averageThrustN: number;
  peakThrustN: number;
  totalImpulseNs: number;
  deliveredIspS: number;
  exitMach: number;
  flowSeparationAtAveragePc: boolean;
  progressivity: number;
}

/**
 * Quasi-steady pressure-coupled Saint-Robert BATES ballistics simulation.
 *
 * Stacks `grainCount` identical BATES segments (summing total burning surface
 * and remaining propellant volume), solves `Pc = (a * rho_p * Kn * eta_c* * c*)^(1/(1-n))`
 * at each web depth, marches wall-clock time via midpoint/trapezoidal web
 * integration (`dt = dw / r_mid`), and computes thrust via 1D isentropic nozzle
 * expansion (`F = eta_Cf * Cf * Pc * At`).
 */
export function simulateCoupledBates(spec: CoupledBatesSpec): CoupledBatesResult {
  if (!Number.isInteger(spec.grainCount) || spec.grainCount < 1) {
    throw new RangeError(
      `grain regression: grainCount must be an integer >= 1, got ${spec.grainCount}`,
    );
  }
  requirePositive(spec.throatDiameter, 'throatDiameter');
  requirePositive(spec.burnRateCoeffSi, 'burnRateCoeffSi');
  requireSaintRobertExponent(spec.burnRateExponent);
  requirePositive(spec.propDensity, 'propDensity');
  requirePositive(spec.cstar, 'cstar');
  if (!Number.isFinite(spec.gamma) || spec.gamma <= 1) {
    throw new RangeError(`grain regression: gamma must be finite and > 1, got ${spec.gamma}`);
  }
  const etaCstar = spec.cstarEfficiency ?? 0.95;
  const etaCf = spec.cfEfficiency ?? 0.94;
  const ambientPa = spec.ambientPressurePa ?? DEFAULT_AMBIENT_PRESSURE_PA;
  requireUnitEfficiency(etaCstar, 'cstarEfficiency');
  requireUnitEfficiency(etaCf, 'cfEfficiency');
  if (!Number.isFinite(ambientPa) || ambientPa < 0) {
    throw new RangeError(
      `grain regression: ambientPressurePa must be finite and >= 0, got ${ambientPa}`,
    );
  }

  // Validate and sample single-segment exact BATES geometry.
  const single = regressBates(spec.grain, spec.webStep, 1.0);
  const nPts = single.webBurned.length;
  const throatAreaM2 = 0.25 * Math.PI * spec.throatDiameter * spec.throatDiameter;

  // Validate nozzle expansionRatio once upfront.
  const baseNozzle = isentropicNozzleExpansion(
    spec.gamma,
    spec.expansionRatio,
    Math.max(ambientPa, 1e5),
    ambientPa,
  );

  const webBurnedM = single.webBurned.slice();
  const burnAreaM2 = single.burnArea.map((a) => a * spec.grainCount);
  const volumeRemainingM3 = single.volumeRemaining.map((v) => v * spec.grainCount);

  const timeS: number[] = new Array(nPts);
  const kn: number[] = new Array(nPts);
  const chamberPressurePa: number[] = new Array(nPts);
  const burnRateMps: number[] = new Array(nPts);
  const massFlowKgps: number[] = new Array(nPts);
  const thrustN: number[] = new Array(nPts);

  const outerR = spec.grain.outerDiameter / 2;
  const coreR = spec.grain.coreDiameter / 2;

  const burnAreaAtWeb = (w: number): number => {
    const coreRw = Math.min(outerR, coreR + w);
    const annulus = Math.max(0, Math.PI * (outerR * outerR - coreRw * coreRw));
    const lenW = spec.grain.inhibitedEnds ? spec.grain.length : Math.max(0, spec.grain.length - 2 * w);
    if (lenW <= 0) return 0;
    return spec.grainCount * (2 * Math.PI * coreRw * lenW + (spec.grain.inhibitedEnds ? 0 : 2 * annulus));
  };

  for (let i = 0; i < nPts; i++) {
    const ab = burnAreaM2[i];
    kn[i] = ab / throatAreaM2;
    if (ab > 0) {
      const pc = coupledChamberPressure(
        ab,
        throatAreaM2,
        spec.propDensity,
        spec.cstar,
        spec.burnRateCoeffSi,
        spec.burnRateExponent,
        etaCstar,
      );
      const r = spec.burnRateCoeffSi * Math.pow(pc, spec.burnRateExponent);
      const mdot = spec.propDensity * ab * r;
      const noz = isentropicNozzleExpansion(spec.gamma, spec.expansionRatio, pc, ambientPa);
      chamberPressurePa[i] = pc;
      burnRateMps[i] = r;
      massFlowKgps[i] = mdot;
      thrustN[i] = etaCf * noz.cfIdeal * pc * throatAreaM2;
    } else {
      chamberPressurePa[i] = ambientPa;
      burnRateMps[i] = 0;
      massFlowKgps[i] = 0;
      thrustN[i] = 0;
    }
  }

  timeS[0] = 0;
  let totalImpulseNs = 0;
  let pressureTimeIntegral = 0;
  let integratedPropellantMassKg = 0;

  for (let i = 1; i < nPts; i++) {
    const dw = webBurnedM[i] - webBurnedM[i - 1];
    let rEff = 0.5 * (burnRateMps[i - 1] + burnRateMps[i]);
    if (burnRateMps[i] <= 0) {
      // Final step hits axial burnout (Ab -> 0): evaluate midpoint burn rate so dt stays physical.
      const abMid = burnAreaAtWeb(0.5 * (webBurnedM[i - 1] + webBurnedM[i]));
      if (abMid > 0) {
        const pcMid = coupledChamberPressure(
          abMid,
          throatAreaM2,
          spec.propDensity,
          spec.cstar,
          spec.burnRateCoeffSi,
          spec.burnRateExponent,
          etaCstar,
        );
        rEff = spec.burnRateCoeffSi * Math.pow(pcMid, spec.burnRateExponent);
      } else {
        rEff = burnRateMps[i - 1];
      }
    }
    const dt = dw / rEff;
    timeS[i] = timeS[i - 1] + dt;
    totalImpulseNs += 0.5 * (thrustN[i - 1] + thrustN[i]) * dt;
    pressureTimeIntegral += 0.5 * (chamberPressurePa[i - 1] + chamberPressurePa[i]) * dt;
    integratedPropellantMassKg += 0.5 * (massFlowKgps[i - 1] + massFlowKgps[i]) * dt;
  }

  const burnTimeS = timeS[nPts - 1];
  const propellantMassKg = volumeRemainingM3[0] * spec.propDensity;
  const initialKn = kn[0];
  const peakKn = Math.max(...kn);
  const peakPressurePa = Math.max(...chamberPressurePa);
  const averagePressurePa = burnTimeS > 0 ? pressureTimeIntegral / burnTimeS : chamberPressurePa[0];
  const peakThrustN = Math.max(...thrustN);
  const averageThrustN = burnTimeS > 0 ? totalImpulseNs / burnTimeS : 0;
  const deliveredIspS =
    propellantMassKg > 0 ? totalImpulseNs / (propellantMassKg * STANDARD_GRAVITY) : 0;
  const avgNoz = isentropicNozzleExpansion(
    spec.gamma,
    spec.expansionRatio,
    Math.max(averagePressurePa, 1),
    ambientPa,
  );
  const initialAb = burnAreaM2[0];
  const peakAb = Math.max(...burnAreaM2);

  return {
    timeS,
    webBurnedM,
    burnAreaM2,
    kn,
    chamberPressurePa,
    burnRateMps,
    massFlowKgps,
    thrustN,
    volumeRemainingM3,
    fullWebM: webBurnedM[nPts - 1],
    throatAreaM2,
    propellantMassKg,
    integratedPropellantMassKg,
    burnTimeS,
    initialKn,
    peakKn,
    averagePressurePa,
    peakPressurePa,
    averageThrustN,
    peakThrustN,
    totalImpulseNs,
    deliveredIspS,
    exitMach: baseNozzle.exitMach,
    flowSeparationAtAveragePc: avgNoz.flowSeparationRisk,
    progressivity: initialAb > 0 ? peakAb / initialAb : NaN,
  };
}

/** Finocyl (fin-in-cylinder) grain geometry: cylindrical core + radial rectangular fin slots. */
export interface FinocylGrain {
  outerDiameter: number; // m
  coreDiameter: number; // m
  length: number; // m
  numFins: number; // integer >= 2
  finWidth: number; // m, initial slot width
  finLength: number; // m, slot tip radius minus core radius (or radial slot depth from core wall)
  inhibitedEnds: boolean;
}

/**
 * Analytic finocyl grain regression model: a cylindrical core of radius `coreR`
 * with `numFins` evenly spaced radial slots of width `finWidth` extending to
 * radius `slotTipR = min(outerR, coreR + finLength)`.
 *
 * At burned web `w`, the core grows to `r = coreR + w`, each slot widens to
 * `finWidth + 2*w` and lengthens to `min(outerR, slotTipR + w)`, and adjacent
 * slots merge smoothly once their chordal spacing closes (`2*pi*r / numFins`).
 */
export function regressFinocyl(
  grain: FinocylGrain,
  webStep: number,
  burnRateCoeff: number,
): GrainRegressionTrace {
  requirePositive(webStep, 'webStep');
  requirePositive(burnRateCoeff, 'burnRateCoeff');
  requirePositive(grain.outerDiameter, 'grain.outerDiameter');
  requirePositive(grain.coreDiameter, 'grain.coreDiameter');
  requirePositive(grain.length, 'grain.length');
  requirePositive(grain.finWidth, 'grain.finWidth');
  requirePositive(grain.finLength, 'grain.finLength');
  if (!Number.isInteger(grain.numFins) || grain.numFins < 2) {
    throw new RangeError(`grain regression: numFins must be an integer >= 2, got ${grain.numFins}`);
  }
  if (grain.outerDiameter <= grain.coreDiameter) {
    throw new RangeError(
      `grain regression: outerDiameter must exceed coreDiameter, got ${grain.outerDiameter} <= ${grain.coreDiameter}`,
    );
  }
  const outerR = grain.outerDiameter / 2;
  const coreR = grain.coreDiameter / 2;
  const radialWeb = outerR - coreR;
  const maxWeb = grain.inhibitedEnds ? radialWeb : Math.min(radialWeb, grain.length / 2);
  const ws = webSamples(maxWeb, webStep);
  const count = ws.length;
  const caseArea = Math.PI * outerR * outerR;
  const initTipR = Math.min(outerR, coreR + grain.finLength);

  const webBurned: number[] = new Array(count);
  const portArea: number[] = new Array(count);
  const burnArea: number[] = new Array(count);
  const volumeRemaining: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const w = ws[i];
    const r = Math.min(outerR, coreR + w);
    const tipR = Math.min(outerR, initTipR + w);
    const slotW = grain.finWidth + 2 * w;
    const currentLen = grain.inhibitedEnds ? grain.length : Math.max(0, grain.length - 2 * w);
    const radialDepth = Math.max(0, tipR - r);

    // Clamp total slot angular fraction so overlapping slots merge cleanly into the outer bore
    const coreCircumference = 2 * Math.PI * r;
    const rawSlotSpan = grain.numFins * slotW;
    const mergeFraction = coreCircumference > 1e-12 ? Math.min(1, rawSlotSpan / coreCircumference) : 1;
    const openCoreArc = Math.max(0, coreCircumference * (1 - mergeFraction));
    const slotWallLen = 2 * grain.numFins * radialDepth * (1 - 0.5 * mergeFraction);
    const slotTipArc = tipR < outerR ? grain.numFins * Math.min(slotW, (2 * Math.PI * tipR) / grain.numFins) : 0;

    const rawPort = Math.PI * r * r + grain.numFins * radialDepth * Math.min(slotW, (2 * Math.PI * 0.5 * (r + tipR)) / grain.numFins);
    const clampedPort = Math.min(caseArea, Math.max(Math.PI * r * r, rawPort));
    const endFace = Math.max(0, caseArea - clampedPort);

    webBurned[i] = w;
    portArea[i] = clampedPort;
    burnArea[i] =
      currentLen > 0
        ? (openCoreArc + slotWallLen + slotTipArc) * currentLen + (grain.inhibitedEnds ? 0 : 2 * endFace)
        : 0;
    volumeRemaining[i] = endFace * currentLen;
  }
  volumeRemaining[count - 1] = 0;
  return { webBurned, portArea, burnArea, volumeRemaining };
}

/** Heterogeneous grain segment descriptor for `simulateCoupledGrainStack`. */
export type GrainSegmentSpec =
  | { kind: 'bates'; outerDiameter: number; coreDiameter: number; length: number; inhibitedEnds: boolean; count?: number }
  | { kind: 'finocyl'; outerDiameter: number; coreDiameter: number; length: number; numFins: number; finWidth: number; finLength: number; inhibitedEnds: boolean; count?: number }
  | { kind: 'star'; outerDiameter: number; length: number; points: number; valleyRadius: number; count?: number }
  | { kind: 'moonburner'; outerDiameter: number; length: number; coreDiameter: number; offset: number; count?: number }
  | { kind: 'cslot'; outerDiameter: number; length: number; coreDiameter: number; slotWidth: number; count?: number }
  | { kind: 'rodtube'; outerDiameter: number; length: number; coreDiameter: number; rodDiameter: number; count?: number }
  | { kind: 'endburner'; outerDiameter: number; length: number; count?: number };

export interface CoupledGrainStackSpec {
  segments: ReadonlyArray<GrainSegmentSpec>;
  throatDiameter: number;
  expansionRatio: number;
  webStep: number;
  burnRateCoeffSi: number;
  burnRateExponent: number;
  propDensity: number;
  cstar: number;
  gamma: number;
  cstarEfficiency?: number;
  cfEfficiency?: number;
  ambientPressurePa?: number;
}

function regressSegment(seg: GrainSegmentSpec, webStep: number): GrainRegressionTrace {
  switch (seg.kind) {
    case 'bates':
      return regressBates(
        { outerDiameter: seg.outerDiameter, coreDiameter: seg.coreDiameter, length: seg.length, inhibitedEnds: seg.inhibitedEnds },
        webStep,
        1.0,
      );
    case 'finocyl':
      return regressFinocyl(seg, webStep, 1.0);
    case 'star':
      return regressStar(
        { outerDiameter: seg.outerDiameter, length: seg.length, points: seg.points, valleyRadius: seg.valleyRadius },
        webStep,
        1.0,
      );
    case 'moonburner':
      return regressMoonBurner(seg.outerDiameter, seg.length, seg.coreDiameter, seg.offset, webStep, 1.0);
    case 'cslot':
      return regressCSlot(seg.outerDiameter, seg.length, seg.coreDiameter, seg.slotWidth, webStep, 1.0);
    case 'rodtube':
      return regressRodTube(seg.outerDiameter, seg.length, seg.coreDiameter, seg.rodDiameter, webStep, 1.0);
    case 'endburner':
      return regressEndBurner(seg.outerDiameter, seg.length, webStep, 1.0);
  }
}

function interpTraceAtWeb(trace: GrainRegressionTrace, w: number): { burnArea: number; volumeRemaining: number } {
  const ws = trace.webBurned;
  const last = ws.length - 1;
  const maxW = ws[last];
  if (w > maxW + 1e-12) return { burnArea: 0, volumeRemaining: 0 };
  if (w >= maxW - 1e-12) return { burnArea: trace.burnArea[last], volumeRemaining: trace.volumeRemaining[last] };
  if (w <= ws[0]) return { burnArea: trace.burnArea[0], volumeRemaining: trace.volumeRemaining[0] };
  let lo = 0;
  let hi = ws.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ws[mid] <= w) lo = mid;
    else hi = mid;
  }
  const span = ws[hi] - ws[lo];
  const f = span > 1e-15 ? (w - ws[lo]) / span : 0;
  return {
    burnArea: trace.burnArea[lo] + f * (trace.burnArea[hi] - trace.burnArea[lo]),
    volumeRemaining: trace.volumeRemaining[lo] + f * (trace.volumeRemaining[hi] - trace.volumeRemaining[lo]),
  };
}

/**
 * Quasi-steady pressure-coupled Saint-Robert ballistics for a heterogeneous
 * multi-segment solid-motor grain stack (mixed-core/mixed-length BATES,
 * Finocyl, Star, Moonburner, C-slot, Rod & Tube, End-burner).
 *
 * Segments with smaller webs extinguish cleanly while thicker segments finish
 * burning; outputs preserve the exact `CoupledBatesResult` contract.
 */
export function simulateCoupledGrainStack(spec: CoupledGrainStackSpec): CoupledBatesResult {
  if (!Array.isArray(spec.segments) || spec.segments.length === 0) {
    throw new RangeError('grain regression: segments must contain at least one grain segment');
  }
  requirePositive(spec.throatDiameter, 'throatDiameter');
  requirePositive(spec.burnRateCoeffSi, 'burnRateCoeffSi');
  requireSaintRobertExponent(spec.burnRateExponent);
  requirePositive(spec.propDensity, 'propDensity');
  requirePositive(spec.cstar, 'cstar');
  if (!Number.isFinite(spec.gamma) || spec.gamma <= 1) {
    throw new RangeError(`grain regression: gamma must be finite and > 1, got ${spec.gamma}`);
  }
  const etaCstar = spec.cstarEfficiency ?? 0.95;
  const etaCf = spec.cfEfficiency ?? 0.94;
  const ambientPa = spec.ambientPressurePa ?? DEFAULT_AMBIENT_PRESSURE_PA;
  requireUnitEfficiency(etaCstar, 'cstarEfficiency');
  requireUnitEfficiency(etaCf, 'cfEfficiency');
  if (!Number.isFinite(ambientPa) || ambientPa < 0) {
    throw new RangeError(`grain regression: ambientPressurePa must be finite and >= 0, got ${ambientPa}`);
  }

  const segEntries = spec.segments.map((seg) => {
    const count = seg.count ?? 1;
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError(`grain regression: segment count must be an integer >= 1, got ${count}`);
    }
    const trace = regressSegment(seg, spec.webStep);
    return { count, trace, maxWeb: trace.webBurned[trace.webBurned.length - 1] };
  });

  const maxWeb = Math.max(...segEntries.map((e) => e.maxWeb));
  const webBurnedM = webSamples(maxWeb, spec.webStep);
  const nPts = webBurnedM.length;
  const throatAreaM2 = 0.25 * Math.PI * spec.throatDiameter * spec.throatDiameter;
  const baseNozzle = isentropicNozzleExpansion(
    spec.gamma,
    spec.expansionRatio,
    Math.max(ambientPa, 1e5),
    ambientPa,
  );

  const burnAreaAtWeb = (w: number): number => {
    let total = 0;
    for (const e of segEntries) total += e.count * interpTraceAtWeb(e.trace, w).burnArea;
    return total;
  };

  const burnAreaM2: number[] = new Array(nPts);
  const volumeRemainingM3: number[] = new Array(nPts);
  const kn: number[] = new Array(nPts);
  const chamberPressurePa: number[] = new Array(nPts);
  const burnRateMps: number[] = new Array(nPts);
  const massFlowKgps: number[] = new Array(nPts);
  const thrustN: number[] = new Array(nPts);

  for (let i = 0; i < nPts; i++) {
    const w = webBurnedM[i];
    let ab = 0;
    let vol = 0;
    for (const e of segEntries) {
      const s = interpTraceAtWeb(e.trace, w);
      ab += e.count * s.burnArea;
      vol += e.count * s.volumeRemaining;
    }
    burnAreaM2[i] = ab;
    volumeRemainingM3[i] = vol;
    kn[i] = ab / throatAreaM2;
    if (ab > 0) {
      const pc = coupledChamberPressure(
        ab,
        throatAreaM2,
        spec.propDensity,
        spec.cstar,
        spec.burnRateCoeffSi,
        spec.burnRateExponent,
        etaCstar,
      );
      const r = spec.burnRateCoeffSi * Math.pow(pc, spec.burnRateExponent);
      const mdot = spec.propDensity * ab * r;
      const noz = isentropicNozzleExpansion(spec.gamma, spec.expansionRatio, pc, ambientPa);
      chamberPressurePa[i] = pc;
      burnRateMps[i] = r;
      massFlowKgps[i] = mdot;
      thrustN[i] = etaCf * noz.cfIdeal * pc * throatAreaM2;
    } else {
      chamberPressurePa[i] = ambientPa;
      burnRateMps[i] = 0;
      massFlowKgps[i] = 0;
      thrustN[i] = 0;
    }
  }

  const timeS: number[] = new Array(nPts);
  timeS[0] = 0;
  let totalImpulseNs = 0;
  let pressureTimeIntegral = 0;
  let integratedPropellantMassKg = 0;

  for (let i = 1; i < nPts; i++) {
    const dw = webBurnedM[i] - webBurnedM[i - 1];
    let rEff = 0.5 * (burnRateMps[i - 1] + burnRateMps[i]);
    if (burnRateMps[i] <= 0) {
      const abMid = burnAreaAtWeb(0.5 * (webBurnedM[i - 1] + webBurnedM[i]));
      if (abMid > 0) {
        const pcMid = coupledChamberPressure(
          abMid,
          throatAreaM2,
          spec.propDensity,
          spec.cstar,
          spec.burnRateCoeffSi,
          spec.burnRateExponent,
          etaCstar,
        );
        rEff = spec.burnRateCoeffSi * Math.pow(pcMid, spec.burnRateExponent);
      } else {
        rEff = burnRateMps[i - 1];
      }
    }
    const dt = rEff > 0 ? dw / rEff : 0;
    timeS[i] = timeS[i - 1] + dt;
    totalImpulseNs += 0.5 * (thrustN[i - 1] + thrustN[i]) * dt;
    pressureTimeIntegral += 0.5 * (chamberPressurePa[i - 1] + chamberPressurePa[i]) * dt;
    integratedPropellantMassKg += 0.5 * (massFlowKgps[i - 1] + massFlowKgps[i]) * dt;
  }

  const burnTimeS = timeS[nPts - 1];
  const propellantMassKg = volumeRemainingM3[0] * spec.propDensity;
  const initialKn = kn[0];
  const peakKn = Math.max(...kn);
  const peakPressurePa = Math.max(...chamberPressurePa);
  const averagePressurePa = burnTimeS > 0 ? pressureTimeIntegral / burnTimeS : chamberPressurePa[0];
  const peakThrustN = Math.max(...thrustN);
  const averageThrustN = burnTimeS > 0 ? totalImpulseNs / burnTimeS : 0;
  const deliveredIspS =
    propellantMassKg > 0 ? totalImpulseNs / (propellantMassKg * STANDARD_GRAVITY) : 0;
  const avgNoz = isentropicNozzleExpansion(
    spec.gamma,
    spec.expansionRatio,
    Math.max(averagePressurePa, 1),
    ambientPa,
  );
  const initialAb = burnAreaM2[0];
  const peakAb = Math.max(...burnAreaM2);

  return {
    timeS,
    webBurnedM,
    burnAreaM2,
    kn,
    chamberPressurePa,
    burnRateMps,
    massFlowKgps,
    thrustN,
    volumeRemainingM3,
    fullWebM: webBurnedM[nPts - 1],
    throatAreaM2,
    propellantMassKg,
    integratedPropellantMassKg,
    burnTimeS,
    initialKn,
    peakKn,
    averagePressurePa,
    peakPressurePa,
    averageThrustN,
    peakThrustN,
    totalImpulseNs,
    deliveredIspS,
    exitMach: baseNozzle.exitMach,
    flowSeparationAtAveragePc: avgNoz.flowSeparationRisk,
    progressivity: initialAb > 0 ? peakAb / initialAb : NaN,
  };
}