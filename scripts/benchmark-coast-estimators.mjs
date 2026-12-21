#!/usr/bin/env node
/**
 * Gate 2 Research Benchmark: Compare derivative vs. cumulative energy-integral
 * vs. cumulative velocity-integral coast drag estimators across multi-flight
 * DOFPro airframes on the live built-up WASM engine.
 *
 * Usage:
 *   node scripts/benchmark-coast-estimators.mjs /home/ak/rocketry-data/dofpro-mirror /home/ak/rocketry-data/bench-root
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const [dataRootArg, motorRootArg] = process.argv.slice(2);
if (!dataRootArg || !motorRootArg) {
  console.error('Usage: node scripts/benchmark-coast-estimators.mjs <dofpro-mirror> <motor-root>');
  process.exit(2);
}

const dataRoot = resolve(dataRootArg);
const motorRoot = resolve(motorRootArg);
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({
  configFile: join(root, 'vite.config.ts'),
  root,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});

function pressureAltitude(pa) {
  return 44330.77 * (1 - (pa / 101325) ** 0.190263);
}

try {
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const man = await server.ssrLoadModule('/src/validation/programme/manifest.ts');
  const dragFit = await server.ssrLoadModule('/src/evidence/dragFit.ts');
  const integralMod = await server.ssrLoadModule('/src/evidence/integralDragFit.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');

  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha256 = createHash('sha256').update(bytes).digest('hex');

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

  async function simOne(vehicle, motor, f, elevation, dragCdScale) {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try {
      const v = {
        ...vehicle,
        flightDragSource: 'calibrated',
        launchSite: { altitudeM: elevation, ...(f.tempC !== undefined ? { temperatureC: f.tempC } : {}) },
      };
      const aeroModel = { modelId: 'aero-buildup', modelVersion: '1.1.0', terms: { transonic: 'legacy' } };
      const r = await bridge.simulateFlight(
        v,
        motor,
        {
          launchAltitudeASL: elevation,
          railLength: 1.83,
          railElevationDeg: 88,
          railAzimuthDeg: 0,
          windSpeedSurface: f.windMs,
          windAzimuthDeg: 0,
          mainDeployAltitudeAGL: 150,
          ...(dragCdScale !== undefined ? { dragCdScale } : {}),
        },
        aeroModel,
      );
      const tIsaPad = 288.15 - 0.0065 * elevation;
      const tPad = f.tempC !== undefined ? f.tempC + 273.15 : tIsaPad;
      return { raw: r, indicatedM: (r.apogeeAltitude * tIsaPad) / tPad };
    } finally {
      idx.setTestEngine(null);
    }
  }

  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

  // Pre-compute baseline flights once per airframe
  const prepared = [];
  for (const [afId, flights] of byAirframe.entries()) {
    if (flights.length < 2) continue;
    const f1 = flights[0];
    const m1 = await prog.measure(dataRoot, f1);
    if (!m1.eligible || m1.apogeeM === null) continue;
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
    const base1 = await simOne(vehicle1, motor1, f1, elev1, undefined);
    const modelSamples = base1.raw.telemetry.map((pt) => ({
      timeS: pt.time,
      altitudeM: pt.altitude,
      velocityMs: pt.velocity.z,
    }));
    const peakMach = Math.max(...base1.raw.telemetry.map((pt) => pt.mach ?? 0));

    // Preload unseen flights
    const unseen = [];
    for (let i = 1; i < flights.length; i++) {
      const fi = flights[i];
      const mi = await prog.measure(dataRoot, fi);
      if (!mi.eligible || mi.apogeeM === null) continue;
      const logi = await loadLogSamples(fi);
      const elevi = logi.padPa !== null ? pressureAltitude(logi.padPa) : 0;
      const motori = await prog.loadMotor(motorRoot, fi.motor);
      const vehiclei = await prog.buildVehicle(dataRoot, afId, motori.id);
      const rawSim = await simOne(vehiclei, motori, fi, elevi, undefined);
      unseen.push({
        f: fi,
        measuredM: mi.apogeeM,
        elev: elevi,
        motor: motori,
        vehicle: vehiclei,
        rawErrPct: ((rawSim.indicatedM - mi.apogeeM) / mi.apogeeM) * 100,
      });
    }

    prepared.push({
      afId,
      f1,
      log1,
      elev1,
      coastMassKg,
      refAreaM2,
      burnTimeS: motor1.burnTime,
      base1,
      modelSamples,
      peakMach,
      unseen,
    });
  }

  const summary = { engineSha256, estimators: {} };

  for (const method of ['altitude-derivative', 'energy-integral', 'velocity-integral']) {
    const rows = [];
    for (const p of prepared) {
      const opts = { massKg: p.coastMassKg, refAreaM2: p.refAreaM2, launchElevationM: p.elev1, burnTimeS: p.burnTimeS };
      let scale = null;
      let status = 'eligible';
      let reason = '';

      if (p.peakMach >= dragFit.CALIBRATION_TRANSONIC_MACH_LIMIT) {
        status = 'abstained';
        reason = `transonic-regime (M=${p.peakMach.toFixed(2)})`;
      } else {
        try {
          if (method === 'altitude-derivative') {
            const fit = dragFit.fitDragScale({
              samples: p.log1.samples,
              modelTelemetry: p.base1.raw.telemetry,
              coastMassKg: p.coastMassKg,
              refAreaM2: p.refAreaM2,
              launchElevationM: p.elev1,
            });
            scale = fit.scale;
          } else {
            const fit = integralMod.fitDragScaleIntegral(p.log1.samples, p.modelSamples, opts, method);
            scale = fit.scale;
          }
          if (!(scale >= dragFit.DRAG_SCALE_MIN && scale <= dragFit.DRAG_SCALE_MAX)) {
            status = 'refused';
            reason = `scale ${scale.toFixed(3)} outside [${dragFit.DRAG_SCALE_MIN}, ${dragFit.DRAG_SCALE_MAX}]`;
          }
        } catch (err) {
          status = 'refused';
          reason = err instanceof Error ? err.message : String(err);
        }
      }

      let rawMae = mean(p.unseen.map((u) => Math.abs(u.rawErrPct)));
      let calMae = null;
      let deltaPp = null;
      if (status === 'eligible' && scale !== null) {
        const calErrs = [];
        for (const u of p.unseen) {
          const calSim = await simOne(u.vehicle, u.motor, u.f, u.elev, scale);
          calErrs.push(Math.abs(((calSim.indicatedM - u.measuredM) / u.measuredM) * 100));
        }
        calMae = mean(calErrs);
        deltaPp = calMae - rawMae;
      }

      rows.push({
        airframe: p.afId,
        fitFlight: p.f1.id,
        peakMach: Number(p.peakMach.toFixed(2)),
        status,
        scale: scale !== null ? Number(scale.toFixed(3)) : null,
        unseenN: p.unseen.length,
        rawMaePct: Number(rawMae.toFixed(2)),
        calMaePct: calMae !== null ? Number(calMae.toFixed(2)) : null,
        deltaPp: deltaPp !== null ? Number(deltaPp.toFixed(2)) : null,
        reason,
      });
    }

    const eligible = rows.filter((r) => r.status === 'eligible');
    const abstentionPct = ((rows.length - eligible.length) / rows.length) * 100;
    const rawMean = eligible.length ? mean(eligible.map((r) => r.rawMaePct)) : null;
    const calMean = eligible.length ? mean(eligible.map((r) => r.calMaePct)) : null;
    const improvementPp = rawMean !== null && calMean !== null ? rawMean - calMean : null;
    const worstDeltaPp = eligible.length ? Math.max(...eligible.map((r) => r.deltaPp)) : null;

    summary.estimators[method] = {
      attemptedAirframes: rows.length,
      eligibleAirframes: eligible.length,
      abstentionRatePct: Number(abstentionPct.toFixed(1)),
      eligibleRawMaePct: rawMean !== null ? Number(rawMean.toFixed(2)) : null,
      eligibleCalMaePct: calMean !== null ? Number(calMean.toFixed(2)) : null,
      improvementPp: improvementPp !== null ? Number(improvementPp.toFixed(2)) : null,
      worstDeltaPp: worstDeltaPp !== null ? Number(worstDeltaPp.toFixed(2)) : null,
      rows,
    };
  }

  console.log(JSON.stringify(summary, null, 2));
} finally {
  await server.close();
}
