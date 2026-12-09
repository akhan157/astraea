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

describe('OpenRocket automatic radii and derived masses (B1 Amendment 2)', () => {
  const xml = (inner: string) => `<?xml version="1.0" encoding="utf-8"?><openrocket version="1.8" creator="OpenRocket 22.02"><rocket><name>Auto</name><subcomponents><stage><name>S</name><subcomponents>
    <nosecone><name>Nose</name><shape>ogive</shape><length>0.4</length><aftradius>auto</aftradius><thickness>0.003</thickness></nosecone>
    <bodytube><name>Upper</name><length>0.9</length><radius>0.0783</radius><thickness>0.0025</thickness><subcomponents>
      <launchlug><name>Lug</name><radius>0.005</radius><length>0.05</length></launchlug>
      <parachute><name>Main</name><diameter>2.4384</diameter><cd>2.2</cd><material type="surface" density="0.067">Ripstop nylon</material><linecount>8</linecount><linelength>3.0</linelength><linematerial type="line" density="0.0025">Elastic cord</linematerial></parachute>
    </subcomponents></bodytube>
    <bodytube><name>Lower</name><length>1.2</length><radius>auto</radius><thickness>0.0025</thickness><subcomponents>
      <centeringring><name>CR1</name><axialoffset method="top">0.4</axialoffset><outerradius>auto</outerradius><innerradius>auto</innerradius><length>0.0127</length><material type="bulk" density="630">Plywood (birch)</material></centeringring>
      <innertube><name>MMT</name><axialoffset method="bottom">0.0</axialoffset><outerradius>0.0396</outerradius><thickness>0.002</thickness><length>0.66</length></innertube>
      ${inner}
    </subcomponents></bodytube>
  </subcomponents></stage></subcomponents></rocket></openrocket>`;

  it('resolves auto radii from the adjacent tube and never from a child lug', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(xml('')));
    const nose = vehicle.components.find((c) => c.type === 'nosecone')!;
    const lower = vehicle.components.find((c) => c.name === 'Lower')!;
    expect(nose).toMatchObject({ baseDiameter: expect.closeTo(0.1566, 9) });
    expect(lower).toMatchObject({ outerDiameter: expect.closeTo(0.1566, 9), innerDiameter: expect.closeTo(0.1516, 9) });
  });

  it('gives a ring listed before its inner tube that tube as its bore, with the file density mass', async () => {
    const { vehicle, losses } = await parseOrkFileWithReport(await orkBytes(xml('')));
    const ring = vehicle.components.find((c) => c.name === 'CR1') as InternalComponent;
    expect(ring.outerDiameter).toBeCloseTo(0.1516, 9);
    expect(ring.innerDiameter).toBeCloseTo(0.0792, 9);
    expect(ring.massOverride).toBeCloseTo(630 * Math.PI / 4 * (0.1516 ** 2 - 0.0792 ** 2) * 0.0127, 9);
    expect(losses.defaulted.join(' ')).not.toMatch(/solid ring/);
  });

  it('derives parachute mass from canopy area and lines', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(xml('')));
    const main = vehicle.components.find((c) => c.name === 'Main')!;
    expect(main).toMatchObject({ mass: expect.closeTo(0.067 * Math.PI * (2.4384 / 2) ** 2 + 0.0025 * 8 * 3, 9) });
  });
});

describe('independent review fixes (GLM-5.3 review, 2026-12-05)', () => {
  const doc = (body: string) => `<?xml version="1.0"?><openrocket version="1.8"><rocket><name>R</name><subcomponents><stage><name>S</name><subcomponents>${body}</subcomponents></stage></subcomponents></rocket></openrocket>`;

  it('a body tube nested inside another keeps every later auto radius in step', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(doc(`
      <nosecone><name>Nose</name><length>0.3</length><aftradius>auto</aftradius><thickness>0.002</thickness></nosecone>
      <bodytube><name>Outer</name><length>0.5</length><radius>0.03</radius><thickness>0.002</thickness><subcomponents>
        <bodytube><name>Nested</name><length>0.1</length><radius>0.05</radius><thickness>0.002</thickness></bodytube>
      </subcomponents></bodytube>
      <bodytube><name>Auto</name><length>0.4</length><radius>auto</radius><thickness>0.002</thickness></bodytube>`)));
    const od = (n: string) => (vehicle.components.find((c) => c.name === n) as { outerDiameter: number }).outerDiameter;
    expect(od('Outer')).toBeCloseTo(0.06, 9);
    expect(od('Nested')).toBeCloseTo(0.10, 9);
    expect(od('Auto')).toBeCloseTo(0.10, 9); // previous chain component in visit order
    expect(vehicle.components.find((c) => c.type === 'nosecone')).toMatchObject({ baseDiameter: expect.closeTo(0.06, 9) });
  });

  it('a weighed nose (mass override) does not get its shoulder added again', async () => {
    const xml = COLLEGIATE_ORK_XML.replace('<aftshoulderradius>', '<overridemass>1.2</overridemass><aftshoulderradius>');
    const { vehicle, losses } = await parseOrkFileWithReport(await orkBytes(xml));
    expect(vehicle.components.some((c) => c.name === 'Nose shoulder')).toBe(false);
    expect(losses.defaulted.join(' ')).toMatch(/counted in the nose's mass override/);
  });

  it('an auto-bore ring inside an inner tube is resolved or reported, never silently solid', async () => {
    const { losses } = await parseOrkFileWithReport(await orkBytes(doc(`
      <nosecone><name>Nose</name><length>0.3</length><aftradius>0.05</aftradius><thickness>0.002</thickness></nosecone>
      <bodytube><name>Tube</name><length>1.0</length><radius>0.05</radius><thickness>0.002</thickness><subcomponents>
        <innertube><name>MMT</name><outerradius>0.03</outerradius><thickness>0.002</thickness><length>0.5</length><subcomponents>
          <centeringring><name>Inner CR</name><outerradius>auto</outerradius><innerradius>auto</innerradius><length>0.01</length></centeringring>
        </subcomponents></innertube>
      </subcomponents></bodytube>`)));
    expect(losses.defaulted.join(' ')).toMatch(/Inner CR.*solid ring/);
  });
});

describe('second independent review fixes (DeepSeek V4.1 Flash, 2026-12-05)', () => {
  const doc = (body: string) => `<?xml version="1.0"?><openrocket version="1.8"><rocket><name>R</name><subcomponents><stage><name>S</name><subcomponents>${body}</subcomponents></stage></subcomponents></rocket></openrocket>`;
  const NOSE = '<nosecone><name>Nose</name><length>0.3</length><aftradius>0.05</aftradius><thickness>0.002</thickness></nosecone>';

  it('the engine seats the motor at a recessed inner-tube mount, and checks its bore', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(doc(`${NOSE}
      <bodytube><name>Booster</name><length>1.4</length><radius>0.05</radius><thickness>0.002</thickness><subcomponents>
        <innertube><name>MMT</name><axialoffset method="bottom">-0.2</axialoffset><outerradius>0.0285</outerradius><thickness>0.0015</thickness><length>0.5</length><motormount/></innertube>
      </subcomponents></bodytube>`)));
    const { simulateFlight } = await import('../tauri/bridge');
    const options = { railLength: 3, railElevationDeg: 85, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, finCantAngleDeg: 0, mainDeployAltitudeAGL: 200 };
    const recessed = await simulateFlight(vehicle, CERTIFIED_MOTORS.aerotech_k550w, options);
    const flush = vehicle.components.map((c) => (c.name === 'MMT' ? { ...c, axialOffset: 0.9 } : c));
    const atTail = await simulateFlight({ ...vehicle, components: flush }, CERTIFIED_MOTORS.aerotech_k550w, options);
    expect(recessed.apogeeAltitude).not.toBeCloseTo(atTail.apogeeAltitude, 3); // motor CG moved, so the flight differs
    await expect(simulateFlight(vehicle, CERTIFIED_MOTORS.cesaroni_m1820, options)).rejects.toThrow(/inner-tube mount/);
  });

  it('a side pod does not leak auto radii into the main body or shift absolute seats', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(doc(`${NOSE}
      <bodytube><name>Upper</name><length>0.6</length><radius>0.05</radius><thickness>0.002</thickness></bodytube>
      <podset><name>Pods</name><subcomponents><nosecone><name>Pod nose</name><length>0.1</length><aftradius>0.02</aftradius></nosecone><bodytube><name>Pod tube</name><length>0.4</length><radius>auto</radius></bodytube></subcomponents></podset>
      <bodytube><name>Lower</name><length>0.8</length><radius>auto</radius><thickness>0.002</thickness><subcomponents>
        <masscomponent><name>Ballast</name><axialoffset method="absolute">1.0</axialoffset><mass>0.2</mass><length>0.02</length></masscomponent>
      </subcomponents></bodytube>`)));
    const od = (n: string) => (vehicle.components.find((c) => c.name === n) as { outerDiameter: number }).outerDiameter;
    expect(od('Lower')).toBeCloseTo(0.10, 9);
    expect(od('Pod tube')).toBeCloseTo(0.04, 9);
    // Lower starts at 0.9 m from the tip in the file; absolute 1.0 m is 0.1 m into it.
    expect(vehicle.components.find((c) => c.name === 'Ballast')).toMatchObject({ axialOffset: expect.closeTo(0.1, 9) });
  });

  it('a part with no written offset inside an inner tube is seated from the inner tube', async () => {
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(doc(`${NOSE}
      <bodytube><name>Tube</name><length>1.0</length><radius>0.05</radius><thickness>0.002</thickness><subcomponents>
        <innertube><name>MMT</name><axialoffset method="top">0.3</axialoffset><outerradius>0.03</outerradius><thickness>0.002</thickness><length>0.5</length><subcomponents>
          <bulkhead><name>Plug</name><outerradius>0.028</outerradius><length>0.01</length></bulkhead>
        </subcomponents></innertube>
      </subcomponents></bodytube>`)));
    expect(internal(vehicle, 'Plug').axialOffset).toBeCloseTo(0.3, 9);
  });

  it('parts inside a nose cone export back into the nose cone', async () => {
    const xml = COLLEGIATE_ORK_XML.replace('<material type="bulk" density="1850.0">Fiberglass</material>\n          </nosecone>',
      `<material type="bulk" density="1850.0">Fiberglass</material><subcomponents><masscomponent><name>Nose payload</name><axialoffset method="top">0.10</axialoffset><mass>0.5</mass><length>0.05</length></masscomponent></subcomponents>
          </nosecone>`);
    const { vehicle } = await parseOrkFileWithReport(await orkBytes(xml));
    const again = await parseOrkFileWithReport(await exportToOrk(vehicle));
    expect(again.vehicle.components.find((c) => c.name === 'Nose payload')).toMatchObject({ axialOffset: expect.closeTo(0.10, 9) });
    expect((await aggregateMassOf(again.vehicle)).totalMass).toBeCloseTo((await aggregateMassOf(vehicle)).totalMass, 6);
  });
});

describe('fin root fillets and cant handling (1.0 adoption)', () => {
  it('accepts collegiate .ork files with <filletradius> on trapezoidal and freeform fins with an explicit disclosed loss note', async () => {
    const trapXml = COLLEGIATE_ORK_XML.replace(
      '<crosssection>square</crosssection>',
      '<crosssection>square</crosssection><filletradius>0.008</filletradius>',
    );
    const trapFile = new File([(await orkBytes(trapXml)) as Uint8Array<ArrayBuffer>], 'fillets-trap.ork');
    const trapImported = await importVehicleFile(trapFile);
    expect(trapImported.vehicle.components.some((c) => c.type === 'trapezoidfinset' && c.name === 'Fins')).toBe(true);
    expect(trapImported.warnings.join(' ')).toMatch(/Fin root fillets on “Fins” \(radius 8\.0 mm\) are not modelled/);

    const freeformXml = COLLEGIATE_ORK_XML.replace(
      /<trapezoidfinset>[\s\S]*?<\/trapezoidfinset>/,
      `<freeformfinset><name>Clipped Fins</name><fincount>4</fincount><thickness>0.004</thickness><crosssection>rounded</crosssection>
        <filletradius>0.006</filletradius><axialoffset method="absolute">1.55</axialoffset>
        <material type="bulk" density="1850.0">Fiberglass</material>
        <finpoints><point x="0" y="0"/><point x="0.15" y="0.12"/><point x="0.23" y="0.12"/><point x="0.25" y="0"/></finpoints>
      </freeformfinset>`,
    );
    const { vehicle, losses } = await parseOrkFileWithReport(await orkBytes(freeformXml));
    expect(vehicle.components.some((c) => c.type === 'freeformfinset' && c.name === 'Clipped Fins')).toBe(true);
    expect(losses.defaulted.join(' ')).toMatch(/Fin root fillets on “Clipped Fins” \(radius 6\.0 mm\) are not modelled/);

    // Zero fillet radius produces no fillet warning.
    const zeroXml = COLLEGIATE_ORK_XML.replace(
      '<crosssection>square</crosssection>',
      '<crosssection>square</crosssection><filletradius>0.0</filletradius>',
    );
    const zero = await parseOrkFileWithReport(await orkBytes(zeroXml));
    expect(zero.losses.defaulted.join(' ')).not.toMatch(/fillet/i);
  });

  it('keeps nonzero fin <cant> fail-closed rather than silently flying spin-stabilized fins uncanted', async () => {
    const cantTrapXml = COLLEGIATE_ORK_XML.replace(
      '<crosssection>square</crosssection>',
      '<crosssection>square</crosssection><cant>2.0</cant>',
    );
    await expect(parseOrkFileWithReport(await orkBytes(cantTrapXml))).rejects.toThrow(/is canted; import refused/);

    const cantFreeformXml = COLLEGIATE_ORK_XML.replace(
      /<trapezoidfinset>[\s\S]*?<\/trapezoidfinset>/,
      `<freeformfinset><name>Spin Fins</name><fincount>3</fincount><thickness>0.003</thickness><cant>1.5</cant>
        <finpoints><point x="0" y="0"/><point x="0.08" y="0.06"/><point x="0.12" y="0"/></finpoints>
      </freeformfinset>`,
    );
    await expect(parseOrkFileWithReport(await orkBytes(cantFreeformXml))).rejects.toThrow(/is canted; import refused/);
  });
});
