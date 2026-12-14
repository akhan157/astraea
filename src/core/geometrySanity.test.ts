import { describe, expect, it } from 'vitest';
import { PRESET_ESTES_ALPHA, PRESET_NASA_STUDENT_LAUNCH } from '../state/presets';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import type {
  BodyTubeComponent,
  EllipticalFinSetComponent,
  FreeformFinSetComponent,
  InternalComponent,
  NoseconeComponent,
  RocketVehicle,
  TransitionComponent,
  TrapezoidFinSetComponent,
} from './types';
import {
  evaluateGeometrySanity,
  GEOMETRY_SANITY_LIMITS,
  recommendedPartBounds,
} from './geometrySanity';

function cloneVehicle(v: RocketVehicle): RocketVehicle {
  return structuredClone(v);
}

describe('evaluateGeometrySanity', () => {
  it('passes realistic stock presets with zero errors and zero warnings', () => {
    const alpha = evaluateGeometrySanity(PRESET_ESTES_ALPHA, CERTIFIED_MOTORS.estes_c6);
    expect(alpha).toEqual({ valid: true, hasErrors: false, hasWarnings: false, findings: [] });

    const nsl = evaluateGeometrySanity(PRESET_NASA_STUDENT_LAUNCH, CERTIFIED_MOTORS.aerotech_k550w);
    expect(nsl).toEqual({ valid: true, hasErrors: false, hasWarnings: false, findings: [] });
  });

  it('flags non-positive and non-finite dimensions as hard errors', () => {
    const v = cloneVehicle(PRESET_ESTES_ALPHA);
    const nose = v.components.find((c): c is NoseconeComponent => c.type === 'nosecone')!;
    nose.length = 0;
    nose.baseDiameter = Number.NaN;
    const report = evaluateGeometrySanity(v);
    expect(report.valid).toBe(false);
    expect(report.hasErrors).toBe(true);
    expect(report.findings.some((f) => f.severity === 'error' && f.code === 'non-positive-dimension' && f.field === 'length')).toBe(true);
    expect(report.findings.some((f) => f.severity === 'error' && f.code === 'non-finite-dimension' && f.field === 'baseDiameter')).toBe(true);
  });

  it('flags innerDiameter >= outerDiameter on body tubes and annular internals', () => {
    const v = cloneVehicle(PRESET_ESTES_ALPHA);
    const bt = v.components.find((c): c is BodyTubeComponent => c.type === 'bodytube')!;
    bt.innerDiameter = bt.outerDiameter;
    const inner: InternalComponent = {
      id: 'bad-coupler',
      name: 'Bad Coupler',
      type: 'internal',
      part: 'tubecoupler',
      length: 0.05,
      outerDiameter: 0.02,
      innerDiameter: 0.025,
      axialOffset: 0.02,
      materialId: 'cardboard',
    };
    v.components.push(inner);

    const report = evaluateGeometrySanity(v);
    expect(report.valid).toBe(false);
    const idErrors = report.findings.filter((f) => f.severity === 'error' && f.code === 'tube-id-exceeds-od');
    expect(idErrors).toHaveLength(2);
    expect(idErrors.map((f) => f.componentId)).toEqual([bt.id, 'bad-coupler']);
  });

  it('flags motor OD exceeding mount bore (explicit mount and aft body tube fallback)', () => {
    // Explicit mount on Estes Alpha (BT-50 ID = 24.1 mm) with 54 mm K550 motor.
    const reportExplicit = evaluateGeometrySanity(PRESET_ESTES_ALPHA, CERTIFIED_MOTORS.aerotech_k550w);
    expect(reportExplicit.valid).toBe(false);
    expect(reportExplicit.findings.some((f) => f.severity === 'error' && f.code === 'motor-exceeds-mount-bore')).toBe(true);

    // No mount flagged: falls back to aft body tube ID.
    const vNoMount = cloneVehicle(PRESET_ESTES_ALPHA);
    for (const c of vNoMount.components) {
      if (c.type === 'bodytube') c.isMotorMount = false;
    }
    const reportFallback = evaluateGeometrySanity(vNoMount, CERTIFIED_MOTORS.aerotech_k550w);
    expect(reportFallback.valid).toBe(false);
    expect(reportFallback.findings.some((f) => f.severity === 'error' && f.code === 'motor-exceeds-mount-bore')).toBe(true);
  });

  it('flags motor length exceeding host tube length', () => {
    const v = cloneVehicle(PRESET_ESTES_ALPHA);
    const bt = v.components.find((c): c is BodyTubeComponent => c.type === 'bodytube')!;
    bt.length = 0.04; // Shorter than Estes C6 (70 mm).
    const report = evaluateGeometrySanity(v, CERTIFIED_MOTORS.estes_c6);
    expect(report.valid).toBe(false);
    expect(report.findings.some((f) => f.severity === 'error' && f.code === 'motor-exceeds-host-length')).toBe(true);
  });

  it('flags fin root chord exceeding host body tube length', () => {
    const v = cloneVehicle(PRESET_ESTES_ALPHA);
    const bt = v.components.find((c): c is BodyTubeComponent => c.type === 'bodytube')!;
    const fins = v.components.find((c): c is TrapezoidFinSetComponent => c.type === 'trapezoidfinset')!;
    fins.rootChord = bt.length + 0.05;
    const report = evaluateGeometrySanity(v);
    expect(report.valid).toBe(false);
    expect(report.findings.some((f) => f.severity === 'error' && f.code === 'fin-root-exceeds-tube' && f.componentId === fins.id)).toBe(true);
  });

  it('flags negative/zero hollow wall thickness and impossible transition geometry', () => {
    const v = cloneVehicle(PRESET_ESTES_ALPHA);
    const nose = v.components.find((c): c is NoseconeComponent => c.type === 'nosecone')!;
    nose.wallThickness = 0;

    const badTransition: TransitionComponent = {
      id: 'bad-trans',
      name: 'Impossible Boattail',
      type: 'transition',
      length: 0.05,
      foreDiameter: 0.0248,
      aftDiameter: 0.015,
      wallThickness: 0.01, // Exceeds aft radius (0.0075 m)
      isHollow: true,
      materialId: 'pla_3dprint',
    };
    v.components.push(badTransition);

    const report = evaluateGeometrySanity(v);
    expect(report.valid).toBe(false);
    expect(report.findings.some((f) => f.severity === 'error' && f.componentId === nose.id && f.field === 'wallThickness')).toBe(true);
    expect(report.findings.some((f) => f.severity === 'error' && f.code === 'transition-geometry-invalid' && f.componentId === 'bad-trans')).toBe(true);
  });

  it('emits physical realism warnings (without hard error) for extreme fin proportions, vehicle/nose fineness, steep transitions, and >20 m parts', () => {
    const v = cloneVehicle(PRESET_NASA_STUDENT_LAUNCH);
    const nose = v.components.find((c): c is NoseconeComponent => c.type === 'nosecone')!;
    nose.length = 2.5; // L/D = 2.5 / 0.152 = 16.4 > 12

    const bt2 = v.components.find((c): c is BodyTubeComponent => c.id === 'nsl-bt2')!;
    bt2.length = 22; // > 20 m AND pushes vehicle L/D > 40

    const fins = v.components.find((c): c is TrapezoidFinSetComponent => c.type === 'trapezoidfinset')!;
    fins.span = 0.9; // 0.9 / 0.152 = 5.9× > 4×, and AR = 2*0.9/(0.32+0.12) = 4.1 (inside 6), make tip smaller to push AR > 6 too:
    fins.rootChord = 0.2;
    fins.tipChord = 0.05; // AR = 2*0.9 / 0.25 = 7.2 > 6
    fins.thickness = 0.0005; // t/c = 0.0025 < 0.004

    const steepTrans: TransitionComponent = {
      id: 'steep-trans',
      name: 'Steep Reducer',
      type: 'transition',
      length: 0.05,
      foreDiameter: 0.152,
      aftDiameter: 0.04, // ratio = 3.8 > 3, half-angle = atan(0.112/0.1) = 48.2° > 30°
      wallThickness: 0.002,
      isHollow: true,
      materialId: 'fiberglass',
    };
    v.components.push(steepTrans);

    const report = evaluateGeometrySanity(v);
    expect(report.valid).toBe(true); // Warnings only — no hard errors!
    expect(report.hasErrors).toBe(false);
    expect(report.hasWarnings).toBe(true);

    const codes = new Set(report.findings.map((f) => f.code));
    expect(codes.has('extreme-nose-fineness')).toBe(true);
    expect(codes.has('extreme-part-dimension')).toBe(true);
    expect(codes.has('extreme-vehicle-fineness')).toBe(true);
    expect(codes.has('extreme-fin-span-ratio')).toBe(true);
    expect(codes.has('extreme-fin-aspect-ratio')).toBe(true);
    expect(codes.has('extreme-fin-thickness-ratio')).toBe(true);
    expect(codes.has('extreme-transition-angle')).toBe(true);
    expect(codes.has('extreme-transition-diameter-ratio')).toBe(true);
  });

  it('validates elliptical and freeform fin sets cleanly', () => {
    const v = cloneVehicle(PRESET_ESTES_ALPHA);
    const ell: EllipticalFinSetComponent = {
      id: 'ell-fins',
      name: 'Elliptical Fins',
      type: 'ellipticalfinset',
      finCount: 3,
      rootChord: 0.05,
      span: 0.15, // > 4 * 0.0248
      thickness: 0.02, // t/c = 0.4 > 0.25
      axialOffset: 0.2,
      materialId: 'balsa',
    };
    const ff: FreeformFinSetComponent = {
      id: 'ff-fins',
      name: 'Broken Freeform',
      type: 'freeformfinset',
      finCount: 3,
      points: [{ x: 0, y: 0 }, { x: 0.05, y: 0 }], // < 3 points
      thickness: 0.002,
      crossSection: 'rounded',
      axialOffset: 0.2,
      materialId: 'balsa',
    };
    v.components.push(ell, ff);

    const report = evaluateGeometrySanity(v);
    expect(report.valid).toBe(false);
    expect(report.findings.some((f) => f.code === 'extreme-fin-span-ratio' && f.componentId === 'ell-fins')).toBe(true);
    expect(report.findings.some((f) => f.code === 'extreme-fin-thickness-ratio' && f.componentId === 'ell-fins')).toBe(true);
    expect(report.findings.some((f) => f.severity === 'error' && f.code === 'fin-planform-invalid' && f.componentId === 'ff-fins')).toBe(true);
  });
});

describe('recommendedPartBounds', () => {
  it('scales soft slider bounds proportionally to rocket size and keeps min < max', () => {
    const alphaNose = PRESET_ESTES_ALPHA.components.find((c) => c.type === 'nosecone')!;
    const nslNose = PRESET_NASA_STUDENT_LAUNCH.components.find((c) => c.type === 'nosecone')!;
    const alphaNoseBounds = recommendedPartBounds(alphaNose, PRESET_ESTES_ALPHA);
    const nslNoseBounds = recommendedPartBounds(nslNose, PRESET_NASA_STUDENT_LAUNCH);

    // Larger rocket gets proportionally larger soft bounds.
    expect(nslNoseBounds.length.max).toBeGreaterThan(alphaNoseBounds.length.max);
    expect(nslNoseBounds.baseDiameter.max).toBeGreaterThan(alphaNoseBounds.baseDiameter.max);

    // Every component on both presets gets well-formed finite bounds with min < max
    // and caps single-part lengths at maxSinglePartM.
    for (const preset of [PRESET_ESTES_ALPHA, PRESET_NASA_STUDENT_LAUNCH]) {
      for (const comp of preset.components) {
        const bounds = recommendedPartBounds(comp, preset);
        expect(Object.keys(bounds).length).toBeGreaterThan(0);
        for (const [field, range] of Object.entries(bounds)) {
          expect(Number.isFinite(range.min), `${comp.id}.${field}.min`).toBe(true);
          expect(Number.isFinite(range.max), `${comp.id}.${field}.max`).toBe(true);
          expect(range.max, `${comp.id}.${field}`).toBeGreaterThan(range.min);
          if (field === 'length' || field === 'span' || field === 'rootChord') {
            expect(range.max, `${comp.id}.${field}`).toBeLessThanOrEqual(GEOMETRY_SANITY_LIMITS.maxSinglePartM);
          }
        }
      }
    }
  });

  it('constrains fin rootChord soft max to the host body tube length and tube innerDiameter below outerDiameter', () => {
    const alphaTube = PRESET_ESTES_ALPHA.components.find((c): c is BodyTubeComponent => c.type === 'bodytube')!;
    const alphaFins = PRESET_ESTES_ALPHA.components.find((c) => c.type === 'trapezoidfinset')!;

    const tubeBounds = recommendedPartBounds(alphaTube, PRESET_ESTES_ALPHA);
    expect(tubeBounds.innerDiameter.max).toBeLessThan(alphaTube.outerDiameter);

    const finBounds = recommendedPartBounds(alphaFins, PRESET_ESTES_ALPHA);
    expect(finBounds.rootChord.max).toBeLessThanOrEqual(alphaTube.length);
    expect(finBounds.span.max).toBeCloseTo(Math.max(0.0248 * GEOMETRY_SANITY_LIMITS.maxFinSpanToDiameter, 0.1), 6);
  });
});
