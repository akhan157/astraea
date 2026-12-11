/**
 * Vehicle-level changes must reach the freshness diff (accuracy bundle).
 *
 * `diffDesigns` compares components field by field, so a new component field
 * (the nose tip radius) is already covered. The vehicle itself is not a list of
 * components: the site, the aero inputs and the flight opt-ins are compared
 * here, so the amber "changed since run" banner cannot read "current" while the
 * run key and the qualification badge say stale.
 */
import { describe, expect, it } from 'vitest';
import { PRESET_NASA_STUDENT_LAUNCH } from '../state/presets';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import { diffDesigns, FIELD_LABELS, staleReasons } from './diff';
import { fmtVal, parseTyped, stageForChange } from './shell/Shell';
import type { Design } from './design';

function design(patch: (vehicle: Design['vehicle']) => void = () => {}): Design {
  const vehicle = structuredClone(PRESET_NASA_STUDENT_LAUNCH);
  patch(vehicle);
  return {
    vehicle,
    motorId: 'aerotech_k550w',
    options: {
      railLength: 3.66, railElevationDeg: 85, railAzimuthDeg: 0, windSpeedSurface: 3,
      windAzimuthDeg: 0, finCantAngleDeg: 0, mainDeployAltitudeAGL: 213, launchAltitudeASL: 0,
    },
    calibrationFitInputKey: null,
    calibrationApplicability: { status: 'none' },
    mission: { name: 'm', site: 's', targetApogeeM: 1 },
  };
}

const fields = (a: Design, b: Design): string[] => diffDesigns(a, b).map((change) => change.field);

describe('vehicle-level freshness changes', () => {
  it('reports nothing for an unchanged design', () => {
    expect(diffDesigns(design(), design())).toEqual([]);
  });

  it('reports the site temperature and altitude', () => {
    const changes = diffDesigns(design(), design((v) => { v.launchSite = { altitudeM: 400, temperatureC: 30 }; }));
    expect(fields(design(), design((v) => { v.launchSite = { altitudeM: 400, temperatureC: 30 }; }))).toEqual(
      expect.arrayContaining(['altitudeM', 'temperatureC']),
    );
    expect(changes.every((c) => ['altitudeM', 'temperatureC'].includes(c.field))).toBe(true);
    expect(changes.every((c) => c.input === 'launch')).toBe(true);
  });

  it('reports the nozzle opt-in, the built-up drag opt-in and the aero inputs', () => {
    expect(fields(design(), design((v) => { v.nozzleExitDiameter = 0.05; }))).toContain('nozzleExitDiameter');
    expect(fields(design(), design((v) => { v.nozzleExitDiameter = 0.05; v.nozzleBackPressureThrust = true; })))
      .toEqual(expect.arrayContaining(['nozzleExitDiameter', 'nozzleBackPressureThrust']));
    expect(fields(design(), design((v) => { v.flightDragSource = 'calibrated'; }))).toContain('flightDragSource');
    expect(fields(design(), design((v) => { v.surfaceFinish = 'Smooth Paint'; }))).toContain('surfaceFinish');
    expect(fields(design(), design((v) => { v.forceTurbulentFlow = true; }))).toContain('forceTurbulentFlow');
  });

  it('reports the nose tip radius as a per-part change with its label', () => {
    const changes = diffDesigns(design(), design((v) => {
      const nose = v.components.find((c) => c.type === 'nosecone');
      if (nose) (nose as { tipRadius?: number }).tipRadius = 0.003;
    }));
    expect(changes).toHaveLength(1);
    expect(changes[0].field).toBe('tipRadius');
    expect(changes[0].label).toBe('Von Kármán Nosecone · Nose tip radius');
    expect(changes[0].input).toBe('geometry');
  });
});

describe('flown wind profile in the design diff (collegiate 1.0 M2)', () => {
  it('compares the wind table by value and notices it being added or removed', async () => {
    const { diffDesigns } = await import('./diff');
    const { designOf } = await import('./design');
    const { createProjectEnvelope } = await import('../formats/projectJson');
    const { withWeatherProfile } = await import('../application/weatherSnapshots');
    const { DEFAULT_WORKSPACE } = await import('../application/workspace');
    const { DEFAULT_MISSION } = await import('../application/mission');
    const { PRESET_ESTES_ALPHA } = await import('../state/presets');
    const layers = [{ altitudeM: 0, speedMs: 2, directionFromDeg: 270, tempC: 15, pressureHpa: 1013 }, { altitudeM: 500, speedMs: 8, directionFromDeg: 270, tempC: 10, pressureHpa: 950 }];
    const make = (profile: boolean) => withWeatherProfile(createProjectEnvelope({ vehicle: PRESET_ESTES_ALPHA, workspace: { ...structuredClone(DEFAULT_WORKSPACE), ...(profile ? { windModel: 'profile' as const } : {}) } }), 'manual', layers, 'manual', '2026-12-05T00:00:00.000Z');
    const on1 = designOf(make(true), DEFAULT_MISSION);
    const on2 = designOf(make(true), DEFAULT_MISSION);
    expect(on1.options.windTable).not.toBe(on2.options.windTable);
    expect(diffDesigns(on1, on2).filter((c) => c.field === 'windTable')).toEqual([]);
    const off = designOf(make(false), DEFAULT_MISSION);
    expect(diffDesigns(on1, off).map((c) => c.field)).toContain('windTable');
    expect(diffDesigns(off, on1).map((c) => c.field)).toContain('windTable');
  });

  it('tracks transonicBoattailModel changes in diffDesigns and marks flight stale', () => {
    const withRans = design((v) => { v.transonicBoattailModel = 'rans_matrix_a'; });
    const withOracle = design((v) => { v.transonicBoattailModel = 'classic_oracle'; });
    const changes = diffDesigns(withRans, withOracle);
    expect(changes.map((c) => c.field)).toContain('transonicBoattailModel');
    expect(staleReasons('flight', changes).map((c) => c.field)).toContain('transonicBoattailModel');
  });
});

describe('v0.14–v0.15 labels, granular 2-stage diffs, fmtVal and stage routing', () => {
  it('labels nosecone shape parameters and vehicle aero flags cleanly', () => {
    expect(FIELD_LABELS.shape).toBe('Profile shape');
    expect(FIELD_LABELS.shapeParameter).toBe('Power exponent n');
    expect(FIELD_LABELS.ogiveRadiusRatio).toBe('Ogive radius ratio k');
    expect(FIELD_LABELS.surfaceFinish).toBe('Surface finish');
    expect(FIELD_LABELS.forceTurbulentFlow).toBe('Forced turbulent flow');

    const a = design((v) => {
      const nose = v.components.find((c) => c.type === 'nosecone');
      if (nose && nose.type === 'nosecone') { nose.shape = 'powerlaw'; nose.shapeParameter = 0.65; }
    });
    const b = design((v) => {
      const nose = v.components.find((c) => c.type === 'nosecone');
      if (nose && nose.type === 'nosecone') { nose.shape = 'powerlaw'; nose.shapeParameter = 0.75; }
    });
    const changes = diffDesigns(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0].label).toBe('Von Kármán Nosecone · Power exponent n');
    expect(fmtVal(changes[0], changes[0].from, 'metric', {})).toBe('0.65');
    expect(fmtVal(changes[0], changes[0].to, 'metric', {})).toBe('0.75');
    expect(fmtVal(changes[0], changes[0].to, 'imperial', {})).toBe('0.75');
  });

  it('formats dimensionless, site, staging, and transonic values without mm corruption', () => {
    const mk = (field: string) => ({ id: field, field, label: field, from: null, to: null, input: 'geometry' as const });
    expect(fmtVal(mk('ogiveRadiusRatio'), 1.5, 'metric', {})).toBe('1.50');
    expect(fmtVal(mk('altitudeM'), 400, 'metric', {})).toBe('400 m');
    expect(fmtVal(mk('altitudeM'), 400, 'imperial', {})).toBe('1,312 ft');
    expect(fmtVal(mk('temperatureC'), 30, 'metric', {})).toBe('30 °C');
    expect(fmtVal(mk('temperatureC'), 21.5, 'metric', {})).toBe('21.5 °C');
    expect(fmtVal(mk('ignitionDelayS'), 0.5, 'metric', {})).toBe('0.50 s');
    expect(fmtVal(mk('separationDelayS'), 1.25, 'metric', {})).toBe('1.25 s');
    expect(fmtVal(mk('maxIgnitionTiltDeg'), null, 'metric', {})).toBe('off');
    expect(fmtVal(mk('maxIgnitionTiltDeg'), 20, 'metric', {})).toBe('20.0°');
    expect(fmtVal(mk('transonicBoattailModel'), 'rans_matrix_a', 'metric', {})).toBe('Astraea 1.1 RANS');
    expect(fmtVal(mk('transonicBoattailModel'), 'classic_oracle', 'metric', {})).toBe('Classic parity');
  });

  it('emits granular per-property diffs for 2-stage edits instead of 2 stages -> 2 stages', () => {
    const staged = (mutate?: (v: Design['vehicle']) => void) => design((v) => {
      const ids = v.components.map((c) => c.id);
      v.staging = {
        stages: [
          {
            name: 'Sustainer',
            componentIds: ids.slice(0, 3),
            motor: structuredClone(CERTIFIED_MOTORS.aerotech_k550w),
            ignitionDelayS: 0.5,
            separationDelayS: 0,
          },
          {
            name: 'Booster',
            componentIds: ids.slice(3),
            ignitionDelayS: 0,
            separationDelayS: 0.25,
          },
        ],
      };
      mutate?.(v);
    });

    const base = staged();
    const edited = staged((v) => {
      v.staging!.stages[0].ignitionDelayS = 1.25;
      v.staging!.stages[0].maxIgnitionTiltDeg = 20;
      v.staging!.stages[0].motor = structuredClone(CERTIFIED_MOTORS.estes_c6);
      v.staging!.stages[1].separationDelayS = 0.75;
      const moved = v.staging!.stages[0].componentIds.pop()!;
      v.staging!.stages[1].componentIds.unshift(moved);
    });

    const changes = diffDesigns(base, edited);
    expect(changes.map((c) => c.label)).toEqual(expect.arrayContaining([
      'Sustainer ignition delay',
      'Separation delay',
      'Max ignition tilt lockout',
      'Sustainer motor',
    ]));
    expect(changes.some((c) => c.field === 'stageAssignment')).toBe(true);
    expect(changes.some((c) => c.from === '2 stages' && c.to === '2 stages')).toBe(false);

    const addedBooster = diffDesigns(design(), base);
    expect(addedBooster.find((c) => c.field === 'staging')).toMatchObject({
      label: 'Staging configuration',
      from: 'single stage',
      to: '2 stages',
    });
  });

  it('routes non-part WhyStale changes to their owning stage', () => {
    const mk = (field: string) => ({ id: field, field, label: field, from: null, to: null, input: 'geometry' as const });
    expect(stageForChange(mk('transonicBoattailModel'))).toBe('aero');
    expect(stageForChange(mk('surfaceFinish'))).toBe('aero');
    expect(stageForChange(mk('forceTurbulentFlow'))).toBe('aero');
    expect(stageForChange(mk('motorId'))).toBe('motor');
    expect(stageForChange(mk('altitudeM'))).toBe('mission');
    expect(stageForChange(mk('temperatureC'))).toBe('mission');
    expect(stageForChange(mk('ignitionDelayS'))).toBe('airframe');
    expect(stageForChange(mk('maxIgnitionTiltDeg'))).toBe('airframe');
  });

  it('parses power, ogive, and tip typed commands cleanly', () => {
    const components = structuredClone(PRESET_NASA_STUDENT_LAUNCH.components);
    const nose = components.find((c) => c.type === 'nosecone')!;
    const fins = components.find((c) => c.type === 'trapezoidfinset')!;

    const power = parseTyped('power 0.65', { selected: nose, components, units: 'metric' });
    expect(power).toMatchObject({ target: nose, field: 'shapeParameter', si: 0.65, extraPatch: { shape: 'powerlaw' } });
    expect(power?.text).not.toContain('mm');

    const ogive = parseTyped('ogive 1.5', { selected: nose, components, units: 'metric' });
    expect(ogive).toMatchObject({ target: nose, field: 'ogiveRadiusRatio', si: 1.5, extraPatch: { shape: 'secantogive' } });

    const noseTip = parseTyped('tip 3', { selected: nose, components, units: 'metric' });
    expect(noseTip).toMatchObject({ target: nose, field: 'tipRadius', si: 0.003 });

    const finTip = parseTyped('tip 50', { selected: fins, components, units: 'metric' });
    expect(finTip).toMatchObject({ target: fins, field: 'tipChord', si: 0.05 });
  });
});
