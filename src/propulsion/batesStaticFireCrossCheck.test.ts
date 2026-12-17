/**
 * Wave 5 — Coupled Saint-Robert BATES Static-Fire Cross-Check.
 *
 * Cross-checks Astraea's quasi-steady pressure-coupled BATES ballistics solver
 * (`simulateCoupledBates`, `src/propulsion/grainRegression.ts`) against:
 *   1. Richard Nakka's published Kappa SRM 4-grain BATES hardware geometry
 *      (`https://www.nakka-rocketry.net/kappa.html`, `ksb002.html`):
 *      4 uninhibited-end segments, OD = 55.9 mm (2.20 in), core = 19.05 mm (0.75 in),
 *      L = 101.6 mm (4.0 in), throat = 12.7 mm (0.500 in), Ae/At = 11:1.
 *      - KDX-002: ~2,000 N·s design target, 137 s measured delivered Isp (note:
 *        `COUPLED_BATES_PRESETS.kndx` uses a = 5.13 mm/(s·MPa^0.222), n = 0.222).
 *      - KSB-002: 1,821 N·s measured delivered impulse, 125.0 s measured Isp,
 *        evaluated using Nakka's published KNSB 0.81–3.79 MPa Saint-Robert law
 *        (a = 5.13 mm/(s·MPa^0.222), n = 0.222, c* = 885 m/s, gamma = 1.136).
 *   2. Standard 54 mm 3-grain APCP BATES exact analytical `coupledChamberPressure`
 *      agreement + Summerfield over-expansion flow-separation warning check.
 */
import { describe, expect, it } from 'vitest';
import {
  COUPLED_BATES_PRESETS,
  coupledChamberPressure,
  saintRobertSiFromMmPerSecMpaN,
  simulateCoupledBates,
} from './grainRegression';

describe('Wave 5 — Coupled BATES static-fire cross-check (Nakka Kappa & APCP)', () => {
  it('tracks Nakka Kappa-DX (KDX-002) 4-grain BATES design impulse, measured Isp, and mass balance', () => {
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
      propDensity: 1745,        // Nakka cast density (~1.49-1.54 kg across 4 grains)
      cstar: kndx.cstar,
      gamma: kndx.gamma,
      cstarEfficiency: kndx.cstarEfficiency,
      cfEfficiency: kndx.cfEfficiency,
      ambientPressurePa: 101325,
    });

    // Mass conservation between geometric propellant mass and integrated mdot*dt < 0.05%
    const massErrPct = Math.abs(res.integratedPropellantMassKg - res.propellantMassKg) / res.propellantMassKg * 100;
    expect(massErrPct).toBeLessThan(0.05);

    // Predicted 1,926.1 N·s (-3.7% vs ~2,000 N·s design target) and 127.7 s (-6.8% vs 137 s measured Isp)
    expect(res.totalImpulseNs).toBeGreaterThan(1850);
    expect(res.totalImpulseNs).toBeLessThan(2050);
    expect(res.deliveredIspS).toBeGreaterThan(122);
    expect(res.deliveredIspS).toBeLessThan(140);

    // 4-grain BATES with L/OD ≈ 1.82 produces a nearly neutral burn profile
    expect(res.progressivity).toBeGreaterThan(0.95);
    expect(res.progressivity).toBeLessThan(1.25);
    expect(res.burnTimeS).toBeGreaterThan(2.0);
    expect(res.burnTimeS).toBeLessThan(3.2);
  });

  it('tracks Nakka Kappa-SB (KSB-002) measured impulse and Isp using Nakka published KNSB law', () => {
    // Nakka published KNSB (65/35 KN/Sorbitol, 0.81-3.79 MPa regime):
    // a = 5.13 mm/(s·MPa^0.222), n = 0.222, c* = 885 m/s, gamma = 1.136.
    const aKnsb = saintRobertSiFromMmPerSecMpaN(5.13, 0.222);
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
      burnRateExponent: 0.222,
      propDensity: 1745,
      cstar: 885,
      gamma: 1.136,
      cstarEfficiency: 0.94,
      cfEfficiency: 0.94,
      ambientPressurePa: 101325,
    });

    const massErrPct = Math.abs(res.integratedPropellantMassKg - res.propellantMassKg) / res.propellantMassKg * 100;
    expect(massErrPct).toBeLessThan(0.05);
    // KSB-002 measured: 1,821 N·s delivered impulse, 125.0 s Isp (predicted 1,807.4 N·s / 119.8 s -> -0.75% / -4.2%)
    expect(res.totalImpulseNs).toBeGreaterThan(1720);
    expect(res.totalImpulseNs).toBeLessThan(1920);
    expect(res.deliveredIspS).toBeGreaterThan(115);
    expect(res.deliveredIspS).toBeLessThan(130);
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
