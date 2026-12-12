import { describe, expect, it } from 'vitest';
import {
  compareSnapshots,
  createInitialLedger,
  createRevisionSnapshot,
  exportRevisionBundle,
  normalizeVariantName,
  parseRevisionBundle,
  parseSnapshotEnvelope,
  projectKeyOf,
  type LiveRunContext,
} from './revisions';
import { createProjectEnvelope, type ProjectEnvelope } from '../formats/projectJson';
import { DEFAULT_WORKSPACE } from './workspace';
import { DEFAULT_MISSION } from './mission';
import { PRESET_NASA_STUDENT_LAUNCH } from '../state/presets';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import type { BodyTubeComponent } from '../core/types';
import type { FlightRun } from '../console/data/contract';

function makeBaseProject(): ProjectEnvelope {
  const motor = CERTIFIED_MOTORS.aerotech_k550w;
  return createProjectEnvelope({
    vehicle: structuredClone(PRESET_NASA_STUDENT_LAUNCH),
    workspace: { ...DEFAULT_WORKSPACE, motorId: 'aerotech_k550w' },
    mission: { ...DEFAULT_MISSION, name: 'Test Mission' },
    motorRecords: [{ id: 'aerotech_k550w', motor, provenance: { source: 'certified' } }],
    evidenceRefs: [
      {
        id: 'ev-1',
        kind: 'altimetry',
        createdAt: '2026-10-01T12:00:00.000Z',
        sourceFile: 'flight1.csv',
        checksumSha256: 'a'.repeat(64),
      },
    ],
  });
}

function makeFakeFlightRun(apogeeM: number, shaHex: string): FlightRun {
  const r = (value: number, unit: string) => ({ value, unit, confidence: 'modeled' as const });
  return {
    rev: 1,
    engineIdentity: { kind: 'production-rust-wasm', sha256: shaHex },
    summary: {
      validity: 'PASS',
      enveloped: true,
      offNominalExcursion: false,
      apogee: r(apogeeM, 'm'),
      apogeeTime: r(12.3, 's'),
      maxSpeed: r(120, 'm/s'),
      maxMach: r(0.36, 'M'),
      maxAccelG: r(11.5, 'g'),
      railExitSpeed: r(24.5, 'm/s'),
      burnoutAltitude: r(140, 'm'),
      landingSpeed: r(5.2, 'm/s'),
      landingEnergy: r(32, 'J'),
      drift: r(85, 'm'),
      flightTime: r(75, 's'),
      weathercockAngleDeg: r(2.1, 'deg'),
      landingNominal: true,
    },
    events: [],
    series: { t: [], channels: {} as FlightRun['series']['channels'], attitude: [], position: [] },
    flutter: { margin: r(40, '%'), speed: r(300, 'm/s'), maxSpeed: r(120, 'm/s'), shearModulusPa: 4e9, thicknessM: 0.003, chordM: 0.1 },
    finLoads: [],
    trajectory: [],
    apogee: { x: 0, y: 0, z: apogeeM },
    landing: { x: 85, y: 0, z: 0 },
  } as unknown as FlightRun;
}

describe('application/revisions', () => {
  it('normalizes variant names and rejects blank names', () => {
    expect(normalizeVariantName('  Heavy   Fins  ')).toEqual({
      name: 'Heavy Fins',
      normalizedName: 'heavy fins',
    });
    expect(() => normalizeVariantName('   \t\n ')).toThrow(/enter a name/i);
  });

  it('captures current run outputs and evidence, but refuses to attach stale or running results', () => {
    const project = makeBaseProject();
    const sha = '1'.repeat(64);
    const liveRun: LiveRunContext = {
      freshness: 'current',
      inputKey: 'key-1',
      run: makeFakeFlightRun(546.5, sha),
      engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
    };

    const currentSnap = createRevisionSnapshot({
      project,
      variantId: 'variant-main',
      parentId: null,
      label: 'Baseline with run',
      liveRun,
    });
    expect(currentSnap.metrics.resultsFresh).toBe(true);
    expect(currentSnap.metrics.apogeeM).toBe(546.5);
    expect(currentSnap.evidence.engineIdentity?.sha256).toBe(sha);
    expect(currentSnap.evidence.evidenceRefs).toHaveLength(1);
    expect(currentSnap.evidence.evidenceRefs[0].sourceFile).toBe('flight1.csv');

    const runningSnap = createRevisionSnapshot({
      project,
      variantId: 'variant-main',
      parentId: currentSnap.id,
      label: 'Saved while running',
      liveRun: { ...liveRun, freshness: 'running' },
    });
    expect(runningSnap.metrics.resultsFresh).toBe(false);
    expect(runningSnap.metrics.apogeeM).toBeNull();
    expect(runningSnap.evidence.engineIdentity).toBeUndefined();
    expect(runningSnap.evidence.runFreshness).toBe('running');

    const staleSnap = createRevisionSnapshot({
      project,
      variantId: 'variant-main',
      parentId: currentSnap.id,
      label: 'Saved while stale',
      liveRun: { ...liveRun, freshness: 'stale' },
    });
    expect(staleSnap.metrics.resultsFresh).toBe(false);
    expect(staleSnap.metrics.apogeeM).toBeNull();
    expect(staleSnap.evidence.runFreshness).toBe('stale');
  });

  it('compares two saved snapshots across inputs, metrics, and engine identities', () => {
    const p1 = makeBaseProject();
    const p2 = makeBaseProject();
    const bt = p2.vehicle.components.find((c) => c.id === 'nsl-bt1') as BodyTubeComponent;
    bt.length += 0.15;

    const sha1 = '1'.repeat(64);
    const sha2 = '2'.repeat(64);
    const s1 = createRevisionSnapshot({
      project: p1,
      variantId: 'variant-main',
      parentId: null,
      label: 'v1',
      liveRun: {
        freshness: 'current',
        inputKey: 'k1',
        run: makeFakeFlightRun(540, sha1),
        engineIdentity: { kind: 'production-rust-wasm', sha256: sha1 },
      },
    });
    const s2 = createRevisionSnapshot({
      project: p2,
      variantId: 'variant-main',
      parentId: s1.id,
      label: 'v2',
      liveRun: {
        freshness: 'current',
        inputKey: 'k2',
        run: makeFakeFlightRun(515, sha2),
        engineIdentity: { kind: 'production-rust-wasm', sha256: sha2 },
      },
    });

    const cmp = compareSnapshots(s1, s2);
    expect(cmp.partCounts).toEqual({ added: 0, removed: 0, modified: 1 });
    expect(cmp.inputChanges.some((c) => c.field === 'length')).toBe(true);
    const apogeeDelta = cmp.metricDeltas.find((m) => m.id === 'apogee');
    expect(apogeeDelta?.status).toBe('compared');
    expect(apogeeDelta?.delta).toBeCloseTo(-25, 6);
    expect(cmp.engineComparison).toBe('different');
    expect(cmp.freshnessWarning).toMatch(/engine identities differ/i);
  });

  it('round-trips revision export bundles and fails closed on corrupted payloads', () => {
    const project = makeBaseProject();
    const ledger = createInitialLedger(projectKeyOf(project));
    const snap = createRevisionSnapshot({
      project,
      variantId: ledger.activeVariantId,
      parentId: null,
      label: 'Initial',
    });
    ledger.revisions.push(snap);
    ledger.variants[0].headRevisionId = snap.id;

    const json = exportRevisionBundle(ledger);
    const parsed = parseRevisionBundle(json);
    expect(parsed.ledger.revisions).toHaveLength(1);
    expect(parseSnapshotEnvelope(parsed.ledger.revisions[0]).vehicle.name).toBe(project.vehicle.name);

    expect(() => parseRevisionBundle('not json')).toThrow(/not valid json/i);
    expect(() => parseRevisionBundle(JSON.stringify({ schema: 'wrong', exportedAt: '2026-01-01', ledger }))).toThrow(/unsupported/i);
  });
});
