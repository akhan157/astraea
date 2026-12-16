import { describe, expect, it } from 'vitest';
import { parseOrkFileWithReport } from '../../formats/orkParser';
import { aggregateVehicleMass } from '../../core/mass';
import { reconcileStageAggregate } from '../development/dofproVehicles';

describe('programme aggregate reconstruction with ORK measuredMass', () => {
  it('preserves exact target mass and CG after stripping ORK stage measuredMass groups', async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9"><rocket><name>MeasuredStageTest</name><subcomponents>
  <stage><name>Sustainer</name><overridemass>0.33355</overridemass><overridecg>0.4826</overridecg>
    <overridesubcomponentsmass>true</overridesubcomponentsmass><overridesubcomponentscg>true</overridesubcomponentscg>
    <subcomponents>
      <nosecone><name>Nose</name><length>0.2</length><thickness>0.002</thickness><shape>ogive</shape><aftradius>0.0205</aftradius></nosecone>
      <bodytube><name>Body</name><length>0.7271</length><radius>0.0205</radius><thickness>0.001</thickness><subcomponents>
        <trapezoidfinset><name>Fins</name><fincount>3</fincount><rootchord>0.1</rootchord><tipchord>0.04</tipchord><height>0.05</height><sweeplength>0.04</sweeplength><thickness>0.003</thickness></trapezoidfinset>
      </subcomponents></bodytube>
    </subcomponents>
  </stage>
</subcomponents></rocket></openrocket>`;
    const { vehicle } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
    expect(vehicle.measuredMass?.length).toBeGreaterThan(0);

    // Stripping measuredMass mirrors programme.ts buildVehicle() before reconcileStageAggregate().
    const { measuredMass: _dropped, ...withoutMeasured } = vehicle;
    const { vehicle: reconstructed } = reconcileStageAggregate(
      { ...withoutMeasured, id: 'test-reconciled' },
      { massKg: 0.33355, cgM: 0.4826 },
    );
    const rollup = aggregateVehicleMass(reconstructed);
    expect(rollup.totalMass).toBeCloseTo(0.33355, 6);
    expect(rollup.cg).toBeCloseTo(0.4826, 6);
  });
});
