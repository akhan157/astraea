// Imported material densities (issue #12): a density outside the catalog must
// neither change the part's mass or CG silently nor go unreported.
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { aggregateVehicleMass } from '../core/mass';
import { STANDARD_MATERIALS } from '../core/types';
import { exportToOrk, parseOrkFileWithReport } from './orkParser';
import { exportRkt } from './rktExport';
import { parseRktString } from './rktParser';
import { createProjectEnvelope, readProject, writeProject } from './projectJson';
import { stabilityBreakdown } from '../console/data/adapter';
import { stabilityAnalysisFor } from '../console/testFixtures';

const FIXTURE = new Uint8Array(readFileSync('scripts/fixtures/freeform-fins-synthetic.ork'));

async function ork(nose: string, tail = ''): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('rocket.ork', `<openrocket version="1.8"><rocket><name>R</name><subcomponents><stage><name>S</name><subcomponents>
    <nosecone><name>Nose</name><shape>conical</shape><length>0.2</length><aftradius>0.025</aftradius><thickness>0.002</thickness>${nose}</nosecone>
    <bodytube><name>Tube</name><length>0.5</length><radius>0.025</radius><thickness>0.001</thickness><material type="bulk" density="680.0">Cardboard</material>
      <subcomponents>${tail}</subcomponents></bodytube>
  </subcomponents></stage></subcomponents></rocket></openrocket>`);
  return zip.generateAsync({ type: 'uint8array' });
}
type Vehicle = Awaited<ReturnType<typeof parseOrkFileWithReport>>['vehicle'];
const part = (vehicle: Vehicle, name: string) => {
  const id = vehicle.components.find((c) => c.name === name)?.id;
  const hit = aggregateVehicleMass(vehicle).components.find((c) => c.id === id);
  if (!hit) throw new Error(`no part ${name}`);
  return hit;
};

describe('imported material densities', () => {
  it('keeps the file mass of the synthetic fixture and reports every substitution', async () => {
    const { vehicle, losses } = await parseOrkFileWithReport(FIXTURE);
    const tubes = vehicle.components.filter((c) => c.type === 'bodytube');
    expect(tubes.length).toBe(2);
    for (const t of tubes) {
      if (t.type !== 'bodytube') continue;
      const volume = Math.PI / 4 * (t.outerDiameter ** 2 - (t.innerDiameter ?? 0) ** 2) * t.length;
      expect(t.massOverride).toBeCloseTo(1121.29 * volume, 9);
    }
    const report = losses.defaulted.join('\n');
    expect(report).toMatch(/Polystyrene PS.*1049\.21.*ABS/);
    expect(report.match(/“Paper” \(1121\.29/g)).toHaveLength(2);
    expect(report).toMatch(/“Balsa” \(128\.148/);
  });

  it.each([
    ['trapezoid', '<trapezoidfinset><name>Fins</name><fincount>3</fincount><rootchord>0.08</rootchord><tipchord>0.03</tipchord><height>0.05</height><sweeplength>0.05</sweeplength><thickness>0.003</thickness>MAT</trapezoidfinset>'],
    ['elliptical', '<ellipticalfinset><name>Fins</name><fincount>3</fincount><rootchord>0.08</rootchord><height>0.05</height><thickness>0.003</thickness>MAT</ellipticalfinset>'],
    ['forward-swept', '<trapezoidfinset><name>Fins</name><fincount>3</fincount><rootchord>0.08</rootchord><tipchord>0.03</tipchord><height>0.05</height><sweeplength>-0.01</sweeplength><thickness>0.003</thickness>MAT</trapezoidfinset>'],
    ['freeform', '<freeformfinset><name>Fins</name><fincount>3</fincount><finpoints><point x="0" y="0"/><point x="0.05" y="0.05"/><point x="0.09" y="0.05"/><point x="0.08" y="0"/></finpoints><thickness>0.003</thickness>MAT</freeformfinset>'],
  ])('scales mass by density without moving the CG: conical nose and %s fins', async (_label, fins) => {
    const at = async (rho: number, name: string) => (await parseOrkFileWithReport(await ork(
      `<material type="bulk" density="${rho}">${name}</material>`,
      fins.replace('MAT', `<material type="bulk" density="${rho}">${name}</material>`),
    ))).vehicle;
    const catalog = await at(1850, STANDARD_MATERIALS.fiberglass.name);
    const custom = await at(925, 'Mystery foam');
    for (const name of ['Nose', 'Fins']) {
      expect(part(custom, name).mass).toBeCloseTo(part(catalog, name).mass / 2, 9);
      expect(part(custom, name).localCG).toBeCloseTo(part(catalog, name).localCG, 9);
    }
  });

  it('gives a nose shoulder the file density too', async () => {
    const { vehicle } = await parseOrkFileWithReport(await ork('<material type="bulk" density="925">Mystery foam</material><aftshoulderlength>0.04</aftshoulderlength><aftshoulderradius>0.0235</aftshoulderradius><aftshoulderthickness>0.002</aftshoulderthickness>'));
    expect(part(vehicle, 'Nose shoulder').mass).toBeCloseTo(925 * Math.PI * (0.0235 ** 2 - 0.0215 ** 2) * 0.04, 9);
  });

  it('leaves an explicit mass and CG override alone', async () => {
    const { vehicle } = await parseOrkFileWithReport(await ork('<material type="bulk" density="925">Mystery foam</material><overridemass>0.123</overridemass><overridecg>0.07</overridecg>'));
    expect(vehicle.components[0]).toMatchObject({ massOverride: 0.123, cgOverride: 0.07 });
  });

  it('stays silent for a catalog material and survives an export round trip', async () => {
    const quiet = await parseOrkFileWithReport(await ork('<material type="bulk" density="1850">fiberglass</material>'));
    expect(quiet.losses.defaulted.filter((l) => l.includes('Nose'))).toEqual([]);
    const { vehicle } = await parseOrkFileWithReport(FIXTURE);
    const again = await parseOrkFileWithReport(await exportToOrk(vehicle));
    const a = aggregateVehicleMass(vehicle), b = aggregateVehicleMass(again.vehicle);
    expect(b.totalMass).toBeCloseTo(a.totalMass, 6);
    expect(b.cg).toBeCloseTo(a.cg, 6);
  });

  it('never presents a density-derived mass or centroid as measured, even after a save', async () => {
    const { vehicle } = await parseOrkFileWithReport(await ork('<material type="bulk" density="925">Mystery foam</material>'));
    const saved = readProject(writeProject(createProjectEnvelope({ vehicle }))).vehicle;
    expect(saved.components[0]).toMatchObject({ massOverrideSource: 'file-density', cgOverrideSource: 'geometry' });
    const row = stabilityBreakdown(stabilityAnalysisFor(saved), saved).rows[0];
    expect(row.mass).toMatchObject({ confidence: 'modeled', reason: expect.stringContaining('not weighed') });
    expect(row.cg.confidence).toBe('modeled');
  });

  it('can still be exported to RockSim with the file mass', async () => {
    const { vehicle } = await parseOrkFileWithReport(await ork('<material type="bulk" density="925">Mystery foam</material><aftshoulderlength>0.04</aftshoulderlength><aftshoulderradius>0.0235</aftshoulderradius><aftshoulderthickness>0.002</aftshoulderthickness>'));
    const again = parseRktString(exportRkt(vehicle));
    expect(part(again, 'Nose').mass).toBeCloseTo(part(vehicle, 'Nose').mass, 6);
    expect(part(again, 'Nose').localCG).toBeCloseTo(part(vehicle, 'Nose').localCG, 5);
    expect(part(again, 'Nose shoulder').mass).toBeCloseTo(part(vehicle, 'Nose shoulder').mass, 6);
  });
});
