/**
 * B27-BYU-FAR frozen blind prediction on the fixed engine (commit 7e2bc1a,
 * steep-boattail separation drag + hardened ORK/ENG imports).
 * Reads ONLY /tmp/astraea-b27-inputs; NEVER opens any sealed outcome file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { instantiateEngine } from '../../src/engine/core';
import { setTestEngine, type EngineInvoke } from '../../src/engine';
import { parseOrkFileWithReport } from '../../src/formats/orkParser';
import { parseRaspEng } from '../../src/formats/engParser';
import { aggregateVehicleMass } from '../../src/core/mass';
import { simulateFlight } from '../../src/tauri/bridge';
import { predictionInterval } from '../../src/console/data/predictionInterval.generated';
import type { RocketVehicle } from '../../src/core/types';
import type { SixDofSimulationResult } from '../../src/sim/sixDofSimulator';

const INPUTS = process.env.B27_INPUTS ?? '/tmp/astraea-b27-inputs';
const sha = (b: Buffer | string | Uint8Array) => createHash('sha256').update(b).digest('hex');

function descentRate(r: SixDofSimulationResult): number {
  const apIdx = r.telemetry.reduce((best, p, i, arr) => (p.position.z > arr[best].position.z ? i : best), 0);
  const pts = r.telemetry.slice(apIdx).filter((p) => p.position.z <= 120 && p.position.z >= 30);
  if (pts.length < 2) return NaN;
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.time, 0) / n;
  const mz = pts.reduce((a, p) => a + p.position.z, 0) / n;
  const denom = pts.reduce((a, p) => a + (p.time - mt) ** 2, 0);
  if (denom <= 0) return NaN;
  return -pts.reduce((a, p) => a + (p.time - mt) * (p.position.z - mz), 0) / denom;
}

it('B27-BYU-FAR frozen blind prediction on fixed engine (7e2bc1a)', async () => {
  const wasmPath = fileURLToPath(new URL('../../src/engine/astraea_engine.wasm', import.meta.url));
  const wasm = readFileSync(wasmPath);
  const engine = await instantiateEngine(wasm);
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);

  const rawBytes = readFileSync(join(INPUTS, 'B27-BYU-FAR/FAR.ork'));
  const motorText = readFileSync(join(INPUTS, 'motors/AeroTech_O5500X.eng'), 'utf8');
  const motor = parseRaspEng(motorText);

  const { vehicle: parsedVehicle, losses } = await parseOrkFileWithReport(new Uint8Array(rawBytes));
  const adjustments: string[] = [];
  let seenMain = false;
  let seenDrogue = false;
  const components = parsedVehicle.components.map((c: any) => {
    if (c.type === 'masscomponent' && !(c.mass > 0)) {
      adjustments.push(`zero-mass masscomponent '${c.name}' -> 1e-6 kg`);
      return { ...c, mass: 1e-6 };
    }
    if (c.type === 'parachute') {
      const out = !(c.mass > 0) ? { ...c, mass: 1e-6 } : { ...c };
      if (!(c.mass > 0)) adjustments.push(`zero-mass parachute '${c.name}' -> 1e-6 kg`);
      if (out.deployRole === 'main') {
        if (!seenMain) seenMain = true;
        else { out.deployRole = undefined; adjustments.push(`secondary main '${c.name}' role unset`); }
      } else if (out.deployRole === 'drogue') {
        if (!seenDrogue) seenDrogue = true;
        else { out.deployRole = undefined; adjustments.push(`secondary drogue '${c.name}' role unset`); }
      }
      if (out.isMotorMount && out.innerDiameter < 0.0981) {
        adjustments.push(`motor mount '${c.name}' bore ${(out.innerDiameter * 1000).toFixed(4)} -> 98.1 mm (6.8 µm inch-rounding clearance; overridemass preserved)`);
        out.innerDiameter = 0.0981;
        out.outerDiameter = Math.max(out.outerDiameter, 0.102);
      }
      return out;
    }
    if (c.type === 'internal') {
      const out = { ...c };
      if (out.massOverride !== undefined && !(out.massOverride > 0)) {
        adjustments.push(`zero-mass internal '${c.name}' override -> 1e-6 kg`);
        out.massOverride = 1e-6;
      }
      if ((out.part === 'shockcord' || out.part === 'streamer') && !(out.mass > 0)) {
        adjustments.push(`zero-mass ${out.part} '${c.name}' -> 1e-6 kg`);
        out.mass = 1e-6;
      }
      if (out.isMotorMount && out.innerDiameter < 0.0981) {
        adjustments.push(`motor mount '${c.name}' bore ${(out.innerDiameter * 1000).toFixed(4)} -> 98.1 mm (6.8 µm inch-rounding clearance; overridemass preserved)`);
        out.innerDiameter = 0.0981;
        out.outerDiameter = Math.max(out.outerDiameter, 0.102);
      }
      return out;
    }
    return c;
  });

  const siteAltitudeM = 609.6;
  const railLengthM = 6.096;
  const railElevationDeg = 85;
  const mainAlt = Number(/deploys at ([\d.]+) m/.exec(losses.defaulted.join(' '))?.[1] ?? NaN);
  const vehicle: RocketVehicle = {
    ...parsedVehicle,
    components,
    launchSite: { altitudeM: siteAltitudeM },
  };
  const massRollup = aggregateVehicleMass(vehicle);
  const base = {
    railLength: railLengthM,
    railElevationDeg,
    railAzimuthDeg: 0,
    windAzimuthDeg: 0,
    finCantAngleDeg: 0,
    mainDeployAltitudeAGL: Number.isFinite(mainAlt) ? mainAlt : 300,
  };

  const winds: Record<number, SixDofSimulationResult> = {};
  for (const w of [3, 0, 6]) {
    winds[w] = await simulateFlight(vehicle, motor, { ...base, windSpeedSurface: w });
  }
  const r = winds[3];
  const axialDrag = (r as unknown as { runManifest?: { axialDrag?: string }; manifest?: { axialDrag?: string } }).runManifest?.axialDrag
    ?? (r as unknown as { manifest?: { axialDrag?: string } }).manifest?.axialDrag
    ?? null;
  const last = r.telemetry[r.telemetry.length - 1];

  console.log(`OK B27-BYU-FAR: dry=${massRollup.totalMass.toFixed(3)}kg pad=${(massRollup.totalMass + motor.totalMass).toFixed(3)}kg finish=${vehicle.surfaceFinish} apogee=${r.apogeeAltitude.toFixed(1)}m M=${r.maxMach.toFixed(2)} drag=${String(axialDrag).slice(0, 75)}`);

  const doc = {
    runRecord: 'docs/internal/collegiate-1.0/RUN-RECORD-B27-blind.md',
    engineCommit: '7e2bc1adeb67e11ff5e11b3620823d80baed7a87',
    engineSha256: sha(wasm),
    predictedAt: new Date().toISOString(),
    cases: [
      {
        id: 'B27-BYU-FAR',
        vehicleId: 'B27-BYU-FAR',
        source: 'legomyleg/BYU_Telemetry_HUD',
        siteAltitudeM,
        railLengthM,
        railElevationDeg,
        primary: {
          designFile: 'B27-BYU-FAR/FAR.ork',
          designSha256: sha(rawBytes),
          motorFile: 'motors/AeroTech_O5500X.eng',
          motorSha256: sha(motorText),
          motorDesignation: motor.designation,
          totalImpulseNs: motor.totalImpulse,
          surfaceFinish: vehicle.surfaceFinish ?? null,
          dryMassKg: massRollup.totalMass,
          motorTotalMassKg: motor.totalMass,
          motorPropMassKg: motor.propellantMass,
          padMassKg: massRollup.totalMass + motor.totalMass,
          burnoutMassKg: massRollup.totalMass + (motor.totalMass - motor.propellantMass),
          siteAltitudeM,
          railLengthM,
          railElevationDeg,
          mainDeployM: base.mainDeployAltitudeAGL,
          preSealNotes: [
            'Sole motor in FAR.ork (AeroTech O5500X-PS, cert RASP .eng 21,384 Ns / 16.783 kg); 36 weighed overrides; FAR Mojave 609.6 m ASL, 20 ft rail.',
            ...adjustments,
          ],
          skippedParts: losses.skippedParts,
          importNotes: losses.defaulted,
          apogeeM: r.apogeeAltitude,
          apogeeTimeS: r.apogeeTime,
          maxMach: r.maxMach,
          railExitMps: r.railExitVelocity,
          mainDescentMps: descentRate(r),
          landingDriftM: last ? Math.hypot(last.position.x, last.position.y) : NaN,
          axialDrag,
          apogeeWind0M: winds[0].apogeeAltitude,
          apogeeWind6M: winds[6].apogeeAltitude,
          interval90M: [
            r.apogeeAltitude / (1 + predictionInterval.q95Pct / 100),
            r.apogeeAltitude / (1 + predictionInterval.q05Pct / 100),
          ],
        },
      },
    ],
  };

  writeFileSync('docs/internal/collegiate-1.0/B27-PREDICTIONS.json', JSON.stringify(doc, null, 2) + '\n');
  setTestEngine(null);
}, 120_000);
