/**
 * Wave 5 — Coupled Saint-Robert BATES Static-Fire Cross-Check.
 *
 * Cross-checks Astraea's quasi-steady pressure-coupled BATES ballistics solver
 * (`simulateCoupledBates`, `src/propulsion/grainRegression.ts`) against:
 *   1. Richard Nakka's published Kappa SRM 4-grain BATES static-fire hardware
 *      (`https://www.nakka-rocketry.net/kappa.html`, `ksb002.html`):
 *      4 uninhibited-end segments, OD = 55.9 mm (2.20 in), core = 19.05 mm (0.75 in),
 *      L = 101.6 mm (4.0 in), throat = 12.7 mm (0.500 in), Ae/At = 11:1.
 *      Measured KDX-002 delivered Isp = 137 s (~2,000 N·s design); KSB-002 delivered
 *      1,821 N·s and 125.0 s Isp (average Cf = 1.53).
 *   2. Standard 54 mm 3-grain APCP BATES OpenMotor-equivalent equilibrium & mass-balance
 *      invariants + Summerfield over-expansion flow-separation warning check.
 */
import { describe, expect, it } from 'vitest';
import {
  COUPLED_BATES_PRESETS,
  coupledChamberPressure,
  saintRobertSiFromMmPerSecMpaN,
  simulateCoupledBates,
} from './grainRegression';

describe('Wave 5 — Coupled BATES static-fire cross-check (Nakka Kappa & APCP)', () => {
  it('reproduces Nakka Kappa-DX (KDX-002) 4-grain BATES impulse, Isp, and neutral burn profile', () => {
    const kndx = COUPLED_BATES_PRESETS.kndx;
    const res = simulateCoupledBates({
      grain: {
        outerDiameter: 0.0559,  // 2.20 in
        coreDiameter: 0.01905,  // 0.75 in
        length: 0.1016,         // 4.00 in per segment
        inhibitedEnds: false,
      },
      grainCount: 4,
      throatDiameter: 0.0127,   // 0.500 in
      expansionRatio: 11.0,     // Nakka Kappa 11:1 conical nozzle
      webStep: 0.0002,
      burnRateCoeffSi: kndx.burnRateCoeffSi,
      burnRateExponent: kndx.burnRateExponent,
      propDensity: 1745,        // Nakka measured cast density (~1.49-1.54 kg across 4 grains)
      cstar: kndx.cstar,
      gamma: kndx.gamma,
      cstarEfficiency: kndx.cstarEfficiency,
      cfEfficiency: kndx.cfEfficiency,
      ambientPressurePa: 101325,
    });

    // Mass conservation between geometric propellant mass and integrated mdot*dt < 0.5%
    const massErrPct = Math.abs(res.integratedPropellantMassKg - res.propellantMassKg) / res.propellantMassKg * 100;
    expect(massErrPct).toBeLessThan(0.5);

    // Nakka Kappa-DX design target ~2,000 N·s; measured KDX-002 Isp = 137 s
    expect(res.totalImpulseNs).toBeGreaterThan(1750);
    expect(res.totalImpulseNs).toBeLessThan(2150);
    expect(res.deliveredIspS).toBeGreaterThan(118);
    expect(res.deliveredIspS).toBeLessThan(145);

    // 4-grain BATES with L/OD ≈ 1.82 produces a nearly neutral burn profile
    expect(res.progressivity).toBeGreaterThan(0.85);
    expect(res.progressivity).toBeLessThan(1.30);
    expect(res.burnTimeS).toBeGreaterThan(1.5);
    expect(res.burnTimeS).toBeLessThan(3.5);
  });

  it('tracks Nakka Kappa-SB (KSB-002) published static-fire envelope using KNSB Saint-Robert law', () => {
    // Nakka published KNSB (65/35 KN/Sorbitol) Saint-Robert parameters (~3.5-8 MPa regime):
    // a ≈ 5.13 mm/(s·MPa^0.222) (or Nakka piecewise ~3.9-4.5 mm/s at 4-6 MPa), c* ≈ 885 m/s, gamma ≈ 1.136.
    const aKnsb = saintRobertSiFromMmPerSecMpaN(4.6, 0.25);
    const res = simulateCoupledBates({
      grain: {
        outerDiameter: 0.0559,
        coreDiameter: 0.01905,
        length: 0.1016,
        inhibitedEnds: false,
      },
      grainCount: 4,
      throatDiameter: 0.0127,
      expansionRatio: 11.0,
      webStep: 0.0002,
      burnRateCoeffSi: aKnsb,
      burnRateExponent: 0.25,
      propDensity: 1745,
      cstar: 885,
      gamma: 1.136,
      cstarEfficiency: 0.94,
      cfEfficiency: 0.94,
      ambientPressurePa: 101325,
    });

    const massErrPct = Math.abs(res.integratedPropellantMassKg - res.propellantMassKg) / res.propellantMassKg * 100;
    expect(massErrPct).toBeLessThan(0.5);
    // KSB-002 measured: 1,821 N·s delivered impulse, 125.0 s Isp, ~2-3 s burn
    expect(res.totalImpulseNs).toBeGreaterThan(1600);
    expect(res.totalImpulseNs).toBeLessThan(2050);
    expect(res.deliveredIspS).toBeGreaterThan(110);
    expect(res.deliveredIspS).toBeLessThan(138);
  });

  it('matches exact analytical Saint-Robert Pc equilibrium and flags Summerfield flow separation on over-expanded APCP nozzles', () => {
    const apcp = COUPLED_BATES_PRESETS.apcp_standard;
    const baseSpec = {
      grain: {
        outerDiameter: 0.048,
        coreDiameter: 0.018,
        length: 0.085,
        inhibitedEnds: false,
      },
      grainCount: 3,
      throatDiameter: 0.011,
      expansionRatio: 8.0,
      webStep: 0.0002,
      burnRateCoeffSi: apcp.burnRateCoeffSi,
      burnRateExponent: apcp.burnRateExponent,
      propDensity: apcp.propDensity,
      cstar: apcp.cstar,
      gamma: apcp.gamma,
      cstarEfficiency: apcp.cstarEfficiency,
      cfEfficiency: apcp.cfEfficiency,
      ambientPressurePa: 101325,
    };

    const nom = simulateCoupledBates(baseSpec);
    // Exact point-by-point agreement with analytical coupledChamberPressure at initial burnArea
    const pc0Exact = coupledChamberPressure(
      nom.burnAreaM2[0],
      nom.throatAreaM2,
      apcp.propDensity,
      apcp.cstar,
      apcp.burnRateCoeffSi,
      apcp.burnRateExponent,
      apcp.cstarEfficiency,
    );
    expect(nom.chamberPressurePa[0]).toBeCloseTo(pc0Exact, 2);
    expect(nom.flowSeparationAtAveragePc).toBe(false);

    // Extreme over-expansion (Ae/At = 40 at sea level) must trip the Summerfield flow-separation flag
    const overExp = simulateCoupledBates({ ...baseSpec, expansionRatio: 40.0 });
    expect(overExp.flowSeparationAtAveragePc).toBe(true);
  });
});
