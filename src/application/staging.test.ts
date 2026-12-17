import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { instantiateEngine, type EngineInstance } from '../engine/core';
import { setTestEngine, type EngineInvoke } from '../engine/index';
import { simulateFlight, simulateStagedFlight } from '../tauri/bridge';
import { parseOrkFileWithReport } from '../formats/orkParser';
import { aggregateVehicleMass } from '../core/mass';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import {
  addBoosterStageToVehicle,
  addCanardFinSetToVehicle,
  assignComponentToStage,
  flightStagesOf,
  removeBoosterStageFromVehicle,
  stagedFromOrk,
} from './staging';
import { importVehicleFile } from '../io/files';
import { createProjectEnvelope, readProject, writeProject } from '../formats/projectJson';
import { DEFAULT_WORKSPACE } from './workspace';

/** Minimal two-stage ORK: sustainer (nose + tube + fins + chute) over a booster (tube + fins). */
const TWO_STAGE = `<?xml version='1.0' encoding='utf-8'?>
<openrocket version="1.10"><rocket><name>Two-stage test</name><subcomponents>
<stage><name>Sustainer</name><overridemass>0.9</overridemass><overridesubcomponentsmass>true</overridesubcomponentsmass><overridecg>0.45</overridecg><overridesubcomponentscg>true</overridesubcomponentscg><subcomponents>
<nosecone><name>Nose</name><length>0.2</length><thickness>0.002</thickness><shape>ogive</shape><aftradius>0.0275</aftradius></nosecone>
<bodytube><name>Sustainer body</name><length>0.8</length><thickness>0.0015</thickness><radius>0.0275</radius>
<motormount><ignitionevent>automatic</ignitionevent><ignitiondelay>0.0</ignitiondelay><overhang>0.0</overhang><motor configid="a"><manufacturer>Estes</manufacturer><designation>C6</designation></motor><ignitionconfiguration configid="a"><ignitionevent>burnout</ignitionevent><ignitiondelay>0.5</ignitiondelay></ignitionconfiguration></motormount>
<subcomponents><parachute><name>Chute</name><overridemass>0.02</overridemass><cd>0.8</cd><deployevent>apogee</deployevent><diameter>0.6</diameter></parachute>
<trapezoidfinset><name>Sustainer fins</name><fincount>3</fincount><axialoffset method="bottom">0.0</axialoffset><thickness>0.003</thickness><crosssection>square</crosssection><rootchord>0.12</rootchord><tipchord>0.05</tipchord><sweeplength>0.06</sweeplength><height>0.07</height></trapezoidfinset></subcomponents></bodytube>
</subcomponents></stage>
<stage><name>Booster</name><overridemass>0.35</overridemass><overridesubcomponentsmass>true</overridesubcomponentsmass><overridecg>0.17</overridecg><overridesubcomponentscg>true</overridesubcomponentscg>
<separationevent>burnout</separationevent><separationdelay>0.2</separationdelay><subcomponents>
<bodytube><name>Booster body</name><length>0.35</length><thickness>0.0015</thickness><radius>0.0275</radius>
<motormount><ignitionevent>automatic</ignitionevent><ignitiondelay>0.0</ignitiondelay><overhang>0.0</overhang><motor configid="a"><manufacturer>AeroTech</manufacturer><designation>H128W</designation></motor></motormount>
<subcomponents><trapezoidfinset><name>Booster fins</name><fincount>4</fincount><axialoffset method="bottom">0.0</axialoffset><thickness>0.003</thickness><crosssection>square</crosssection><rootchord>0.12</rootchord><tipchord>0.06</tipchord><sweeplength>0.06</sweeplength><height>0.08</height></trapezoidfinset></subcomponents></bodytube>
</subcomponents></stage>
</subcomponents></rocket></openrocket>`;

async function load() {
  const zip = new JSZip();
  zip.file('rocket.ork', TWO_STAGE);
  return parseOrkFileWithReport(await zip.generateAsync({ type: 'uint8array' }));
}

let engine: EngineInstance;
beforeAll(async () => {
  engine = await instantiateEngine(readFileSync(fileURLToPath(new URL('../engine/astraea_engine.wasm', import.meta.url))));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

describe('serial staging from an ORK (coverage-10pct R8)', () => {
  const booster = CERTIFIED_MOTORS.aerotech_h128w;
  const sustainer = CERTIFIED_MOTORS.estes_c6;

  it('reads the stages, their motors and their events', async () => {
    const { stages } = await load();
    expect(stages.map((s) => s.name)).toEqual(['Sustainer', 'Booster']);
    expect(stages[0].motor?.designation).toBe('C6');
    expect(stages[0]).toMatchObject({ ignitionEvent: 'burnout', ignitionDelayS: 0.5 });
    expect(stages[1]).toMatchObject({ separationEvent: 'burnout', separationDelayS: 0.2 });
  });

  it('builds the stack, then the sustainer alone, keeping every mass at its station', async () => {
    const { vehicle, stages } = await load();
    const [s1, s2] = stagedFromOrk(vehicle, stages, [sustainer, booster]);
    expect(s1.motor).toBe(booster);
    expect(s2.motor).toBe(sustainer);
    expect(s1).toMatchObject({ ignitionDelayS: 0, separationDelayS: 0.2 });
    expect(s2).toMatchObject({ ignitionDelayS: 0.5 });
    const m1 = aggregateVehicleMass(s1.vehicle);
    expect(m1.totalMass).toBeCloseTo(0.9 + 0.35 + sustainer.totalMass, 9);
    const m2 = aggregateVehicleMass(s2.vehicle);
    expect(m2.totalMass).toBeCloseTo(0.9, 9);
    expect(m2.cg).toBeCloseTo(0.45, 9);
    expect(s2.vehicle.components.some((c) => c.name === 'Booster body')).toBe(false);
  });

  it('refuses an unmodelled separation event', async () => {
    const { vehicle, stages } = await load();
    const odd = stages.map((s, i) => (i === 1 ? { ...s, separationEvent: 'altitude' } : s));
    expect(() => stagedFromOrk(vehicle, odd, [sustainer, booster])).toThrow(/not modelled/);
  });

  it('flies the stages in the production engine with separation and ignition on the timeline', async () => {
    const { vehicle, stages } = await load();
    const flight = stagedFromOrk({ ...vehicle, launchSite: { altitudeM: 0 } }, stages, [sustainer, booster]);
    const r = await simulateStagedFlight(flight, { railLength: 1.83, railElevationDeg: 88, windSpeedSurface: 0 });
    const sep = r.events.find((e) => e.name === 'Stage 1 separation');
    const ign = r.events.find((e) => e.name === 'Stage 2 ignition');
    expect(sep?.time).toBeCloseTo(booster.burnTime + 0.2, 9);
    expect(ign?.time).toBeCloseTo(booster.burnTime + 0.2 + 0.5, 9);
    expect(r.terminationReason).toBe('touchdown');
    expect((r.runManifest as unknown as Record<string, string>).staging).toMatch(/2 serial stages/);
  });

  it('a one-stage staged flight is the ordinary flight, bit for bit', async () => {
    const { vehicle, stages } = await load();
    const [, s2] = stagedFromOrk({ ...vehicle, launchSite: { altitudeM: 0 } }, stages, [sustainer, booster]);
    const opts = { railLength: 1.83, railElevationDeg: 88, windSpeedSurface: 0 };
    const one = await simulateStagedFlight([{ vehicle: s2.vehicle, motor: sustainer }], opts);
    const plain = await simulateFlight(s2.vehicle, sustainer, opts);
    expect(one.apogeeAltitude).toBe(plain.apogeeAltitude);
  });

  it('keeps the stages through the app import and the project file, and flies them through the run path', async () => {
    const zip = new JSZip();
    zip.file('rocket.ork', TWO_STAGE);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const imported = await importVehicleFile(new File([bytes as BlobPart], 'two-stage.ork'));
    expect(imported.vehicle.staging?.stages.map((s) => s.name)).toEqual(['Sustainer', 'Booster']);
    expect(imported.vehicle.staging?.stages[0].motor?.designation).toBe('Estes C6');
    expect(imported.warnings.join(' ')).toMatch(/Kept 2 stages/);
    expect(imported.warnings.join(' ')).not.toMatch(/Stages merged/);
    const back = readProject(writeProject(createProjectEnvelope({ vehicle: imported.vehicle, workspace: DEFAULT_WORKSPACE }))).vehicle;
    expect(back.staging).toEqual(imported.vehicle.staging);
    const r = await simulateStagedFlight(flightStagesOf({ ...back, launchSite: { altitudeM: 0 } }, booster), { railLength: 1.83, railElevationDeg: 88, windSpeedSurface: 0 });
    expect(r.events.some((e) => e.name === 'Stage 2 ignition')).toBe(true);
  });

  it('enforces upper-stage ignition tilt lockout and computes booster ground-impact trajectory via WASM', async () => {
    const { vehicle, stages } = await load();
    const base = { ...vehicle, launchSite: { altitudeM: 0 } };
    const [s1, s2] = stagedFromOrk(base, stages, [sustainer, booster]);

    // 1. Vertical launch with generous 30 deg limit: clears lockout & returns booster trajectory.
    const cleared = await simulateStagedFlight(
      [s1, { ...s2, maxIgnitionTiltDeg: 30 }],
      { railLength: 1.83, railElevationDeg: 88, windSpeedSurface: 0 },
    );
    expect(cleared.ignitionLockedOut).toBe(false);
    expect(cleared.ignitionTiltDeg).toBeDefined();
    expect(cleared.ignitionTiltDeg!).toBeLessThan(15);
    expect(cleared.lockoutReason).toBeUndefined();
    expect(cleared.boosterTrajectory).toBeDefined();
    expect(cleared.boosterTrajectory!.terminated).toBe(true);
    expect(cleared.boosterTrajectory!.apogeeAltitude).toBeGreaterThanOrEqual(cleared.boosterTrajectory!.separationAltitude);
    expect(cleared.boosterTrajectory!.impactTime).toBeGreaterThan(cleared.boosterTrajectory!.separationTime);
    expect(cleared.boosterTrajectory!.points.length).toBeGreaterThanOrEqual(3);
    expect(cleared.boosterTrajectory!.points.at(-1)!.altitude).toBeCloseTo(0, 6);

    // 2. Tilted launch (74 deg rail + 5 m/s wind) with 10 deg limit: locks out upper stage!
    const tiltedOpts = { railLength: 1.83, railElevationDeg: 74, windSpeedSurface: 5 };
    const locked = await simulateStagedFlight(
      [s1, { ...s2, maxIgnitionTiltDeg: 10 }],
      tiltedOpts,
    );
    expect(locked.ignitionLockedOut).toBe(true);
    expect(locked.ignitionTiltDeg!).toBeGreaterThan(10);
    expect(locked.lockoutReason).toMatch(/locked out/i);
    expect(locked.events.some((e) => e.name === 'Stage 2 ignition lockout')).toBe(true);
    expect(locked.events.some((e) => e.name === 'Stage 2 ignition')).toBe(false);
    expect(locked.apogeeAltitude).toBeLessThan(cleared.apogeeAltitude);
    expect(locked.terminationReason).toBe('touchdown');
  });

  it('authors native 2-stage rockets and forward canards cleanly and flies them through WASM', async () => {
    const { vehicle, stages } = await load();
    // Start from the sustainer alone (pure single-stage vehicle).
    const [, s2] = stagedFromOrk({ ...vehicle, launchSite: { altitudeM: 0 } }, stages, [sustainer, booster]);
    const singleStage = { ...s2.vehicle, staging: undefined };

    const { vehicle: withCanards } = addCanardFinSetToVehicle(singleStage);
    expect(withCanards.components.filter((c) => c.type === 'trapezoidfinset')).toHaveLength(2);

    const { vehicle: twoStage } = addBoosterStageToVehicle(withCanards, sustainer);
    expect(twoStage.staging?.stages).toHaveLength(2);
    expect(twoStage.staging?.stages[0].name).toBe('Sustainer');
    expect(twoStage.staging?.stages[1].name).toBe('Booster');

    const boosterTubeId = twoStage.staging!.stages[1].componentIds[0];
    const reassigned = assignComponentToStage(twoStage, boosterTubeId, 0);
    expect(reassigned.staging!.stages[0].componentIds).toContain(boosterTubeId);
    const restored = assignComponentToStage(reassigned, boosterTubeId, 1);
    expect(restored.staging!.stages[1].componentIds).toContain(boosterTubeId);

    const flightStages = flightStagesOf(restored, booster);
    expect(flightStages).toHaveLength(2);
    const result = await simulateStagedFlight(flightStages, {
      railLength: 1.83,
      railElevationDeg: 88,
      windSpeedSurface: 0,
    });
    expect(result.terminationReason).toBe('touchdown');
    expect(result.boosterTrajectory?.terminated).toBe(true);

    const { vehicle: backToSingle } = removeBoosterStageFromVehicle(restored);
    expect(backToSingle.staging).toBeUndefined();
    expect(backToSingle.components.length).toBe(withCanards.components.length);
  });

  it('enforces contiguous staging runs, 3-stage single-booster removal, and true booster ref diameter', async () => {
    const { vehicle, stages } = await load();
    const [, s2] = stagedFromOrk({ ...vehicle, launchSite: { altitudeM: 0 } }, stages, [sustainer, booster]);
    const single = { ...s2.vehicle, staging: undefined };
    const { vehicle: twoStage } = addBoosterStageToVehicle(single, sustainer);

    // Assigning a middle sustainer part to Booster keeps stages strictly contiguous
    // (slides the boundary instead of isolating a middle tube inside the booster).
    const firstTube = twoStage.components.find((c) => c.type === 'bodytube')!;
    const afterMidAssign = assignComponentToStage(twoStage, firstTube.id, 1);
    const stageIdxOf = (id: string) =>
      afterMidAssign.staging!.stages.findIndex((st) => st.componentIds.includes(id));
    let maxSeen = -1;
    for (const c of afterMidAssign.components) {
      const idx = stageIdxOf(c.id);
      expect(idx).toBeGreaterThanOrEqual(maxSeen);
      maxSeen = idx;
    }

    // Assigning the nosecone (index 0) to Booster would empty Stage 0 -> refused cleanly.
    const noseId = twoStage.components[0].id;
    expect(assignComponentToStage(twoStage, noseId, 1)).toEqual(twoStage);

    // Non-contiguous manual staging throws in flightStagesOf / buildFlightStages.
    const badGap = structuredClone(twoStage);
    badGap.staging!.stages[0].componentIds = [twoStage.components[0].id, twoStage.components.at(-1)!.id];
    badGap.staging!.stages[1].componentIds = twoStage.components.slice(1, -1).map((c) => c.id);
    expect(() => flightStagesOf(badGap, booster)).toThrow(/contiguous/i);

    // 3-stage removal removes ONLY the lowest booster stage (keeps 2 stages intact).
    const threeStage = structuredClone(twoStage);
    const b2Tube = {
      id: 'stage1-tube',
      name: 'Stage 1 Booster Tube',
      type: 'bodytube' as const,
      length: 0.2,
      outerDiameter: 0.05,
      innerDiameter: 0.046,
      isMotorMount: true,
      materialId: 'cardboard',
    };
    threeStage.components = [...threeStage.components, b2Tube];
    threeStage.staging = {
      stages: [
        threeStage.staging!.stages[0],
        { ...threeStage.staging!.stages[1], name: 'Interstage', motor: sustainer, ignitionDelayS: 0.3 },
        { name: 'Booster', componentIds: [b2Tube.id], ignitionDelayS: 0, separationDelayS: 0.2 },
      ],
    };
    const { vehicle: afterDrop } = removeBoosterStageFromVehicle(threeStage);
    expect(afterDrop.staging?.stages).toHaveLength(2);
    expect(afterDrop.staging!.stages[0].name).toBe('Sustainer');
    expect(afterDrop.staging!.stages[1].name).toBe('Interstage');
    expect(afterDrop.components.some((c) => c.id === b2Tube.id)).toBe(false);

    // True booster-only refDiameterOverride is populated from booster parts (0.05 m vs 0.10 m sustainer).
    const wideSustainer = structuredClone(twoStage);
    for (const c of wideSustainer.components) {
      if (wideSustainer.staging!.stages[0].componentIds.includes(c.id)) {
        if (c.type === 'nosecone') c.baseDiameter = 0.10;
        if (c.type === 'bodytube') { c.outerDiameter = 0.10; c.innerDiameter = 0.096; }
      } else if (c.type === 'bodytube') {
        c.outerDiameter = 0.05;
        c.innerDiameter = 0.046;
      }
    }
    const [fs1] = flightStagesOf(wideSustainer, booster);
    expect(fs1.boosterRecovery?.refDiameterOverride).toBeCloseTo(0.05, 9);
  });

  it('honors an explicit upstream isMotorMount body tube ahead of a short fin-can sleeve', async () => {
    const { vehicle, stages } = await load();
    // Append a short non-mount fin-can sleeve aft of the sustainer motor tube (like Relapse B31).
    const sustainerIds = [...stages[0].componentIds];
    const finCanSleeve = {
      id: 'sustainer-fincan-sleeve',
      name: 'Fin-Can Sleeve',
      type: 'bodytube' as const,
      length: 0.06,
      outerDiameter: 0.055,
      innerDiameter: 0.052,
      isMotorMount: false,
      materialId: 'cardboard',
    };
    const sustainerMountIdx = vehicle.components.findIndex((c) => c.id === sustainerIds[1]);
    const modifiedComps = [
      ...vehicle.components.slice(0, sustainerMountIdx + 1).map((c, i) =>
        i === sustainerMountIdx && c.type === 'bodytube' ? { ...c, isMotorMount: true } : c,
      ),
      finCanSleeve,
      ...vehicle.components.slice(sustainerMountIdx + 1),
    ];
    const modifiedStages = [
      { ...stages[0], componentIds: [...sustainerIds, finCanSleeve.id] },
      stages[1],
    ];
    const [stackFlightStage, sustainerFlightStage] = stagedFromOrk(
      { ...vehicle, components: modifiedComps },
      modifiedStages,
      [sustainer, booster],
    );
    const activeMount = sustainerFlightStage.vehicle.components.find((c) => c.type === 'bodytube' && c.isMotorMount);
    expect(activeMount?.id).toBe(sustainerIds[1]);
    expect(activeMount?.id).not.toBe(finCanSleeve.id);

    // Combined stack (stage 1) must also seat the unburned sustainer motor dead mass at the
    // upstream isMotorMount tube station, NOT shifted aft by the fin-can sleeve length.
    const roll = aggregateVehicleMass({ ...vehicle, components: modifiedComps });
    const sustMountRec = roll.components.find((r) => r.id === sustainerIds[1])!;
    const boosterTubeId = stages[1].componentIds.find((id) =>
      modifiedComps.find((c) => c.id === id)?.type === 'bodytube',
    )!;
    const boosterRec = roll.components.find((r) => r.id === boosterTubeId)!;
    const unburned = stackFlightStage.vehicle.components.find((c) => c.id === 'staging-unburned-0');
    expect(unburned?.type).toBe('masscomponent');
    if (unburned?.type === 'masscomponent') {
      const expectedOffset = sustMountRec.axialStart + sustMountRec.length - sustainer.length - boosterRec.axialStart;
      expect(unburned.axialOffset).toBeCloseTo(expectedOffset, 9);
    }

    // If two body tubes in the same stage are flagged isMotorMount, tubeOf deterministically picks
    // the aftmost flagged tube and clears competing flags in the built stage vehicle.
    const bothFlaggedComps = modifiedComps.map((c) =>
      c.id === finCanSleeve.id && c.type === 'bodytube' ? { ...c, isMotorMount: true } : c,
    );
    const [, dupSustainerStage] = stagedFromOrk(
      { ...vehicle, components: bothFlaggedComps },
      modifiedStages,
      [sustainer, booster],
    );
    const flaggedMounts = dupSustainerStage.vehicle.components.filter((c) => c.type === 'bodytube' && c.isMotorMount);
    expect(flaggedMounts).toHaveLength(1);
    expect(flaggedMounts[0].id).toBe(finCanSleeve.id);
  });
});

