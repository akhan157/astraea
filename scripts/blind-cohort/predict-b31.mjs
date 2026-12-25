// Wave 3 Pre-Sealed Blind Cohort B31 Predictor (prs2026/Procyon — Relapse two-stage high-Mach)
// Runs on frozen shipped 2.1 WASM binary BEFORE unsealing quarantine/b31-sealed/.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const root = resolve(new URL('../..', import.meta.url).pathname);
const inDir = join(process.env.B31_QUARANTINE_ROOT ?? join(homedir(), 'rocketry-data/quarantine'), 'b31-inputs');
const outPath = join(root, 'docs/internal/2.1-validation/B31-PREDICTIONS.json');

const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

try {
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const { parseOrkFileWithReport } = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const { parseRaspEng } = await server.ssrLoadModule('/src/formats/engParser.ts');
  const { flightStagesOf } = await server.ssrLoadModule('/src/application/staging.ts');

  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha256 = createHash('sha256').update(bytes).digest('hex');

  function cleanMotor(text) {
    const m = parseRaspEng(text);
    const pts = m.thrustCurve.map((p) => ({ ...p }));
    if (pts[0].time === 0 && pts[0].thrust > 0) {
      for (const p of pts) p.time += 0.001;
      pts.unshift({ time: 0, thrust: 0 });
    }
    if (pts[pts.length - 1].thrust > 0) {
      pts.push({ time: pts[pts.length - 1].time + 0.001, thrust: 0 });
    }
    return { ...m, thrustCurve: pts, burnTime: pts[pts.length - 1].time };
  }

  const { vehicle: parsed, losses } = await parseOrkFileWithReport(
    new Uint8Array(await readFile(join(inDir, 'B31-Procyon-Relapse/relapse.ork'))),
  );
  const { vehicle: parsedSust } = await parseOrkFileWithReport(
    new Uint8Array(await readFile(join(inDir, 'B31-Procyon-Relapse/relap_sustainer.ork'))),
  );
  const { vehicle: parsedBoost } = await parseOrkFileWithReport(
    new Uint8Array(await readFile(join(inDir, 'B31-Procyon-Relapse/relapsebooster.ork'))),
  );
  const boosterMotor = cleanMotor(await readFile(join(inDir, 'B31-Procyon-Relapse/L1553.eng'), 'utf8'));
  const sustainerMotor = cleanMotor(await readFile(join(inDir, 'B31-Procyon-Relapse/L1081.eng'), 'utf8'));

  console.log('relapse.ork parsed components:');
  parsed.components.forEach((c, i) => console.log(`  [${i}] ${c.type} name="${c.name}" mass=${c.mass?.toFixed?.(3) ?? c.mass} L=${c.length?.toFixed?.(3) ?? '-'}`));
  console.log('parsed.staging:', parsed.staging ? `${parsed.staging.stages.length} stages` : 'none');

  // Identify Sustainer vs Booster split from component count / stage boundary
  const comps = parsed.components.map((c) => {
    if (c.type === 'masscomponent' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
    if (c.type === 'parachute' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
    return c;
  });

  // Find the booster body tube (second half of components; relapse.ork has Sustainer stage followed by Booster stage)
  let splitIdx = parsed.staging?.stages?.length === 2
    ? comps.findIndex((c) => c.id === parsed.staging.stages[1].componentIds[0])
    : -1;
  if (splitIdx <= 0) {
    // Fallback: match the first booster bodytube after sustainer finset
    const firstFinIdx = comps.findIndex((c) => c.type === 'trapezoidfinset' || c.type === 'freeformfinset' || c.type === 'ellipticalfinset');
    splitIdx = comps.findIndex((c, i) => i > firstFinIdx && c.type === 'bodytube');
  }
  if (splitIdx <= 0) throw new Error('Could not locate Booster stage split in relapse.ork');
  console.log(`Stage split at index ${splitIdx}: Sustainer=${splitIdx} comps, Booster=${comps.length - splitIdx} comps`);
  console.log('parsed massOverride/cgOverride:', parsed.massOverride, parsed.cgOverride);

  const sustainerComps = comps.slice(0, splitIdx);
  const boosterComps = comps.slice(splitIdx);
  const fixMount = (arr, mot) => {
    // Pick the longest body tube in the stage (the actual motor-case tube, not the short fin-can sleeve)
    let mIdx = -1;
    let bestLen = -1;
    arr.forEach((c, i) => {
      if (c.type === 'bodytube' && c.length > bestLen) {
        bestLen = c.length;
        mIdx = i;
      }
    });
    return arr.map((c, i) => {
      if (c.type === 'bodytube') {
        return {
          ...c,
          isMotorMount: i === mIdx,
          assignedMotorId: i === mIdx ? mot.id : undefined,
          innerDiameter: i === mIdx && c.innerDiameter < mot.diameter + 0.002
            ? Math.min(c.outerDiameter - 0.0005, mot.diameter + 0.002)
            : c.innerDiameter,
        };
      }
      if (c.type === 'internal' && c.part === 'innertube') return { ...c, isMotorMount: false };
      return c;
    });
  };
  const fixedSustainer = fixMount(sustainerComps, sustainerMotor);
  const fixedBooster = fixMount(boosterComps, boosterMotor).map((c) => (
    c.type === 'parachute'
      ? { id: c.id, name: c.name, type: 'masscomponent', mass: c.mass, length: 0.05, axialOffset: c.axialOffset, materialId: c.materialId }
      : c
  ));

  const vehicle2 = {
    ...parsed,
    launchSite: { altitudeM: 609.6 },
    components: [...fixedSustainer, ...fixedBooster],
    staging: {
      stages: [
        {
          name: 'Sustainer',
          componentIds: fixedSustainer.map((c) => c.id),
          motor: sustainerMotor,
          ignitionDelayS: 4.0, // relapse.ork config 63847569: ignition 4.0 s after booster burnout
          separationDelayS: 0.0,
        },
        {
          name: 'Booster',
          componentIds: fixedBooster.map((c) => c.id),
          ignitionDelayS: 0.0,
          separationDelayS: 0.0, // separate at booster burnout
        },
      ],
    },
  };

  const opts = {
    launchAltitudeASL: 609.6, // FAR Mojave 2000 ft ASL
    railLength: 3.66,         // 12 ft FAR tower
    railElevationDeg: 84,     // per montecarlo shit.py railinclination = [84, 1]
    railAzimuthDeg: 143,
    windSpeedSurface: 2.0,
    windAzimuthDeg: 0,
    mainDeployAltitudeAGL: 800,
  };

  const engine = await core.instantiateEngine(bytes);
  idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
  let res;
  try {
    const stages = flightStagesOf(vehicle2, boosterMotor).map((st) => {
      // buildFlightStages binds the aftmost tube (short fin-can sleeve); move isMotorMount to the
      // longest bodytube of the bottom active stage so the 558/667 mm motor case is retained.
      const stageCompIds = st.vehicle.components.map((c) => c.id);
      const bottomStage = st.name === 'Booster' ? fixedBooster : fixedSustainer;
      let longestId = null;
      let longestLen = -1;
      for (const c of bottomStage) {
        if (c.type === 'bodytube' && c.length > longestLen) {
          longestLen = c.length;
          longestId = c.id;
        }
      }
      return {
        ...st,
        vehicle: {
          ...st.vehicle,
          components: st.vehicle.components.map((c) =>
            c.type === 'bodytube'
              ? { ...c, isMotorMount: c.id === longestId, assignedMotorId: c.id === longestId ? st.motor.id : undefined }
              : c,
          ),
        },
      };
    });
    console.log('parsed.measuredMass:', JSON.stringify(parsed.measuredMass));
    res = await bridge.simulateStagedFlight(stages, opts);
  } finally {
    idx.setTestEngine(null);
  }

  const payload = {
    cohort: 'B31',
    frozenAtUtc: new Date().toISOString(),
    engineSha256,
    predictions: [
      {
        id: 'B31-Procyon-Relapse',
        class: 'two-stage-and-high-mach',
        source: 'prs2026/Procyon',
        design: 'sim files/relapse.ork',
        motors: `${boosterMotor.designation} -> 4.0s -> ${sustainerMotor.designation}`,
        staging: { separationDelayS: 0.0, sustainerIgnitionDelayAfterBurnoutS: 4.0 },
        environment: opts,
        predictedApogeeM: res.apogeeAltitude,
        predictedMaxMach: res.maxMach,
        predictedMaxVelocityMs: res.maxVelocity,
        predictedApogeeTimeS: res.apogeeTime,
        dragSource: res.runManifest?.axialDrag ?? 'unknown',
        importSkipped: losses.skippedParts,
      },
    ],
  };

  await writeFile(outPath, JSON.stringify(payload, null, 2) + '\n');
  console.log(`B31-Procyon-Relapse frozen prediction (WASM ${engineSha256.slice(0, 12)}):`);
  console.log(`  apogee=${res.apogeeAltitude.toFixed(1)} m  maxMach=${res.maxMach.toFixed(2)}  maxV=${res.maxVelocity.toFixed(1)} m/s  t_ap=${res.apogeeTime.toFixed(1)} s`);
} finally {
  await server.close();
}
