/**
 * B23–B26 frozen blind predictions on the EXACT PUBLISHED v0.16.1 WASM binary
 * (SHA-256 9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8,
 * matching both the live GitHub Release v0.16.1 Linux .deb and astraea-5e2.pages.dev).
 *
 * Reads ONLY quarantined design inputs (.ork / .eng / .rse) in
 * /tmp/astraea-b23-b26-inputs (or B2326_INPUTS); NEVER opens any sealed
 * outcome file. Writes docs/internal/collegiate-1.0/B23-B26-PREDICTIONS.json,
 * which is committed BEFORE unsealing.
 *
 * Run:
 *   ./node_modules/.bin/vitest run --config scripts/blind-cohort/b23-b26.vitest.config.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import JSZip from 'jszip';
import { it } from 'vitest';
import { instantiateEngine } from '../../src/engine/core';
import { setTestEngine, type EngineInvoke } from '../../src/engine';
import { parseOrkFileWithReport } from '../../src/formats/orkParser';
import { parseRaspEng, parseRseXml } from '../../src/formats/engParser';
import { aggregateVehicleMass } from '../../src/core/mass';
import { simulateFlight } from '../../src/tauri/bridge';
import { predictionInterval } from '../../src/console/data/predictionInterval.generated';
import type { RocketVehicle } from '../../src/core/types';
import type { SixDofSimulationResult } from '../../src/sim/sixDofSimulator';

const INPUTS = process.env.B2326_INPUTS ?? '/tmp/astraea-b23-b26-inputs';
const PUBLISHED_WASM_PATH = process.env.B2326_WASM ?? '/tmp/astraea-v0.16.1-published.wasm';
const EXPECTED_WASM_SHA256 = '9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8';

interface RunVariant {
  designRel: string;
  motorRel: string;
  widenMotorBoreM?: number;
  fixZeroBodyTubeThickness?: boolean;
  siteAltitudeM?: number;
  railLengthM?: number;
  railElevationDeg?: number;
  note?: string;
}

interface CaseSpec {
  id: string;
  vehicleId: string;
  source: string;
  siteAltitudeM: number;
  railLengthM: number;
  railElevationDeg: number;
  primary: RunVariant;
}

const CASES: CaseSpec[] = [
  {
    id: 'B23-ITBA-Aconcagua',
    vehicleId: 'B23-ITBA-Aconcagua',
    source: 'vnemegabriel/CFD-ITBA-ROCKETRY',
    siteAltitudeM: 890.0,
    railLengthM: 5.2,
    railElevationDeg: 88,
    primary: {
      designRel: 'B23-ITBA-Aconcagua/Aconcagua.ork',
      motorRel: 'motors/AeroTech_O5500X.eng',
      note: 'Sole motor in Aconcagua.ork (AeroTech O5500X-PS, official cert RASP .eng 21,384 Ns / 16.783 kg), explicitly paired with AconcaguaIREC_TeleMega.csv in cdFlight.py; 19 weighed overrides; Midland TX 890 m ASL, 5.2 m rail at 2 deg tilt.',
    },
  },
  {
    id: 'B24-UTRGV-Itzamina',
    vehicleId: 'B24-UTRGV-Itzamina',
    source: 'Lmx154/RL-RocketPy-Notebook',
    siteAltitudeM: 392.9,
    railLengthM: 6.096,
    railElevationDeg: 84,
    primary: {
      designRel: 'B24-UTRGV-Itzamina/Lonestar_2026_Itzamina.ork',
      motorRel: 'B24-UTRGV-Itzamina/AeroTech_M2500T.eng',
      note: 'Sole motor in Lonestar_2026_Itzamina.ork (AeroTech M2500T, repo .eng), paired in same folder with BlRv_SN2487 BlueRaven CSV; 26 weighed overrides; Seymour TX 392.9 m ASL, 20 ft rail at 6 deg tilt.',
    },
  },
  {
    id: 'B25-PSP-DarkMatter2',
    vehicleId: 'B25-PSP-DarkMatter',
    source: 'PSP-High-Altitude/OpenRocket-Files',
    siteAltitudeM: 216.1,
    railLengthM: 2.438,
    railElevationDeg: 85,
    primary: {
      designRel: 'B25-PSP-DarkMatter2/DarkMatter2.ork',
      motorRel: 'motors/AeroTech_M1340W.eng',
      fixZeroBodyTubeThickness: true,
      note: 'Sole motor in DarkMatter2.ork (AeroTech M1340W), stage override 14.515 kg / CG 1.4605 m (zero bodytube wall thickness 0.0->0.002 m under stage override; zero mass/CG/OD impact), paired with DM2-2023-04-15 Altus Metrum CSV; Indiana Rocketry 216.1 m ASL, 8 ft rail.',
    },
  },
  {
    id: 'B25-PSP-DarkMatter3',
    vehicleId: 'B25-PSP-DarkMatter',
    source: 'PSP-High-Altitude/OpenRocket-Files',
    siteAltitudeM: 216.1,
    railLengthM: 2.438,
    railElevationDeg: 85,
    primary: {
      designRel: 'B25-PSP-DarkMatter2/DarkMatter3.ork',
      motorRel: 'motors/AeroTech_M1340W.eng',
      fixZeroBodyTubeThickness: true,
      note: 'Second flight of PSP DarkMatter airframe (DM3, sole motor AeroTech M1340W), stage override 14.515 kg (zero bodytube wall thickness 0.0->0.002 m under stage override; zero mass/CG/OD impact), paired with DM3-2023-11-12 Altus Metrum CSV; Indiana Rocketry 216.1 m ASL, 8 ft rail.',
    },
  },
  {
    id: 'B26-GreenEggs',
    vehicleId: 'B26-GreenEggs',
    source: 'boulaetans/numericalrocketry',
    siteAltitudeM: 512.0,
    railLengthM: 0.9144,
    railElevationDeg: 85,
    primary: {
      designRel: 'B26-GreenEggs/green_eggs_openrocket_design.ork',
      motorRel: 'B26-GreenEggs/estes_c11.eng',
      note: 'Sole motor in green_eggs_openrocket_design.ork (Estes C11-5, repo .eng), paired with green_eggs_real_flight_raw.csv (EasyMini 2); 6 weighed overrides + EasyMini/battery; Riverside CA 512 m ASL, 36 in rod.',
    },
  },
];

function sanitizeVehicle(raw: RocketVehicle, v: RunVariant): { vehicle: RocketVehicle; adjustments: string[] } {
  const adjustments: string[] = [];
  let seenMain = false;
  let seenDrogue = false;
  const components = raw.components.map((c: any) => {
    if (c.type === 'masscomponent' && !(c.mass > 0)) {
      adjustments.push(`zero-mass masscomponent '${c.name}' -> 1e-6 kg`);
      return { ...c, mass: 1e-6 };
    }
    if (c.type === 'parachute') {
      const out = !(c.mass > 0) ? { ...c, mass: 1e-6 } : { ...c };
      if (!(c.mass > 0)) adjustments.push(`zero-mass parachute '${c.name}' -> 1e-6 kg`);
      if (out.deployRole === 'main') {
        if (!seenMain) seenMain = true;
        else {
          adjustments.push(`secondary main parachute '${c.name}' role unset`);
          out.deployRole = undefined;
        }
      } else if (out.deployRole === 'drogue') {
        if (!seenDrogue) seenDrogue = true;
        else {
          adjustments.push(`secondary drogue parachute '${c.name}' role unset`);
          out.deployRole = undefined;
        }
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
      if (v.widenMotorBoreM && out.isMotorMount && out.innerDiameter < v.widenMotorBoreM) {
        adjustments.push(`motor mount '${c.name}' bore ${(out.innerDiameter * 1000).toFixed(2)} -> ${(v.widenMotorBoreM * 1000).toFixed(1)} mm`);
        out.innerDiameter = v.widenMotorBoreM;
        out.outerDiameter = Math.max(out.outerDiameter, v.widenMotorBoreM + 0.003);
      }
      return out;
    }
    return c;
  });
  return { vehicle: { ...raw, components }, adjustments };
}

function descentRate(r: SixDofSimulationResult): number {
  const apIdx = r.telemetry.reduce((best, p, i, arr) => (p.position.z > arr[best].position.z ? i : best), 0);
  const pts = r.telemetry.slice(apIdx).filter((p) => p.position.z <= 120 && p.position.z >= 30);
  if (pts.length < 2) return NaN;
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.time, 0) / n;
  const mz = pts.reduce((a, p) => a + p.position.z, 0) / n;
  const denom = pts.reduce((a, p) => a + (p.time - mt) ** 2, 0);
  if (denom <= 0) return NaN;
  const slope = pts.reduce((a, p) => a + (p.time - mt) * (p.position.z - mz), 0) / denom;
  return -slope;
}

function landingDrift(r: SixDofSimulationResult): number {
  const last = r.telemetry[r.telemetry.length - 1];
  if (!last) return NaN;
  return Math.hypot(last.position.x, last.position.y);
}

const sha = (b: Buffer | string | Uint8Array) => createHash('sha256').update(b).digest('hex');

function readOrkXml(filePath: string): string {
  const b = readFileSync(filePath);
  if (b[0] === 0x50 && b[1] === 0x4b) {
    return execFileSync('unzip', ['-p', filePath, 'rocket.ork'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  }
  return b.toString('utf8');
}

async function zipXml(xml: string): Promise<Uint8Array> {
  const z = new JSZip();
  z.file('rocket.ork', xml);
  return z.generateAsync({ type: 'uint8array' });
}

async function runVariant(v: RunVariant, c: CaseSpec) {
  const designPath = join(INPUTS, v.designRel);
  const rawBytes = readFileSync(designPath);
  const preNotes: string[] = [];
  if (v.note) preNotes.push(v.note);

  let parseBytes: Uint8Array = new Uint8Array(rawBytes);
  const isZip = rawBytes.length >= 2 && rawBytes[0] === 0x50 && rawBytes[1] === 0x4b;
  if (!isZip || v.fixZeroBodyTubeThickness) {
    let xml = readOrkXml(designPath);
    if (!isZip) {
      preNotes.push('wrapped plain uncompressed XML .ork in zip container (XML byte-identical)');
    }
    if (v.fixZeroBodyTubeThickness) {
      xml = xml.replace(/(<bodytube>[\s\S]*?)<thickness>0(?:\.0+)?<\/thickness>/g, '$1<thickness>0.002</thickness>');
      preNotes.push('sanitized zero bodytube wall thickness 0.0 -> 0.002 m under stage mass/CG override');
    }
    parseBytes = await zipXml(xml);
  }

  const motorText = readFileSync(join(INPUTS, v.motorRel), 'utf8');
  const motor = v.motorRel.endsWith('.rse') || motorText.trimStart().startsWith('<')
    ? parseRseXml(motorText)
    : parseRaspEng(motorText);

  const { vehicle: parsedVehicle, losses } = await parseOrkFileWithReport(parseBytes);
  const { vehicle: sanitized, adjustments } = sanitizeVehicle(parsedVehicle, v);
  const siteAltitudeM = v.siteAltitudeM ?? c.siteAltitudeM;
  const railLengthM = v.railLengthM ?? c.railLengthM;
  const railElevationDeg = v.railElevationDeg ?? c.railElevationDeg;
  const mainAlt = Number(/deploys at ([\d.]+) m/.exec(losses.defaulted.join(' '))?.[1] ?? NaN);

  const vehicle: RocketVehicle = {
    ...sanitized,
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

  return {
    designFile: v.designRel,
    designSha256: sha(rawBytes),
    motorFile: v.motorRel,
    motorSha256: sha(motorText),
    motorDesignation: motor.designation,
    totalImpulseNs: motor.totalImpulse,
    dryMassKg: massRollup.totalMass,
    motorTotalMassKg: motor.totalMass,
    motorPropMassKg: motor.propellantMass,
    padMassKg: massRollup.totalMass + motor.totalMass,
    burnoutMassKg: massRollup.totalMass + (motor.totalMass - motor.propellantMass),
    siteAltitudeM,
    railLengthM,
    railElevationDeg,
    mainDeployM: base.mainDeployAltitudeAGL,
    preSealNotes: [...preNotes, ...adjustments],
    skippedParts: losses.skippedParts,
    importNotes: losses.defaulted,
    apogeeM: r.apogeeAltitude,
    apogeeTimeS: r.apogeeTime,
    maxMach: r.maxMach,
    railExitMps: r.railExitVelocity,
    mainDescentMps: descentRate(r),
    landingDriftM: landingDrift(r),
    axialDrag,
    apogeeWind0M: winds[0].apogeeAltitude,
    apogeeWind6M: winds[6].apogeeAltitude,
    interval90M: [
      r.apogeeAltitude / (1 + predictionInterval.q95Pct / 100),
      r.apogeeAltitude / (1 + predictionInterval.q05Pct / 100),
    ],
  };
}

it('B23-B26 frozen blind predictions on exact published v0.16.1 WASM binary', async () => {
  const wasm = readFileSync(PUBLISHED_WASM_PATH);
  const wasmSha = sha(wasm);
  if (wasmSha !== EXPECTED_WASM_SHA256) {
    throw new Error(`Published v0.16.1 WASM SHA-256 mismatch: ${wasmSha} !== ${EXPECTED_WASM_SHA256}`);
  }
  const engine = await instantiateEngine(wasm);
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);

  const out: Record<string, unknown>[] = [];
  for (const c of CASES) {
    const row: Record<string, unknown> = {
      id: c.id,
      vehicleId: c.vehicleId,
      source: c.source,
      siteAltitudeM: c.siteAltitudeM,
      railLengthM: c.railLengthM,
      railElevationDeg: c.railElevationDeg,
    };
    try {
      row.primary = await runVariant(c.primary, c);
      const p = row.primary as Record<string, unknown>;
      console.log(`OK ${c.id}: dry=${Number(p.dryMassKg).toFixed(3)}kg pad=${Number(p.padMassKg).toFixed(3)}kg apogee=${Number(p.apogeeM).toFixed(1)}m M=${Number(p.maxMach).toFixed(2)} drag=${String(p.axialDrag).slice(0, 75)}`);
    } catch (err) {
      row.primary = { failure: (err as Error).message };
      console.log(`FAIL ${c.id}: ${(err as Error).message}`);
    }
    out.push(row);
  }

  const doc = {
    runRecord: 'docs/internal/collegiate-1.0/RUN-RECORD-B23-B26-blind.md',
    engineVersion: '0.16.1',
    engineSource: 'https://astraea-5e2.pages.dev/assets/astraea_engine-P2IuejSI.wasm (identical to GitHub Release v0.16.1 Astraea.Workstation_0.16.1_amd64.deb)',
    engineSha256: wasmSha,
    predictedAt: new Date().toISOString(),
    cases: out,
  };
  writeFileSync('docs/internal/collegiate-1.0/B23-B26-PREDICTIONS.json', JSON.stringify(doc, null, 2) + '\n');
  setTestEngine(null);
}, 300_000);
