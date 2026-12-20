// Wave 1: Out-of-sample 1-flight coast drag calibration validation across
// multi-flight DOFPro airframes (fit Flight 1 -> predict unseen Flights 2..N).
// Usage: node scripts/run-calibration-benchmark.mjs <dofpro-mirror> <motor-root> [--out results.json]
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const [dataRootArg, motorRootArg, ...rest] = argv;
const out = rest.includes('--out') ? rest[rest.indexOf('--out') + 1] : undefined;
if (!dataRootArg || !motorRootArg) {
  console.error('Usage: node scripts/run-calibration-benchmark.mjs <dofpro-mirror> <motor-root> [--out results.json]');
  process.exit(2);
}

const dataRoot = resolve(dataRootArg);
const motorRoot = resolve(motorRootArg);
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

function pressureAltitude(pa) {
  return 44330.77 * (1 - (pa / 101325) ** 0.190263);
}

try {
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const man = await server.ssrLoadModule('/src/validation/programme/manifest.ts');
  const dragFit = await server.ssrLoadModule('/src/evidence/dragFit.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const massMod = await server.ssrLoadModule('/src/core/mass.ts');

  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha256 = createHash('sha256').update(bytes).digest('hex');

  // Experimental transfer benchmark: fits Flight 1 and transfers the scale to unseen Flights 2..N
  // (including motor/condition changes that invalidate the shipped single-configuration UI fit).
  const allFlights = [...man.FLIGHTS, ...man.UNTOUCHED].filter((f) => !f.anomaly && f.id !== 'u-dx3std-g138t');

  const byAirframe = new Map();
  for (const f of allFlights) {
    byAirframe.set(f.airframe, [...(byAirframe.get(f.airframe) ?? []), f]);
  }

  async function loadLogSamples(f) {
    const text = new TextDecoder('latin1').decode(await readFile(join(dataRoot, f.log)));
    if (f.format === 'raven-fip') {
      const r = prog.parseRaven(text);
      return { samples: r.agl.map((s) => ({ timeS: s.t, altitudeM: s.h })), padPa: r.padPa };
    }
    const r = prog.parseMs5(text);
    return { samples: r.agl.map((s) => ({ timeS: s.t, altitudeM: s.h })), padPa: r.padPa };
  }

  async function simOne(vehicle, motor, f, elevation, dragSource, dragCdScale) {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try {
      const v = {
        ...vehicle,
        flightDragSource: dragSource,
        launchSite: { altitudeM: elevation, ...(f.tempC !== undefined ? { temperatureC: f.tempC } : {}) },
      };
      const aeroModel = dragSource === 'calibrated'
        ? { modelId: 'aero-buildup', modelVersion: '1.1.0', terms: { transonic: 'legacy' } }
        : undefined;
      const r = await bridge.simulateFlight(v, motor, {
        launchAltitudeASL: elevation,
        railLength: 1.83,
        railElevationDeg: 88,
        railAzimuthDeg: 0,
        windSpeedSurface: f.windMs,
        windAzimuthDeg: 0,
        mainDeployAltitudeAGL: 150,
        ...(dragCdScale !== undefined ? { dragCdScale } : {}),
      }, aeroModel);
      const tIsaPad = 288.15 - 0.0065 * elevation;
      const tPad = f.tempC !== undefined ? f.tempC + 273.15 : tIsaPad;
      return { raw: r, indicatedM: r.apogeeAltitude * tIsaPad / tPad };
    } finally {
      idx.setTestEngine(null);
    }
  }

  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const rmse = (arr) => Math.sqrt(mean(arr.map((x) => x * x)));

  const results = {};
  for (const dragSource of ['legacy', 'calibrated']) {
    const airframes = [];
    for (const [afId, flights] of byAirframe.entries()) {
      if (flights.length < 2) continue;
      const f1 = flights[0];
      const m1 = await prog.measure(dataRoot, f1);
      if (!m1.eligible || m1.apogeeM === null) {
        airframes.push({ airframe: afId, fitFlight: f1.id, error: `fit flight measurement ineligible: ${m1.reasons.join('; ')}` });
        continue;
      }
      const log1 = await loadLogSamples(f1);
      const elev1 = log1.padPa !== null ? pressureAltitude(log1.padPa) : 0;
      const motor1 = await prog.loadMotor(motorRoot, f1.motor);
      const vehicle1 = await prog.buildVehicle(dataRoot, afId, motor1.id);
      const engineStab = await core.instantiateEngine(bytes);
      idx.setTestEngine(async (cmd, args) => engineStab.call(cmd, args));
      let analysis1;
      try {
        analysis1 = await bridge.stabilityOf(vehicle1);
      } finally {
        idx.setTestEngine(null);
      }
      const refDia = analysis1.referenceDiameter;
      const refAreaM2 = Math.PI * refDia * refDia * 0.25;
      const coastMassKg = analysis1.totalMass + motor1.dryMass;

      const base1 = await simOne(vehicle1, motor1, f1, elev1, dragSource, undefined);
      let fit;
      try {
        fit = dragFit.fitDragScale({
          log: log1.samples,
          coastMassKg,
          refAreaM2,
          launchElevationM: elev1,
          modelTelemetry: base1.raw.telemetry,
        });
      } catch (err) {
        airframes.push({ airframe: afId, fitFlight: f1.id, error: err.message });
        continue;
      }

      let cal1 = null;
      let calibratedModelApogeeM;
      let calibratedApogeeCheckError;
      try {
        cal1 = await simOne(vehicle1, motor1, f1, elev1, dragSource, fit.scale);
        let telPeak = -Infinity;
        for (const pt of cal1.raw.telemetry) {
          if (Number.isFinite(pt.altitude) && pt.altitude > telPeak) telPeak = pt.altitude;
        }
        if (Number.isFinite(telPeak) && telPeak > 0) {
          calibratedModelApogeeM = telPeak;
        } else if (Number.isFinite(cal1.raw.apogeeAltitude) && cal1.raw.apogeeAltitude > 0) {
          calibratedModelApogeeM = cal1.raw.apogeeAltitude;
        } else {
          calibratedApogeeCheckError = 'calibrated self-check simulation returned non-positive or non-finite apogee';
        }
      } catch (err) {
        calibratedApogeeCheckError = err instanceof Error ? err.message : String(err);
      }
      // Note: DOFPro lacks an independent surveyed launch-site elevation separate from padPa
      // (elev1 is already pressureAltitude(log1.padPa)), so observedLaunchElevationM is omitted
      // and elevationCheckStatus honestly reports 'unavailable' rather than a tautological pass.
      const abstention = dragFit.screenCalibrationAbstention(fit, base1.raw.telemetry, log1.samples, {
        ...(calibratedModelApogeeM !== undefined ? { calibratedModelApogeeM } : {}),
        ...(calibratedApogeeCheckError !== undefined ? { calibratedApogeeCheckError } : {}),
      });
      const heldOut = [];
      for (const f of flights.slice(1)) {
        const mf = await prog.measure(dataRoot, f);
        if (!mf.eligible || mf.apogeeM === null) continue;
        const elev = mf.padPressurePa !== null ? pressureAltitude(mf.padPressurePa) : 0;
        const motor = await prog.loadMotor(motorRoot, f.motor);
        const vehicle = await prog.buildVehicle(dataRoot, afId, motor.id);
        const rawSim = await simOne(vehicle, motor, f, elev, dragSource, undefined);
        const calSim = await simOne(vehicle, motor, f, elev, dragSource, fit.scale);
        const rawErrPct = 100 * (rawSim.indicatedM / mf.apogeeM - 1);
        const calErrPct = 100 * (calSim.indicatedM / mf.apogeeM - 1);
        heldOut.push({
          id: f.id,
          motor: f.motor,
          measuredM: mf.apogeeM,
          rawPredM: rawSim.indicatedM,
          calPredM: calSim.indicatedM,
          rawErrPct,
          calErrPct,
        });
      }
      const rawMaePct = mean(heldOut.map((h) => Math.abs(h.rawErrPct)));
      const calMaePct = mean(heldOut.map((h) => Math.abs(h.calErrPct)));
      airframes.push({
        airframe: afId,
        fitFlight: f1.id,
        fitMotor: f1.motor,
        scale: fit.scale,
        warning: fit.warning,
        abstention,
        abstained: !abstention.eligible,
        fittedCd: fit.fittedCd,
        modelCd: fit.modelCd,
        fitPoints: fit.logWindow.used,
        fitRawErrPct: 100 * (base1.indicatedM / m1.apogeeM - 1),
        fitCalErrPct: cal1 !== null ? 100 * (cal1.indicatedM / m1.apogeeM - 1) : null,
        heldOutCount: heldOut.length,
        rawMaePct,
        calMaePct,
        maeDeltaPp: calMaePct - rawMaePct,
        rawRmsePct: rmse(heldOut.map((h) => h.rawErrPct)),
        calRmsePct: rmse(heldOut.map((h) => h.calErrPct)),
        heldOut,
      });
    }
    const totalAirframes = airframes.length;
    const valid = airframes.filter((a) => !a.error);
    const eligible = valid.filter((a) => !a.abstained);
    const totalRefusedOrAbstained = totalAirframes - eligible.length;
    const abstentionRate = totalAirframes > 0 ? totalRefusedOrAbstained / totalAirframes : 1;
    const allHeld = valid.flatMap((a) => a.heldOut);
    const eligibleHeld = eligible.flatMap((a) => a.heldOut);
    const airframeWeightedRawMaePct = valid.length > 0 ? mean(valid.map((a) => a.rawMaePct)) : 0;
    const airframeWeightedCalMaePct = valid.length > 0 ? mean(valid.map((a) => a.calMaePct)) : 0;
    const eligibleAirframeRawMaePct = eligible.length > 0 ? mean(eligible.map((a) => a.rawMaePct)) : 0;
    const eligibleAirframeCalMaePct = eligible.length > 0 ? mean(eligible.map((a) => a.calMaePct)) : 0;
    const eligibleImprovementPp = eligibleAirframeRawMaePct - eligibleAirframeCalMaePct;
    const worstEligibleWorseningPp =
      eligible.length > 0 ? Math.max(...eligible.map((a) => a.maeDeltaPp)) : null;

    // Pre-registered Wave 4 binary exit gate (docs/internal/2.2-frontier-plan.md:142)
    const wave4Gate = {
      totalAttemptedAirframes: totalAirframes,
      eligibleAirframes: eligible.length,
      minAirframesMet: eligible.length >= 6,
      maeImprovementPp: eligibleImprovementPp,
      maeImprovementMet: eligibleImprovementPp >= 2.0,
      abstentionRate,
      abstentionRateMet: abstentionRate <= 0.25,
      worstAirframeWorseningPp: worstEligibleWorseningPp,
      noAirframeRegressionMet: worstEligibleWorseningPp !== null && worstEligibleWorseningPp <= 2.0,
      passed:
        eligible.length >= 6 &&
        eligibleImprovementPp >= 2.0 &&
        abstentionRate <= 0.25 &&
        worstEligibleWorseningPp !== null &&
        worstEligibleWorseningPp <= 2.0,
    };

    results[dragSource] = {
      totalAttemptedAirframes: totalAirframes,
      airframes: valid.length,
      eligibleAirframes: eligible.length,
      abstainedOrRefusedAirframes: totalRefusedOrAbstained,
      abstentionRate,
      heldOutFlights: allHeld.length,
      eligibleHeldOutFlights: eligibleHeld.length,
      flightWeightedRawMaePct: mean(allHeld.map((h) => Math.abs(h.rawErrPct))),
      flightWeightedCalMaePct: mean(allHeld.map((h) => Math.abs(h.calErrPct))),
      flightWeightedRawRmsePct: rmse(allHeld.map((h) => h.rawErrPct)),
      flightWeightedCalRmsePct: rmse(allHeld.map((h) => h.calErrPct)),
      airframeWeightedRawMaePct,
      airframeWeightedCalMaePct,
      eligibleAirframeRawMaePct,
      eligibleAirframeCalMaePct,
      airframeWeightedRawRmsePct: rmse(valid.map((a) => a.rawRmsePct)),
      airframeWeightedCalRmsePct: rmse(valid.map((a) => a.calRmsePct)),
      wave4Gate,
      perAirframe: airframes,
    };
  }

  const payload = { engineSha256, results };
  if (out) await writeFile(out, JSON.stringify(payload, null, 2) + '\n');
  for (const src of ['legacy', 'calibrated']) {
    const r = results[src];
    console.log(`\n=== 1-Flight Coast Calibration (${src}) | ${r.airframes} airframes, ${r.heldOutFlights} unseen flights ===`);
    console.log(`Flight-weighted:   raw MAE ${r.flightWeightedRawMaePct.toFixed(2)}% -> cal MAE ${r.flightWeightedCalMaePct.toFixed(2)}% | raw RMSE ${r.flightWeightedRawRmsePct.toFixed(2)}% -> cal RMSE ${r.flightWeightedCalRmsePct.toFixed(2)}%`);
    console.log(`Airframe-weighted: raw MAE ${r.airframeWeightedRawMaePct.toFixed(2)}% -> cal MAE ${r.airframeWeightedCalMaePct.toFixed(2)}% | raw RMSE ${r.airframeWeightedRawRmsePct.toFixed(2)}% -> cal RMSE ${r.airframeWeightedCalRmsePct.toFixed(2)}%`);
    console.log('| Airframe | Fit flight | Scale | Unseen n | Raw MAE % | Cal MAE % | Raw RMSE % | Cal RMSE % |');
    console.log('|---|---|---:|---:|---:|---:|---:|---:|');
    for (const a of r.perAirframe) {
      if (a.error) console.log(`| ${a.airframe} | ${a.fitFlight} | ERR: ${a.error} | | | | | |`);
      else console.log(`| ${a.airframe} | ${a.fitFlight} | ${a.scale.toFixed(3)} | ${a.heldOutCount} | ${a.rawMaePct.toFixed(2)} | ${a.calMaePct.toFixed(2)} | ${a.rawRmsePct.toFixed(2)} | ${a.calRmsePct.toFixed(2)} |`);
    }
  }
} finally {
  await server.close();
}
