/**
 * Collegiate 1.0 M1: a drop-in OpenRocket design with internal structure,
 * absolute offsets and an assigned motor imports without dropped parts, the
 * engine counts the internal mass, and the design round-trips.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportToOrk, parseOrkFileWithReport } from './orkParser';
import { createProjectEnvelope, readProject, writeProject } from './projectJson';
import { COLLEGIATE_ORK_XML } from './__fixtures__/collegiateOrk';
import { aggregateMassOf } from '../tauri/bridge';
import { instantiateEngine } from '../engine/core';
import { setTestEngine, type EngineInvoke } from '../engine';
import { aggregateVehicleMass } from '../core/mass';
import { assessMounts, reasonMotorExcluded } from '../application/caseResolver';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import { matchCatalogMotor, motorCode } from '../propulsion/motorMatch';
import type { InternalComponent, RocketVehicle } from '../core/types';
import { importVehicleFile } from '../io/files';

async function orkBytes(xml: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('rocket.ork', xml);
  return zip.generateAsync({ type: 'uint8array' });
}
const internal = (v: RocketVehicle, name: string) => v.components.find((c) => c.name === name) as InternalComponent;

beforeAll(async () => {
  const engine = await instantiateEngine(readFileSync(fileURLToPath(new URL('../engine/astraea_engine.wasm', import.meta.url))));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

describe('collegiate .ork import', () => {
  it('seats internal parts placed inside a nose cone from the nose itself (OpenRocket allows it)', async () => {
    const xml = COLLEGIATE_ORK_XML.replace(
      '<material type="bulk" density="1850.0">Fiberglass</material>\n          </nosecone>',
      `<material type="bulk" density="1850.0">Fiberglass</material>
            <subcomponents>
              <tubecoupler><name>Nose coupler</name><axialoffset method="bottom">0.08</axialoffset><outerradius>auto</outerradius><thickness>0.003</thickness><length>0.15</length><material type="bulk" density="1850.0">Fiberglass</material></tubecoupler>
              <masscomponent><name>Nose payload</name><axialoffset method="top">0.10</axialoffset><mass>0.5</mass><length>0.05</length></masscomponent>
            </subcomponents>
          </nosecone>`);
    expect(xml).toContain('Nose coupler');
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(xml));
    const coupler = internal(vehicle, 'Nose coupler');
    // Nose 0..0.40 m; bottom-seated +0.08: top at 0.40 - 0.15 + 0.08 = 0.33 m from the tip (the origin before the first tube).
    expect(coupler.axialOffset).toBeCloseTo(0.33, 9);
    expect(coupler.outerDiameter).toBeCloseTo(2 * (0.0508 - 0.003), 9);
    expect(vehicle.components.find((c) => c.name === 'Nose payload')).toMatchObject({ type: 'masscomponent', axialOffset: expect.closeTo(0.10, 9) });
    // They sit before the first body tube, so the engine seats them from the nose tip.
    const firstTube = vehicle.components.findIndex((c) => c.type === 'bodytube');
    expect(vehicle.components.findIndex((c) => c.name === 'Nose coupler')).toBeLessThan(firstTube);
    const mass = await aggregateMassOf(vehicle);
    const row = mass.components.find((c) => c.id === coupler.id)!;
    expect(row.axialStart).toBeCloseTo(0.33, 9);
  });

  it('keeps every structural part, with OpenRocket seats resolved to the host tube', async () => {
    const { vehicle, losses } = await parseOrkFileWithReport(await orkBytes(COLLEGIATE_ORK_XML));
    expect(losses.skippedParts).toEqual([]);
    const kinds = vehicle.components.filter((c) => c.type === 'internal').map((c) => `${(c as InternalComponent).part}:${c.name}`);
    expect(kinds).toEqual([
      'tubecoupler:Nose shoulder', 'bulkhead:Payload bulkhead', 'shockcord:Main shock cord',
      'tubecoupler:Avionics coupler', 'innertube:54 mm motor mount', 'engineblock:Thrust ring', 'centeringring:Fore CR', 'centeringring:Aft CR',
    ]);
    // Payload bay 0.40..1.00 m; bulkhead seated 20 mm above the bay's aft end.
    expect(internal(vehicle, 'Payload bulkhead').axialOffset).toBeCloseTo(0.6 - 0.0127 - 0.02, 9);
    expect(internal(vehicle, 'Payload bulkhead').outerDiameter).toBeCloseTo(2 * (0.0508 - 0.003), 9); // auto = parent bore
    // Shock cord mass = 0.018 kg/m x 6 m.
    expect(internal(vehicle, 'Main shock cord').mass).toBeCloseTo(0.108, 9);
    // Booster front is at 1.00 m from the nose tip; absolute 1.30 m -> 0.30 m into the booster.
    const mount = internal(vehicle, '54 mm motor mount');
    expect(mount.axialOffset).toBeCloseTo(0.30, 9);
    expect(mount.isMotorMount).toBe(true);
    expect(mount.innerDiameter).toBeCloseTo(0.054, 9);
    // Nested in the mount: offset is the mount's own seat plus its offset.
    expect(internal(vehicle, 'Thrust ring').axialOffset).toBeCloseTo(0.30, 9);
    // Auto bore of the rings = the inner tube's outer diameter.
    expect(internal(vehicle, 'Fore CR').innerDiameter).toBeCloseTo(0.057, 9);
    expect(internal(vehicle, 'Aft CR').axialOffset).toBeCloseTo(0.8 - 0.0127, 9);
    // Absolute fin seat: 1.55 m from the tip = 0.55 m into the booster.
    expect(vehicle.components.find((c) => c.type === 'trapezoidfinset')).toMatchObject({ axialOffset: expect.closeTo(0.55, 9) });
    // Negative top offset (coupler reaching into the bay above) is clamped and reported.
    expect(losses.defaulted.join(' ')).toMatch(/Avionics coupler.*ahead of its host tube/);
  });

  it('the engine counts internal mass and the TS oracle agrees', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(COLLEGIATE_ORK_XML));
    const engine = await aggregateMassOf(vehicle);
    const oracle = aggregateVehicleMass(vehicle);
    expect(engine.totalMass).toBeCloseTo(oracle.totalMass, 9);
    expect(engine.cg).toBeCloseTo(oracle.cg, 9);
    const withoutInternals = await aggregateMassOf({ ...vehicle, components: vehicle.components.filter((c) => c.type !== 'internal') });
    // Rings, bulkheads, couplers, mount and cord together are a few hundred grams.
    expect(engine.totalMass - withoutInternals.totalMass).toBeGreaterThan(0.3);
    expect(engine.totalMass - withoutInternals.totalMass).toBeLessThan(2.0);
  });

  it('matches the assigned motor and limits the motor by the inner-tube bore', async () => {
    expect(motorCode('AeroTech K550W-14')).toEqual({ letter: 'K', thrust: 550, propellant: 'W' });
    expect(motorCode('Cesaroni Pro29 3G 145-I205')).toEqual({ letter: 'I', thrust: 205, propellant: '' });
    expect(matchCatalogMotor('AeroTech', 'K550W', CERTIFIED_MOTORS)?.id).toBe(CERTIFIED_MOTORS.aerotech_k550w.id);
    expect(matchCatalogMotor('Cesaroni', 'K550W', CERTIFIED_MOTORS)).toBeNull();
    expect(matchCatalogMotor('', 'Z9', CERTIFIED_MOTORS)).toBeNull();
    const file = new File([(await orkBytes(COLLEGIATE_ORK_XML)) as Uint8Array<ArrayBuffer>], 'collegiate.ork');
    const imported = await importVehicleFile(file);
    expect(imported.matchedMotor?.id).toBe(CERTIFIED_MOTORS.aerotech_k550w.id);
    const mounts = assessMounts(imported.vehicle);
    expect(mounts.innerMount?.name).toBe('54 mm motor mount');
    expect(reasonMotorExcluded(mounts, CERTIFIED_MOTORS.aerotech_k550w)).toBeNull();
    expect(reasonMotorExcluded(mounts, CERTIFIED_MOTORS.cesaroni_m1820)).toMatch(/inner-tube mount/);
  });

  it('saves, reloads and round-trips through OpenRocket with the same mass', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(COLLEGIATE_ORK_XML));
    const reloaded = readProject(writeProject(createProjectEnvelope({ vehicle })));
    expect(reloaded.vehicle.components.filter((c) => c.type === 'internal')).toEqual(vehicle.components.filter((c) => c.type === 'internal'));
    const exported = await exportToOrk(vehicle);
    const again = await parseOrkFileWithReport(exported);
    expect(again.losses.skippedParts).toEqual([]);
    const a = await aggregateMassOf(vehicle);
    const b = await aggregateMassOf(again.vehicle);
    expect(b.totalMass).toBeCloseTo(a.totalMass, 6);
  });
});
