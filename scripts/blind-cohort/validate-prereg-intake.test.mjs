import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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
    assert.equal(report.ok, true);
    assert.equal(report.outcomeBlind, true);
    assert.equal(report.passed, 1);
    assert.equal(report.rejected, 0);
    assert.equal(report.entries[0].telemetrySha256, sha256Buffer(buf));
    // Outcome-blindness: serialized report must NEVER contain the peak altitude (435 m)
    const serialized = JSON.stringify(report);
    assert.ok(!serialized.includes('435'), 'outcome-blind report must not leak peak altitude');
  });

  it('rejects OpenRocket simulation CSVs by comments, columns, and filename', () => {
    const byContent = classifyTelemetryCandidate({
      fileName: 'mystery.csv',
      buffer: Buffer.from(OPENROCKET_SIM_CSV, 'utf8'),
    });
    assert.ok(byContent.rejections.some((r) => r.code === 'simulator-csv'));

    const byFilename = classifyTelemetryCandidate({
      fileName: '01_rocket-or-export.csv',
      buffer: Buffer.from(VALID_HARDWARE_CSV, 'utf8'),
    });
    assert.ok(byFilename.rejections.some((r) => r.code === 'simulator-csv'));
  });

  it('rejects zero-launch standby / pad-only logs and insufficient-sample files', () => {
    const standby = classifyTelemetryCandidate({
      fileName: 'standby.csv',
      buffer: Buffer.from(STANDBY_ZERO_LAUNCH_CSV, 'utf8'),
    });
    assert.ok(standby.rejections.some((r) => r.code === 'zero-launch-standby'));

    const tiny = classifyTelemetryCandidate({
      fileName: 'tiny.csv',
      buffer: Buffer.from('time_s,altitude_m\n0,0\n1,100\n', 'utf8'),
    });
    assert.ok(tiny.rejections.some((r) => r.code === 'insufficient-samples'));
  });

  it('rejects duplicate SHA-256 overlaps against prior manifests and within the same candidate batch', () => {
    const bufA = Buffer.from(VALID_HARDWARE_CSV, 'utf8');
    const bufB = Buffer.from(`${VALID_HARDWARE_CSV}\n6.0,450.0\n`, 'utf8');
    const priorManifest = {
      cohort: 'v2.2',
      flights: [
        { id: 'B32a', telemetrySha256: sha256Buffer(bufA) },
      ],
    };

    const hashes = collectPriorTelemetryHashes([{ label: 'prior-v2.2.json', manifest: priorManifest }]);
    assert.ok(hashes.has(sha256Buffer(bufA)));

    const report = validatePreregIntake(
      [
        { id: 'NEW-1', fileName: 'dup-prior.csv', buffer: bufA },
        { id: 'NEW-2', fileName: 'fresh-1.csv', buffer: bufB },
        { id: 'NEW-3', fileName: 'dup-batch.csv', buffer: bufB },
      ],
      [{ label: 'prior-v2.2.json', manifest: priorManifest }],
    );

    assert.equal(report.ok, false);
    assert.equal(report.passed, 1);
    assert.equal(report.rejected, 2);
    assert.ok(report.entries[0].rejections.some((r) => r.code === 'duplicate-sha256-prior'));
    assert.equal(report.entries[1].status, 'pass');
    assert.ok(report.entries[2].rejections.some((r) => r.code === 'duplicate-sha256-within-batch'));
  });
});
