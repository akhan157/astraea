import { describe, expect, it } from 'vitest';
import {
  VENDOR_PARTS_CATALOG,
  createComponentFromVendorPart,
  searchVendorParts,
} from './vendorParts';
import { STANDARD_MATERIALS, type ParachuteComponent, type RocketComponent, type RocketVehicle } from './types';
import { aggregateVehicleMass } from './mass';
import { exportToOrk, parseOrkFile } from '../formats/orkParser';
import { CANOPY_PRESETS, resolveCanopyDragArea } from '../recovery/canopyPresets';

describe('vendorParts (Apache-2.0 commercial parts catalog)', () => {
  it('has unique SKUs, valid physical dimensions, and known standard materials for every entry', () => {
    const skus = new Set<string>();
    expect(VENDOR_PARTS_CATALOG.length).toBeGreaterThanOrEqual(20);

    for (const part of VENDOR_PARTS_CATALOG) {
      expect(skus.has(part.sku)).toBe(false);
      skus.add(part.sku);
      expect(part.manufacturer.trim().length).toBeGreaterThan(0);
      expect(part.name.trim().length).toBeGreaterThan(0);

      if (part.category === 'bodytube') {
        expect(part.outerDiameterM).toBeGreaterThan(part.innerDiameterM);
        expect(part.innerDiameterM).toBeGreaterThan(0);
        expect(part.lengthM).toBeGreaterThan(0.1);
        expect(STANDARD_MATERIALS[part.materialId]).toBeDefined();
      } else if (part.category === 'nosecone') {
        expect(part.baseDiameterM).toBeGreaterThan(0);
        expect(part.lengthM).toBeGreaterThan(part.baseDiameterM);
        expect(part.wallThicknessM).toBeGreaterThan(0);
        expect(STANDARD_MATERIALS[part.materialId]).toBeDefined();
      } else if (part.category === 'parachute') {
        expect(part.diameterM).toBeGreaterThan(0.1);
        expect(part.cd).toBeGreaterThan(0.5);
        expect(part.massKg).toBeGreaterThan(0);
        expect(['nominal-flat', 'projected-inflated']).toContain(part.diameterBasis);
        expect(CANOPY_PRESETS[part.canopyPresetId]).toBeDefined();
        if (part.diameterBasis === 'projected-inflated') {
          expect(part.summary.toLowerCase()).not.toContain('nominal cd');
          expect(part.summary.toLowerCase()).toContain('projected cd');
        }
      }
    }
  });

  it('supports multi-token search and category filtering', () => {
    const wildman54 = searchVendorParts('wildman 54');
    expect(wildman54.length).toBeGreaterThanOrEqual(2);
    expect(wildman54.every((p) => p.manufacturer === 'Wildman')).toBe(true);

    const chutes = searchVendorParts('iris', 'parachute');
    expect(chutes.length).toBeGreaterThanOrEqual(3);
    expect(chutes.every((p) => p.category === 'parachute')).toBe(true);

    const none = searchVendorParts('nonexistent-xyz-999');
    expect(none).toHaveLength(0);
  });

  it('aligns Fruity Chutes Iris Ultra projected diameter/Cd with canopyPresets area invariance', () => {
    const iris60 = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'FC-IRIS-60')!;
    expect(iris60.category).toBe('parachute');
    if (iris60.category !== 'parachute') return;
    expect(iris60.diameterBasis).toBe('projected-inflated');
    expect(iris60.canopyPresetId).toBe('toroidal-iris');
    expect(iris60.cd).toBe(CANOPY_PRESETS['toroidal-iris'].projectedCd);

    const resolved = resolveCanopyDragArea(
      iris60.diameterM,
      iris60.cd,
      iris60.diameterBasis,
      iris60.canopyPresetId,
    );
    const directSolverArea = iris60.cd * Math.PI * 0.25 * iris60.diameterM ** 2;
    expect(resolved.dragAreaM2).toBeCloseTo(directSolverArea, 10);
    // Equivalent laid-flat nominal Cd agrees with toroidal-iris preset nominalCd (0.97) within ~1.5%
    expect(Math.abs(resolved.equivalentNominalCd - CANOPY_PRESETS['toroidal-iris'].nominalCd)).toBeLessThan(0.02);
    // Independent physics cross-check against published Fruity Chutes 60" Iris Ultra
    // load rating (19 lb = 8.618 kg at 20 ft/s = 6.096 m/s under ISA sea-level rho = 1.225 kg/m^3):
    // Cd*A = 2*m*g / (rho * v^2) = 2 * 8.618 * 9.80665 / (1.225 * 6.096^2) ≈ 3.71 m^2
    const publishedWeightN = 19 * 0.45359237 * 9.80665;
    const publishedSpeedMs = 20 * 0.3048;
    const impliedDragAreaM2 = (2 * publishedWeightN) / (1.225 * publishedSpeedMs ** 2);
    expect(resolved.dragAreaM2).toBeGreaterThan(impliedDragAreaM2);
    expect(resolved.dragAreaM2).toBeLessThan(impliedDragAreaM2 * 1.12);
    expect(resolved.dragAreaM2).toBeCloseTo(4.013, 2);
  });

  it('builds a complete 75 mm fiberglass rocket from catalog parts with valid mass and .ork round-trip preserving parachute fields', async () => {
    const noseSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'WM-FGNC-75-5VK')!;
    const tubeSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'WM-FWFG-75-48')!;
    const drogueSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'FC-CFCD-18')!;
    const mainSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'FC-IRIS-60')!;

    const comps: RocketComponent[] = [];
    comps.push(createComponentFromVendorPart(noseSpec, comps));
    comps.push(createComponentFromVendorPart(tubeSpec, comps));
    const drogue = createComponentFromVendorPart(drogueSpec, comps) as ParachuteComponent;
    comps.push(drogue);
    const main = createComponentFromVendorPart(mainSpec, comps) as ParachuteComponent;
    main.deployAltitudeM = 244;
    comps.push(main);

    const vehicle: RocketVehicle = {
      id: 'catalog-75mm-test',
      name: 'Catalog 75 mm Test',
      version: '1.0',
      author: 'test',
      components: comps,
    };

    const mass = aggregateVehicleMass(vehicle);
    expect(mass.totalMass).toBeGreaterThan(1.0);
    expect(mass.totalMass).toBeLessThan(4.0);
    expect(mass.cg).toBeGreaterThan(0.3);
    expect(mass.cg).toBeLessThan(1.4);

    // Round-trip through OpenRocket XML preserves diameter, Cd, deployRole, and deployAltitudeM
    const orkBytes = await exportToOrk(vehicle);
    const parsed = await parseOrkFile(orkBytes);
    expect(parsed.components.filter((c) => c.type === 'nosecone')).toHaveLength(1);
    expect(parsed.components.filter((c) => c.type === 'bodytube')).toHaveLength(1);
    const parsedChutes = parsed.components.filter((c): c is ParachuteComponent => c.type === 'parachute');
    expect(parsedChutes).toHaveLength(2);

    const parsedDrogue = parsedChutes.find((c) => c.deployRole === 'drogue');
    const parsedMain = parsedChutes.find((c) => c.deployRole === 'main');
    expect(parsedDrogue).toBeDefined();
    expect(parsedMain).toBeDefined();
    expect(parsedDrogue!.diameter).toBeCloseTo(drogue.diameter, 6);
    expect(parsedDrogue!.cd).toBeCloseTo(drogue.cd, 6);
    expect(parsedMain!.diameter).toBeCloseTo(main.diameter, 6);
    expect(parsedMain!.cd).toBeCloseTo(main.cd, 6);
    expect(parsedMain!.deployAltitudeM).toBeCloseTo(244, 4);
  });
});
