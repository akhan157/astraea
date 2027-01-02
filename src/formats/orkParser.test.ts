import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { parseOrkFile, parseOrkFileWithReport, exportToOrk, InvalidOrkFileError, MAX_ORK_XML_BYTES, readBoundedGzipText } from './orkParser';
import { describeImportLosses } from './importLosses';
import { RocketVehicle } from '../core/types';
import { aggregateVehicleMass } from '../core/mass';
import { computeRocketStability } from '../aero/barrowman';

describe('OpenRocket (.ork) Parser and Exporter', () => {
  const sampleOrkXml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.0">
  <rocket>
    <name>Estes Alpha Replica</name>
    <designer>Astraea Test</designer>
    <subcomponents>
      <stage>
        <name>Sustainer</name>
        <subcomponents>
          <nosecone>
            <name>Ogive Nose</name>
            <shape>OGIVE</shape>
            <length>0.16</length>
            <aftradius>0.02</aftradius>
            <thickness>0.002</thickness>
          </nosecone>
          <bodytube>
            <name>Main Tube</name>
            <length>0.50</length>
            <radius>0.02</radius>
            <thickness>0.001</thickness>
            <subcomponents>
              <trapezoidfinset>
                <name>Tail Fins</name>
                <fincount>4</fincount>
                <rootchord>0.09</rootchord>
                <tipchord>0.04</tipchord>
                <height>0.06</height>
                <sweeplength>0.03</sweeplength>
                <thickness>0.003</thickness>
                <crosssection>AIRFOIL</crosssection>
              </trapezoidfinset>
              <parachute>
                <name>Recovery Chute</name>
                <diameter>0.40</diameter>
                <cd>0.8</cd>
                <overridemass>0.025</overridemass>
              </parachute>
            </subcomponents>
          </bodytube>
        </subcomponents>
      </stage>
    </subcomponents>
  </rocket>
</openrocket>`;

  it('names the parts, stages, motors and simulations an import leaves behind', async () => {
    const xml = sampleOrkXml
      .replace('<parachute>', `<innertube><name>Motor mount</name><motormount><motor configid="a"><type>single</type>
        <manufacturer>AeroTech</manufacturer><designation>H128W</designation></motor></motormount></innertube>
        <centeringring><name>CR fore</name></centeringring><launchlug><name>Lug &amp; guide</name><radius>0.004</radius><length>0.03</length><overridemass>0.005</overridemass></launchlug><ringtail><name>Aft ring</name></ringtail><parachute>`)
      .replace('</stage>\n    </subcomponents>', `</stage>
      <stage><name>Booster</name><subcomponents><bodytube><name>Booster tube</name><length>0.2</length><radius>0.02</radius></bodytube></subcomponents></stage>
    </subcomponents>`)
      .replace('</openrocket>', '<simulations><simulation status="uptodate"><name>Windy day</name></simulation></simulations></openrocket>');
    const zip = new JSZip();
    zip.file('rocket.ork', xml);
    const { vehicle, losses } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
    expect(vehicle.components.some((c) => c.name === 'Booster tube')).toBe(true);
    // Inner tubes, centering rings, and launch lugs are imported; truly unsupported tags are reported.
    expect(losses.skippedParts).toEqual([
      { kind: 'ringtail', name: 'Aft ring' },
    ]);
    const mainTube = vehicle.components.find((c) => c.type === 'bodytube' && c.name === 'Main Tube') as { launchLugDiameter?: number } | undefined;
    expect(mainTube?.launchLugDiameter).toBeCloseTo(0.008, 6);
    const mount = vehicle.components.find((c) => c.name === 'Motor mount');
    expect(mount).toMatchObject({ type: 'internal', part: 'innertube', isMotorMount: true });
    expect(vehicle.components.find((c) => c.name === 'CR fore')).toMatchObject({ type: 'internal', part: 'centeringring' });
    expect(losses.mergedStages).toEqual(['Sustainer', 'Booster']);
    expect(losses.fileMotors).toEqual(['AeroTech H128W']);
    expect(losses.simulations).toEqual(['Windy day']);
    const lines = describeImportLosses(losses).join('\n');
    expect(lines).toMatch(/Dropped parts \(no Astraea equivalent, so their mass is not counted\): ringtail “Aft ring”\./);
    expect(lines).toMatch(/Stages merged into one airframe: “Sustainer”, “Booster”\./);
    expect(lines).toMatch(/Motor named in the file, not applied: AeroTech H128W\./);
    expect(lines).toMatch(/Simulation in the file, not imported: “Windy day”\./);
  });

  it('imports OpenRocket <finish>, <railbutton>, contiguous-run lugs, and fin tab mass', async () => {
    const xml = sampleOrkXml
      .replace('<shape>OGIVE</shape>', '<shape>OGIVE</shape><finish>normal</finish>')
      .replace('<radius>0.02</radius>', '<radius>0.02</radius><finish>normal</finish>')
      .replace(
        '<parachute>',
        `<railbutton><name>1010 Button</name><outerdiameter>0.0095</outerdiameter><totalheight>0.008</totalheight><overridemass>0.003</overridemass></railbutton><parachute>`,
      )
      .replace(
        '<thickness>0.003</thickness>',
        '<thickness>0.003175</thickness><material type="bulk" density="1850.0">Fiberglass</material><tabheight>0.03302</tabheight><tablength>0.254</tablength>',
      );
    const zip = new JSZip();
    zip.file('rocket.ork', xml);
    const { vehicle, losses } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
    expect(vehicle.surfaceFinish).toBe('Rough Camouflage Paint');
    expect(losses.skippedParts).toEqual([]);
    const tube = vehicle.components.find((c) => c.type === 'bodytube') as { railGuideDiameter?: number; railGuideHeight?: number } | undefined;
    expect(tube?.railGuideDiameter).toBeCloseTo(0.0095, 6);
    expect(tube?.railGuideHeight).toBeCloseTo(0.008, 6);
    const btnMass = vehicle.components.find((c) => c.type === 'masscomponent' && c.name === '1010 Button') as { mass: number } | undefined;
    expect(btnMass?.mass).toBeCloseTo(0.003, 6);
    const tabMass = vehicle.components.find((c) => c.type === 'masscomponent' && c.name === 'Tail Fins tabs') as { mass: number } | undefined;
    // 4 fins * 0.03302 * 0.254 * 0.003175 * 1850 = 0.19705 kg
    expect(tabMass?.mass).toBeCloseTo(4 * 0.03302 * 0.254 * 0.003175 * 1850, 5);
  });

  it('consolidates rail/lug hardware across contiguous body tubes and omits fin tab mass when overridemass is set', async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9">
  <rocket>
    <name>Multi-Tube</name>
    <subcomponents>
      <stage>
        <name>Sustainer</name>
        <subcomponents>
          <nosecone><name>Nose</name><shape>OGIVE</shape><length>0.2</length><aftradius>0.05</aftradius><thickness>0.002</thickness><finish>unfinished</finish></nosecone>
          <bodytube><name>Upper</name><length>0.4</length><radius>0.05</radius><thickness>0.002</thickness><finish>unfinished</finish>
            <subcomponents>
              <launchlug><name>Fore Lug</name><radius>0.004</radius><length>0.03</length><overridemass>0.005</overridemass></launchlug>
            </subcomponents>
          </bodytube>
          <bodytube><name>Lower</name><length>0.4</length><radius>0.05</radius><thickness>0.002</thickness><finish>unfinished</finish>
            <subcomponents>
              <launchlug><name>Aft Lug</name><radius>0.005</radius><length>0.03</length><overridemass>0.006</overridemass></launchlug>
              <trapezoidfinset><name>Fins</name><fincount>4</fincount><rootchord>0.2</rootchord><tipchord>0.1</tipchord><height>0.1</height><sweeplength>0.05</sweeplength><thickness>0.003</thickness><overridemass>0.5</overridemass><tabheight>0.03</tabheight><tablength>0.15</tablength></trapezoidfinset>
            </subcomponents>
          </bodytube>
        </subcomponents>
      </stage>
    </subcomponents>
  </rocket>
</openrocket>`;
    const zip = new JSZip();
    zip.file('rocket.ork', xml);
    const { vehicle } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
    expect(vehicle.surfaceFinish).toBe('Galvanized Metal');
    const tubes = vehicle.components.filter((c) => c.type === 'bodytube') as Array<{ name: string; launchLugDiameter?: number }>;
    expect(tubes[0].launchLugDiameter).toBeCloseTo(0.01, 6);
    expect(tubes[1].launchLugDiameter).toBeUndefined();
    expect(vehicle.components.some((c) => c.name === 'Fins tabs')).toBe(false);
  });

  it('refuses a malformed freeform outline with a specific reason and rejects unsupported fin geometry', async () => {
    const malformed = new JSZip();
    malformed.file('rocket.ork', sampleOrkXml.replace(/<trapezoidfinset>[\s\S]*?<\/trapezoidfinset>/, '<freeformfinset><name>Missing points</name></freeformfinset>'));
    await expect(parseOrkFile(await malformed.generateAsync({ type: 'uint8array' }))).rejects.toThrow(/has no <finpoints>/);

    const unsupported = new JSZip();
    unsupported.file('rocket.ork', sampleOrkXml.replaceAll('trapezoidfinset', 'tubefinset'));
    await expect(parseOrkFile(await unsupported.generateAsync({ type: 'uint8array' }))).rejects.toThrow(/Unsupported fin geometry 'tubefinset'/);
  });

  it('maps OpenRocket deploy events to parachute roles (coverage-10pct R13)', async () => {
    const zip = new JSZip();
    const chutes = '<parachute><name>Big</name><diameter>1.1</diameter><cd>0.75</cd><deployevent>altitude</deployevent><deployaltitude>200.0</deployaltitude></parachute>'
      + '<parachute><name>Small</name><diameter>0.3</diameter><cd>0.75</cd><deployevent>apogee</deployevent></parachute>';
    zip.file('rocket.ork', sampleOrkXml.replace('<trapezoidfinset>', `${chutes}<trapezoidfinset>`));
    const { vehicle, losses } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
    const roles = Object.fromEntries(vehicle.components.filter((c) => c.type === 'parachute').map((c) => [c.name, (c as { deployRole?: string }).deployRole]));
    const alts = Object.fromEntries(vehicle.components.filter((c) => c.type === 'parachute').map((c) => [c.name, (c as { deployAltitudeM?: number }).deployAltitudeM]));
    expect(roles).toMatchObject({ Big: 'main', Small: 'drogue' });
    expect(alts.Big).toBeCloseTo(200, 6);
    expect(alts.Small).toBeUndefined();
    expect(losses.defaulted.join(' ')).not.toMatch(/deploys at 200 m/);
  });

  it('decodes numeric XML references from OpenRocket 24.12 exactly once', async () => {
    const xml = sampleOrkXml.replace('Estes Alpha Replica', 'Ø &amp; O&#39;Brien &#x27; &amp;#39;');
    const vehicle = await parseOrkFile(new TextEncoder().encode(xml));
    expect(vehicle.name).toBe("Ø & O'Brien ' &#39;");
  });

  it('exports chutes and mass parts inside their body tube with the deploy event Astraea flies, and marks the mount', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml);
    const v = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    const tubeAt = v.components.findIndex((c) => c.type === 'bodytube');
    v.components = v.components.map((c, i) => (i === tubeAt ? { ...c, isMotorMount: true } : c));
    v.components.splice(tubeAt + 1, 0, { id: 'ballast', name: 'Ballast', type: 'masscomponent', mass: 0.1, length: 0.02, axialOffset: 0.01, materialId: 'cardboard' });
    const xml = await (await JSZip.loadAsync(await exportToOrk(v))).file('rocket.ork')!.async('string');
    const tube = xml.slice(xml.indexOf('<bodytube>'), xml.indexOf('</bodytube>'));
    expect(tube).toContain('<masscomponent>');
    expect(tube).toContain('<parachute>');
    expect(tube).toContain('<deployevent>apogee</deployevent>');
    expect(tube).toContain('<motormount>');
    expect(tube).toContain('<axialoffset method="top">0.01</axialoffset>');
    expect(tube).toContain('<crosssection>airfoil</crosssection>');
    expect(tube.match(/<parachute>[\s\S]*?<\/parachute>/)?.[0]).not.toContain('type="bulk"');
    const back = await parseOrkFile(await exportToOrk(v));
    expect(back.components.find(c => c.type === 'bodytube')).toMatchObject({ isMotorMount: true });
    expect(aggregateVehicleMass(back).totalMass).toBeCloseTo(aggregateVehicleMass(v).totalMass, 9);
  });

  it('imports a rocket-level mass and CG override as a whole-vehicle measured group', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace('<rocket>', '<rocket><overridemass>1.05</overridemass><overridecg>0.38</overridecg>'));
    const { vehicle, losses } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
    const rollup = aggregateVehicleMass(vehicle);
    expect(rollup.totalMass).toBeCloseTo(1.05, 9);
    expect(rollup.cg).toBeCloseTo(0.38, 9);
    expect(vehicle.measuredMass).toEqual([{ name: 'Estes Alpha Replica', massKg: 1.05, cgFromFrontM: 0.38, source: 'openrocket' }]);
    expect(losses.overrides).toHaveLength(1);
  });

  it('keeps a stage mass and CG override as a first-class measured group and round-trips via .ork', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace('<stage>', '<stage><overridemass>1.05</overridemass><overridesubcomponentsmass>true</overridesubcomponentsmass><overridecg>0.4</overridecg><overridesubcomponentscg>true</overridesubcomponentscg>'));
    const { vehicle, losses } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
    const rollup = aggregateVehicleMass(vehicle);
    expect(rollup.totalMass).toBeCloseTo(1.05, 9);
    expect(rollup.cg).toBeCloseTo(0.4, 9);
    expect(vehicle.components.some((c) => /mass\/CG override/.test(c.name))).toBe(false);
    expect(vehicle.measuredMass).toHaveLength(1);
    expect(losses.overrides).toHaveLength(1);
    const back = await parseOrkFile(await exportToOrk(vehicle));
    const backRollup = aggregateVehicleMass(back);
    expect(backRollup.totalMass).toBeCloseTo(1.05, 9);
    expect(backRollup.cg).toBeCloseTo(0.4, 9);
  });

  it('supports a stage CG-only override without changing total mass', async () => {
    const baseZip = new JSZip();
    baseZip.file('rocket.ork', sampleOrkXml);
    const baseRollup = aggregateVehicleMass(await parseOrkFile(await baseZip.generateAsync({ type: 'uint8array' })));
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace('<stage>', '<stage><overridecg>0.42</overridecg>'));
    const vehicle = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    const rollup = aggregateVehicleMass(vehicle);
    expect(rollup.totalMass).toBeCloseTo(baseRollup.totalMass, 9);
    expect(rollup.cg).toBeCloseTo(0.42, 9);
  });

  it('supports a downward stage mass override lighter than its estimated parts (UND-ARC V4 case)', async () => {
    const baseZip = new JSZip();
    baseZip.file('rocket.ork', sampleOrkXml);
    const baseRollup = aggregateVehicleMass(await parseOrkFile(await baseZip.generateAsync({ type: 'uint8array' })));
    const targetMass = baseRollup.totalMass * 0.5;
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace('<stage>', `<stage><overridemass>${targetMass}</overridemass>`));
    const vehicle = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    const rollup = aggregateVehicleMass(vehicle);
    expect(rollup.totalMass).toBeCloseTo(targetMass, 9);
    expect(rollup.cg).toBeCloseTo(baseRollup.cg, 9);
  });

  it('still fails closed on an impossible stage CG outside the vehicle', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace('<stage>', '<stage><overridecg>9.9</overridecg>'));
    await expect(parseOrkFile(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow(/lies outside its parts/);
  });

  it('keeps a component CG override as cgOverride', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace('<nosecone>', '<nosecone><overridecg>0.01</overridecg>'));
    const vehicle = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    expect(vehicle.components.find((c) => c.type === 'nosecone')?.cgOverride).toBe(0.01);
  });

  it.each([
    ['subcomponent mass', '<bodytube>', '<bodytube><overridesubcomponentsmass>true</overridesubcomponentsmass>'],
    ['subcomponent CG', '<bodytube>', '<bodytube><overridesubcomponentscg>true</overridesubcomponentscg>'],
  ])('treats a %s flag with no override value as no change', async (_label, from, to) => {
    const plain = new JSZip();
    plain.file('rocket.ork', sampleOrkXml);
    const flagged = new JSZip();
    flagged.file('rocket.ork', sampleOrkXml.replace(from, to));
    const a = aggregateVehicleMass(await parseOrkFile(await plain.generateAsync({ type: 'uint8array' })));
    const b = aggregateVehicleMass(await parseOrkFile(await flagged.generateAsync({ type: 'uint8array' })));
    expect(b.totalMass).toBe(a.totalMass);
    expect(b.cg).toBe(a.cg);
  });

  it.each([0, 0.0123])('preserves structural mass overrides of %s, including fins, on round trip', async (mass) => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml);
    const vehicle = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    for (const component of vehicle.components) {
      if (component.type !== 'parachute') component.massOverride = mass;
    }
    const imported = await parseOrkFile(await exportToOrk(vehicle));
    expect(imported.components.filter((component) => component.type !== 'parachute').map((component) => component.massOverride)).toEqual([mass, mass, mass]);
  });

  it('round-trips multiple fin sets, per-tube fin sets, component cgOverrides, and empty <designer/> without CG drift or crashes', async () => {
    const zip = new JSZip();
    zip.file(
      'rocket.ork',
      sampleOrkXml
        .replace('<designer>Astraea Team</designer>', '<designer/>')
        .replace('<nosecone>', '<nosecone><overridecg>0.03</overridecg>')
        .replace('<bodytube>', '<bodytube><overridecg>0.12</overridecg>'),
    );
    const vehicle = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    expect(typeof vehicle.author).toBe('string');
    const tube = vehicle.components.find((c) => c.type === 'bodytube')!;
    const fin = vehicle.components.find((c) => c.type === 'trapezoidfinset')!;
    // Add forward canards on the first tube AND an aft body tube with its own fin set.
    vehicle.components.push(
      { ...fin, id: 'canards', name: 'Forward Canards', axialOffset: 0.05, cgOverride: 0.02 },
      { ...tube, id: 'aft-tube', name: 'Aft Booster Tube', cgOverride: 0.1 },
      { ...fin, id: 'booster-fins', name: 'Booster Fins', axialOffset: 0.2 },
    );
    const before = aggregateVehicleMass(vehicle);
    const exported = await exportToOrk(vehicle);
    const reimported = await parseOrkFile(exported);
    const after = aggregateVehicleMass(reimported);

    expect(reimported.components.filter((c) => c.type === 'trapezoidfinset')).toHaveLength(3);
    expect(after.totalMass).toBeCloseTo(before.totalMass, 6);
    expect(after.cg).toBeCloseTo(before.cg, 6);
    expect(after.totalLength).toBeCloseTo(before.totalLength, 6);
    expect(reimported.components.find((c) => c.name === 'Forward Canards')?.cgOverride).toBeCloseTo(0.02, 6);
    expect(reimported.components.find((c) => c.name === 'Aft Booster Tube')?.cgOverride).toBeCloseTo(0.1, 6);

    // Fin set ahead of any body tube is still refused cleanly.
    const finBeforeTube: RocketVehicle = {
      ...vehicle,
      components: [vehicle.components[0], { ...fin, id: 'nose-fin', name: 'Nose Fin' }],
    };
    await expect(exportToOrk(finBeforeTube)).rejects.toThrow(/requires fin set 'Nose Fin' after a body tube/);

    // Fin set past the aft end of its host tube across an intervening transition is refused rather than reordered.
    const finPastTransition: RocketVehicle = {
      ...vehicle,
      components: [
        vehicle.components[0],
        tube,
        { id: 'btail', name: 'Boattail', type: 'transition', length: 0.06, foreDiameter: 0.025, aftDiameter: 0.018, wallThickness: 0, isHollow: false, materialId: 'cardboard' },
        { ...fin, id: 'tail-fins', name: 'Tail Fins', axialOffset: tube.length + 0.01 },
      ],
    };
    await expect(exportToOrk(finPastTransition)).rejects.toThrow(/past the aft end of its host body tube across an intervening transition/);

    // Solid nosecone & transition emit native OpenRocket <thickness>filled</thickness>,
    // importer accepts both native <thickness>filled</thickness> and legacy <filled>true</filled>,
    // and ignored cgOverride on parachute/mass/internal is not written as <overridecg>.
    const solidVehicle: RocketVehicle = {
      ...vehicle,
      components: [
        { ...(vehicle.components[0] as any), isHollow: false, wallThickness: 0 },
        tube,
        { id: 'solid-tr', name: 'Solid Trans', type: 'transition', length: 0.04, foreDiameter: 0.025, aftDiameter: 0.02, wallThickness: 0, isHollow: false, materialId: 'cardboard' },
        { id: 'chute-cg', name: 'Chute', type: 'parachute', diameter: 0.3, cd: 0.8, mass: 0.02, axialOffset: 0.05, materialId: 'cardboard', cgOverride: 0.25 },
        { id: 'mass-cg', name: 'Ballast', type: 'masscomponent', mass: 0.05, length: 0.02, axialOffset: 0.05, materialId: 'cardboard', cgOverride: 0.2 },
      ],
    };
    const solidZip = await JSZip.loadAsync(await exportToOrk(solidVehicle));
    const solidXml = await solidZip.file('rocket.ork')!.async('string');
    expect(solidXml.match(/<thickness>filled<\/thickness>/g)?.length).toBe(2);
    expect(solidXml).not.toContain('<filled>');
    expect(solidXml).not.toContain('<overridecg>0.25</overridecg>');
    expect(solidXml).not.toContain('<overridecg>0.2</overridecg>');
    const solidBack = await parseOrkFile(await solidZip.generateAsync({ type: 'uint8array' }));
    const backNose = solidBack.components.find((c) => c.type === 'nosecone');
    const backTr = solidBack.components.find((c) => c.type === 'transition');
    expect(backNose?.type === 'nosecone' && backNose.isHollow).toBe(false);
    expect(backTr?.type === 'transition' && backTr.isHollow).toBe(false);
    // Legacy <filled>true</filled> encoding remains accepted on import
    const legacyFilled = await parseOrkFile(new TextEncoder().encode(solidXml.replace('<thickness>filled</thickness>', '<thickness>0.002</thickness><filled>true</filled>')));
    const legacyNose = legacyFilled.components.find((c) => c.type === 'nosecone');
    expect(legacyNose?.type === 'nosecone' && legacyNose.isHollow).toBe(false);
  });

  it('prefers an explicit mass-component override over its unadjusted mass', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace('<nosecone>', '<masscomponent><mass>0.03</mass><overridemass>0.01</overridemass></masscomponent><nosecone>'));
    const vehicle = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    const component = vehicle.components.find((part) => part.type === 'masscomponent');
    expect(component?.type === 'masscomponent' && component.mass).toBe(0.01);
  });

  it('unpacks ZIP archive and parses OpenRocket XML components', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml);
    const zipBuffer = await zip.generateAsync({ type: 'uint8array' });

    const vehicle = await parseOrkFile(zipBuffer);

    expect(vehicle.name).toBe('Estes Alpha Replica');
    expect(vehicle.components.length).toBe(4); // Nose, tube, fins, parachute

    const nose = vehicle.components.find((c) => c.type === 'nosecone');
    expect(nose).toBeDefined();
    if (nose?.type === 'nosecone') {
      expect(nose.shape).toBe('ogive');
      expect(nose.length).toBeCloseTo(0.16, 3);
      expect(nose.baseDiameter).toBeCloseTo(0.04, 3);
    }

    const tube = vehicle.components.find((c) => c.type === 'bodytube');
    expect(tube).toBeDefined();
    if (tube?.type === 'bodytube') {
      expect(tube.length).toBeCloseTo(0.50, 3);
      expect(tube.outerDiameter).toBeCloseTo(0.04, 3);
      expect(tube.innerDiameter).toBeCloseTo(0.038, 3);
    }

    const fins = vehicle.components.find((c) => c.type === 'trapezoidfinset');
    expect(fins).toBeDefined();
    if (fins?.type === 'trapezoidfinset') {
      expect(fins.finCount).toBe(4);
      expect(fins.rootChord).toBeCloseTo(0.09, 3);
      expect(fins.tipChord).toBeCloseTo(0.04, 3);
      expect(fins.span).toBeCloseTo(0.06, 3);
      expect(fins.crossSection).toBe('airfoil');
    }
  });

  it('performs bidirectional round-trip export and re-import', async () => {
    const sourceVehicle: RocketVehicle = {
      id: 'roundtrip-vehicle',
      name: 'Roundtrip Test Rocket',
      version: '1.0',
      author: 'Test Engineer',
      components: [
        {
          id: 'nc1',
          name: 'Conical Nose',
          type: 'nosecone',
          shape: 'conical',
          length: 0.22,
          baseDiameter: 0.05,
          wallThickness: 0.002,
          isHollow: true,
          materialId: 'pla_3dprint',
        },
        {
          id: 'bt1',
          name: 'Booster Tube',
          type: 'bodytube',
          length: 0.65,
          outerDiameter: 0.05,
          innerDiameter: 0.047,
          materialId: 'fiberglass',
        },
        {
          id: 'tr1',
          name: 'Boat Tail',
          type: 'transition',
          length: 0.12,
          foreDiameter: 0.05,
          aftDiameter: 0.03,
          wallThickness: 0.002,
          isHollow: true,
          materialId: 'carbonfiber',
        },
        {
          id: 'fin1',
          name: 'Stabilizer Fins',
          type: 'trapezoidfinset',
          finCount: 3,
          rootChord: 0.12,
          tipChord: 0.04,
          span: 0.07,
          sweepLength: 0.05,
          thickness: 0.003,
          crossSection: 'rounded',
          axialOffset: 0.53,
          materialId: 'plywood',
        },
        {
          id: 'ch1',
          name: 'Main Chute',
          type: 'parachute',
          diameter: 0.6,
          cd: 0.9,
          mass: 0.03,
          axialOffset: 0.05,
          materialId: 'cardboard',
        },
        {
          id: 'mc1',
          name: 'Ballast',
          type: 'masscomponent',
          mass: 0.05,
          length: 0.03,
          axialOffset: 0.05,
          materialId: 'cardboard',
        },
      ],
    };

    // Export to .ork archive
    const orkBytes = await exportToOrk(sourceVehicle);
    expect(orkBytes.length).toBeGreaterThan(100);

    // Re-import and verify parity (F2: masses/aggregates must survive —
    // material identity used to be dropped, collapsing fiberglass to
    // cardboard, and transitions/chutes/ballast were silently omitted).
    const importedVehicle = await parseOrkFile(orkBytes);
    expect(importedVehicle.name).toBe(sourceVehicle.name);
    expect(importedVehicle.components.length).toBe(6);

    const reNose = importedVehicle.components[0];
    expect(reNose.type).toBe('nosecone');
    if (reNose.type === 'nosecone') {
      expect(reNose.shape).toBe('conical');
      expect(reNose.length).toBeCloseTo(0.22, 3);
      expect(reNose.baseDiameter).toBeCloseTo(0.05, 3);
      expect(reNose.materialId).toBe('pla_3dprint');
    }
    const reTube = importedVehicle.components.find((c) => c.type === 'bodytube');
    expect(reTube?.materialId).toBe('fiberglass');
    const reFins = importedVehicle.components.find((c) => c.type === 'trapezoidfinset');
    expect(reFins?.materialId).toBe('plywood');
    const reTransition = importedVehicle.components.find((c) => c.type === 'transition');
    expect(reTransition).toBeDefined();
    if (reTransition?.type === 'transition') {
      expect(reTransition.length).toBeCloseTo(0.12, 3);
      expect(reTransition.materialId).toBe('carbonfiber');
    }
    expect(importedVehicle.components.some((c) => c.type === 'parachute')).toBe(true);
    expect(importedVehicle.components.some((c) => c.type === 'masscomponent')).toBe(true);

    const before = aggregateVehicleMass(sourceVehicle);
    const after = aggregateVehicleMass(importedVehicle);
    expect(after.totalMass).toBeCloseTo(before.totalMass, 6);
    expect(after.totalLength).toBeCloseTo(before.totalLength, 6);
  });

  it.each([
    ['bottom', '-0.00762', 0.50 - 0.09 - 0.00762],
    ['middle', '0.02', (0.50 - 0.09) / 2 + 0.02],
    ['top', '0.05', 0.05],
  ])('seats a fin set by the file\'s %s position method (child-element attributes are read)', async (method, value, expected) => {
    const zip = new JSZip();
    const xml = sampleOrkXml.replace(/<trapezoidfinset>/, `<trapezoidfinset><axialoffset method="${method}">${value}</axialoffset>`);
    zip.file('rocket.ork', xml);
    const vehicle = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    const fins = vehicle.components.find((c) => c.type === 'trapezoidfinset');
    expect(fins?.axialOffset).toBeCloseTo(expected, 9);
  });

  it('round-trips a freeform outline through ORK without changing its points or physical aggregates', async () => {
    const freeform = `<freeformfinset>
      <name>Clipped delta</name><fincount>4</fincount><thickness>0.003</thickness><crosssection>rounded</crosssection>
      <axialoffset method="bottom">-0.41</axialoffset>
      <finpoints><point x="0" y="0"/><point x="0.03" y="0.06"/><point x="0.07" y="0.045"/><point x="0.09" y="0"/></finpoints>
    </freeformfinset>`;
    const zip = new JSZip();
    zip.file('rocket.ork', sampleOrkXml.replace(/<trapezoidfinset>[\s\S]*?<\/trapezoidfinset>/, freeform));
    const source = await parseOrkFile(await zip.generateAsync({ type: 'uint8array' }));
    const sourceFin = source.components.find((part) => part.type === 'freeformfinset');
    expect(sourceFin?.type).toBe('freeformfinset');
    if (sourceFin?.type !== 'freeformfinset') throw new Error('fixture freeform fin was not imported');

    const bytes = await exportToOrk(source);
    const archive = await JSZip.loadAsync(bytes);
    const xml = await archive.file('rocket.ork')!.async('string');
    expect(xml).toContain('<freeformfinset>');
    expect(xml).toContain('<point x="0.07" y="0.045"/>');
    const restored = await parseOrkFile(bytes);
    const restoredFin = restored.components.find((part) => part.type === 'freeformfinset');
    expect(restoredFin).toMatchObject({
      type: 'freeformfinset', finCount: 4, axialOffset: sourceFin.axialOffset,
      points: sourceFin.points, crossSection: 'rounded',
    });
    const beforeMass = aggregateVehicleMass(source);
    const afterMass = aggregateVehicleMass(restored);
    expect(afterMass.totalMass).toBeCloseTo(beforeMass.totalMass, 10);
    expect(afterMass.cg).toBeCloseTo(beforeMass.cg, 10);
    const beforeAero = computeRocketStability(source);
    const afterAero = computeRocketStability(restored);
    expect(afterAero.totalCNa).toBeCloseTo(beforeAero.totalCNa, 10);
    expect(afterAero.cp).toBeCloseTo(beforeAero.cp, 10);
  });

  it('throws descriptive error on corrupted non-zip buffer', async () => {
    const garbageBytes = new TextEncoder().encode('This is not a zip file at all');
    await expect(parseOrkFile(garbageBytes)).rejects.toThrow(InvalidOrkFileError);
  });

  it('preserves axial order, CG, CP and static margin across export-import (NASA SL-like stack)', async () => {
    // SL-like stack: nose + tube + transition + tube + fins. The transition
    // sits between two body tubes, which is exactly the layout the old
    // type-grouped exporter reordered (fins nested under the last tube
    // landed before the transition and dragged CG/CP/margin with them).
    const sourceVehicle: RocketVehicle = {
      id: 'sl-like-stack',
      name: 'SL-Like Stack',
      version: '1.0',
      author: 'Astraea Test',
      components: [
        {
          id: 'nc',
          name: 'Von Kármán Nosecone',
          type: 'nosecone',
          shape: 'vonkarman',
          length: 0.65,
          baseDiameter: 0.152,
          wallThickness: 0.0035,
          isHollow: true,
          materialId: 'fiberglass',
        },
        {
          id: 'bt1',
          name: 'Payload & Avionics Bay',
          type: 'bodytube',
          length: 0.75,
          outerDiameter: 0.152,
          innerDiameter: 0.145,
          materialId: 'fiberglass',
        },
        {
          id: 'trans',
          name: 'Airframe Transition',
          type: 'transition',
          length: 0.12,
          foreDiameter: 0.152,
          aftDiameter: 0.14,
          wallThickness: 0.003,
          isHollow: true,
          materialId: 'aluminum',
        },
        {
          id: 'bt2',
          name: 'Booster & Motor Section',
          type: 'bodytube',
          length: 1.45,
          outerDiameter: 0.152,
          innerDiameter: 0.145,
          materialId: 'fiberglass',
        },
        {
          id: 'fins',
          name: 'Clipped Delta Fins',
          type: 'trapezoidfinset',
          finCount: 4,
          rootChord: 0.32,
          tipChord: 0.12,
          span: 0.18,
          sweepLength: 0.18,
          thickness: 0.0048,
          crossSection: 'airfoil',
          // Aft seat on the booster tube; import recomputes
          // parentLength - rootChord, so keep these consistent.
          axialOffset: 1.45 - 0.32,
          materialId: 'carbonfiber',
        },
      ],
    };

    const importedVehicle = await parseOrkFile(await exportToOrk(sourceVehicle));

    // Component ORDER must survive the round trip exactly.
    expect(importedVehicle.components.map((c) => c.type)).toEqual(
      sourceVehicle.components.map((c) => c.type)
    );

    // Position-dependent aggregates: CG/CP within 1 mm, margin within 0.01 cal.
    const beforeMass = aggregateVehicleMass(sourceVehicle);
    const afterMass = aggregateVehicleMass(importedVehicle);
    expect(afterMass.cg).toBeCloseTo(beforeMass.cg, 3);

    const beforeAero = computeRocketStability(sourceVehicle);
    const afterAero = computeRocketStability(importedVehicle);
    expect(afterAero.cp).toBeCloseTo(beforeAero.cp, 3);
    expect(afterAero.staticMarginCalibers).toBeCloseTo(beforeAero.staticMarginCalibers, 2);
  });

  describe('hostile archives', () => {
    it('refuses rocket XML that decompresses past the size cap', async () => {
      const zip = new JSZip();
      zip.file('rocket.ork', ' '.repeat(MAX_ORK_XML_BYTES + 1));
      const bomb = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } });
      // The compressed file fits easily inside the 8 MiB import budget.
      expect(bomb.byteLength).toBeLessThan(1024 * 1024);
      await expect(parseOrkFileWithReport(bomb)).rejects.toThrow(/expands past 64 MB/);
    }, 30_000);

    it('refuses a billion-laughs entity expansion', async () => {
      const lol = Array.from({ length: 9 }, (_, i) =>
        `<!ENTITY l${i + 1} "${`&l${i};`.repeat(10)}">`).join('');
      const xml = `<?xml version="1.0"?><!DOCTYPE openrocket [<!ENTITY l0 "lol">${lol}]>` +
        '<openrocket version="1.8"><rocket><name>&l9;</name></rocket></openrocket>';
      const zip = new JSZip();
      zip.file('rocket.ork', xml);
      await expect(parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' })))
        .rejects.toThrow(InvalidOrkFileError);
    });

    it('surfaces a friendly error for non-zip .ork inputs instead of raw JSZip text', async () => {
      const bad = new TextEncoder().encode('not a zip file at all');
      await expect(parseOrkFileWithReport(bad))
        .rejects.toThrow(/Not a valid \.ork archive \(expected zipped OpenRocket file\)/);
    });
  });

  describe('v0.15 import disclosures', () => {
    it('does not silently promote secondary mass-only apogee chutes to Main when no altitude chute exists', async () => {
      const { resolveRecoveryChutes } = await import('../sim/parachuteRoles');
      const xml = sampleOrkXml.replace(
        /<parachute>[\s\S]*?<\/parachute>/,
        `<parachute><name>Drogue A</name><diameter>0.60</diameter><cd>0.8</cd><overridemass>0.04</overridemass><deployevent>apogee</deployevent></parachute>`
        + `<parachute><name>Payload Chute B</name><diameter>0.35</diameter><cd>0.8</cd><overridemass>0.02</overridemass><deployevent>apogee</deployevent></parachute>`,
      );
      const zip = new JSZip();
      zip.file('rocket.ork', xml);
      const { vehicle, losses } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
      const resolved = resolveRecoveryChutes(vehicle.components);
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.drogue?.name).toBe('Drogue A');
        expect(resolved.main).toBeNull();
      }
      // Payload Chute B is converted to a mass component so its mass stays in the vehicle without opening as Main.
      const massB = vehicle.components.find((c) => c.name === 'Payload Chute B');
      expect(massB?.type).toBe('masscomponent');
      expect(losses.defaulted.join(' ')).toMatch(/Drogue A.*assigned as the drogue parachute.*Payload Chute B.*kept for mass only/);
    });

    it('deduplicates parallelstage disclosure and adds a railbutton equivalent-area note', async () => {
      const xml = sampleOrkXml.replace(
        '<parachute>',
        `<railbutton><name>1515 Button</name><outerdiameter>0.020</outerdiameter><innerdiameter>0.008</innerdiameter><height>0.012</height><baseheight>0.002</baseheight><flangeheight>0.002</flangeheight><overridemass>0.004</overridemass></railbutton>`
        + `<parallelstage><name>Side Fairings</name><instancecount>2</instancecount><subcomponents>`
        + `<bodytube><name>Pod</name><length>0.1</length><radius>0.01</radius><thickness>0.001</thickness><overridemass>0.02</overridemass></bodytube>`
        + `</subcomponents></parallelstage><parachute>`,
      );
      const zip = new JSZip();
      zip.file('rocket.ork', xml);
      const { losses } = await parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
      const lines = describeImportLosses(losses);
      expect(lines.some((l) => l.includes('Parallel stage “Side Fairings”'))).toBe(true);
      expect(lines.some((l) => l.includes('Side boosters or pods laid onto the main body'))).toBe(false);
      expect(lines.some((l) => l.includes('Rail button “1515 Button”') && l.includes('equivalent-area'))).toBe(true);
    });

    it('accepts uncompressed plain-XML .ork files directly', async () => {
      const bytes = new TextEncoder().encode(sampleOrkXml);
      const { vehicle } = await parseOrkFileWithReport(bytes);
      expect(vehicle.components.some((c) => c.type === 'nosecone')).toBe(true);
      expect(vehicle.components.some((c) => c.type === 'bodytube')).toBe(true);
    });

    it('sanitizes zero nose-shoulder and body-tube wall thicknesses to positive walls', async () => {
      const xml = sampleOrkXml
        .replace(/<aftradius>([^<]+)<\/aftradius>/, '<aftradius>$1</aftradius><aftshoulderradius>0.02</aftshoulderradius><aftshoulderlength>0.04</aftshoulderlength><aftshoulderthickness>0.0</aftshoulderthickness>')
        .replace(/<bodytube>([\s\S]*?)<thickness>[^<]+<\/thickness>/, '<bodytube>$1<thickness>0.0</thickness>');
      const { vehicle, losses } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
      const tube = vehicle.components.find((c) => c.type === 'bodytube') as any;
      expect(tube.innerDiameter).toBeLessThan(tube.outerDiameter);
      const shoulder = vehicle.components.find((c) => c.type === 'internal' && c.name.includes('shoulder')) as any;
      expect(shoulder).toBeDefined();
      expect(shoulder.innerDiameter).toBeLessThan(shoulder.outerDiameter);
      expect(losses.defaulted.join(' ')).toMatch(/zero wall thickness/);
    });

    it('uses wetted-area-weighted roughness for mixed OpenRocket finishes', async () => {
      // One large unfinished body tube (150 µm) outweighs a small polished nose cone (2 µm) and fins.
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9"><rocket><name>MixedFinish</name><subcomponents><stage><name>Sustainer</name><subcomponents>
  <nosecone><name>Nose</name><finish>polished</finish><length>0.2</length><thickness>0.002</thickness><shape>ogive</shape><aftradius>0.05</aftradius></nosecone>
  <bodytube><name>Main</name><finish>unfinished</finish><length>2.0</length><radius>0.05</radius><thickness>0.002</thickness><subcomponents>
    <trapezoidfinset><name>Fins</name><finish>polished</finish><fincount>3</fincount><rootchord>0.1</rootchord><tipchord>0.05</tipchord><height>0.06</height><sweeplength>0.02</sweeplength><thickness>0.003</thickness></trapezoidfinset>
  </subcomponents></bodytube>
</subcomponents></stage></subcomponents></rocket></openrocket>`;
      const { vehicle, losses } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
      expect(vehicle.surfaceFinish).toBe('Galvanized Metal');
      expect(losses.defaulted.join(' ')).toMatch(/wetted-area-weighted roughness/);
    });

    it('coerces numeric XML rocket and component <name> tags to strings', async () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9"><rocket><name>42</name><subcomponents><stage><name>1</name><subcomponents>
  <nosecone><name>0</name><length>0.12</length><thickness>0.002</thickness><shape>ogive</shape><aftradius>0.02</aftradius></nosecone>
  <bodytube><name>100</name><length>0.3</length><radius>0.02</radius><thickness>0.001</thickness><subcomponents>
    <tubecoupler><name>2</name><length>0.05</length><outerradius>0.019</outerradius><thickness>0.001</thickness></tubecoupler>
  </subcomponents></bodytube>
</subcomponents></stage></subcomponents></rocket></openrocket>`;
      const { vehicle } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
      expect(vehicle.name).toBe('42');
      for (const c of vehicle.components) expect(typeof c.name).toBe('string');
      expect(vehicle.components.some((c) => c.name === '2')).toBe(true);
      expect(vehicle.components.some((c) => c.name === '0')).toBe(true);
    });

    it('preserves parachute deployRole when <overridecg> is set on forward-listed main and aft-listed drogue', async () => {
      const { resolveRecoveryChutes } = await import('../sim/parachuteRoles');
      const xml = sampleOrkXml.replace(
        /<parachute>[\s\S]*?<\/parachute>/,
        `<parachute><name>Main 45in</name><overridecg>0.0</overridecg><diameter>1.143</diameter><cd>0.75</cd><overridemass>0.12</overridemass><deployevent>altitude</deployevent><deployaltitude>200.0</deployaltitude></parachute>`
        + `<parachute><name>Drogue 12in</name><overridecg>0.0</overridecg><diameter>0.3048</diameter><cd>0.75</cd><overridemass>0.03</overridemass><deployevent>apogee</deployevent></parachute>`,
      );
      const { vehicle } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
      const resolved = resolveRecoveryChutes(vehicle.components);
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.drogue?.name).toBe('Drogue 12in');
        expect(resolved.drogue?.deployRole).toBe('drogue');
        expect(resolved.drogue?.cgOverride).toBe(0);
        expect(resolved.main?.name).toBe('Main 45in');
        expect(resolved.main?.deployRole).toBe('main');
        expect(resolved.main?.cgOverride).toBe(0);
      }
    });

    it('imports gzip-compressed legacy .ork archives and rejects bombs, truncated trailers, corrupt streams, and Git LFS pointers', async () => {
      const { gzipSync } = await import('fflate');
      const gz = gzipSync(new TextEncoder().encode(sampleOrkXml));
      const { vehicle } = await parseOrkFileWithReport(gz);
      expect(vehicle.components.length).toBeGreaterThan(2);

      // Truncated gzip (missing 8-byte CRC32/ISIZE trailer) must fail closed
      const truncated = gz.subarray(0, gz.length - 8);
      await expect(parseOrkFileWithReport(truncated)).rejects.toThrow(InvalidOrkFileError);

      // Corrupted gzip CRC must fail closed
      const badCrc = new Uint8Array(gz);
      badCrc[badCrc.length - 6] ^= 0xff;
      await expect(parseOrkFileWithReport(badCrc)).rejects.toThrow(InvalidOrkFileError);

      // Single-member gzip bomb must abort streaming decompression as soon as limit is crossed
      const bomb20MiB = gzipSync(new Uint8Array(20 * 1024 * 1024).fill(0x41));
      await expect(readBoundedGzipText(bomb20MiB, 64 * 1024)).rejects.toThrow(/expands past/i);

      // Concatenated multi-member gzip exceeding limit must always fail closed
      // (either as WHATWG trailing-member rejection on Node 24/browsers or byte-limit abort).
      const member40KiB = gzipSync(new Uint8Array(40 * 1024).fill(0x42));
      const multiBomb = new Uint8Array(member40KiB.length * 2);
      multiBomb.set(member40KiB, 0);
      multiBomb.set(member40KiB, member40KiB.length);
      await expect(readBoundedGzipText(multiBomb, 64 * 1024)).rejects.toThrow(InvalidOrkFileError);

      // Git LFS pointer error
      const lfs = new TextEncoder().encode('version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 1234\n');
      await expect(parseOrkFileWithReport(lfs)).rejects.toThrow(/Git LFS pointer/);
    });

    it('preserves exact station, mass, and disclosures for phantom tubes, transitions, inner tubes, and parachutes without leaking ownCg', async () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9"><rocket><name>PhantomStation</name><subcomponents><stage><name>Sustainer</name><subcomponents>
  <nosecone><name>Nose</name><length>0.10</length><thickness>0.002</thickness><shape>ogive</shape><aftradius>0.025</aftradius></nosecone>
  <bodytube><name>RealTube</name><length>0.40</length><radius>0.025</radius><thickness>0.002</thickness><subcomponents>
    <innertube><name>PhantomMMT</name><length>0.10</length><outerradius>0.0</outerradius><thickness>0.001</thickness><overridemass>0.04</overridemass><motormount/><axialoffset method="top">0.20</axialoffset><subcomponents>
      <masscomponent><name>InnerChild</name><mass>0.02</mass><length>0.01</length><axialoffset method="top">0.03</axialoffset></masscomponent>
    </subcomponents></innertube>
    <parachute><name>ZeroChute</name><diameter>0.0</diameter><mass>0.035</mass><deployevent>apogee</deployevent></parachute>
  </subcomponents></bodytube>
  <transition><name>PhantomTrans</name><length>0.0</length><foreradius>0.025</foreradius><aftradius>0.025</aftradius><overridemass>0.20</overridemass><overridecg>0.05</overridecg><subcomponents>
    <masscomponent><name>TransChild</name><mass>0.05</mass><length>0.02</length><axialoffset method="top">0.01</axialoffset></masscomponent>
  </subcomponents></transition>
  <bodytube><name>PhantomSpacer</name><length>0.15</length><radius>0.0</radius><motormount/></bodytube>
</subcomponents></stage></subcomponents></rocket></openrocket>`;
      const { vehicle, losses } = await parseOrkFileWithReport(new TextEncoder().encode(xml));

      // TransChild sits 10 mm behind PhantomTrans front (0.40 m behind RealTube front => 0.41 m)
      const transChild = vehicle.components.find((c) => c.name === 'TransChild');
      expect(transChild?.type).toBe('masscomponent');
      if (transChild?.type === 'masscomponent') {
        expect(transChild.axialOffset).toBeCloseTo(0.41, 6);
        expect(transChild.cgOverride).toBeUndefined();
      }

      // PhantomTrans 200 g mass override is preserved
      const transMass = vehicle.components.find((c) => c.name === 'PhantomTrans (mass)');
      expect(transMass?.type === 'masscomponent' && transMass.mass).toBeCloseTo(0.2, 6);

      // PhantomMMT child, 40 g mass override, and dropped motor mount flag are preserved/disclosed
      const innerChild = vehicle.components.find((c) => c.name === 'InnerChild');
      expect(innerChild?.type).toBe('masscomponent');
      if (innerChild?.type === 'masscomponent') {
        expect(innerChild.axialOffset).toBeCloseTo(0.23, 6);
      }
      const mmtMass = vehicle.components.find((c) => c.name === 'PhantomMMT (mass)');
      expect(mmtMass?.type === 'masscomponent' && mmtMass.mass).toBeCloseTo(0.04, 6);
      expect(losses.defaulted.some((d) => d.includes('PhantomMMT') && d.includes('motor mount'))).toBe(true);
      // PhantomSpacer (0.15 m, zero radius) discloses axial shift and motor-mount loss
      expect(losses.defaulted.some((d) => d.includes('PhantomSpacer') && d.includes('150.0 mm') && d.includes('shift forward'))).toBe(true);
      expect(losses.defaulted.some((d) => d.includes('PhantomSpacer') && d.includes('motor mount'))).toBe(true);

      // ZeroChute mass preserved and apogee deploy event drop disclosed
      const chuteMass = vehicle.components.find((c) => c.name === 'ZeroChute (mass)');
      expect(chuteMass?.type === 'masscomponent' && chuteMass.mass).toBeCloseTo(0.035, 6);
      expect(losses.defaulted.some((d) => d.includes('ZeroChute') && d.includes('apogee'))).toBe(true);

      // Phantom tube with overridesubcomponentsmass=true and zero children preserves group mass
      const groupPhantomXml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9"><rocket><name>GroupPhantom</name><subcomponents><stage><name>Sustainer</name><subcomponents>
  <bodytube><name>Main</name><length>0.40</length><radius>0.025</radius><thickness>0.002</thickness></bodytube>
  <bodytube><name>EmptyGroupTube</name><length>0.0</length><radius>0.025</radius><overridemass>0.5</overridemass><overridesubcomponentsmass>true</overridesubcomponentsmass></bodytube>
</subcomponents></stage></subcomponents></rocket></openrocket>`;
      const groupRes = await parseOrkFileWithReport(new TextEncoder().encode(groupPhantomXml));
      const groupMass = groupRes.vehicle.components.find((c) => c.name === 'EmptyGroupTube (group mass)');
      expect(groupMass?.type === 'masscomponent' && groupMass.mass).toBeCloseTo(0.5, 6);
      expect(groupRes.losses.defaulted.some((d) => d.includes('EmptyGroupTube') && d.includes('500.0 g'))).toBe(true);
    });

    it('normalizes solid-equivalent hollow nosecones, forward-swept fins, and boattail-overhanging freeform fins with exact geometry and disclosures', async () => {
      const { computeRocketStability } = await import('../aero/barrowman');
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9"><rocket><name>EdgeCaseRocket</name><subcomponents><stage><name>Sustainer</name><subcomponents>
  <nosecone><name>Stubby</name><length>0.04</length><thickness>0.03</thickness><shape>ogive</shape><aftradius>0.025</aftradius></nosecone>
  <bodytube><name>Main</name><length>0.40</length><radius>0.025</radius><thickness>0.002</thickness><subcomponents>
    <trapezoidfinset><name>ForwardSweep</name><fincount>3</fincount><rootchord>0.08</rootchord><tipchord>0.03</tipchord><height>0.05</height><sweeplength>-0.02</sweeplength><thickness>0.0</thickness></trapezoidfinset>
    <freeformfinset><name>BoattailOverhang</name><fincount>3</fincount><thickness>0.003</thickness><finpoints>
      <point x="0.0" y="0.0"/><point x="0.05" y="0.06"/><point x="0.10" y="0.06"/><point x="0.12" y="-0.01"/>
    </finpoints></freeformfinset>
  </subcomponents></bodytube>
</subcomponents></stage></subcomponents></rocket></openrocket>`;
      const { vehicle, losses } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
      const nose = vehicle.components.find((c) => c.type === 'nosecone');
      expect(nose?.type === 'nosecone' && nose.isHollow).toBe(false);

      // Forward-swept trapezoid converted and disclosed
      const fwdFin = vehicle.components.find((c) => c.name === 'ForwardSweep');
      expect(fwdFin?.type).toBe('freeformfinset');
      expect(losses.defaulted.some((d) => d.includes('ForwardSweep') && d.includes('freeform'))).toBe(true);

      // Boattail overhang clipped to exact x-intercept: from (0.10, 0.06) to (0.12, -0.01) => t = 6/7 => x = 0.10 + 0.02 * 6/7
      const boatFin = vehicle.components.find((c) => c.name === 'BoattailOverhang');
      expect(boatFin?.type).toBe('freeformfinset');
      if (boatFin?.type === 'freeformfinset') {
        const lastPt = boatFin.points[boatFin.points.length - 1];
        expect(lastPt.y).toBe(0);
        expect(lastPt.x).toBeCloseTo(0.10 + (0.02 * 6) / 7, 6);
      }
      expect(losses.defaulted.some((d) => d.includes('BoattailOverhang') && d.includes('planform area removed'))).toBe(true);

      const stab = computeRocketStability(vehicle);
      expect(Number.isFinite(stab.totalMass) && stab.totalMass > 0).toBe(true);
      expect(Number.isFinite(stab.cg) && Number.isFinite(stab.cp)).toBe(true);

      // Multiple points below y = 0 still fail closed
      const multiNegXml = xml.replace(
        '<point x="0.10" y="0.06"/><point x="0.12" y="-0.01"/>',
        '<point x="0.10" y="-0.01"/><point x="0.12" y="-0.02"/>',
      );
      await expect(parseOrkFileWithReport(new TextEncoder().encode(multiNegXml))).rejects.toThrow(InvalidOrkFileError);
    });

    it('retains parachute <deployaltitude> on import, round-trips it in exportToOrk, and exposes it in importVehicleFile', async () => {
      const { importVehicleFile } = await import('../io/files');
      const { recoveryChutes } = await import('../sim/parachuteRoles');
      const xml = `<?xml version="1.0" encoding="utf-8"?>
        <openrocket version="1.9"><rocket><name>DeployAltTest</name><subcomponents><stage><name>Sustainer</name><subcomponents>
          <nosecone><name>Nose</name><shape>ogive</shape><length>0.3</length><aftradius>0.05</aftradius><thickness>0.002</thickness></nosecone>
          <bodytube><name>Body</name><length>1.0</length><radius>0.05</radius><thickness>0.002</thickness><subcomponents>
            <parachute><name>Drogue</name><diameter>0.4</diameter><cd>1.5</cd><overridemass>0.05</overridemass><deployevent>apogee</deployevent></parachute>
            <parachute><name>Main</name><diameter>1.2</diameter><cd>1.5</cd><overridemass>0.18</overridemass><deployevent>altitude</deployevent><deployaltitude>152.4</deployaltitude></parachute>
            <trapezoidfinset><name>Fins</name><fincount>3</fincount><rootchord>0.15</rootchord><tipchord>0.06</tipchord><height>0.10</height><sweeplength>0.04</sweeplength><thickness>0.003</thickness></trapezoidfinset>
          </subcomponents></bodytube>
        </subcomponents></stage></subcomponents></rocket></openrocket>`;
      const { vehicle, losses } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
      const roles = recoveryChutes(vehicle.components);
      expect(roles.drogue?.deployRole).toBe('drogue');
      expect(roles.drogue?.deployAltitudeM).toBeUndefined();
      expect(roles.main?.deployRole).toBe('main');
      expect(roles.main?.deployAltitudeM).toBeCloseTo(152.4, 6);
      // Should NOT warn that deployaltitude was dropped when retained
      expect(losses.defaulted.some((d) => d.includes('deploys at 152.4'))).toBe(false);

      // Export round-trip preserves <deployaltitude>
      const exported = await exportToOrk(vehicle);
      const reimported = await parseOrkFileWithReport(exported);
      expect(recoveryChutes(reimported.vehicle.components).main?.deployAltitudeM).toBeCloseTo(152.4, 6);

      // exportToOrk options.mainDeployAltitudeM fallback applies when component has none
      const stripped = {
        ...vehicle,
        components: vehicle.components.map((c) => (c.type === 'parachute' ? { ...c, deployAltitudeM: undefined } : c)),
      };
      const exportedWithOpt = await exportToOrk(stripped, { mainDeployAltitudeM: 304.8 });
      const reimportedWithOpt = await parseOrkFileWithReport(exportedWithOpt);
      expect(recoveryChutes(reimportedWithOpt.vehicle.components).main?.deployAltitudeM).toBeCloseTo(304.8, 6);

      // importVehicleFile exposes importedMainDeployAltitudeM
      const imported = await importVehicleFile(new File([new TextEncoder().encode(xml)], 'deploy-alt.ork'));
      expect(imported.importedMainDeployAltitudeM).toBeCloseTo(152.4, 6);
    });

    it('treats empty or non-numeric stage delay tags as undefined rather than 0 or NaN', async () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
        <openrocket version="1.9"><rocket><name>EmptyDelays</name><subcomponents>
          <stage><name>Sustainer</name>
            <separationconfiguration><separationevent>burnout</separationevent><separationdelay/></separationconfiguration>
            <subcomponents>
              <nosecone><name>Nose</name><shape>ogive</shape><length>0.2</length><aftradius>0.03</aftradius><thickness>0.002</thickness></nosecone>
              <bodytube><name>Upper</name><length>0.4</length><radius>0.03</radius><thickness>0.002</thickness>
                <motormount><ignitionevent>automatic</ignitionevent><ignitiondelay>bad</ignitiondelay></motormount>
              </bodytube>
            </subcomponents>
          </stage>
        </subcomponents></rocket></openrocket>`;
      const { stages } = await parseOrkFileWithReport(new TextEncoder().encode(xml));
      expect(stages[0].separationDelayS).toBeUndefined();
      expect(stages[0].ignitionDelayS).toBeUndefined();
    });
  });
});
