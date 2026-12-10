// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { NoseconeComponent, RocketVehicle } from './types';
import {
  evaluateNoseconeRadius,
  secantOgiveProperties,
  secantOgiveRadius,
  lvHaackRadius,
  powerLawRadius,
} from './noseGeometry';
import { aggregateVehicleMass } from './mass';
import { computeNoseconeCP, computeRocketStability } from '../aero/barrowman';
import { computeAerodynamicCurves, computeNoseconeWaveDrag } from '../aero/transonicAero';
import { createNoseconeGeometry } from '../viewport/geometry/proceduralNosecone';
import { noseR } from '../console/viewport/layout';
import { exportStep, noseconeRadius, tessellateVehicle } from '../formats/stepExport';
import { exportToOrk, parseOrkFile } from '../formats/orkParser';
import { exportRkt } from '../formats/rktExport';
import { parseRktString } from '../formats/rktParser';
import { createProjectEnvelope, readProject, writeProject } from '../formats/projectJson';
import { adoptProject } from '../state/project';
import { PRESET_ESTES_ALPHA } from '../state/presets';
import { formatAeroSweepCsv } from '../console/stages/aeroSweep';
import { AeroSweepCharts } from '../console/stages/AeroSweepCharts';
import { PartInspector } from '../console/shell/Inspector';
import { useSessionStore } from '../state/session';

function vehicleWithNose(nose: Partial<NoseconeComponent>): RocketVehicle {
  return {
    id: 'test-supersonic',
    name: 'Supersonic Test',
    version: '1.0',
    author: 'Astraea',
    components: [
      {
        id: 'nc',
        name: 'Nose Cone',
        type: 'nosecone',
        shape: 'ogive',
        length: 0.3,
        baseDiameter: 0.1,
        wallThickness: 0.002,
        isHollow: true,
        materialId: 'fiberglass',
        ...nose,
      },
      {
        id: 'bt',
        name: 'Body Tube',
        type: 'bodytube',
        length: 0.9,
        outerDiameter: 0.1,
        innerDiameter: 0.095,
        isMotorMount: true,
        materialId: 'fiberglass',
      },
      {
        id: 'fins',
        name: 'Fins',
        type: 'trapezoidfinset',
        finCount: 3,
        rootChord: 0.14,
        tipChord: 0.06,
        span: 0.09,
        sweepLength: 0.06,
        thickness: 0.003,
        crossSection: 'double_wedge',
        axialOffset: 0.76,
        materialId: 'fiberglass',
      },
    ],
  };
}

afterEach(() => {
  cleanup();
});

describe('Track 1A: LV-Haack, Power Law, and Secant Ogive geometry & aero', () => {
  it('evaluates exact secant ogive profile r(x) converging to tangent ogive at k=1 and conical at large k', () => {
    const L = 0.3;
    const R = 0.05;
    for (const k of [1.0, 1.5, 2.5, 10.0, 1e6]) {
      expect(secantOgiveRadius(L, R, k, 0)).toBe(0);
      expect(secantOgiveRadius(L, R, k, L)).toBe(R);
      let prev = 0;
      for (let i = 1; i <= 10; i++) {
        const rx = secantOgiveRadius(L, R, k, (i / 10) * L);
        expect(rx).toBeGreaterThan(prev);
        expect(rx).toBeLessThanOrEqual(R + 1e-15);
        prev = rx;
      }
    }

    // k = 1 matches tangent ogive; large k matches conical.
    for (let i = 0; i <= 10; i++) {
      const x = (i / 10) * L;
      const rTan = evaluateNoseconeRadius('ogive', L, R, x);
      const rSec1 = secantOgiveRadius(L, R, 1.0, x);
      expect(rSec1).toBeCloseTo(rTan, 12);

      const rCone = evaluateNoseconeRadius('conical', L, R, x);
      const rSecInf = secantOgiveRadius(L, R, 1e6, x);
      expect(Math.abs(rSecInf - rCone)).toBeLessThan(1e-6);
    }

    // Gauss-Legendre properties converge smoothly from tangent ogive to conical.
    const p1 = secantOgiveProperties(L, R, 1.0);
    const pMid = secantOgiveProperties(L, R, 2.0);
    const pInf = secantOgiveProperties(L, R, 1e6);
    expect(p1.cpFraction).toBeCloseTo(0.465, 2);
    expect(pInf.cpFraction).toBeCloseTo(2 / 3, 4);
    expect(pMid.cpFraction).toBeGreaterThan(p1.cpFraction);
    expect(pMid.cpFraction).toBeLessThan(pInf.cpFraction);

    // P0-3: extreme finite k = 1e160 must not overflow rho^2 into NaN.
    const rHuge = secantOgiveRadius(L, R, 1e160, 0.15);
    expect(Number.isFinite(rHuge)).toBe(true);
    expect(rHuge).toBeCloseTo(0.025, 12);
    const pHuge = secantOgiveProperties(L, R, 1e160);
    expect(Number.isFinite(pHuge.volume)).toBe(true);
    expect(Number.isFinite(pHuge.wettedArea)).toBe(true);
    expect(Number.isFinite(pHuge.cpFraction)).toBe(true);
    expect(pHuge.cpFraction).toBeCloseTo(2 / 3, 12);
    expect(pHuge.solidCgFrac).toBeCloseTo(0.75, 12);
  });

  it('computes mass, CP, wave drag, 3D mesh, and STEP export for LV-Haack, PowerLaw, and SecantOgive', () => {
    const configs: Array<Partial<NoseconeComponent>> = [
      { shape: 'lvhaack' },
      { shape: 'powerlaw', shapeParameter: 0.75 },
      { shape: 'secantogive', ogiveRadiusRatio: 1.5 },
    ];

    for (const cfg of configs) {
      const v = vehicleWithNose(cfg);
      const nc = v.components[0] as NoseconeComponent;

      const mass = aggregateVehicleMass(v);
      expect(mass.totalMass).toBeGreaterThan(0);
      expect(mass.cg).toBeGreaterThan(0);

      const stab = computeRocketStability(v);
      expect(stab.cp).toBeGreaterThan(0);
      expect(stab.totalCNa).toBeGreaterThan(0);

      const cdWave = computeNoseconeWaveDrag(nc, 2.5);
      expect(Number.isFinite(cdWave) && cdWave > 0).toBe(true);

      // 3D procedural lathe + viewport noseR + STEP tessellation all succeed.
      const geo = createNoseconeGeometry(nc.shape, nc.length, nc.baseDiameter, 16, 12, {
        shapeParameter: nc.shapeParameter,
        ogiveRadiusRatio: nc.ogiveRadiusRatio,
      });
      expect(geo.attributes.position.count).toBeGreaterThan(0);
      geo.dispose();

      expect(noseR(nc, 0)).toBe(0);
      expect(noseR(nc, nc.length)).toBeCloseTo(nc.baseDiameter / 2, 12);
      expect(noseconeRadius(nc.shape, nc.length, nc.baseDiameter / 2, nc.length, {
        shapeParameter: nc.shapeParameter,
        ogiveRadiusRatio: nc.ogiveRadiusRatio,
      })).toBeCloseTo(nc.baseDiameter / 2, 12);

      const tess = tessellateVehicle(v, { axialSteps: 12, radialSlices: 12 });
      expect(tess.solids[0].kind).toBe('nosecone');
      const step = exportStep(tess.solids);
      expect(step).toContain('ISO-10303-21;');
    }

    // Check analytical identities for LV-Haack and PowerLaw.
    expect(lvHaackRadius(0.05, 0)).toBe(0);
    expect(lvHaackRadius(0.05, 1)).toBeCloseTo(0.05, 12);
    expect(powerLawRadius(0.05, 1.0, 0.4)).toBeCloseTo(0.02, 12);
    expect(computeNoseconeCP('lvhaack', 0.3)).toBeCloseTo(0.4375 * 0.3, 12);
    expect(computeNoseconeCP('powerlaw', 0.3, { shapeParameter: 1.0 })).toBeCloseTo(0.2, 12);
  });

  it('preserves LV-Haack, PowerLaw (shapeParameter), and SecantOgive (ogiveRadiusRatio) through .ork round-trip', async () => {
    const cases: Array<{ nose: Partial<NoseconeComponent>; expectShape: NoseconeComponent['shape']; expectParam?: number; expectRatio?: number }> = [
      { nose: { shape: 'vonkarman' }, expectShape: 'vonkarman' },
      { nose: { shape: 'lvhaack' }, expectShape: 'lvhaack' },
      { nose: { shape: 'powerlaw', shapeParameter: 0.75 }, expectShape: 'powerlaw', expectParam: 0.75 },
      { nose: { shape: 'secantogive', ogiveRadiusRatio: 2.25 }, expectShape: 'secantogive', expectRatio: 2.25 },
    ];

    for (const tc of cases) {
      const src = vehicleWithNose(tc.nose);
      const orkBytes = await exportToOrk(src);
      const parsed = await parseOrkFile(orkBytes);
      const nose = parsed.components[0] as NoseconeComponent;
      expect(nose.shape).toBe(tc.expectShape);
      if (tc.expectParam !== undefined) {
        expect(nose.shapeParameter).toBeCloseTo(tc.expectParam, 6);
      }
      if (tc.expectRatio !== undefined) {
        expect(nose.ogiveRadiusRatio).toBeCloseTo(tc.expectRatio, 6);
      }
    }
  });

  it('round-trips RockSim (.rkt) shapes 4=Power, 5=Parabolic, 6=Haack (VonKarman & LV-Haack)', () => {
    const cases: Array<{ nose: Partial<NoseconeComponent>; expectCode: number; expectShape: NoseconeComponent['shape']; expectParam?: number }> = [
      { nose: { shape: 'conical' }, expectCode: 0, expectShape: 'conical' },
      { nose: { shape: 'ogive' }, expectCode: 1, expectShape: 'ogive' },
      { nose: { shape: 'elliptical' }, expectCode: 3, expectShape: 'elliptical' },
      { nose: { shape: 'powerlaw', shapeParameter: 0.65 }, expectCode: 4, expectShape: 'powerlaw', expectParam: 0.65 },
      { nose: { shape: 'parabolic' }, expectCode: 5, expectShape: 'parabolic' },
      { nose: { shape: 'vonkarman' }, expectCode: 6, expectShape: 'vonkarman' },
      { nose: { shape: 'lvhaack' }, expectCode: 6, expectShape: 'lvhaack' },
    ];

    for (const tc of cases) {
      const xml = exportRkt(vehicleWithNose(tc.nose));
      expect(xml).toContain(`<ShapeCode>${tc.expectCode}</ShapeCode>`);
      const parsed = parseRktString(xml);
      const nose = parsed.components[0] as NoseconeComponent;
      expect(nose.shape).toBe(tc.expectShape);
      if (tc.expectParam !== undefined) {
        expect(nose.shapeParameter).toBeCloseTo(tc.expectParam, 6);
      }
    }
  });

  it('round-trips extended nose shapes and validates bounds in project JSON', () => {
    const powerEnv = createProjectEnvelope({
      vehicle: vehicleWithNose({ shape: 'powerlaw', shapeParameter: 0.75 }),
    });
    const parsedPower = readProject(writeProject(powerEnv));
    const powerNose = parsedPower.vehicle.components[0] as NoseconeComponent;
    expect(powerNose.shape).toBe('powerlaw');
    expect(powerNose.shapeParameter).toBe(0.75);

    const secEnv = createProjectEnvelope({
      vehicle: vehicleWithNose({ shape: 'secantogive', ogiveRadiusRatio: 2.0 }),
    });
    const parsedSec = readProject(writeProject(secEnv));
    const secNose = parsedSec.vehicle.components[0] as NoseconeComponent;
    expect(secNose.shape).toBe('secantogive');
    expect(secNose.ogiveRadiusRatio).toBe(2.0);

    const lvEnv = createProjectEnvelope({
      vehicle: vehicleWithNose({ shape: 'lvhaack' }),
    });
    const parsedLv = readProject(writeProject(lvEnv));
    expect((parsedLv.vehicle.components[0] as NoseconeComponent).shape).toBe('lvhaack');

    // Out-of-range parameters fail closed on both envelope assembly and JSON load.
    expect(() =>
      createProjectEnvelope({ vehicle: vehicleWithNose({ shape: 'powerlaw', shapeParameter: 1.5 }) }),
    ).toThrow(/shapeParameter/);
    const badPowerRaw = writeProject(powerEnv).replace('"shapeParameter": 0.75', '"shapeParameter": 1.5');
    expect(badPowerRaw).toContain('1.5');
    expect(() => readProject(badPowerRaw)).toThrow(/shapeParameter/);

    expect(() =>
      createProjectEnvelope({ vehicle: vehicleWithNose({ shape: 'secantogive', ogiveRadiusRatio: 0.5 }) }),
    ).toThrow(/ogiveRadiusRatio/);
    const badSecRaw = writeProject(secEnv).replace('"ogiveRadiusRatio": 2', '"ogiveRadiusRatio": 0.5');
    expect(badSecRaw).toContain('0.5');
    expect(() => readProject(badSecRaw)).toThrow(/ogiveRadiusRatio/);
  });

  it('supports Mach 6.0 aero sweep curves, CSV export, and chart rendering', () => {
    const v = PRESET_ESTES_ALPHA;
    const curves = computeAerodynamicCurves(v, false, 61);
    expect(curves.machPoints.length).toBe(61);
    expect(curves.machPoints[40]).toBe(4.0);
    expect(curves.machPoints[60]).toBe(6.0);

    const sweep = curves.dragCurves.map((d) => ({
      mach: d.mach,
      off: d.totalCd,
      on: Math.max(0.15, d.totalCd - 0.03),
      cp: d.cp,
    }));
    const csv = formatAeroSweepCsv(sweep);
    const lines = csv.trim().split('\n');
    expect(lines.length).toBe(62);
    expect(lines[61].startsWith('6.000,')).toBe(true);

    render(<AeroSweepCharts points={sweep} cpSupported />);
    expect(screen.getByText(/Full sweep: 61 points \(Mach 0\.0–6\.0\)/i)).toBeTruthy();
  });

  it('exposes Power exponent n and Ogive radius ratio k controls in Inspector', () => {
    adoptProject(
      createProjectEnvelope({ vehicle: vehicleWithNose({ shape: 'powerlaw', shapeParameter: 0.6 }) }),
    );
    useSessionStore.setState({ selectedId: 'nc' });
    render(<PartInspector />);
    expect(screen.getByText('Power exponent n')).toBeTruthy();
    expect(screen.queryByText('Ogive radius ratio k')).toBeNull();
    cleanup();

    adoptProject(
      createProjectEnvelope({ vehicle: vehicleWithNose({ shape: 'secantogive', ogiveRadiusRatio: 1.75 }) }),
    );
    useSessionStore.setState({ selectedId: 'nc' });
    render(<PartInspector />);
    expect(screen.getByText('Ogive radius ratio k')).toBeTruthy();
    expect(screen.queryByText('Power exponent n')).toBeNull();
  });
});
