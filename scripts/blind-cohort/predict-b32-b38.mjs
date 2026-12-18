#!/usr/bin/env node
/**
 * Astraea 2.2 Phase 2 — Frozen Blind Predictor for B32–B38.
 *
 * STRICT ZERO-PEEK CONTRACT:
 * - Reads ONLY docs/internal/2.2-validation/blind-cohort-prereg-v2.2.json,
 *   the pre-registered .ork/.eng/.rse inputs, and cached weather-prereg JSONs.
 * - NEVER reads, opens, or touches any file under telemetry-sealed/.
 * - Runs on the pinned v2.2.0 WASM binary (a7f44c6e...).
 *
 * Output: docs/internal/2.2-validation/B32-B38-PREDICTIONS.json
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const PREREG_PATH = join(ROOT, 'docs/internal/2.2-validation/blind-cohort-prereg-v2.2.json');
const OUT_PATH = join(ROOT, 'docs/internal/2.2-validation/B32-B38-PREDICTIONS.json');

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function sha256Json(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function buildForecastWindTable(weatherRecord, siteAltM) {
  const hr = weatherRecord.launchHourUtc;
  const h = weatherRecord.response?.hourly ?? {};
  const elev = Number.isFinite(weatherRecord.response?.elevation) ? weatherRecord.response.elevation : siteAltM;
  const tempC = Number.isFinite(h.temperature_2m?.[hr]) ? h.temperature_2m[hr] : null;
  const pts = [];
  const add = (altM, spd, dir) => {
    if (!Number.isFinite(altM) || !Number.isFinite(spd) || !Number.isFinite(dir)) return;
    pts.push([altM, spd, ((dir % 360) + 360) % 360]);
  };
  add(elev + 10, h.wind_speed_10m?.[hr], h.wind_direction_10m?.[hr]);
  add(elev + 80, h.wind_speed_80m?.[hr], h.wind_direction_80m?.[hr]);
  for (const p of ['1000hPa', '925hPa', '850hPa', '700hPa', '500hPa', '300hPa']) {
    const z = h[`geopotential_height_${p}`]?.[hr];
    const ws = h[`wind_speed_${p}`]?.[hr];
    const wd = h[`wind_direction_${p}`]?.[hr];
    if (Number.isFinite(z) && z > elev + 120) add(z, ws, wd);
  }
  pts.sort((a, b) => a[0] - b[0]);
  const dedup = [];
  for (const row of pts) {
    if (dedup.length === 0 || row[0] > dedup[dedup.length - 1][0] + 10) {
      dedup.push(row);
    }
  }
  const surfSpd = dedup[0]?.[1] ?? 0;
  const surfDir = dedup[0]?.[2] ?? 0;
  return {
    siteElevM: elev,
    surfaceTempC: tempC,
    surfaceSpeed: surfSpd,
    surfaceFromDeg: surfDir,
    windTable: dedup,
  };
}

function olsDescentRate(pts) {
  if (pts.length < 4) return null;
  const dtSpan = pts[pts.length - 1].t - pts[0].t;
  if (!(dtSpan >= 1.0)) return null;
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.t, 0) / n;
  const mz = pts.reduce((a, p) => a + p.h, 0) / n;
  const denom = pts.reduce((a, p) => a + (p.t - mt) ** 2, 0);
  if (!(denom > 0)) return null;
  const slope = -pts.reduce((a, p) => a + (p.t - mt) * (p.h - mz), 0) / denom;
  return Number.isFinite(slope) && slope > 0.5 && slope < 120 ? slope : null;
}

function extractPredictedDescentRates(sim, mainDeployAltM, isDualDeploy) {
  const tr = (sim.telemetry ?? []).map((p) => ({ t: p.time, h: p.altitude }));
  if (tr.length < 10) return { drogueDescentMps: null, mainDescentMps: null, touchdownSpeedMps: null };
  let apIdx = 0;
  for (let i = 1; i < tr.length; i++) {
    if (tr[i].h > tr[apIdx].h) apIdx = i;
  }
  const apAlt = tr[apIdx].h;
  const desc = tr.slice(apIdx);
  let drogueDescentMps = null;
  let mainDescentMps = null;
  if (isDualDeploy && mainDeployAltM > 0 && apAlt > mainDeployAltM + 100) {
    const drogueHi = apAlt - Math.max(40, 0.1 * (apAlt - mainDeployAltM));
    const drogueLo = mainDeployAltM + Math.max(50, 0.15 * (apAlt - mainDeployAltM));
    drogueDescentMps = olsDescentRate(desc.filter((p) => p.h <= drogueHi && p.h >= drogueLo));
    const mainHi = Math.min(mainDeployAltM * 0.85, mainDeployAltM - 25);
    const mainLo = Math.max(15, mainDeployAltM * 0.12);
    mainDescentMps = olsDescentRate(desc.filter((p) => p.h <= mainHi && p.h >= mainLo));
  } else {
    const hi = apAlt * 0.75;
    const lo = Math.max(15, apAlt * 0.15);
    mainDescentMps = olsDescentRate(desc.filter((p) => p.h <= hi && p.h >= lo));
  }
  const touchdownSpeedMps = olsDescentRate(desc.filter((p) => p.h <= 55 && p.h >= 5));
  return { drogueDescentMps, mainDescentMps, touchdownSpeedMps };
}

function prepVehicle(parsed, motor, siteAltM, surfaceTempC) {
  const comps = parsed.components.map((c) => {
    if (c.type === 'masscomponent' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
    if (c.type === 'parachute' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
    return c;
  });
  // Prefer the aftmost bodytube wide enough for the motor diameter (avoiding small dummy tail tubes like LEM-IV's 25.4mm stub)
  let mountIdx = -1;
  for (let i = comps.length - 1; i >= 0; i--) {
    if (comps[i].type === 'bodytube' && comps[i].outerDiameter > motor.diameter + 0.0005) {
      mountIdx = i;
      break;
    }
  }
  if (mountIdx < 0) mountIdx = comps.map((c) => c.type).lastIndexOf('bodytube');
  return {
    ...parsed,
    launchSite: {
      altitudeM: siteAltM,
      ...(surfaceTempC !== null ? { temperatureC: surfaceTempC } : {}),
    },
    components: comps.map((c, i) => {
      if (c.type === 'bodytube') {
        return {
          ...c,
          isMotorMount: i === mountIdx,
          assignedMotorId: i === mountIdx ? motor.id : undefined,
          innerDiameter:
            i === mountIdx && c.innerDiameter < motor.diameter + 0.002
              ? Math.min(c.outerDiameter - 0.0005, motor.diameter + 0.002)
              : c.innerDiameter,
        };
      }
      if (c.type === 'internal' && c.part === 'innertube') {
        return { ...c, isMotorMount: false };
      }
      return c;
    }),
  };
}

const prereg = JSON.parse(readFileSync(PREREG_PATH, 'utf8'));
const wasmPath = join(ROOT, 'src/engine/astraea_engine.wasm');
const wasmBytes = new Uint8Array(readFileSync(wasmPath));
const engineSha256 = sha256File(wasmPath);
if (engineSha256 !== prereg.engineSha256) {
  throw new Error(`WASM SHA-256 mismatch: expected ${prereg.engineSha256}, got ${engineSha256}`);
}

const server = await createServer({ configFile: join(ROOT, 'vite.config.ts'), root: ROOT, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

try {
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const { parseOrkFileWithReport } = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const { parseRaspEng, parseRseXml } = await server.ssrLoadModule('/src/formats/engParser.ts');
  const { computeKdeContours } = await server.ssrLoadModule('/src/sim/kdeContours.ts');

  const engine = await core.instantiateEngine(wasmBytes);
  idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));

  // Identical Wave 2 forecast-wind UV sigmas from v2.2.0-gps-kde-audit.json
  const wave2UvSigmas = {
    windUvSigmaMps: 4.0,
    windGustFloorMps: 1.5,
    railAngleDegSigma: 1.5,
    impulsePctSigma: 3.0,
    dragPctSigma: 8.0,
    dryMassPctSigma: 2.0,
    chuteCdPctSigma: 15.0,
    mainDeployAltSigmaM: 25.0,
    drogueDelaySigmaS: 1.0,
  };
  const N_RUNS = 120;
  const SEED = 20261218;

  const predictions = [];

  for (const f of prereg.flights) {
    // Verify input hashes match pre-registration
    if (sha256File(f.inputs.designFile) !== f.inputs.designSha256) {
      throw new Error(`Design hash mismatch for ${f.id}`);
    }
    if (sha256File(f.inputs.motorFile) !== f.inputs.motorSha256) {
      throw new Error(`Motor hash mismatch for ${f.id}`);
    }

    const { vehicle: parsed } = await parseOrkFileWithReport(new Uint8Array(readFileSync(f.inputs.designFile)));
    const motorTxt = readFileSync(f.inputs.motorFile, 'utf8');
    const motor = f.inputs.motorFile.toLowerCase().endsWith('.eng')
      ? parseRaspEng(motorTxt)
      : parseRseXml(motorTxt);

    let siteAltM = f.inputs.site.elevationM ?? 150;
    let surfaceTempC = null;
    let wind = null;
    if (f.inputs.weather) {
      if (sha256File(f.inputs.weather.file) !== f.inputs.weather.sha256) {
        throw new Error(`Weather hash mismatch for ${f.id}`);
      }
      const wRec = JSON.parse(readFileSync(f.inputs.weather.file, 'utf8'));
      wind = buildForecastWindTable(wRec, siteAltM);
      siteAltM = wind.siteElevM;
      surfaceTempC = wind.surfaceTempC;
    }

    const chutes = parsed.components.filter((c) => c.type === 'parachute');
    const isDualDeploy = chutes.length >= 2;
    const altDeployChute = chutes.find((c) => c.deployEvent === 'altitude' && Number.isFinite(c.deployAltitude) && c.deployAltitude > 0);
    const mainDeployAltM = isDualDeploy ? (altDeployChute?.deployAltitude ?? 250) : 0;

    const veh = prepVehicle(parsed, motor, siteAltM, surfaceTempC);
    const railLength = motor.totalImpulse > 2500 ? 3.66 : motor.totalImpulse > 300 ? 2.44 : 1.83;
    const simOpts = {
      launchAltitudeASL: siteAltM,
      railLength,
      railElevationDeg: 88,
      railAzimuthDeg: 0,
      windSpeedSurface: wind ? wind.surfaceSpeed : 0,
      windAzimuthDeg: wind ? wind.surfaceFromDeg : 0,
      ...(wind && wind.windTable.length >= 2 ? { windTable: wind.windTable } : {}),
      ...(isDualDeploy ? { mainDeployAltitudeAGL: mainDeployAltM } : {}),
    };

    const nom = await bridge.simulateFlight(veh, motor, simOpts);
    const descent = extractPredictedDescentRates(nom, mainDeployAltM, isDualDeploy);

    let gpsForecast = null;
    if (f.gates.includes('gate0-gps-pilot') && wind) {
      const ens = await bridge.runEnsembleClassified(
        { vehicle: veh, motor, options: simOpts },
        wave2UvSigmas,
        N_RUNS,
        SEED,
        'per-run-v2',
      );
      const kde10 = computeKdeContours(ens.landings, { wideningScale: 1.0, gridResolution: 64 });
      const kde15 = computeKdeContours(ens.landings, { wideningScale: 1.5, gridResolution: 64 });
      const lv90_10 = kde10.levels.find((l) => l.levelPct === 90);
      const lv90_15 = kde15.levels.find((l) => l.levelPct === 90);
      const circR90AreaM2 = kde10.mahalanobis.circularR90AreaM2;
      gpsForecast = {
        nRuns: N_RUNS,
        seed: SEED,
        sigmas: wave2UvSigmas,
        outcomeCounts: ens.counts,
        mahalanobis: kde10.mahalanobis,
        circularR90M: kde10.mahalanobis.circularR90M,
        circularR90AreaKm2: circR90AreaM2 / 1e6,
        kde10_90: lv90_10,
        kde10_90SharpnessRatio: circR90AreaM2 > 0 ? lv90_10.areaM2 / circR90AreaM2 : null,
        kde15_90: lv90_15,
        kde15_90SharpnessRatio: circR90AreaM2 > 0 ? lv90_15.areaM2 / circR90AreaM2 : null,
      };
    }

    const row = {
      id: f.id,
      airframe: f.airframe,
      vehicleClass: f.vehicleClass,
      gates: f.gates,
      designSha256: f.inputs.designSha256,
      motorSha256: f.inputs.motorSha256,
      sealedLogSha256: f.sealedCustody.sealedLogSha256,
      weatherSha256: f.inputs.weather?.sha256 ?? null,
      simOptions: {
        launchAltitudeASL: siteAltM,
        surfaceTempC,
        railLength,
        railElevationDeg: 88,
        isDualDeploy,
        mainDeployAltM,
        windLevels: wind?.windTable?.length ?? 0,
      },
      nominal: {
        apogeeAglM: nom.apogeeAltitude,
        maxMach: nom.maxMach,
        maxVelocityMps: nom.maxVelocity,
        maxAccelMps2: nom.maxAcceleration,
        burnoutTimeS: nom.burnoutTime,
        apogeeTimeS: nom.apogeeTime,
        flightTimeS: nom.flightDuration,
        landingPositionEnu: nom.landingPosition,
        dragSource: nom.runManifest?.axialDrag ?? 'unknown',
        drogueDescentMps: descent.drogueDescentMps,
        mainDescentMps: descent.mainDescentMps,
        touchdownSpeedMps: descent.touchdownSpeedMps,
      },
      gpsForecast,
    };
    predictions.push(row);
    console.log(
      `[PREDICT] ${f.id.padEnd(5)} (${f.airframe}) => apogee=${nom.apogeeAltitude.toFixed(1)} m, M=${nom.maxMach.toFixed(2)}, drogue=${descent.drogueDescentMps?.toFixed(1) ?? '-'} m/s, main=${descent.mainDescentMps?.toFixed(1) ?? '-'} m/s`
      + (gpsForecast ? `, MC=${gpsForecast.outcomeCounts.supportedNominalTerminal}/${N_RUNS}, R90=${gpsForecast.circularR90M.toFixed(0)} m, KDE90=${gpsForecast.kde10_90.areaKm2.toFixed(2)} km2` : ''),
    );
  }

  idx.setTestEngine(null);

  const payloadBody = {
    schema: 'astraea-blind-predictions-v2.2.0',
    predictedAtUtc: new Date().toISOString(),
    preregDigest: prereg.preregDigest,
    engineSha256,
    sealedTelemetryTouched: false,
    predictions,
  };
  const predictionsDigest = sha256Json(payloadBody);
  const full = { predictionsDigest, ...payloadBody };
  writeFileSync(OUT_PATH, JSON.stringify(full, null, 2) + '\n');
  console.log('\nFROZEN PREDICTIONS SAVED:', OUT_PATH);
  console.log('predictionsDigest:', predictionsDigest);
} finally {
  await server.close();
}
