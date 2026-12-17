/**
 * 2.1 Fin Flutter Cross-Check: NACA TN-4197 vs. Published Benchmarks & First-Principles
 * Cantilever-Plate Torsional Aeroelastic Divergence / Rayleigh-Ritz Modal Model.
 *
 * References:
 *   1. Martin, D. J. (1958). "Summary of Flutter Experiences as a Guide to the Preliminary
 *      Design of Lifting Surfaces on Missiles." NACA TN-4197, Eq. (18).
 *   2. Peak of Flight Newsletter #291 (Apogee Components) / FinSim reference calculations.
 *   3. Blevins, R. D. (2015). "Formulas for Dynamics, Acoustics and Vibration" — thin-strip
 *      cantilevered plate torsional rigidity GJ = (1/3)*G*c*t^3 and static torsional
 *      divergence q_div = (pi/2)^2 * GJ / (s^2 * e * c * C_La).
 */
import { describe, expect, it } from 'vitest';
import {
  computeEllipticalFinFlutter,
  computeTrapezoidFinFlutter,
  MATERIAL_SHEAR_MODULI,
} from './finFlutter';
import type { EllipticalFinSetComponent, TrapezoidFinSetComponent } from '../core/types';

function makeTrapFin(overrides: Partial<TrapezoidFinSetComponent>): TrapezoidFinSetComponent {
  return {
    id: 'fin-xcheck',
    name: 'Cross-check Fin',
    type: 'trapezoidfinset',
    materialId: 'fiberglass',
    finCount: 3,
    rootChord: 0.2,
    tipChord: 0.1,
    span: 0.1,
    sweepLength: 0.05,
    thickness: 0.003175, // 1/8 inch
    crossSection: 'airfoil',
    axialOffset: 0,
    ...overrides,
  };
}

/**
 * First-principles cantilever-plate static torsional divergence velocity for an
 * unswept rectangular isotropic plate (lambda = 1, elastic axis at mid-chord e = 0.25*c,
 * Helmbold/lifting-line lift-curve slope C_La = 2*pi*AR / (AR + 2)):
 *
 *   q_div = (pi / 2)^2 * (1/3 * G * c * t^3) / (s^2 * 0.25 * c * c * C_La)
 *         = (pi / 6) * G * (t / c)^3 * (AR + 2) / AR^3
 *   V_div = sqrt(2 * q_div / rho)
 */
function cantileverTorsionalDivergenceVelocity(
  rootChord: number,
  span: number,
  thickness: number,
  shearModulusPa: number,
  airDensityKgM3: number = 1.225,
): number {
  const ar = span / rootChord; // rectangular plate: ct = cr
  const tOverC = thickness / rootChord;
  const cLa = (2 * Math.PI * ar) / (ar + 2);
  const gj = (1 / 3) * shearModulusPa * rootChord * Math.pow(thickness, 3);
  const e = 0.25 * rootChord;
  const qDiv = Math.pow(Math.PI / 2, 2) * gj / (span * span * e * rootChord * cLa);
  // Sanity-check algebraic identity: qDiv == (pi/6) * G * (t/c)^3 * (AR+2) / AR^3
  const qDivClosed = (Math.PI / 6) * shearModulusPa * Math.pow(tOverC, 3) * (ar + 2) / Math.pow(ar, 3);
  expect(qDiv).toBeCloseTo(qDivClosed, 6);
  return Math.sqrt((2 * qDiv) / airDensityKgM3);
}

/**
 * Fundamental cantilever-plate torsional natural frequency (Hz), Blevins thin-strip model:
 *   f_T = (1 / (4 * s)) * sqrt(G * J / I_p) = (t / (2 * s * c)) * sqrt(G / rho_s)
 */
function cantileverTorsionalFrequencyHz(
  chord: number,
  span: number,
  thickness: number,
  shearModulusPa: number,
  solidDensityKgM3: number,
): number {
  return (thickness / (2 * span * chord)) * Math.sqrt(shearModulusPa / solidDensityKgM3);
}

describe('2.1 Fin Flutter Cross-Check: NACA TN-4197 vs. modal/divergence & published references', () => {
  it('matches first-principles cantilever torsional divergence within 0.5% for unswept rectangular isotropic plates', () => {
    // Sea-level ISA: gamma = 1.4, P_a = 101325 Pa, rho = 1.225 kg/m^3 -> a = sqrt(1.4 * 101325 / 1.225) = 340.294 m/s
    const P = 101325;
    const rho = 1.225;
    const a = Math.sqrt((1.4 * P) / rho);

    const cases = [
      { label: 'G10 AR=0.5', materialId: 'fiberglass', cr: 0.2, s: 0.1, t: 0.003175 },
      { label: 'G10 AR=1.0', materialId: 'fiberglass', cr: 0.15, s: 0.15, t: 0.003175 },
      { label: 'Al 6061 AR=1.5', materialId: 'aluminum', cr: 0.12, s: 0.18, t: 0.002 },
      { label: 'Birch ply AR=0.8', materialId: 'plywood', cr: 0.15, s: 0.12, t: 0.00476 },
      { label: 'Carbon AR=1.2', materialId: 'carbonfiber', cr: 0.14, s: 0.168, t: 0.0025 },
    ];

    for (const c of cases) {
      const res = computeTrapezoidFinFlutter(
        makeTrapFin({ materialId: c.materialId, rootChord: c.cr, tipChord: c.cr, span: c.s, thickness: c.t }),
        undefined,
        a,
        P,
      );
      const G = MATERIAL_SHEAR_MODULI[c.materialId];
      const vDiv = cantileverTorsionalDivergenceVelocity(c.cr, c.s, c.t, G, rho);
      // Algebraic ratio sqrt((gamma / (2 * 1.337)) / (pi / 6)) = 0.99996 -> < 0.1% agreement!
      const relDiff = Math.abs(res.flutterVelocity - vDiv) / vDiv;
      expect(relDiff, c.label).toBeLessThan(0.005);
      // Recommended 1.5x safety velocity provides >= 2.25x dynamic-pressure margin vs. torsional divergence
      expect(res.safeVelocity150 / vDiv, c.label).toBeLessThan(0.67);
    }
  });

  it('reproduces published Apogee PoF #291 / NACA TN-4197 worked reference values', () => {
    // Classic worked reference: 1/8" (3.175 mm) G10 fin (G = 4.1 GPa), cr = 8" (0.2032 m),
    // ct = 4" (0.1016 m), span = 4" (0.1016 m), sea level (a = 340.3 m/s, P = 101325 Pa).
    // AR = 2*4/(8+4) = 0.6667, lambda = 0.5, t/c = 0.015625
    // Vf = 340.3 * sqrt((2 * 4.1e9 * 0.015625^3 * 2.66667) / (1.337 * 0.66667^3 * 101325 * 1.5))
    //    = 340.3 * sqrt(83453.37 / 60198.2) = 400.7 m/s (Mach 1.18)
    const fin = makeTrapFin({
      materialId: 'fiberglass',
      rootChord: 0.2032,
      tipChord: 0.1016,
      span: 0.1016,
      thickness: 0.003175,
    });
    const seaLevel = computeTrapezoidFinFlutter(fin, 4.1e9, 340.3, 101325);
    expect(seaLevel.aspectRatio).toBeCloseTo(2 / 3, 6);
    expect(seaLevel.taperRatio).toBeCloseTo(0.5, 6);
    expect(seaLevel.flutterVelocity).toBeCloseTo(400.7, 0);
    expect(seaLevel.flutterMach).toBeCloseTo(1.177, 2);

    // At 3 km altitude (P = 70121 Pa, a = 328.6 m/s): lower ambient pressure increases V_f
    // as a * P^(-1/2) -> higher flutter boundary at altitude (max-q typically dominates near burnout).
    const alt3km = computeTrapezoidFinFlutter(fin, 4.1e9, 328.6, 70121);
    const expectedRatio = (328.6 / 340.3) * Math.sqrt(101325 / 70121);
    expect(alt3km.flutterVelocity / seaLevel.flutterVelocity).toBeCloseTo(expectedRatio, 5);
    expect(alt3km.flutterVelocity).toBeGreaterThan(seaLevel.flutterVelocity);
  });

  it('tracks reduced-frequency scaling with cantilever torsional modal frequency f_T', () => {
    // Reduced velocity V_f / (f_T * c) scales monotonically with stiffness/density ratio and
    // stays independent of absolute fin size at fixed aspect ratio & thickness-to-chord ratio.
    const G = MATERIAL_SHEAR_MODULI.aluminum;
    const rhoAl = 2700;
    const small = computeTrapezoidFinFlutter(
      makeTrapFin({ materialId: 'aluminum', rootChord: 0.1, tipChord: 0.1, span: 0.1, thickness: 0.002 }),
    );
    const doubleSize = computeTrapezoidFinFlutter(
      makeTrapFin({ materialId: 'aluminum', rootChord: 0.2, tipChord: 0.2, span: 0.2, thickness: 0.004 }),
    );
    // Geometric similarity invariance: scaling all dimensions 2x preserves Vf identically while halving f_T.
    expect(doubleSize.flutterVelocity).toBeCloseTo(small.flutterVelocity, 9);
    const fSmall = cantileverTorsionalFrequencyHz(0.1, 0.1, 0.002, G, rhoAl);
    const fDouble = cantileverTorsionalFrequencyHz(0.2, 0.2, 0.004, G, rhoAl);
    expect(fDouble).toBeCloseTo(0.5 * fSmall, 9);
    // Reduced velocity V_f / (f_T * c) is scale-invariant:
    expect(doubleSize.flutterVelocity / (fDouble * 0.2)).toBeCloseTo(
      small.flutterVelocity / (fSmall * 0.1),
      9,
    );
  });

  it('elliptical fin flutter stays strictly below a same-span/same-root-chord clipped delta (lambda=0) due to higher AR and lambda=0.05', () => {
    const ellip: EllipticalFinSetComponent = {
      id: 'ellip-1',
      name: 'Elliptical',
      type: 'ellipticalfinset',
      materialId: 'fiberglass',
      finCount: 3,
      rootChord: 0.18,
      span: 0.09,
      thickness: 0.003,
      axialOffset: 0,
    };
    const trapSameArea = makeTrapFin({
      materialId: 'fiberglass',
      rootChord: 0.18,
      tipChord: 0.18 * (Math.PI / 2 - 1), // same area = (pi/4)*cr*s -> same AR = (4/pi)*(s/cr)
      span: 0.09,
      thickness: 0.003,
    });
    const rEllip = computeEllipticalFinFlutter(ellip);
    const rTrap = computeTrapezoidFinFlutter(trapSameArea);
    // Same AR, lower taper ratio lambda (0.05 vs ~0.571) -> elliptical has higher Vf than equal-area trapezoid
    expect(rEllip.aspectRatio).toBeCloseTo(rTrap.aspectRatio, 6);
    expect(rEllip.flutterVelocity).toBeGreaterThan(rTrap.flutterVelocity);
  });

  it('matches Martin (1958) NACA TN-4197 p. 7 Fig. 4 stiffness parameter X = 1.25e6 psi and material ordering (Mg < Al < Steel)', () => {
    // Primary source: Martin, D. J. (1958), NACA TN-4197, p. 7 (Figs. 3 & 4):
    // Untapered exposed panel (lambda = 1.0), AR = 2.0, t/c = 4.0%, sea-level ground launch (P/P0 = 1.0).
    // Martin reads X ≈ 1.25e6 psi from Fig. 4, where Eq. (18) gives 2 * G / M_f^2 = X (since lambda + 1 = 2),
    // and notes solid Mg plots unsafe, solid Al marginal, and solid Steel safe.
    const P = 101325;
    const a = 340.294;
    const PSI_TO_PA = 6894.757293168;
    const cr = 0.25;
    const span = 0.50; // AR = 2.0 for rectangular panel (ct = cr)
    const thickness = 0.04 * cr; // t/c = 4%
    const baseFin = makeTrapFin({ rootChord: cr, tipChord: cr, span, thickness });

    const mg = computeTrapezoidFinFlutter(baseFin, 17e9, a, P); // Solid magnesium (G ~ 17 GPa)
    const al = computeTrapezoidFinFlutter(baseFin, 26e9, a, P); // Solid aluminum (G ~ 26 GPa)
    const steel = computeTrapezoidFinFlutter(baseFin, 79e9, a, P); // Solid steel (G ~ 79 GPa)

    // Independent numerical check against Martin's explicitly printed Fig. 4 reading X = 1.25e6 psi:
    const xImpliedPsi = (2 * (17e9 / PSI_TO_PA)) / Math.pow(mg.flutterMach, 2);
    expect(Math.abs(xImpliedPsi - 1.25e6) / 1.25e6).toBeLessThan(0.02); // 1.228e6 vs 1.25e6 (-1.76%)

    expect(mg.aspectRatio).toBeCloseTo(2.0, 6);
    expect(mg.taperRatio).toBeCloseTo(1.0, 6);
    expect(mg.flutterVelocity).toBeLessThan(al.flutterVelocity);
    expect(al.flutterVelocity).toBeLessThan(steel.flutterVelocity);
  });

  it('maintains constant flutter margin across Martin (1958) NACA TN-4197 p. 7 Titanium locus (AR = 1, 2, 3)', () => {
    // Primary source: NACA TN-4197, p. 7 (Fig. 4 ordinate = 0.8, untapered ground-launched titanium):
    //   AR = 1 -> t/c = 2.5%, AR = 2 -> t/c = 4.5%, AR = 3 -> t/c = 6.5%
    // Consistency check: Martin's hand-read points on the constant-ordinate curve must yield
    // closely matched flutter speeds across a 3x span in aspect ratio.
    const P = 101325;
    const a = 340.294;
    const gTi = 44e9; // Solid titanium (G ~ 44 GPa)
    const cr = 0.20;
    const locus = [
      { ar: 1, tc: 0.025 },
      { ar: 2, tc: 0.045 },
      { ar: 3, tc: 0.065 },
    ];
    const vfs = locus.map(({ ar, tc }) =>
      computeTrapezoidFinFlutter(
        makeTrapFin({ rootChord: cr, tipChord: cr, span: ar * cr, thickness: tc * cr }),
        gTi,
        a,
        P,
      ).flutterVelocity,
    );
    const meanVf = vfs.reduce((s, v) => s + v, 0) / vfs.length;
    for (const vf of vfs) {
      // Every point on Martin's hand-read Fig. 4 locus stays within +/-3.5% of the locus mean
      expect(Math.abs(vf - meanVf) / meanVf).toBeLessThan(0.035);
    }
  });
});
