/**
 * B15–B22 frozen blind predictions on the v0.16.1 Rust/WASM engine.
 * Reads ONLY the quarantined design inputs (.ork / .eng / .rse) in
 * /tmp/astraea-b15-b22-inputs (or B1522_INPUTS); NEVER opens any sealed
 * outcome file. Writes docs/internal/collegiate-1.0/B15-B22-PREDICTIONS.json,
 * which is committed BEFORE unsealing.
 *
 * Run:
 *   ./node_modules/.bin/vitest run --config scripts/blind-cohort/b15-b22.vitest.config.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const INPUTS = process.env.B1522_INPUTS ?? '/tmp/astraea-b15-b22-inputs';

interface RunVariant {
  designRel: string;
  motorRel: string;
  widenMotorBoreM?: number;
  fixZeroShoulderThickness?: boolean;
  siteAltitudeM?: number;
  railLengthM?: number;
  railElevationDeg?: number;
  siteTemperatureC?: number;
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
  sensitivity?: RunVariant;
}

const CASES: CaseSpec[] = [
  {
    id: 'B15-PSAS-Launch14',
    vehicleId: 'B15-PSAS-Launch14',
    source: 'psas/Launch-14',
    siteAltitudeM: 1380,
    railLengthM: 4.0,
    railElevationDeg: 85,
    primary: {
      designRel: 'B15-PSAS-Launch14/Launch-14.ork',
      motorRel: 'motors/Cesaroni_N2540.rse',
      note: '25 as-manufactured weighed component overrides + ballast/hardware mass components (24.372 kg dry); Brothers OR 1380 m ASL, 4.0 m rail, CTI N2540.',
    },
  },
  {
    id: 'B16-ICL-APEX-I',
    vehicleId: 'B16-ICL-APEX-I',
    source: 'icl-rocketry/art-designs',
    siteAltitudeM: 250,
    railLengthM: 3.0,
    railElevationDeg: 88,
    primary: {
      designRel: 'B16-ICL-APEX-I/APEX.ork',
      motorRel: 'motors/Cesaroni_I216.rse',
      note: 'Pre-flight commit c0885352 (2022-07-02, uncompressed XML .ork); 23 weighed overrides; Fairlie Moor Scotland ~250 m ASL, 3.0 m rail at 2 deg tilt (88 deg), CTI I216-CL.',
    },
    sensitivity: {
      designRel: 'B16-ICL-APEX-I/APEX_29.08.2021.ork',
      motorRel: 'motors/Cesaroni_I216.rse',
      note: 'Earlier 6-pt linearized APEX 29.08.2021.ork variant.',
    },
  },
  {
    id: 'B17-ProjG-DX3-J415W',
    vehicleId: 'B17-ProjG-DX3',
    source: 'proj-g/rocket',
    siteAltitudeM: 100,
    railLengthM: 2.44,
    railElevationDeg: 85,
    primary: {
      designRel: 'B17-ProjG-DX3/dx3.ork',
      motorRel: 'motors/AeroTech_J415W.rse',
      note: 'Madcow DX3 2.6in stage override 1.80 kg dry; 2020-06-27 AeroTech J415W flight.',
    },
  },
  {
    id: 'B18-SpaceConcordia-Arcturus',
    vehicleId: 'B18-SpaceConcordia-Arcturus',
    source: 'spaceconcordia/rocketry-performance',
    siteAltitudeM: 1310,
    railLengthM: 5.486,
    railElevationDeg: 85,
    primary: {
      designRel: 'B18-SpaceConcordia-Arcturus/arcturus_2_0.ork',
      motorRel: 'B18-SpaceConcordia-Arcturus/Cesaroni_M1590.eng',
      note: 'Green River UT (IREC 2015, 1310 m ASL, 18 ft rail); Green River simulation uses CTI M1590-CL.',
    },
    sensitivity: {
      designRel: 'B18-SpaceConcordia-Arcturus/arcturus_2_0.ork',
      motorRel: 'B18-SpaceConcordia-Arcturus/Cesaroni_M1540.eng',
      note: 'Default ORK motor config CTI M1540-IM.',
    },
  },
  {
    id: 'B19-ICL-ASTRA-Mk1',
    vehicleId: 'B19-ICL-ASTRA-Mk1',
    source: 'icl-rocketry/art-designs',
    siteAltitudeM: 50,
    railLengthM: 2.0,
    railElevationDeg: 85,
    primary: {
      designRel: 'B19-ICL-ASTRA-Mk1/ASTRA_11.04.2021.ork',
      motorRel: 'motors/Cesaroni_G54.rse',
      widenMotorBoreM: 0.0291,
      note: 'Unchanged flown .ork (2021-04-11); 22 weighed overrides (0.989 kg dry); motor mount bore widened 26.6->29.1 mm (29 mm entered as OD in .ork); CTI G54-RL, 2.0 m rail.',
    },
  },
  {
    id: 'B20-Northeastern-PTR',
    vehicleId: 'B20-Northeastern-PTR',
    source: 'AIAANortheastern/KarmanSims',
    siteAltitudeM: 50,
    railLengthM: 3.048,
    railElevationDeg: 85,
    primary: {
      designRel: 'B20-Northeastern-PTR/Parachute_Test_V3.6.ork',
      motorRel: 'motors/AeroTech_I435T.rse',
      widenMotorBoreM: 0.0381,
      fixZeroShoulderThickness: true,
      note: 'Exact 4.649 kg stage override; nose aftshoulderthickness 0.0->0.002 m and motor mount bore 36.98->38.1 mm (zero impact on stage override); AeroTech I435T on 10 ft rail.',
    },
  },
  {
    id: 'B21-Hatcher-Phoenix75',
    vehicleId: 'B21-Hatcher-Phoenix75',
    source: 'rlhatcher/rocketry-files',
    siteAltitudeM: 100,
    railLengthM: 3.0,
    railElevationDeg: 85,
    primary: {
      designRel: 'B21-Hatcher-Phoenix75/phoenix-L.ork',
      motorRel: 'motors/AeroTech_L1256WS.rse',
      note: 'Exact 15.300 kg stage override; default 75mm L sim uses AeroTech L1256WS on 3.0 m rail.',
    },
  },
  {
    id: 'B22-Procyon-Vega',
    vehicleId: 'B22-Procyon-Vega',
    source: 'prs2026/Procyon',
    siteAltitudeM: 610,
    railLengthM: 1.829,
    railElevationDeg: 85,
    primary: {
      designRel: 'B22-Procyon-Vega/vega.ork',
      motorRel: 'motors/AeroTech_H148R.rse',
      note: '8 overrides (0.959 kg stage override); Simulation 6 at 609.6 m ASL, 6 ft rail, AeroTech H148R.',
    },
  },
];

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

async function runVariant(v: RunVariant, c: CaseSpec) {
  const designPath = join(INPUTS, v.designRel);
  const rawBytes = readFileSync(designPath);
  const preNotes: string[] = [];
  if (v.note) preNotes.push(v.note);

  let parseBytes: Uint8Array = new Uint8Array(rawBytes);
  const isZip = rawBytes.length >= 2 && rawBytes[0] === 0x50 && rawBytes[1] === 0x4b;
  if (!isZip || v.fixZeroShoulderThickness) {
    let xml = readOrkXml(designPath);
    if (!isZip) {
      preNotes.push('wrapped plain uncompressed XML .ork in zip container for parseOrkFileWithReport');
    }
    if (v.fixZeroShoulderThickness) {
      xml = xml.replace(/<aftshoulderthickness>0(?:\.0+)?<\/aftshoulderthickness>/g, '<aftshoulderthickness>0.002</aftshoulderthickness>');
      preNotes.push('sanitized zero nose aftshoulderthickness 0.0 -> 0.002 m');
    }
    parseBytes = await zipXml(xml);
  }

  let motorText = readFileSync(join(INPUTS, v.motorRel), 'utf8');
  const motorSha = sha(motorText);
  if (!v.motorRel.endsWith('.rse') && !motorText.trimStart().startsWith('<')) {
    // Some community .eng files put a bare "Time Thrust" label line above the RASP header without a ';' comment prefix.
    const lines = motorText.split(/\r?\n/);
    if (lines[0] && /^\s*Time\s+Thrust\s*$/i.test(lines[0])) {
      motorText = '; ' + lines[0] + '\n' + lines.slice(1).join('\n');
      preNotes.push('commented bare leading "Time Thrust" header line in RASP .eng file');
    }
  }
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
    launchSite: {
      altitudeM: siteAltitudeM,
      ...(v.siteTemperatureC !== undefined ? { temperatureC: v.siteTemperatureC } : {}),
    },
  };
  const massRollup = aggregateVehicleMass(vehicle);

  const base = {
    railLength: railLengthM,
    railElevationDeg,
    railAzimuthDeg: 0,
    windAzimuthDeg: 0,
    finCantAngleDeg: 0,
    mainDeployAltitudeAGL: Number.isFinite(mainAlt) ? mainAlt : 300,
    ...(v.siteTemperatureC !== undefined ? { launchSiteTemperatureC: v.siteTemperatureC } : {}),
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
    motorSha256: motorSha,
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
    siteTemperatureC: v.siteTemperatureC ?? null,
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

it('B15-B22 frozen blind predictions on v0.16.1 WASM engine', async () => {
  const wasmPath = fileURLToPath(new URL('../../src/engine/astraea_engine.wasm', import.meta.url));
  const wasm = readFileSync(wasmPath);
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
      console.log(`OK ${c.id}: dry=${Number(p.dryMassKg).toFixed(3)}kg pad=${Number(p.padMassKg).toFixed(3)}kg apogee=${Number(p.apogeeM).toFixed(0)}m M=${Number(p.maxMach).toFixed(2)} drag=${String(p.axialDrag).slice(0, 80)}`);
    } catch (err) {
      row.primary = { failure: (err as Error).message };
      console.log(`FAIL ${c.id}: ${(err as Error).message}`);
    }
    if (c.sensitivity) {
      try {
        row.sensitivity = await runVariant(c.sensitivity, c);
        const s = row.sensitivity as Record<string, unknown>;
        console.log(`  SENS ${c.id}: dry=${Number(s.dryMassKg).toFixed(3)}kg pad=${Number(s.padMassKg).toFixed(3)}kg apogee=${Number(s.apogeeM).toFixed(0)}m M=${Number(s.maxMach).toFixed(2)} drag=${String(s.axialDrag).slice(0, 80)}`);
      } catch (err) {
        row.sensitivity = { failure: (err as Error).message };
        console.log(`  SENS FAIL ${c.id}: ${(err as Error).message}`);
      }
    }
    out.push(row);
  }

  const doc = {
    runRecord: 'docs/internal/collegiate-1.0/RUN-RECORD-B15-B22-blind.md',
    engineVersion: '0.16.1',
    engineSha256: sha(wasm),
    predictedAt: new Date().toISOString(),
    cases: out,
  };
  writeFileSync('docs/internal/collegiate-1.0/B15-B22-PREDICTIONS.json', JSON.stringify(doc, null, 2) + '\n');
  setTestEngine(null);
}, 300_000);
