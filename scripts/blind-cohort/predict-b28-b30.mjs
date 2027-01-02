// Wave 3 Pre-Sealed Blind Cohort B28–B30 Frozen Predictor
// Runs on the frozen Astraea 2.1 WASM binary (6471daa4...) using ONLY design inputs
// in quarantine/b28-inputs/ BEFORE any sealed flight log in quarantine/b28-sealed/ is read.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const root = resolve(new URL('../..', import.meta.url).pathname);
const qRoot = process.env.B28_QUARANTINE_ROOT ?? join(homedir(), 'rocketry-data/quarantine');
const inputsDir = join(qRoot, 'b28-inputs');
const outPath = join(root, 'docs/internal/2.1-validation/B28-B30-PREDICTIONS.json');

const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

try {
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const { parseOrkFileWithReport } = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const { parseRaspEng, parseRseXml } = await server.ssrLoadModule('/src/formats/engParser.ts');
  const { flightStagesOf } = await server.ssrLoadModule('/src/application/staging.ts');

  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha256 = createHash('sha256').update(bytes).digest('hex');

  async function runOne(vehicle, motor, opts) {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try {
      return await bridge.simulateFlight(vehicle, motor, opts);
    } finally {
      idx.setTestEngine(null);
    }
  }

  async function runStaged(vehicle, boosterMotor, opts) {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try {
      const stages = flightStagesOf(vehicle, boosterMotor);
      return await bridge.simulateStagedFlight(stages, opts);
    } finally {
      idx.setTestEngine(null);
    }
  }

  function prepSingleStage(parsed, motor, siteAlt) {
    const comps = parsed.components.map((c) => {
      if (c.type === 'masscomponent' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
      if (c.type === 'parachute' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
      return c;
    });
    let mountIdx = -1;
    for (let i = comps.length - 1; i >= 0; i--) {
      if (comps[i].type === 'bodytube' && comps[i].outerDiameter > motor.diameter + 0.001) {
        mountIdx = i;
        break;
      }
    }
    if (mountIdx < 0) mountIdx = comps.map((c) => c.type).lastIndexOf('bodytube');
    return {
      ...parsed,
      launchSite: { altitudeM: siteAlt },
      components: comps.map((c, i) => {
        if (c.type === 'bodytube') {
          return {
            ...c,
            isMotorMount: i === mountIdx,
            assignedMotorId: i === mountIdx ? motor.id : undefined,
            innerDiameter: i === mountIdx && c.innerDiameter < motor.diameter + 0.002
              ? Math.min(c.outerDiameter - 0.0005, motor.diameter + 0.002)
              : c.innerDiameter,
          };
        }
        if (c.type === 'internal' && c.part === 'innertube') return { ...c, isMotorMount: false };
        return c;
      }),
    };
  }

  /** Split a 2-stage .ork parsed vehicle into Astraea's VehicleStaging (Sustainer + Booster). */
  function prepTwoStage(parsed, sustainerMotor, boosterMotor, siteAlt, boosterTubeName) {
    const comps = parsed.components.map((c) => {
      if (c.type === 'masscomponent' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
      if (c.type === 'parachute' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
      return c;
    });
    const boosterIdx = comps.findIndex((c) => c.type === 'bodytube' && c.name === boosterTubeName);
    if (boosterIdx < 0) throw new Error(`Booster tube '${boosterTubeName}' not found`);
    // In Aether 4, a 25mm booster coupler tube immediately precedes Booster Body Tube
    const splitIdx = boosterIdx > 0 && comps[boosterIdx - 1].type === 'bodytube' && comps[boosterIdx - 1].name === 'Body tube'
      ? boosterIdx - 1
      : boosterIdx;
    const sustainerComps = comps.slice(0, splitIdx);
    const boosterComps = comps.slice(splitIdx);
    // Ensure motor mount tubes exist and have adequate bore for 29 mm Cesaroni motors
    const sustainerTubeIdx = sustainerComps.map((c) => c.type).lastIndexOf('bodytube');
    const boosterTubeIdx = boosterComps.map((c) => c.type).lastIndexOf('bodytube');
    const fixMount = (arr, mIdx, mot) => arr.map((c, i) => {
      if (c.type === 'bodytube') {
        return {
          ...c,
          isMotorMount: false,
          assignedMotorId: undefined,
          innerDiameter: i === mIdx && c.innerDiameter < mot.diameter + 0.002
            ? Math.min(c.outerDiameter - 0.0005, mot.diameter + 0.002)
            : c.innerDiameter,
        };
      }
      if (c.type === 'internal' && c.part === 'innertube') {
        return { ...c, isMotorMount: false };
      }
      return c;
    });
    const fixedSustainer = fixMount(sustainerComps, sustainerTubeIdx, sustainerMotor);
    const fixedBooster = fixMount(boosterComps, boosterTubeIdx, boosterMotor).map((c) => (
      c.type === 'parachute'
        ? { id: c.id, name: c.name, type: 'masscomponent', mass: c.mass, length: 0.05, axialOffset: c.axialOffset, materialId: c.materialId }
        : c
    ));
    const allComps = [...fixedSustainer, ...fixedBooster];
    return {
      ...parsed,
      launchSite: { altitudeM: siteAlt },
      components: allComps,
      staging: {
        stages: [
          {
            name: 'Sustainer',
            componentIds: fixedSustainer.map((c) => c.id),
            motor: sustainerMotor,
            ignitionDelayS: 0.0,
            separationDelayS: 0.0,
          },
          {
            name: 'Booster stage',
            componentIds: fixedBooster.map((c) => c.id),
            ignitionDelayS: 0.0,
            separationDelayS: 1.0,
          },
        ],
      },
    };
  }

  const predictions = [];

  // 1. B28-SpaceTeam-uHoubolt (Liquid Ethanol/N2O + Freeform Fins + Boattail, EuRoC 2022)
  {
    const { vehicle: parsed, losses } = await parseOrkFileWithReport(
      new Uint8Array(await readFile(join(inputsDir, 'B28-SpaceTeam-uHoubolt/Team25_Open_RocketProject_v1.0.ork'))),
    );
    // Amalia_8s liquid RSE starts at t=0.0 with f=599.88 N (hold-down release); shift t by +0.001 s and prepend t=0 f=0 for mass-flow continuity.
    let rseText = await readFile(join(inputsDir, 'B28-SpaceTeam-uHoubolt/Amalia_8s_EuRoC_new.rse'), 'utf8');
    rseText = rseText.replace(/t="([0-9.]+)"/g, (_, t) => `t="${(Number(t) + 0.001).toFixed(4)}"`);
    rseText = rseText.replace('<data>', '<data>\n        <eng-data cg="813.575" f="0" m="8280.107" t="0.0"/>');
    const motor = parseRseXml(rseText);
    const v = prepSingleStage(parsed, motor, 159);
    const r = await runOne(v, motor, {
      launchAltitudeASL: 159, railLength: 6.0, railElevationDeg: 84, railAzimuthDeg: 0,
      windSpeedSurface: 3.0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 450,
    });
    predictions.push({
      id: 'B28-SpaceTeam-uHoubolt',
      class: 'liquid-motor-and-freeform',
      source: 'SpaceTeam/uHoubolt',
      design: 'Team25_Open_RocketProject_v1.0.ork',
      motor: motor.designation,
      predictedApogeeM: r.apogeeAltitude,
      predictedMaxMach: r.maxMach,
      predictedApogeeTimeS: r.apogeeTime,
      dragSource: r.runManifest?.axialDrag ?? 'unknown',
      importSkipped: losses.skippedParts,
    });
  }

  // 2. B29-EPFL-Hermes2 (Supersonic Test Rocket, AeroTech I600R, Cernier 800 m ASL)
  {
    const motor = parseRaspEng(await readFile(join(inputsDir, 'motors/AeroTech_I600R.eng'), 'utf8'));
    const { vehicle: parsedV4, losses: lossesV4 } = await parseOrkFileWithReport(
      new Uint8Array(await readFile(join(inputsDir, 'B29-EPFL-Hermes2/v4_cernier_changing_lengths.ork'))),
    );
    const { vehicle: parsedV1 } = await parseOrkFileWithReport(
      new Uint8Array(await readFile(join(inputsDir, 'B29-EPFL-Hermes2/v1_cernier.ork'))),
    );
    const opts = {
      launchAltitudeASL: 800, railLength: 3.6, railElevationDeg: 88, railAzimuthDeg: 0,
      windSpeedSurface: 2.0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 300,
    };
    const rV4 = await runOne(prepSingleStage(parsedV4, motor, 800), motor, opts);
    const rV1 = await runOne(prepSingleStage(parsedV1, motor, 800), motor, opts);
    predictions.push({
      id: 'B29-EPFL-Hermes2',
      class: 'supersonic-freeform-boattail',
      source: 'EPFLRocketTeam/SupersonicTestRocket',
      design: 'v4_cernier_changing_lengths.ork (sensitivity: v1_cernier.ork)',
      motor: motor.designation,
      predictedApogeeM: rV4.apogeeAltitude,
      sensitivityApogeeM: rV1.apogeeAltitude,
      predictedMaxMach: rV4.maxMach,
      predictedApogeeTimeS: rV4.apogeeTime,
      dragSource: rV4.runManifest?.axialDrag ?? 'unknown',
      importSkipped: lossesV4.skippedParts,
    });
  }

  // 3. B30a-UNHSEDS-Aether3 & B30b-UNHSEDS-Aether4 (Two-Stage: Cesaroni G125-RL -> 1.0s -> G54-RL)
  {
    const g125 = parseRaspEng(await readFile(join(inputsDir, 'motors/Cesaroni_G125-RL.eng'), 'utf8'));
    const g54 = parseRaspEng(await readFile(join(inputsDir, 'motors/Cesaroni_G54-RL.eng'), 'utf8'));
    const opts = {
      launchAltitudeASL: 50, railLength: 1.5, railElevationDeg: 88, railAzimuthDeg: 0,
      windSpeedSurface: 2.0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150,
    };
    for (const [id, file] of [
      ['B30a-UNHSEDS-Aether3', 'B30-UNHSEDS-Aether/Aether_3.ork'],
      ['B30b-UNHSEDS-Aether4', 'B30-UNHSEDS-Aether/Aether_4.ork'],
    ]) {
      const { vehicle: parsed, losses } = await parseOrkFileWithReport(new Uint8Array(await readFile(join(inputsDir, file))));
      const v2 = prepTwoStage(parsed, g54, g125, 50, 'Booster Body Tube');
      const r = await runStaged(v2, g125, opts);
      predictions.push({
        id,
        class: 'two-stage',
        source: 'Maeswoon/UNHSEDS',
        design: file,
        motor: `${g125.designation} -> 1.0s -> ${g54.designation}`,
        predictedApogeeM: r.apogeeAltitude,
        predictedMaxMach: r.maxMach,
        predictedApogeeTimeS: r.apogeeTime,
        stagingSummary: r.runManifest?.staging ?? 'unknown',
        dragSource: r.runManifest?.axialDrag ?? 'unknown',
        importSkipped: losses.skippedParts,
      });
    }
  }

  const out = {
    cohort: 'B28-B30',
    frozenAtUtc: new Date().toISOString(),
    engineSha256,
    preRegisteredGate: '±10% apogee error per vehicle; >= 3 passing unseen vehicles in a class required before lifting any UI exclusion.',
    predictions,
  };
  await writeFile(outPath, JSON.stringify(out, null, 2) + '\n');
  console.log(`=== Frozen Pre-Unseal Predictions B28–B30 (WASM ${engineSha256.slice(0, 12)}) ===`);
  for (const p of predictions) {
    console.log(`  ${p.id.padEnd(26)} [${p.class}] pred=${p.predictedApogeeM.toFixed(1)} m (M=${p.predictedMaxMach.toFixed(2)}, t_ap=${p.predictedApogeeTimeS.toFixed(1)}s)`);
  }
} finally {
  await server.close();
}
