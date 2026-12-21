import { describe, it, expect } from 'vitest';
import {
  slugify,
  describeOrkPreview,
  describeBlueprintPreview,
  describeRktPreview,
  describeEngPreview,
  describeRsePreview,
  describeKmlPreview,
  describeStepPreview,
  describeStlPreview,
  isInformationalExportNote,
  buildKmlInputs,
  type KmlRunSnapshot,
} from './exportPreview';
import { PRESET_ESTES_ALPHA } from '../state/presets';
import { exportRkt } from './rktExport';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import type { RocketVehicle } from '../core/types';
import type { SixDofTelemetryPoint } from '../sim/sixDofSimulator';

function point(x: number, y: number, z: number, time: number): SixDofTelemetryPoint {
  return {
    time,
    position: { x, y, z },
    velocity: { x: 0, y: 0, z: 0 },
    speed: 0,
    mach: 0,
    altitude: z,
    acceleration: 0,
    angularVelocity: { p: 0, q: 0, r: 0 },
    angleOfAttackDeg: 0,
    q: { w: 1, x: 0, y: 0, z: 0 },
    pitchDeg: 0,
    rollDeg: 0,
    yawDeg: 0,
    drag: 0,
    thrust: 0,
    mass: 1,
    dynamicPressure: 0,
  };
}

function committedRun(over: Partial<KmlRunSnapshot> = {}): KmlRunSnapshot {
  return {
    runKey: 'test-key',
    freshness: 'current',
    telemetry: [point(0, 0, 0, 0), point(10, 5, 0, 60)],
    ...over,
  };
}

function ellipticalVehicle(): RocketVehicle {
  return {
    ...PRESET_ESTES_ALPHA,
    id: 'elliptical-fixture',
    name: 'Elliptical Fixture',
    components: [
      ...PRESET_ESTES_ALPHA.components.slice(0, 2),
      {
        id: 'efins',
        name: 'Elliptical Fins',
        type: 'ellipticalfinset',
        materialId: 'balsa',
        finCount: 3,
        rootChord: 0.08,
        span: 0.04,
        thickness: 0.003,
        axialOffset: 0.2,
      },
    ],
  };
}

describe('describeRktPreview', () => {
  it('clears the Estes Alpha preset with lossy-field notes', () => {
    const preview = describeRktPreview(PRESET_ESTES_ALPHA);
    expect(preview.canExport).toBe(true);
    expect(preview.refused).toEqual([]);
    expect(preview.filename).toBe('estes-alpha-iii-replica.rkt');
    expect(preview.omissions.join('\n')).toMatch(/ids, materials, and colors/);
  });

  it('refuses elliptical fin sets instead of silently lossy export', () => {
    const preview = describeRktPreview(ellipticalVehicle());
    expect(preview.canExport).toBe(false);
    expect(preview.refused).toHaveLength(1);
    expect(preview.refused[0]).toContain('Elliptical Fins');
    expect(preview.refused[0]).toContain('trapezoid');
  });

  it('refuses attached hardware with no preceding body tube', () => {
    const vehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      id: 'orphan-fixture',
      name: 'Orphan Fixture',
      components: [
        {
          id: 'chute',
          name: 'Lone Chute',
          type: 'parachute',
          materialId: 'nylon',
          diameter: 0.3,
          cd: 0.8,
          mass: 0.008,
          axialOffset: 0,
        },
      ],
    };
    const preview = describeRktPreview(vehicle);
    expect(preview.canExport).toBe(false);
    expect(preview.refused[0]).toContain('Lone Chute');
    expect(preview.refused[0]).toContain('body tube');
  });

  it('notes secant ogive nosecones exporting as ogive while von Karman exports natively as Haack', () => {
    const vkVehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: PRESET_ESTES_ALPHA.components.map((c) =>
        c.type === 'nosecone' ? { ...c, shape: 'vonkarman' as const } : c,
      ),
    };
    const vkPreview = describeRktPreview(vkVehicle);
    expect(vkPreview.canExport).toBe(true);
    expect(vkPreview.omissions.join('\n')).not.toMatch(/ogive/);

    const secVehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: PRESET_ESTES_ALPHA.components.map((c) =>
        c.type === 'nosecone' ? { ...c, shape: 'secantogive' as const, ogiveRadiusRatio: 1.5 } : c,
      ),
    };
    const secPreview = describeRktPreview(secVehicle);
    expect(secPreview.canExport).toBe(true);
    expect(secPreview.omissions.join('\n')).toMatch(/ogive/);
  });
});

describe('describeEngPreview', () => {
  it('clears the Estes C6 with curve-authority notes', () => {
    const preview = describeEngPreview(CERTIFIED_MOTORS.estes_c6);
    expect(preview.canExport).toBe(true);
    expect(preview.filename).toBe('estes_c6.eng');
    expect(preview.omissions.join('\n')).toMatch(/sole authority/);
  });

  it('refuses records the validator rejects', () => {
    const preview = describeEngPreview({ ...CERTIFIED_MOTORS.estes_c6, thrustCurve: [] });
    expect(preview.canExport).toBe(false);
    expect(preview.refused).toHaveLength(1);
    expect(preview.refused[0]).toContain('at least two points');
  });

  it('names dropped bare-number designation tokens', () => {
    const preview = describeEngPreview({ ...CERTIFIED_MOTORS.estes_c6, designation: 'Custom 123' });
    expect(preview.canExport).toBe(true);
    expect(preview.omissions.join('\n')).toMatch(/123/);
    expect(preview.omissions.join('\n')).toMatch(/dropped/);
  });
});

describe('describeRsePreview', () => {
  it('clears the Estes C6 and states the recomputed-metric and unit round-trip notes', () => {
    const preview = describeRsePreview(CERTIFIED_MOTORS.estes_c6);
    expect(preview.canExport).toBe(true);
    expect(preview.refused).toEqual([]);
    expect(preview.filename).toBe('estes_c6.rse');
    const notes = preview.omissions.join('\n');
    expect(notes).toMatch(/recomputed from the thrust curve/);
    expect(notes).toMatch(/millimetres and masses in grams/);
  });

  it('names the exact re-import designation for a manufacturer-prefixed record', () => {
    const preview = describeRsePreview(CERTIFIED_MOTORS.estes_c6);
    const notes = preview.omissions.join('\n');
    expect(notes).toMatch(/round-trips exactly/);
    expect(notes).toContain('<code> "C6"');
  });

  it('warns that a designation without the manufacturer prefix gains it on re-import', () => {
    const preview = describeRsePreview({
      ...CERTIFIED_MOTORS.estes_c6,
      designation: 'C6 Replica',
    });
    expect(preview.canExport).toBe(true);
    const notes = preview.omissions.join('\n');
    expect(notes).toMatch(/re-imports as "Estes C6 Replica"/);
    expect(notes).not.toMatch(/round-trips exactly/);
  });

  it('refuses records the validator rejects', () => {
    const preview = describeRsePreview({ ...CERTIFIED_MOTORS.estes_c6, thrustCurve: [] });
    expect(preview.canExport).toBe(false);
    expect(preview.refused).toHaveLength(1);
    expect(preview.refused[0]).toContain('at least two points');
  });
});

describe('describeKmlPreview', () => {
  it('refuses without a committed run', () => {
    const preview = describeKmlPreview(null, 'estes-alpha-iii-replica');
    expect(preview.canExport).toBe(false);
    expect(preview.refused[0]).toContain('Flight Sim');
  });

  it('clears a run with a published payload and resolves touchdown inputs', () => {
    const run = committedRun();
    const preview = describeKmlPreview(run, 'estes-alpha-iii-replica');
    expect(preview.canExport).toBe(true);
    expect(preview.filename).toBe('estes-alpha-iii-replica-containment.kml');
    expect(preview.omissions.join('\n')).toMatch(/ENU/);
    expect(preview.omissions.join('\n')).toMatch(/freeze at click time/);
    const inputs = buildKmlInputs(run);
    expect(inputs.landings).toEqual([{ x: 10, y: 5 }]);
    expect(inputs.apogeeTrack).toHaveLength(2);
    expect(inputs.apogeeTrack[1]).toEqual({ x: 10, y: 5, z: 0 });
  });

  it('labels a stale committed run as a frozen snapshot but still exports', () => {
    const preview = describeKmlPreview(committedRun({ freshness: 'stale' }), 'slug');
    expect(preview.canExport).toBe(true);
    expect(preview.omissions.join('\n')).toMatch(/STALE/);
    expect(preview.omissions.join('\n')).toMatch(/frozen snapshot/);
  });

  it('refuses a committed run whose telemetry payload has not been published', () => {
    const preview = describeKmlPreview(committedRun({ telemetry: [] }), 'slug');
    expect(preview.canExport).toBe(false);
    expect(preview.refused[0]).toContain('test-key');
    expect(preview.refused[0]).toMatch(/payload/);
    expect(() => buildKmlInputs(committedRun({ telemetry: [] }))).toThrow(/no telemetry/);
  });

  it('refuses a structurally invalid published payload at input build time', () => {
    expect(() =>
      buildKmlInputs(committedRun({ telemetry: [{ time: 0 }] })),
    ).toThrow(/not a published track point/);
  });
});

describe('describeStepPreview', () => {
  it('clears the preset as OML-only with skipped-hardware notes', () => {
    const preview = describeStepPreview(PRESET_ESTES_ALPHA);
    expect(preview.canExport).toBe(true);
    expect(preview.filename).toBe('estes-alpha-iii-replica.step');
    expect(preview.omissions.join('\n')).toMatch(/Outer mold line only/);
    expect(preview.omissions.join('\n')).toMatch(/12" Parachute/);
  });

  it('carries the tessellator refusal for bodyless vehicles', () => {
    const preview = describeStepPreview({
      ...PRESET_ESTES_ALPHA,
      id: 'mass-only',
      name: 'Mass Only',
      components: [
        {
          id: 'sled',
          name: 'Sled',
          type: 'masscomponent',
          materialId: 'aluminum',
          mass: 0.1,
          length: 0.1,
          axialOffset: 0,
        },
      ],
    });
    expect(preview.canExport).toBe(false);
    expect(preview.refused).toHaveLength(1);
  });
});

describe('describeStlPreview', () => {
  it('clears the preset with the SI-metres convention note', () => {
    const preview = describeStlPreview(PRESET_ESTES_ALPHA);
    expect(preview.canExport).toBe(true);
    expect(preview.filename).toBe('estes-alpha-iii-replica.stl');
    expect(preview.omissions.join('\n')).toMatch(/SI metres/);
  });

  it('carries the tessellator refusal for fin sets before any tube', () => {
    const preview = describeStlPreview({
      ...PRESET_ESTES_ALPHA,
      id: 'fin-first',
      name: 'Fin First',
      components: [
        {
          id: 'fins',
          name: 'Early Fins',
          type: 'trapezoidfinset',
          materialId: 'balsa',
          finCount: 3,
          rootChord: 0.07,
          tipChord: 0.03,
          span: 0.05,
          sweepLength: 0.03,
          thickness: 0.002,
          crossSection: 'square',
          axialOffset: 0,
        },
      ],
    });
    expect(preview.canExport).toBe(false);
    expect(preview.refused[0]).toContain('Early Fins');
  });
});

for (const [feature, value] of [['massOverride', 0], ['cgOverride', 0], ['cgOverride', 0.025]] as const) {
  it(`RockSim preview and direct export agree on ${feature}=${value} refusal`, () => {
    const vehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: PRESET_ESTES_ALPHA.components.map((part) => part.type === 'bodytube' ? { ...part, [feature]: value } : part),
    };
    const preview = describeRktPreview(vehicle);
    expect(preview.canExport).toBe(false);
    expect(preview.refused).toHaveLength(1);
    expect(preview.refused[0]).toMatch(new RegExp(feature));
    expect(() => exportRkt(vehicle)).toThrow(preview.refused[0]);
  });
}

it('RockSim preview and direct export both accept a positive mass override on a body tube', () => {
  const vehicle: RocketVehicle = {
    ...PRESET_ESTES_ALPHA,
    components: PRESET_ESTES_ALPHA.components.map((part) => part.type === 'bodytube' ? { ...part, massOverride: 0.025 } : part),
  };
  expect(describeRktPreview(vehicle).canExport).toBe(true);
  expect(exportRkt(vehicle)).toContain('<KnownMass>25</KnownMass>');
});

for (const separator of ['transition', 'nosecone'] as const) {
  it(`preview agrees with the writer that a ${separator} closes the previous tube attachment`, () => {
    const nose = PRESET_ESTES_ALPHA.components[0];
    const tube = PRESET_ESTES_ALPHA.components[1];
    const fin = PRESET_ESTES_ALPHA.components[2];
    const separatingPart = separator === 'nosecone' ? nose : {
      id: 'transition', name: 'Transition', type: 'transition' as const, length: 0.05,
      foreDiameter: 0.0248, aftDiameter: 0.02, wallThickness: 0.001, isHollow: true, materialId: 'cardboard',
    };
    const vehicle: RocketVehicle = { ...PRESET_ESTES_ALPHA, components: [tube, separatingPart, fin] };
    const preview = describeRktPreview(vehicle);
    expect(preview.canExport).toBe(false);
    expect(preview.refused.join(' ')).toMatch(/body tube/);
    expect(() => exportRkt(vehicle)).toThrow(/none precedes it/);
  });
}

it('RockSim preview states the mass-preservation subset precisely', () => {
  const omissions = describeRktPreview(PRESET_ESTES_ALPHA).omissions.join(' ');
  expect(omissions).toMatch(/Material-derived masses are recomputed/);
  expect(omissions).toMatch(/mass-object and parachute masses are carried/);
  expect(omissions).toMatch(/CG override without a mass is refused/);
});

describe('describeOrkPreview', () => {
  it('clears the single-stage Estes Alpha preset', () => {
    const preview = describeOrkPreview(PRESET_ESTES_ALPHA);
    expect(preview.canExport).toBe(true);
    expect(preview.refused).toEqual([]);
    expect(preview.filename).toBe('estes-alpha-iii-replica.ork');
  });

  it('allows multiple fin sets (canards or 2-stage fins) and fins on earlier body tubes', () => {
    const [nose, tube, fin] = PRESET_ESTES_ALPHA.components;
    const canardVehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: [...PRESET_ESTES_ALPHA.components, { ...fin, id: 'canards', name: 'Forward Canards' }],
    };
    expect(describeOrkPreview(canardVehicle).canExport).toBe(true);

    const stagedVehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: [nose, tube, fin, { ...tube, id: 'aft-tube', name: 'Aft Tube' }],
    };
    expect(describeOrkPreview(stagedVehicle).canExport).toBe(true);
  });

  it('refuses a fin set placed ahead of the first body tube or after an intervening transition', () => {
    const nose = PRESET_ESTES_ALPHA.components.find((c) => c.type === 'nosecone')!;
    const tube = PRESET_ESTES_ALPHA.components.find((c) => c.type === 'bodytube')!;
    const fin = PRESET_ESTES_ALPHA.components.find((c) => c.type === 'trapezoidfinset')!;
    const beforeTube: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: [nose, { ...fin, id: 'nose-strake', name: 'Nose Strake' }],
    };
    const preview1 = describeOrkPreview(beforeTube);
    expect(preview1.canExport).toBe(false);
    expect(preview1.refused[0]).toMatch(/requires fin set 'Nose Strake' after a body tube/);

    const pastTransition: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: [
        nose,
        tube,
        { id: 'boattail', name: 'Boattail', type: 'transition', length: 0.05, foreDiameter: 0.024, aftDiameter: 0.018, wallThickness: 0, isHollow: false, materialId: 'cardboard' },
        { ...fin, id: 'tail-fin', name: 'Tail Fin', axialOffset: tube.type === 'bodytube' ? tube.length + 0.01 : 1 },
      ],
    };
    const preview2 = describeOrkPreview(pastTransition);
    expect(preview2.canExport).toBe(false);
    expect(preview2.refused[0]).toMatch(/past the aft end of its host body tube across an intervening transition/);

    // Fin seated on the preceding tube but listed after a transition exports with an explicit order-change disclosure
    const onTubeAfterTransition: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: [
        nose,
        tube,
        { id: 'boattail', name: 'Boattail', type: 'transition', length: 0.05, foreDiameter: 0.024, aftDiameter: 0.018, wallThickness: 0, isHollow: false, materialId: 'cardboard' },
        { ...fin, id: 'tube-fin', name: 'Tube Fin', axialOffset: 0.1 },
      ],
    };
    const preview3 = describeOrkPreview(onTubeAfterTransition);
    expect(preview3.canExport).toBe(true);
    expect(preview3.omissions.some((o) => o.includes('Tube Fin') && o.includes('preceding body tube'))).toBe(true);
  });

  it('refuses partial or multiple measured mass overrides', () => {
    const vehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      measuredMass: [{ name: 'Nose group', componentIds: [PRESET_ESTES_ALPHA.components[0].id], massKg: 0.05, source: 'measured' }],
    };
    const preview = describeOrkPreview(vehicle);
    expect(preview.canExport).toBe(false);
    expect(preview.refused[0]).toMatch(/whole-vehicle measured mass\/CG override/);
  });

  it('discloses multi-stage flattening and secant ogive caveats', () => {
    const vehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: PRESET_ESTES_ALPHA.components.map((c) =>
        c.type === 'nosecone' ? { ...c, shape: 'secantogive' as const, ogiveRadiusRatio: 1.5 } : c,
      ),
      staging: {
        stages: [
          { name: 'Sustainer', componentIds: [PRESET_ESTES_ALPHA.components[0].id], ignitionDelayS: 1, separationDelayS: 0 },
          { name: 'Booster', componentIds: PRESET_ESTES_ALPHA.components.slice(1).map((c) => c.id), ignitionDelayS: 0, separationDelayS: 0.5 },
        ],
      },
    };
    const preview = describeOrkPreview(vehicle);
    expect(preview.canExport).toBe(true);
    expect(preview.omissions.join('\n')).toMatch(/flattened into a single Sustainer Stage/);
    expect(preview.omissions.join('\n')).toMatch(/secant ogive/);
  });
});

describe('describeBlueprintPreview and informational note classification', () => {
  it('discloses schematic nosecone and curved transition notes in SVG and STEP previews', () => {
    const vehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      components: [
        ...PRESET_ESTES_ALPHA.components.slice(0, 2),
        {
          id: 'boattail', name: 'Curved Boattail', type: 'transition', length: 0.04,
          foreDiameter: 0.0248, aftDiameter: 0.019, wallThickness: 0.001, isHollow: true,
          shape: 'ogive', materialId: 'cardboard',
        },
      ],
    };
    const svg = describeBlueprintPreview(vehicle, 'svg');
    expect(svg.canExport).toBe(true);
    expect(svg.omissions.join('\n')).toMatch(/Schematic nosecone/);
    expect(svg.omissions.join('\n')).toMatch(/curved transition/i);
    const step = describeStepPreview(vehicle);
    expect(step.canExport).toBe(true);
    expect(step.omissions.join('\n')).toMatch(/Curved transition tessellated as straight conical frustum/);
  });

  it('distinguishes informational SI-metre notes from lossy warnings', () => {
    const step = describeStepPreview(PRESET_ESTES_ALPHA);
    const infoNotes = step.omissions.filter(isInformationalExportNote);
    const lossyNotes = step.omissions.filter((n) => !isInformationalExportNote(n));
    expect(infoNotes.some((n) => n.includes('SI metre LENGTH_UNIT'))).toBe(true);
    expect(lossyNotes.some((n) => n.includes('Outer mold line only'))).toBe(true);
  });
});

describe('portable export filenames', () => {
  it.each([
    ['../..\\A:B*?"<>| /C. ', 'a-b-c'],
    ['.\x00../..', 'vehicle'],
    [' CON.txt ', '_con.txt'],
    ['LPT¹', '_lpt1'],
    ['Aux', '_aux'],
    ['com10', 'com10'],
    ['Étoile 2.5', 'étoile-2.5'],
  ])('sanitizes %j', (name, expected) => {
    expect(slugify(name)).toBe(expected);
  });

  it('leaves space for suffixes even for long Unicode names', () => {
    expect(slugify('星'.repeat(300))).toBe('星'.repeat(50));
  });
});

it('refuses a fin set RockSim cannot represent for its shape, not for the mass it carries', () => {
  const vehicle: RocketVehicle = {
    ...PRESET_ESTES_ALPHA,
    components: PRESET_ESTES_ALPHA.components.map((part) => part.type === 'trapezoidfinset'
      ? { ...part, type: 'ellipticalfinset' as const, massOverride: 0.01 } as unknown as RocketVehicle['components'][number] : part),
  };
  const preview = describeRktPreview(vehicle);
  expect(preview.refused).toHaveLength(1);
  expect(preview.refused[0]).toContain('no elliptical fin-set node');
  expect(() => exportRkt(vehicle)).toThrow(/ellipticalfinset/);
});
