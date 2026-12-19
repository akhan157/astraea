import { describe, expect, it } from 'vitest';
import {
  VENDOR_PARTS_CATALOG,
  createComponentFromVendorPart,
  searchVendorParts,
} from './vendorParts';
import { STANDARD_MATERIALS, type RocketComponent, type RocketVehicle } from './types';
import { aggregateVehicleMass } from './mass';
import { exportToOrk, parseOrkFile } from '../formats/orkParser';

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

  it('builds a complete 75 mm fiberglass rocket from catalog parts with valid mass and .ork round-trip', async () => {
    const noseSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'WM-FGNC-75-5VK')!;
    const tubeSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'WM-FWFG-75-48')!;
    const drogueSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'FC-CFCD-18')!;
    const mainSpec = VENDOR_PARTS_CATALOG.find((p) => p.sku === 'FC-IRIS-60')!;

    const comps: RocketComponent[] = [];
    comps.push(createComponentFromVendorPart(noseSpec, comps));
    comps.push(createComponentFromVendorPart(tubeSpec, comps));
    comps.push(createComponentFromVendorPart(drogueSpec, comps));
    comps.push(createComponentFromVendorPart(mainSpec, comps));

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

    // Round-trip through OpenRocket XML
    const orkBytes = await exportToOrk(vehicle);
    const parsed = await parseOrkFile(orkBytes);
    expect(parsed.components.filter((c) => c.type === 'nosecone')).toHaveLength(1);
    expect(parsed.components.filter((c) => c.type === 'bodytube')).toHaveLength(1);
    expect(parsed.components.filter((c) => c.type === 'parachute')).toHaveLength(2);
  });
});
