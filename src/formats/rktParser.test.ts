import { describe, it, expect } from 'vitest';
import { parseRktString, parseRktStringWithReport, InvalidRktFileError } from './rktParser';
import { computeRocketStability } from '../aero/barrowman';

describe('RockSim (.rkt) XML File Parser', () => {
  const sampleRktXml = `<?xml version="1.0" encoding="utf-8"?>
<RockSimDocument>
  <FileVersion>4</FileVersion>
  <DesignInformation>
    <RocketDesign>
      <Name>Apogee Aspire Sounding Rocket</Name>
      <Designer>Tim Van Milligan</Designer>
      <Stage3Parts>
        <NoseCone>
          <PartName>Ogive Nose Cone</PartName>
          <ShapeCode>1</ShapeCode>
          <Len>180.0</Len>
          <AftDia>29.0</AftDia>
          <WallThickness>1.5</WallThickness>
        </NoseCone>
        <BodyTube>
          <PartName>29mm Fuselage</PartName>
          <Len>600.0</Len>
          <OD>29.0</OD>
          <ID>27.0</ID>
          <AttachedParts>
            <FinSet>
              <PartName>Trapezoidal Delta Fins</PartName>
              <FinCount>3</FinCount>
              <RootChord>100.0</RootChord>
              <TipChord>30.0</TipChord>
              <SemiSpan>65.0</SemiSpan>
              <SweepDistance>45.0</SweepDistance>
              <Thickness>2.5</Thickness>
            </FinSet>
            <Parachute>
              <PartName>18in Nylon Chute</PartName>
              <Dia>450.0</Dia>
              <Cd>0.8</Cd>
              <Weight>28.0</Weight>
            </Parachute>
          </AttachedParts>
        </BodyTube>
      </Stage3Parts>
    </RocketDesign>
  </DesignInformation>
</RockSimDocument>`;

  it('parses RockSim XML and converts mm and grams to SI units', () => {
    const vehicle = parseRktString(sampleRktXml);

    expect(vehicle.name).toBe('Apogee Aspire Sounding Rocket');
    expect(vehicle.author).toBe('Tim Van Milligan');
    expect(vehicle.components.length).toBe(4);

    const nose = vehicle.components[0];
    expect(nose.type).toBe('nosecone');
    if (nose.type === 'nosecone') {
      expect(nose.length).toBeCloseTo(0.18, 3); // 180mm -> 0.18m
      expect(nose.baseDiameter).toBeCloseTo(0.029, 3); // 29mm -> 0.029m
      expect(nose.shape).toBe('ogive');
    }

    const tube = vehicle.components[1];
    expect(tube.type).toBe('bodytube');
    if (tube.type === 'bodytube') {
      expect(tube.length).toBeCloseTo(0.60, 3); // 600mm -> 0.60m
      expect(tube.outerDiameter).toBeCloseTo(0.029, 3);
      expect(tube.innerDiameter).toBeCloseTo(0.027, 3);
    }

    const fins = vehicle.components[2];
    expect(fins.type).toBe('trapezoidfinset');
    if (fins.type === 'trapezoidfinset') {
      expect(fins.finCount).toBe(3);
      expect(fins.rootChord).toBeCloseTo(0.10, 3); // 100mm -> 0.10m
      expect(fins.span).toBeCloseTo(0.065, 3);     // 65mm -> 0.065m
      expect(fins.thickness).toBeCloseTo(0.0025, 4); // 2.5mm -> 0.0025m
    }

    const chute = vehicle.components[3];
    expect(chute.type).toBe('parachute');
    if (chute.type === 'parachute') {
      expect(chute.diameter).toBeCloseTo(0.45, 3); // 450mm -> 0.45m
      expect(chute.mass).toBeCloseTo(0.028, 3);    // 28g -> 0.028kg
    }
  });

  it('throws descriptive error on malformed XML or empty parts', () => {
    expect(() => parseRktString('<InvalidXml')).toThrow(InvalidRktFileError);
    expect(() => parseRktString('<RockSimDocument></RockSimDocument>')).toThrow(InvalidRktFileError);
  });
});

const minimalRkt = (scope: 'rocket' | 'component', fields: string): string => `
<RockSimDocument><DesignInformation><RocketDesign><Name>Override fixture</Name>
${scope === 'rocket' ? fields : ''}
<Stage3Parts><BodyTube><PartName>Measured tube</PartName><Len>400</Len><OD>40</OD><ID>38</ID>
${scope === 'component' ? fields : ''}
</BodyTube></Stage3Parts></RocketDesign></DesignInformation></RockSimDocument>`;

describe('RockSim (.rkt) KnownMass/KnownCG override handling & geometry hardening', () => {
  for (const scope of ['rocket', 'component'] as const) {
    for (const fields of [
      '<KnownMass>0</KnownMass>',
      '<KnownCG>0</KnownCG>',
      '<UseKnownMass>0</UseKnownMass><KnownCG>111</KnownCG>',
      '<UseKnownMass>unknown</UseKnownMass><KnownMass>1234</KnownMass>',
      '<UseKnownMass/><KnownMass>1234</KnownMass>',
      '<UseKnownMass>1</UseKnownMass><KnownMass>-5</KnownMass>',
      '<UseKnownMass>1</UseKnownMass><KnownMass>124kg</KnownMass>',
      '<UseKnownMass>0x1</UseKnownMass><KnownMass>10</KnownMass>',
      '<UseKnownMass>1</UseKnownMass><KnownMass>0x10</KnownMass>',
    ]) {
      it(`refuses ambiguous or malformed override metadata at ${scope}: ${fields}`, () => {
        expect(() => parseRktString(minimalRkt(scope, fields))).toThrow(InvalidRktFileError);
        expect(() => parseRktString(minimalRkt(scope, fields))).toThrow(/Unsupported mass\/CG override/);
      });
    }

    for (const flag of ['0', 'false']) {
      it(`ignores explicitly disabled override metadata at ${scope} with ${flag}`, () => {
        const plain = parseRktString(minimalRkt(scope, ''));
        const disabled = parseRktString(minimalRkt(scope,
          `<UseKnownMass>${flag}</UseKnownMass><KnownMass>1234</KnownMass><UseKnownCG>${flag}</UseKnownCG><KnownCG>111</KnownCG>`));
        expect(disabled.components.map(({ id: _id, ...part }) => part)).toEqual(plain.components.map(({ id: _id, ...part }) => part));
      });
    }
  }

  it('imports standard RockSim component overrides controlled by UseKnownCG (grams & mm, including CG = 0)', () => {
    const xml = minimalRkt('component', '<KnownMass>124.</KnownMass><KnownCG>80.0</KnownCG><UseKnownCG>1</UseKnownCG>');
    const { vehicle, losses } = parseRktStringWithReport(xml);
    const tube = vehicle.components[0];
    expect(tube.type).toBe('bodytube');
    expect(tube.massOverride).toBeCloseTo(0.124, 6);
    expect(tube.cgOverride).toBeCloseTo(0.08, 6);
    expect(losses.overrides?.[0]).toMatchObject({ name: 'Measured tube', targetMassKg: 0.124, targetCgM: 0.08 });
    const stab = computeRocketStability(vehicle);
    expect(stab.totalMass).toBeCloseTo(0.124, 6);

    // KnownCG = 0 mm (at component front) must be applied and reported
    const zeroCgXml = minimalRkt('component', '<KnownMass>124</KnownMass><KnownCG>0</KnownCG><UseKnownCG>1</UseKnownCG>');
    const zeroRes = parseRktStringWithReport(zeroCgXml);
    expect(zeroRes.vehicle.components[0].cgOverride).toBe(0);
    expect(zeroRes.losses.overrides?.[0]).toMatchObject({ name: 'Measured tube', targetMassKg: 0.124, targetCgM: 0 });
  });

  it('does not claim out-of-range component KnownCG was kept and discloses it honestly', () => {
    const xml = minimalRkt('component', '<KnownMass>124</KnownMass><KnownCG>500</KnownCG><UseKnownCG>1</UseKnownCG>');
    const { vehicle, losses } = parseRktStringWithReport(xml);
    expect(vehicle.components[0].massOverride).toBeCloseTo(0.124, 6);
    expect(vehicle.components[0].cgOverride).toBeUndefined();
    expect(losses.overrides?.[0]).toEqual({ name: 'Measured tube', targetMassKg: 0.124 });
    expect(losses.defaulted.some((d) => d.includes('500.0 mm') && d.includes('was not applied'))).toBe(true);
  });

  it('ignores component KnownMass/KnownCG when UseKnownCG is 0 without UseKnownMass tag', () => {
    const plain = parseRktString(minimalRkt('component', ''));
    const xml = minimalRkt('component', '<KnownMass>0.</KnownMass><KnownCG>0.</KnownCG><UseKnownCG>0</UseKnownCG>');
    const parsed = parseRktString(xml);
    expect(parsed.components.map(({ id: _id, ...p }) => p)).toEqual(plain.components.map(({ id: _id, ...p }) => p));
  });

  it('applies rocket-level UseKnownMass/UseKnownCG as a real MeasuredMassGroup affecting vehicle mass and CG', () => {
    const xml = minimalRkt('rocket', '<UseKnownMass>1</UseKnownMass><KnownMass>550</KnownMass><UseKnownCG>1</UseKnownCG><KnownCG>210</KnownCG>');
    const { vehicle, losses } = parseRktStringWithReport(xml);
    expect(vehicle.measuredMass).toEqual([{ name: 'Override fixture', massKg: 0.55, cgFromFrontM: 0.21, source: 'measured' }]);
    expect(losses.overrides?.[0]).toMatchObject({ name: 'Override fixture', targetMassKg: 0.55, targetCgM: 0.21 });
    const stab = computeRocketStability(vehicle);
    expect(stab.totalMass).toBeCloseTo(0.55, 6);
    expect(stab.cg).toBeCloseTo(0.21, 6);

    // Out-of-bounds root KnownCG (> 400 mm tube length) fails closed at import time
    const badRootCg = minimalRkt('rocket', '<UseKnownMass>1</UseKnownMass><KnownMass>550</KnownMass><UseKnownCG>1</UseKnownCG><KnownCG>900</KnownCG>');
    expect(() => parseRktStringWithReport(badRootCg)).toThrow(InvalidRktFileError);
  });

  it('validates and discloses overrides on skipped parts (rings/lugs) and preserves explicit zero masses', () => {
    const skippedRingXml = `<?xml version="1.0" encoding="utf-8"?>
<RockSimDocument><DesignInformation><RocketDesign><Name>SkippedOverrides</Name>
<Stage3Parts><BodyTube><PartName>Main</PartName><Len>300</Len><OD>40</OD><ID>38</ID><AttachedParts>
  <Ring><PartName>Coupler</PartName><KnownMass>161.5</KnownMass><KnownCG>0</KnownCG><UseKnownCG>1</UseKnownCG></Ring>
  <Parachute><PartName>ZeroWeightChute</PartName><Dia>300</Dia><Cd>0.8</Cd><Weight>0</Weight></Parachute>
  <MassObject><PartName>ZeroMassObj</PartName><Mass>0</Mass></MassObject>
</AttachedParts></BodyTube></Stage3Parts></RocketDesign></DesignInformation></RockSimDocument>`;
    const { vehicle, losses } = parseRktStringWithReport(skippedRingXml);
    expect(losses.skippedParts).toContainEqual({ kind: 'Ring', name: 'Coupler' });
    expect(losses.defaulted.some((d) => d.includes('Coupler') && d.includes('161.5 g') && d.includes('dropped'))).toBe(true);
    expect(losses.overrides?.some((o) => o.name === 'Coupler')).toBe(false);
    const chute = vehicle.components.find((c) => c.name === 'ZeroWeightChute');
    expect(chute?.type === 'parachute' && chute.mass).toBe(0);
    const obj = vehicle.components.find((c) => c.name === 'ZeroMassObj');
    expect(obj?.type === 'masscomponent' && obj.mass).toBe(0);

    // Malformed override inside a skipped Ring still fails closed
    const badRingXml = skippedRingXml.replace('<UseKnownCG>1</UseKnownCG>', '<UseKnownCG>invalid</UseKnownCG>');
    expect(() => parseRktStringWithReport(badRingXml)).toThrow(InvalidRktFileError);

    // Nested overrides under recognized attachments (phantom FinSet or MassObject) are audited
    const nestedUnderMassXml = `<?xml version="1.0" encoding="utf-8"?>
<RockSimDocument><DesignInformation><RocketDesign><Name>NestedAttach</Name>
<Stage3Parts><BodyTube><PartName>Main</PartName><Len>300</Len><OD>40</OD><ID>38</ID><AttachedParts>
  <MassObject><PartName>Bay</PartName><Mass>10</Mass><AttachedParts>
    <Ring><PartName>HiddenRing</PartName><KnownMass>42</KnownMass><UseKnownMass>1</UseKnownMass></Ring>
  </AttachedParts></MassObject>
</AttachedParts></BodyTube></Stage3Parts></RocketDesign></DesignInformation></RockSimDocument>`;
    const nestedRes = parseRktStringWithReport(nestedUnderMassXml);
    expect(nestedRes.losses.defaulted.some((d) => d.includes('HiddenRing') && d.includes('42.0 g') && d.includes('dropped'))).toBe(true);

    const badNestedFinXml = `<?xml version="1.0" encoding="utf-8"?>
<RockSimDocument><DesignInformation><RocketDesign><Name>BadNestedFin</Name>
<Stage3Parts><BodyTube><PartName>Main</PartName><Len>300</Len><OD>40</OD><ID>38</ID><AttachedParts>
  <FinSet><PartName>ZeroFin</PartName><RootChord>0</RootChord><SemiSpan>0</SemiSpan><AttachedParts>
    <Ring><PartName>BadChild</PartName><UseKnownMass>bogus</UseKnownMass><KnownMass>10</KnownMass></Ring>
  </AttachedParts></FinSet>
</AttachedParts></BodyTube></Stage3Parts></RocketDesign></DesignInformation></RockSimDocument>`;
    expect(() => parseRktStringWithReport(badNestedFinXml)).toThrow(InvalidRktFileError);

    // Active UseKnownMass=1 with KnownMass=0 is disclosed rather than silently ignored
    const zeroActiveRes = parseRktStringWithReport(minimalRkt('component', '<UseKnownMass>1</UseKnownMass><KnownMass>0</KnownMass>'));
    expect(zeroActiveRes.losses.defaulted.some((d) => d.includes('KnownMass = 0 g'))).toBe(true);
  });

  it('discloses unapplied negative KnownCG on MassObject and converts forward-swept fins with material/seat disclosures', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<RockSimDocument><DesignInformation><RocketDesign><Name>ForwardSweep</Name>
<UseKnownMass>0</UseKnownMass>
<Stage3Parts>
  <NoseCone><PartName>Solid Nose</PartName><ShapeCode>1</ShapeCode><Len>50</Len><AftDia>40</AftDia><WallThickness>25</WallThickness><KnownMass>40</KnownMass><KnownCG>25</KnownCG><UseKnownCG>1</UseKnownCG></NoseCone>
  <BodyTube><PartName>Main</PartName><Len>300</Len><OD>40</OD><ID>38</ID><KnownMass>0</KnownMass><KnownCG>0</KnownCG><UseKnownCG>0</UseKnownCG>
    <AttachedParts>
      <FinSet><PartName>X29 Fins</PartName><FinCount>3</FinCount><RootChord>80</RootChord><TipChord>30</TipChord><SemiSpan>60</SemiSpan><SweepDistance>-25</SweepDistance><Thickness>3</Thickness><KnownMass>0</KnownMass><KnownCG>0</KnownCG><UseKnownCG>0</UseKnownCG></FinSet>
      <MassObject><PartName>Shock Cord</PartName><Mass>15</Mass><KnownMass>15</KnownMass><KnownCG>-12.7</KnownCG><UseKnownCG>1</UseKnownCG></MassObject>
    </AttachedParts>
  </BodyTube>
</Stage3Parts></RocketDesign></DesignInformation></RockSimDocument>`;
    const { vehicle, losses } = parseRktStringWithReport(xml);
    expect(vehicle.components[0].type).toBe('nosecone');
    if (vehicle.components[0].type === 'nosecone') expect(vehicle.components[0].isHollow).toBe(false);
    const fin = vehicle.components.find((c) => c.type === 'freeformfinset');
    expect(fin).toBeDefined();
    // Forward-swept-only design still gets fin material, seat, and conversion disclosures
    expect(losses.defaulted.some((d) => d.includes('fins plywood'))).toBe(true);
    expect(losses.defaulted.some((d) => d.includes('fin sets at the aft end'))).toBe(true);
    expect(losses.defaulted.some((d) => d.includes('X29 Fins') && d.includes('freeform'))).toBe(true);
    // Negative KnownCG on MassObject is disclosed as unapplied; its mass override IS recorded
    expect(losses.defaulted.some((d) => d.includes('Shock Cord') && d.includes('-12.7 mm') && d.includes('was not applied'))).toBe(true);
    expect(losses.overrides?.some((o) => o.name === 'Shock Cord' && o.targetMassKg === 0.015 && o.targetCgM === undefined)).toBe(true);

    const stab = computeRocketStability(vehicle);
    expect(Number.isFinite(stab.totalMass) && stab.totalMass > 0).toBe(true);
    expect(Number.isFinite(stab.cp)).toBe(true);
  });

  for (const scope of ['RocketDesign', 'BodyTube']) {
    for (const attribute of ['KnownMass', 'KnownCG', 'UseKnownMass', 'UseKnownCG']) {
      it(`refuses unsupported ${attribute} attributes on ${scope} instead of discarding them`, () => {
        const xml = minimalRkt('component', '').replace(`<${scope}>`, `<${scope} ${attribute}="1">`);
        expect(() => parseRktString(xml)).toThrow(/Unsupported mass\/CG override attributes/);
      });
    }
  }

  it('honors <Xb> and <LocationMode> axial stations on FinSet, Parachute, and MassObject', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<RockSimDocument><DesignInformation><RocketDesign><Name>AxialStations</Name>
<Stage3Parts>
  <NoseCone><PartName>Nose</PartName><ShapeCode>1</ShapeCode><Len>200</Len><AftDia>50</AftDia><WallThickness>2</WallThickness></NoseCone>
  <BodyTube><PartName>Main</PartName><Len>600</Len><OD>50</OD><ID>48</ID><AttachedParts>
    <FinSet><PartName>Canards</PartName><LocationMode>0</LocationMode><Xb>40</Xb><FinCount>4</FinCount><RootChord>60</RootChord><TipChord>20</TipChord><SemiSpan>40</SemiSpan><SweepDistance>20</SweepDistance><Thickness>2</Thickness></FinSet>
    <FinSet><PartName>InsetFins</PartName><LocationMode>2</LocationMode><Xb>25</Xb><FinCount>4</FinCount><RootChord>100</RootChord><TipChord>40</TipChord><SemiSpan>70</SemiSpan><SweepDistance>30</SweepDistance><Thickness>3</Thickness></FinSet>
    <Parachute><PartName>AftChute</PartName><LocationMode>1</LocationMode><Xb>450</Xb><Dia>500</Dia><Cd>0.8</Cd><Weight>30</Weight></Parachute>
    <MassObject><PartName>ForwardBay</PartName><LocationMode>0</LocationMode><Xb>120</Xb><Len>80</Len><Mass>100</Mass></MassObject>
  </AttachedParts></BodyTube>
</Stage3Parts></RocketDesign></DesignInformation></RockSimDocument>`;
    const vehicle = parseRktString(xml);
    const canards = vehicle.components.find((c) => c.name === 'Canards');
    const inset = vehicle.components.find((c) => c.name === 'InsetFins');
    const chute = vehicle.components.find((c) => c.name === 'AftChute');
    const bay = vehicle.components.find((c) => c.name === 'ForwardBay');
    expect(canards?.type === 'trapezoidfinset' && canards.axialOffset).toBeCloseTo(0.04, 6);
    // Mode 2 (from base of 600mm tube): 600 - 100 - 25 = 475 mm
    expect(inset?.type === 'trapezoidfinset' && inset.axialOffset).toBeCloseTo(0.475, 6);
    // Mode 1 (from tip of 200mm nose): 450 - 200 = 250 mm
    expect(chute?.type === 'parachute' && chute.axialOffset).toBeCloseTo(0.25, 6);
    expect(bay?.type === 'masscomponent' && bay.axialOffset).toBeCloseTo(0.12, 6);
    expect(bay?.type === 'masscomponent' && bay.length).toBeCloseTo(0.08, 6);
  });
});
