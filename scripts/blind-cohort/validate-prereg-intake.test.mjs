import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyTelemetryCandidate,
  collectPriorTelemetryHashes,
  sha256Buffer,
  validatePreregIntake,
} from './validate-prereg-intake.mjs';

const VALID_HARDWARE_CSV = [
  'time_s,altitude_m',
  ...Array.from({ length: 30 }, (_, i) => `${(i * 0.2).toFixed(1)},${(i * 15).toFixed(1)}`),
].join('\n');

const OPENROCKET_SIM_CSV = [
  '# OpenRocket 23.09 simulation export',
  '# Event LAUNCH occurred at t=0 seconds',
  'Time (s),Altitude (m),Vertical velocity (m/s),Angle of attack (°),Stability margin calibers,Drag coefficient',
  ...Array.from({ length: 30 }, (_, i) => `${(i * 0.2).toFixed(1)},${(i * 20).toFixed(1)},50,0,2.1,0.45`),
].join('\n');

const STANDBY_ZERO_LAUNCH_CSV = [
  'Flight_Time_(s),Baro_Altitude_AGL_(feet)',
  ...Array.from({ length: 40 }, (_, i) => `${(i * 0.5).toFixed(1)},${(0.3 * Math.sin(i)).toFixed(2)}`),
].join('\n');

describe('validate-prereg-intake (outcome-blind pre-registration guard)', () => {
  it('accepts a clean hardware flight log and stays strictly outcome-blind', () => {
    const buf = Buffer.from(VALID_HARDWARE_CSV, 'utf8');
    const report = validatePreregIntake([{ id: 'CAND-1', fileName: 'flight1.csv', buffer: buf }]);
    expect(report.ok).toBe(true);
    expect(report.outcomeBlind).toBe(true);
    expect(report.passed).toBe(1);
    expect(report.rejected).toBe(0);
    expect(report.entries[0].telemetrySha256).toBe(sha256Buffer(buf));
    // Outcome-blindness: serialized report must NEVER contain the peak altitude (435 m)
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('435');
  });

  it('rejects OpenRocket simulation CSVs by comments, single simulator column, and filename independently', () => {
    const byCommentsOnly = classifyTelemetryCandidate({
      fileName: 'mystery.csv',
      buffer: Buffer.from(`# OpenRocket 23.09 simulation export\n${VALID_HARDWARE_CSV}`, 'utf8'),
    });
    expect(byCommentsOnly.rejections.some((r) => r.code === 'simulator-csv')).toBe(true);

    const bySingleSimColumn = classifyTelemetryCandidate({
      fileName: 'mystery.csv',
      buffer: Buffer.from([
        'time_s,altitude_m,Drag coefficient',
        ...Array.from({ length: 20 }, (_, i) => `${(i * 0.2).toFixed(1)},${(i * 15).toFixed(1)},0.45`),
      ].join('\n'), 'utf8'),
    });
    expect(bySingleSimColumn.rejections.some((r) => r.code === 'simulator-csv')).toBe(true);

    const byFullOpenRocket = classifyTelemetryCandidate({
      fileName: 'mystery.csv',
      buffer: Buffer.from(OPENROCKET_SIM_CSV, 'utf8'),
    });
    expect(byFullOpenRocket.rejections.some((r) => r.code === 'simulator-csv')).toBe(true);

    const byFilename = classifyTelemetryCandidate({
      fileName: '01_rocket-or-export.csv',
      buffer: Buffer.from(VALID_HARDWARE_CSV, 'utf8'),
    });
    expect(byFilename.rejections.some((r) => r.code === 'simulator-csv')).toBe(true);
  });

  it('rejects unrecognized non-telemetry headers, blank numeric cells in standby logs, and single-spike standby logs', () => {
    // Non-telemetry CSV must NOT fall through to headerless altitude parsing
    const tempOnly = classifyTelemetryCandidate({
      fileName: 'thermistor.csv',
      buffer: Buffer.from([
        'time_s,temperature_c',
        ...Array.from({ length: 25 }, (_, i) => `${(i * 0.5).toFixed(1)},${(20 + i * 2).toFixed(1)}`),
      ].join('\n'), 'utf8'),
    });
    expect(tempOnly.rejections.some((r) => r.code === 'unrecognized-header')).toBe(true);

    // Constant 100 m standby log with one blank altitude cell must NOT coerce '' -> 0
    const blankCellStandby = classifyTelemetryCandidate({
      fileName: 'blank-standby.csv',
      buffer: Buffer.from([
        'time_s,altitude_m',
        ...Array.from({ length: 20 }, (_, i) => `${(i * 0.5).toFixed(1)},${i === 10 ? '' : '100.0'}`),
      ].join('\n'), 'utf8'),
    });
    expect(blankCellStandby.rejections.some((r) => r.code === 'zero-launch-standby')).toBe(true);

    // Single glitch spike in a flat pad log must still be rejected as standby
    const singleSpike = classifyTelemetryCandidate({
      fileName: 'glitch-standby.csv',
      buffer: Buffer.from([
        'time_s,altitude_m',
        ...Array.from({ length: 25 }, (_, i) => `${(i * 0.5).toFixed(1)},${i === 12 ? '120.0' : '0.1'}`),
      ].join('\n'), 'utf8'),
    });
    expect(singleSpike.rejections.some((r) => r.code === 'zero-launch-standby')).toBe(true);
  });

  it('accepts kPa pressure telemetry with sustained flight pressure drop and rejects standby / tiny logs', () => {
    const kpaFlight = classifyTelemetryCandidate({
      fileName: 'baro-kpa.csv',
      buffer: Buffer.from([
        'time_s,pressure_kpa',
        ...Array.from({ length: 25 }, (_, i) => `${(i * 0.2).toFixed(1)},${(101.325 - i * 0.15).toFixed(3)}`),
      ].join('\n'), 'utf8'),
    });
    expect(kpaFlight.rejections).toHaveLength(0);

    const standby = classifyTelemetryCandidate({
      fileName: 'standby.csv',
      buffer: Buffer.from(STANDBY_ZERO_LAUNCH_CSV, 'utf8'),
    });
    expect(standby.rejections.some((r) => r.code === 'zero-launch-standby')).toBe(true);

    const tiny = classifyTelemetryCandidate({
      fileName: 'tiny.csv',
      buffer: Buffer.from('time_s,altitude_m\n0,0\n1,100\n', 'utf8'),
    });
    expect(tiny.rejections.some((r) => r.code === 'insufficient-samples')).toBe(true);
  });

  it('rejects duplicate SHA-256 overlaps against prior manifests and indexes real B-series sealed manifests', () => {
    const bufA = Buffer.from(VALID_HARDWARE_CSV, 'utf8');
    const bufB = Buffer.from(`${VALID_HARDWARE_CSV}\n6.0,450.0\n`, 'utf8');
    const priorManifest = {
      cohort: 'v2.2',
      flights: [
        { id: 'B32a', telemetrySha256: sha256Buffer(bufA) },
      ],
    };

    const hashes = collectPriorTelemetryHashes([{ label: 'prior-v2.2.json', manifest: priorManifest }]);
    expect(hashes.has(sha256Buffer(bufA))).toBe(true);

    const report = validatePreregIntake(
      [
        { id: 'NEW-1', fileName: 'dup-prior.csv', buffer: bufA },
        { id: 'NEW-2', fileName: 'fresh-1.csv', buffer: bufB },
        { id: 'NEW-3', fileName: 'dup-batch.csv', buffer: bufB },
      ],
      [{ label: 'prior-v2.2.json', manifest: priorManifest }],
    );

    expect(report.ok).toBe(false);
    expect(report.passed).toBe(1);
    expect(report.rejected).toBe(2);
    expect(report.entries[0].rejections.some((r) => r.code === 'duplicate-sha256-prior')).toBe(true);
    expect(report.entries[1].status).toBe('pass');
    expect(report.entries[2].rejections.some((r) => r.code === 'duplicate-sha256-within-batch')).toBe(true);

    // Real sealed B-series manifests must yield all sealed telemetry SHA-256 hashes
    const repoRoot = resolve(process.cwd());
    const realManifestPaths = [
      'docs/internal/collegiate-1.0/B1-SEALED-MANIFEST.json',
      'docs/internal/collegiate-1.0/B23-B26-SEALED-MANIFEST.json',
      'docs/internal/collegiate-1.0/B27-SEALED-MANIFEST.json',
      'docs/internal/2.1-validation/B28-B30-SEALED-MANIFEST.json',
    ];
    for (const rel of realManifestPaths) {
      const manifest = JSON.parse(readFileSync(resolve(repoRoot, rel), 'utf8'));
      const extracted = collectPriorTelemetryHashes([{ label: rel, manifest }]);
      expect(extracted.size).toBeGreaterThan(0);
    }

    // Specifically confirm B1 sealed Primary.csv, B23 AconcaguaIREC_TeleMega.csv, B27 Primary_lowrate.csv,
    // and B28-B30 SRAD Avionics/rcu_export.csv are all indexed
    const b1 = JSON.parse(readFileSync(resolve(repoRoot, 'docs/internal/collegiate-1.0/B1-SEALED-MANIFEST.json'), 'utf8'));
    const b23 = JSON.parse(readFileSync(resolve(repoRoot, 'docs/internal/collegiate-1.0/B23-B26-SEALED-MANIFEST.json'), 'utf8'));
    const b27 = JSON.parse(readFileSync(resolve(repoRoot, 'docs/internal/collegiate-1.0/B27-SEALED-MANIFEST.json'), 'utf8'));
    const b28 = JSON.parse(readFileSync(resolve(repoRoot, 'docs/internal/2.1-validation/B28-B30-SEALED-MANIFEST.json'), 'utf8'));
    const allReal = collectPriorTelemetryHashes([
      { label: 'B1', manifest: b1 },
      { label: 'B23-B26', manifest: b23 },
      { label: 'B27', manifest: b27 },
      { label: 'B28-B30', manifest: b28 },
    ]);
    expect(allReal.has('ba1cfad9ade2ee2b4a97ec922a3160258d632e01c1eccbbaa00555de16aac035')).toBe(true); // B1 Primary.csv
    expect(allReal.has('b4649cfc7ba1ac03abbf0169d6f2eb66ea2d0844059b57c7a3fc6af86af12f14')).toBe(true); // B23 TeleMega
    expect(allReal.has('2793afee5d86fed2bfe4a095d1501fabdda8fc6096bcd4016efbe9ebf85dab64')).toBe(true); // B27 Primary_lowrate.csv
    const rcuOutcome = b28.sealedOutcomes.find((o) => String(o.path).includes('rcu_export.csv'));
    expect(rcuOutcome).toBeDefined();
    expect(allReal.has(rcuOutcome.sha256)).toBe(true);
  });
});
