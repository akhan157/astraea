/**
 * B2–B6 frozen blind predictions (run record RUN-RECORD-B2-B6-blind.md).
 * Reads ONLY the quarantined design inputs (.ork) and motor curves (.eng);
 * NEVER opens any sealed outcome file. Writes
 * docs/internal/collegiate-1.0/B2-B6-PREDICTIONS.json, which is committed
 * BEFORE unsealing.
 *
 * Run:
 *   B26_ROOT=~/rocketry-data/quarantine/cohort-b2-b6 \
 *     ./node_modules/.bin/vitest run --config scripts/blind-cohort/b2-b6.vitest.config.mjs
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
import { simulateFlight } from '../../src/tauri/bridge';
import { predictionInterval } from '../../src/console/data/predictionInterval.generated';
import type { RocketVehicle } from '../../src/core/types';
import type { SixDofSimulationResult } from '../../src/sim/sixDofSimulator';

const ROOT = process.env.B26_ROOT!;

interface CaseSpec {
  id: string;
  vehicleId: string;
  source: string;
  primaryDesign: string;
  sensitivityDesign?: string;
  primaryMotor: string;
  sensitivityMotor?: string;
  siteAltitudeM: number;
  railLengthM: number;
  railElevationDeg: number;
}

const CASES: CaseSpec[] = [
  {
    id: 'B2-Hyperion-II',
    vehicleId: 'B2-Hyperion-II',
    source: 'burnoutlabs/Hyperion-II',
    primaryDesign: 'inputs/B2-Hyperion-II/hyperion_II_v3.ork',
    sensitivityDesign: 'inputs/B2-Hyperion-II/hyperion_II_v2.ork',
    primaryMotor: 'motors/Cesaroni_M2505.eng',
    siteAltitudeM: 295,
    railLengthM: 5.18,
    railElevationDeg: 90,
  },
  {
    id: 'B3-UND-SLI-2024-FS1',
    vehicleId: 'B3-UND-SLI-2024-Full',
    source: 'UND-ARC/Nasa-SLI-2024',
    primaryDesign: 'inputs/B3-UND-SLI-2024-Full/2024_NASA_L1420.ork',
    sensitivityDesign: 'inputs/B3-UND-SLI-2024-Full/2024_NASA_L1420_Emergency.ork',
    primaryMotor: 'motors/AeroTech_L1420R.eng',
    siteAltitudeM: 254,
    railLengthM: 3.05,
    railElevationDeg: 85,
  },
  {
    id: 'B3-UND-SLI-2024-NSL',
    vehicleId: 'B3-UND-SLI-2024-Full',
    source: 'UND-ARC/Nasa-SLI-2024',
    primaryDesign: 'inputs/B3-UND-SLI-2024-Full/2024_NASA_L1420.ork',
    sensitivityDesign: 'inputs/B3-UND-SLI-2024-Full/2024_NASA_L1420_Emergency.ork',
    primaryMotor: 'motors/AeroTech_L1420R.eng',
    siteAltitudeM: 177,
    railLengthM: 3.05,
    railElevationDeg: 85,
  },
  {
    id: 'B4-UND-SLI-2024-Scale',
    vehicleId: 'B4-UND-SLI-2024-Scale',
    source: 'UND-ARC/Nasa-SLI-2024',
    primaryDesign: 'inputs/B4-UND-SLI-2024-Scale/2024_NASA_L1420_Scale.ork',
    primaryMotor: 'motors/AeroTech_H268R.eng',
    sensitivityMotor: 'motors/AeroTech_H219T.eng',
    siteAltitudeM: 254,
    railLengthM: 3.05,
    railElevationDeg: 90,
  },
  {
    id: 'B5-UND-IREC-2024',
    vehicleId: 'B5-UND-IREC-2024',
    source: 'UND-ARC/IREC-ARC-2024',
    primaryDesign: 'inputs/B5-UND-IREC-2024/2024_IREC_30k_updated.ork',
    sensitivityDesign: 'inputs/B5-UND-IREC-2024/2024_IREC_30k_V2.ork',
    primaryMotor: 'motors/AeroTech_N3300R.eng',
    siteAltitudeM: 1400.6,
    railLengthM: 5.18,
    railElevationDeg: 90,
  },
  {
    id: 'B6-OSU-Nomad-Test',
    vehicleId: 'B6-OSU-BSLI-Nomad',
    source: 'osu-bsli/irec',
    primaryDesign: 'inputs/B6-OSU-BSLI-Nomad/IREC_4.22.26.ork',
    primaryMotor: 'inputs/B6-OSU-BSLI-Nomad/WW_4.22.26_OM_.eng',
    siteAltitudeM: 890,
    railLengthM: 3.96,
    railElevationDeg: 90,
  },
  {
    id: 'B6-OSU-Nomad-IREC',
    vehicleId: 'B6-OSU-BSLI-Nomad',
    source: 'osu-bsli/irec',
    primaryDesign: 'inputs/B6-OSU-BSLI-Nomad/IREC_4.22.26.ork',
    primaryMotor: 'inputs/B6-OSU-BSLI-Nomad/WW_4.22.26_OM_.eng',
    siteAltitudeM: 890,
    railLengthM: 3.96,
    railElevationDeg: 90,
  },
];

/** Mean descent speed between 120 m and 30 m AGL, least squares on descending samples. */
function descentRate(r: SixDofSimulationResult): number {
  const apex = r.telemetry.findIndex((p) => p.time >= r.apogeeTime);
  const pts = r.telemetry.slice(Math.max(0, apex)).filter((p) => p.position.z <= 120 && p.position.z >= 30);
  if (pts.length < 2) return NaN;
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.time, 0) / n;
  const mz = pts.reduce((a, p) => a + p.position.z, 0) / n;
  const slope = pts.reduce((a, p) => a + (p.time - mt) * (p.position.z - mz), 0) / pts.reduce((a, p) => a + (p.time - mt) ** 2, 0);
  return -slope;
}

function landingDrift(r: SixDofSimulationResult): number {
  const last = r.telemetry[r.telemetry.length - 1];
  if (!last) return NaN;
  return Math.hypot(last.position.x, last.position.y);
}

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

async function runCase(designRel: string, motorRel: string, c: CaseSpec) {
  const bytes = readFileSync(join(ROOT, designRel));
  const engText = readFileSync(join(ROOT, motorRel), 'utf8');
  const motor = parseRaspEng(engText);
  const { vehicle, losses } = await parseOrkFileWithReport(new Uint8Array(bytes));
  const mainAlt = Number(/deploys at ([\d.]+) m/.exec(losses.defaulted.join(' '))?.[1] ?? NaN);
  const v: RocketVehicle = { ...vehicle, launchSite: { altitudeM: c.siteAltitudeM } };
  const base = {
    railLength: c.railLengthM,
    railElevationDeg: c.railElevationDeg,
    railAzimuthDeg: 0,
    windAzimuthDeg: 0,
    finCantAngleDeg: 0,
    mainDeployAltitudeAGL: Number.isFinite(mainAlt) ? mainAlt : 300,
  };
  const winds: Record<number, SixDofSimulationResult> = {};
  for (const w of [3, 0, 6]) {
    winds[w] = await simulateFlight(v, motor, { ...base, windSpeedSurface: w });
  }
  const r = winds[3];
  return {
    designFile: designRel,
    designSha256: sha(bytes),
    motorFile: motorRel,
    motorSha256: sha(engText),
    motorDesignation: motor.designation,
    totalImpulseNs: motor.totalImpulse,
    skippedParts: losses.skippedParts,
    importNotes: losses.defaulted,
    mainDeployM: base.mainDeployAltitudeAGL,
    apogeeM: r.apogeeAltitude,
    apogeeTimeS: r.apogeeTime,
    maxMach: r.maxMach,
    railExitMps: r.railExitVelocity,
    mainDescentMps: descentRate(r),
    landingDriftM: landingDrift(r),
    axialDrag: (r as unknown as { manifest?: { axialDrag?: string } }).manifest?.axialDrag ?? null,
    apogeeWind0M: winds[0].apogeeAltitude,
    apogeeWind6M: winds[6].apogeeAltitude,
    interval90M: [
      r.apogeeAltitude / (1 + predictionInterval.q95Pct / 100),
      r.apogeeAltitude / (1 + predictionInterval.q05Pct / 100),
    ],
  };
}

it('B2-B6 frozen predictions', async () => {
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
      row.primary = await runCase(c.primaryDesign, c.primaryMotor, c);
    } catch (err) {
      row.primary = { failure: (err as Error).message };
    }
    if (c.sensitivityDesign || c.sensitivityMotor) {
      try {
        row.sensitivity = await runCase(c.sensitivityDesign ?? c.primaryDesign, c.sensitivityMotor ?? c.primaryMotor, c);
      } catch (err) {
        row.sensitivity = { failure: (err as Error).message };
      }
    }
    out.push(row);
  }

  const doc = {
    runRecord: 'docs/internal/collegiate-1.0/RUN-RECORD-B2-B6-blind.md',
    engineSha256: sha(wasm),
    predictedAt: new Date().toISOString(),
    cases: out,
  };
  writeFileSync('docs/internal/collegiate-1.0/B2-B6-PREDICTIONS.json', JSON.stringify(doc, null, 2));
  setTestEngine(null);
}, 300_000);
