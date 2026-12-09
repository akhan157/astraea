/**
 * Blueprint SVG exporter tests.
 *
 * Acceptance contract: the exported standalone SVG is a dark-CAD side view
 * with exactly one shape per outer-mold-line body component (nose cone, body
 * tube, transition, fin set), dimension labels for lengths and diameters,
 * a total-length label, and a viewBox derived from vehicle length and the
 * widest feature.
 */
import { describe, it, expect } from 'vitest';
import { exportBlueprintSvg } from './blueprint';
import type { BlueprintExportOptions } from './blueprint';
import {
  RocketVehicle,
  RocketComponent,
  NoseconeComponent,
  TransitionComponent,
  TrapezoidFinSetComponent,
} from '../core/types';

function vehicle(name: string, components: RocketComponent[]): RocketVehicle {
  return { id: 'v1', name, version: '1.0', author: 'test', components };
}

const AXIAL_VEHICLE = vehicle('Test & Rocket', [
  {
    id: 'nc1',
    name: 'Ogive Nose',
    type: 'nosecone',
    shape: 'ogive',
    length: 0.16,
    baseDiameter: 0.04,
    wallThickness: 0.002,
    isHollow: true,
    materialId: 'cardboard',
  },
  {
    id: 'bt1',
    name: 'Main Tube',
    type: 'bodytube',
    length: 0.5,
    outerDiameter: 0.04,
    innerDiameter: 0.038,
    materialId: 'cardboard',
  },
  {
    id: 'tr1',
    name: 'Boat Tail',
    type: 'transition',
    length: 0.05,
    foreDiameter: 0.04,
    aftDiameter: 0.03,
    wallThickness: 0.002,
    isHollow: true,
    materialId: 'cardboard',
  },
  {
    id: 'fn1',
    name: 'Tail Fins',
    type: 'trapezoidfinset',
    finCount: 3,
    rootChord: 0.09,
    tipChord: 0.04,
    span: 0.06,
    sweepLength: 0.03,
    thickness: 0.003,
    crossSection: 'square',
    axialOffset: 0.38,
    materialId: 'balsa',
  },
]);

const shapes = (svg: string): number => (svg.match(/class="bp-shape"/g) || []).length;
const fins = (svg: string): number => (svg.match(/class="bp-fin"/g) || []).length;

describe('blueprint build notes', () => {
  it('lists every fin dimension and the fin position in the requested units', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE, { units: 'metric' });
    expect(svg).toContain('Tail Fins: 3 trapezoidal fins; root 90.0 mm, tip 40.0 mm, span 60.0 mm, sweep 30.0 mm, thickness 3.0 mm.');
    expect(svg).toContain('Root leading edge 540.0 mm from the tip (380.0 mm behind the front of “Main Tube”).');
    expect(svg).toContain('Total Length: 710 mm');
    const imperial = exportBlueprintSvg(AXIAL_VEHICLE, { units: 'imperial' });
    expect(imperial).toContain('root 3.543 in');
    expect(imperial).toContain('Ø1.57 in');
  });

  it('marks CG and CP when given and says why a mark is missing', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE, { units: 'metric', marks: { cg: { xM: 0.42, detail: 'with Estes C6 loaded' }, cp: { xM: 0.55 } } });
    expect(svg).toContain('class="bp-cg"');
    expect(svg).toContain('class="bp-cp"');
    expect(svg).toContain('CG 420.0 mm from the tip · with Estes C6 loaded');
    expect(svg).toContain('CP 550.0 mm from the tip');
    expect(svg).not.toMatch(/not marked/);

    const missing = exportBlueprintSvg(AXIAL_VEHICLE, { units: 'metric', marks: { cg: null, cp: null, unavailable: 'the stability estimate has not finished' } });
    expect(missing).not.toContain('class="bp-cg"');
    expect(missing).toContain('CG and CP not marked: the stability estimate has not finished.');
  });

  it('shows the export time in local time with its zone, and nothing when no time is given', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE, { units: 'metric', exportedAt: new Date('2026-11-17T23:08:00Z'), timeZone: 'America/Los_Angeles' });
    expect(svg).toContain('Exported Nov 17, 2026, 3:08 PM PST (UTC−08:00) from Astraea.');
    expect(exportBlueprintSvg(AXIAL_VEHICLE, { units: 'metric' })).not.toContain('Exported');
  });
});

describe('vehicle blueprint SVG export', () => {
  it('emits a standalone dark-CAD SVG with one shape per body component', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('class="bp-dark"');
    expect(svg).toContain('--bp-bg:#0b1420'); // dark background token
    expect(shapes(svg)).toBe(3); // nose, body, transition
    expect(fins(svg)).toBe(1); // fin set renders a single side-view fin
    expect(shapes(svg) + fins(svg)).toBe(4); // one shape per body component
    expect(svg).toContain('Test &amp; Rocket'); // title is XML-escaped
  });

  it('labels component lengths, diameters, and total length', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE);
    expect(svg).toContain('0.16 m'); // nose length
    expect(svg).toContain('0.50 m'); // body length
    expect(svg).toContain('0.05 m'); // transition length
    expect(svg).toContain('Ø0.040 m'); // body diameter
    expect(svg).toContain('Span 0.06 m'); // fin span
    expect(svg).toContain('Total Length: 0.71 m'); // 0.16 + 0.50 + 0.05
  });

  it('computes the viewBox from vehicle length and widest feature', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE);
    const [x, y, width, height] = svg.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number);
    expect(x).toBe(-20);
    expect(width).toBeCloseTo(940.31, 2);
    expect(y).toBe(-1);
    expect(height).toBeGreaterThan(200);
  });

  it('renders elliptical fin sets with a span label', () => {
    const v = vehicle('Elliptical', [
      {
        id: 'nc1',
        name: 'Nose',
        type: 'nosecone',
        shape: 'conical',
        length: 0.1,
        baseDiameter: 0.04,
        wallThickness: 0.002,
        isHollow: true,
        materialId: 'cardboard',
      },
      {
        id: 'bt1',
        name: 'Body',
        type: 'bodytube',
        length: 0.4,
        outerDiameter: 0.04,
        innerDiameter: 0.038,
        materialId: 'cardboard',
      },
      {
        id: 'fn1',
        name: 'Elliptical Fins',
        type: 'ellipticalfinset',
        finCount: 3,
        rootChord: 0.08,
        span: 0.05,
        thickness: 0.003,
        axialOffset: 0.3,
        materialId: 'balsa',
      },
    ]);
    const svg = exportBlueprintSvg(v);
    expect(fins(svg)).toBe(1);
    expect(shapes(svg)).toBe(2);
    expect(svg).toContain('Span 0.05 m');
    expect(svg).toContain('Total Length: 0.50 m');
  });

  it('draws the actual freeform outline vertices in the SVG blueprint', () => {
    const source = vehicle('Freeform', [
      { id: 'tube', name: 'Body', type: 'bodytube', length: 0.5, outerDiameter: 0.04, innerDiameter: 0.038, materialId: 'cardboard' },
      {
        id: 'fins', name: 'Synthetic outline', type: 'freeformfinset', materialId: 'balsa', finCount: 3,
        points: [{ x: 0, y: 0 }, { x: 0.055, y: 0.082 }, { x: 0.09, y: 0.061 }, { x: 0.12, y: 0 }],
        thickness: 0.003, crossSection: 'square', axialOffset: 0.3,
      },
    ]);
    const svg = exportBlueprintSvg(source);
    const outline = svg.match(/<polygon class="bp-fin" points="([^"]+)"\s*\/>/)?.[1];
    expect(outline).toBeDefined();
    expect(outline?.split(' ')).toHaveLength(4);
    expect(svg).toContain('Span 0.08 m');
  });

  it('draws no shapes for internal mass and parachute components', () => {
    const v = vehicle('Recovery', [
      {
        id: 'nc1',
        name: 'Nose',
        type: 'nosecone',
        shape: 'ogive',
        length: 0.1,
        baseDiameter: 0.04,
        wallThickness: 0.002,
        isHollow: true,
        materialId: 'cardboard',
      },
      {
        id: 'bt1',
        name: 'Body',
        type: 'bodytube',
        length: 0.4,
        outerDiameter: 0.04,
        innerDiameter: 0.038,
        materialId: 'cardboard',
      },
      {
        id: 'pc1',
        name: 'Chute',
        type: 'parachute',
        diameter: 0.4,
        cd: 0.8,
        mass: 0.025,
        axialOffset: 0.05,
        materialId: 'cardboard',
      },
      {
        id: 'mc1',
        name: 'Payload',
        type: 'masscomponent',
        mass: 0.1,
        length: 0.03,
        axialOffset: 0.2,
        materialId: 'aluminum',
      },
    ]);
    const svg = exportBlueprintSvg(v);
    expect(shapes(svg)).toBe(2); // nose + body only
    expect(fins(svg)).toBe(0);
    expect(svg).toContain('Total Length: 0.50 m');
  });

  it('throws on empty and fin-only vehicles', () => {
    expect(() => exportBlueprintSvg(vehicle('empty', []))).toThrow();
    expect(() =>
      exportBlueprintSvg(
        vehicle('fins only', [
          {
            id: 'fn1',
            name: 'Fins',
            type: 'trapezoidfinset',
            finCount: 3,
            rootChord: 0.09,
            tipChord: 0.04,
            span: 0.06,
            sweepLength: 0.03,
            thickness: 0.003,
            crossSection: 'square',
            axialOffset: 0.0,
            materialId: 'balsa',
          },
        ]),
      ),
    ).toThrow();
  });

  it('throws on non-finite and negative dimensions', () => {
    const badLength = vehicle('bad', [
      { ...(AXIAL_VEHICLE.components[0] as NoseconeComponent), length: Number.NaN },
      ...AXIAL_VEHICLE.components.slice(1),
    ]);
    expect(() => exportBlueprintSvg(badLength)).toThrow(/finite nonnegative/);

    const badDia = vehicle('bad', [
      ...AXIAL_VEHICLE.components.slice(0, 2),
      { ...(AXIAL_VEHICLE.components[2] as TransitionComponent), aftDiameter: Number.NEGATIVE_INFINITY },
      ...AXIAL_VEHICLE.components.slice(3),
    ]);
    expect(() => exportBlueprintSvg(badDia)).toThrow(/finite nonnegative/);

    const badFin = vehicle('bad', [
      ...AXIAL_VEHICLE.components.slice(0, 3),
      { ...(AXIAL_VEHICLE.components[3] as TrapezoidFinSetComponent), span: -0.02 },
    ]);
    expect(() => exportBlueprintSvg(badFin)).toThrow(/span/);
  });

  it('throws when a fin set precedes any body tube', () => {
    // Nose alone is not an enclosing tube: fins need a preceding bodytube.
    const v = vehicle('no tube', [
      AXIAL_VEHICLE.components[0], // nosecone
      AXIAL_VEHICLE.components[3], // trapezoidfinset
    ]);
    expect(() => exportBlueprintSvg(v)).toThrow(/after at least one body tube/);
  });

  it('allows fins after an enclosing body tube regardless of mass/parachute in between', () => {
    const v = vehicle('relaxed', [
      AXIAL_VEHICLE.components[0], // nosecone
      AXIAL_VEHICLE.components[1], // bodytube
      AXIAL_VEHICLE.components[3], // fins
    ]);
    expect(exportBlueprintSvg(v)).toContain('bp-fin');
  });

  it('defaults to the dark CAD theme with CSS-variable tokens', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE);
    expect(svg).toContain('class="bp-dark"');
    expect(svg).not.toContain('class="bp-light"');
    expect(svg).toContain('--bp-grid:#141f2e');
    expect(svg).toContain('--bp-label:#c9d1d9');
    // Shape fills resolve through variables rather than hardcoded colors.
    expect(svg).toContain('.bp-shape{stroke:var(--bp-shape)');
    expect(svg).toContain('.bp-bg{fill:var(--bp-bg)}');
  });

  it('accepts an explicit dark theme (screen variant)', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE, { theme: 'dark' });
    expect(svg).toContain('class="bp-dark"');
    expect(svg).toContain('--bp-bg:#0b1420');
  });

  it('renders the light print theme from CSS variables', () => {
    const svg = exportBlueprintSvg(AXIAL_VEHICLE, { theme: 'light' });
    expect(svg).toContain('class="bp-light"');
    expect(svg).not.toContain('class="bp-dark"');
    expect(svg).toContain('--bp-bg:#ffffff'); // paper-white background
    expect(svg).toContain('--bp-shape:#1f5fd0');
    expect(svg).toContain('--bp-label:#26313c'); // dark inks on white
  });

  it('rejects unknown theme values', () => {
    expect(() =>
      // Deliberately invalid theme value: the runtime guard, not the type
      // system, is what rejects it.
      exportBlueprintSvg(AXIAL_VEHICLE, { theme: 'sepia' } as unknown as BlueprintExportOptions),
    ).toThrow(/theme must be "light" or "dark"/);
  });

  it('bounds grid-line generation for extreme vehicle lengths', () => {
    const huge = vehicle('Huge', [
      {
        id: 'bt-huge',
        name: 'Giant Tube',
        type: 'bodytube',
        length: 1_000_000,
        outerDiameter: 1,
        innerDiameter: 0.9,
        materialId: 'cardboard',
      },
    ]);
    const svg = exportBlueprintSvg(huge);
    const gridCount = (svg.match(/class="bp-grid"/g) ?? []).length;
    expect(gridCount).toBeGreaterThan(0);
    expect(gridCount).toBeLessThanOrEqual(200);
  });
});
