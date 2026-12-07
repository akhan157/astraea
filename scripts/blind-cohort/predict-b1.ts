/**
 * B1 predictions (run record RUN-RECORD-B1-und-arc-blind.md). Reads only the
 * design inputs and the motor curve; never the sealed outcome files. Writes
 * docs/internal/collegiate-1.0/B1-PREDICTIONS.json, which is committed before
 * scoring. Run: B1_ROOT=~/rocketry-data/quarantine/und-arc-2023 pnpm exec vitest run --config scripts/blind-cohort/b1.vitest.config.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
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

const ROOT = process.env.B1_ROOT!;
const CASES = [
  { id: 'B1-FRR', primary: 'NASA_Rocket_FRR_L1420_Nose_Shift.ork', sensitivity: 'NASA_Rocket_V3_L1420.ork', siteM: 254 },
  { id: 'B1-FS2', primary: 'NASA_Rocket_V3_L1420.ork', sensitivity: 'NASA_Rocket_V4_L1420.ork', siteM: 254 },
  { id: 'B1-NSL', primary: 'NASA_Rocket_V3_L1420.ork', sensitivity: 'NASA_Rocket_V4_L1420.ork', siteM: 183 },
];

/** Mean descent speed between 120 m and 30 m AGL, least squares on the descending samples. */
function descentRate(r: SixDofSimulationResult): number {
  const apex = r.telemetry.findIndex((p) => p.time >= r.apogeeTime);
  const pts = r.telemetry.slice(Math.max(0, apex)).filter((p) => p.position.z <= 120 && p.position.z >= 30);
  if (pts.length < 2) return NaN;
  const n = pts.length, mt = pts.reduce((a, p) => a + p.time, 0) / n, mz = pts.reduce((a, p) => a + p.position.z, 0) / n;
  const slope = pts.reduce((a, p) => a + (p.time - mt) * (p.position.z - mz), 0) / pts.reduce((a, p) => a + (p.time - mt) ** 2, 0);
  return -slope;
}

it('B1 frozen predictions', async () => {
  const wasmPath = fileURLToPath(new URL('../../src/engine/astraea_engine.wasm', import.meta.url));
  const wasm = readFileSync(wasmPath);
  const engine = await instantiateEngine(wasm);
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
  const engFile = readdirSync(join(ROOT, 'motor')).find((f) => f.endsWith('.eng'))!;
  const engText = readFileSync(join(ROOT, 'motor', engFile), 'utf8');
  const motor = parseRaspEng(engText);
  const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
  const out: Record<string, unknown>[] = [];
  for (const c of CASES) {
    const row: Record<string, unknown> = { id: c.id, design: c.primary, sensitivityDesign: c.sensitivity, siteAltitudeM: c.siteM };
    for (const [label, file] of [['primary', c.primary], ['sensitivity', c.sensitivity]] as const) {
      try {
        const bytes = readFileSync(join(ROOT, 'inputs', file));
        const { vehicle, losses } = await parseOrkFileWithReport(new Uint8Array(bytes));
        const mainAlt = Number(/deploys at ([\d.]+) m/.exec(losses.defaulted.join(' '))?.[1] ?? NaN);
        const v: RocketVehicle = { ...vehicle, launchSite: { altitudeM: c.siteM } };
        const base = { railLength: 3.66, railElevationDeg: 85, railAzimuthDeg: 0, windAzimuthDeg: 0, finCantAngleDeg: 0, mainDeployAltitudeAGL: Number.isFinite(mainAlt) ? mainAlt : 300 };
        const winds: Record<string, SixDofSimulationResult> = {};
        for (const w of [3, 0, 6]) winds[w] = await simulateFlight(v, motor, { ...base, windSpeedSurface: w });
        const r = winds[3];
        row[label] = {
          designSha256: sha(bytes), skippedParts: losses.skippedParts, importNotes: losses.defaulted,
          mainDeployM: base.mainDeployAltitudeAGL,
          apogeeM: r.apogeeAltitude, apogeeTimeS: r.apogeeTime, maxMach: r.maxMach, railExitMps: r.railExitVelocity,
          mainDescentMps: descentRate(r), axialDrag: (r as unknown as { manifest?: { axialDrag?: string } }).manifest?.axialDrag ?? null,
          apogeeWind0M: winds[0].apogeeAltitude, apogeeWind6M: winds[6].apogeeAltitude,
          interval90M: [r.apogeeAltitude / (1 + predictionInterval.q95Pct / 100), r.apogeeAltitude / (1 + predictionInterval.q05Pct / 100)],
        };
      } catch (err) {
        row[label] = { failure: (err as Error).message };
      }
    }
    out.push(row);
  }
  const doc = {
    runRecord: 'docs/internal/collegiate-1.0/RUN-RECORD-B1-und-arc-blind.md',
    engineSha256: sha(wasm),
    motor: { file: engFile, sha256: sha(engText), designation: motor.designation, totalImpulseNs: motor.totalImpulse, source: 'ThrustCurve.org simfile 5f4294d20002e90000000471 (user-contributed RASP)' },
    predictedAt: new Date().toISOString(),
    cases: out,
  };
  writeFileSync('docs/internal/collegiate-1.0/B1-PREDICTIONS.json', JSON.stringify(doc, null, 2));
  setTestEngine(null);
}, 300_000);
