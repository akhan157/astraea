import { describe, expect, it } from 'vitest';
import {
  compareSnapshots,
  createBranchedRevisionSnapshot,
  createInitialLedger,
  createRevisionSnapshot,
  exportRevisionBundle,
  normalizeVariantName,
  parseRevisionBundle,
  parseSnapshotEnvelope,
  projectContentHash,
  projectKeyOf,
  type LiveRunContext,
} from './revisions';
import { createProjectEnvelope, type ProjectEnvelope } from '../formats/projectJson';
import { DEFAULT_WORKSPACE } from './workspace';
import { DEFAULT_MISSION } from './mission';
import { PRESET_NASA_STUDENT_LAUNCH } from '../state/presets';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import type { BodyTubeComponent } from '../core/types';
import type { FlightRun, Gate, StabilityBreakdown } from '../console/data/contract';
import type { LiftoffStability } from '../console/data/liftoffStability';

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

function makeFakeLiftoffStability(marginCal: number): LiftoffStability {
  return {
    margin: { value: marginCal, unit: 'cal', confidence: 'modeled' },
    loadedCg: { value: 1.0, unit: 'm', confidence: 'modeled' },
    geometry: { value: marginCal + 0.5, unit: 'cal', confidence: 'modeled' },
    motorDesignation: 'K550W',
  };
}

function makeFakeStabilityBreakdown(project: ProjectEnvelope, massKgPerPart = 0.5): StabilityBreakdown {
  const r = (value: number, unit: string) => ({ value, unit, confidence: 'modeled' as const });
  return {
    rows: project.vehicle.components.map((c) => ({
      partId: c.id,
      name: c.name,
      type: c.type,
      mass: r(massKgPerPart, 'kg'),
      cg: r(0.5, 'm'),
      cnAlpha: r(1, '1/rad'),
      contributionPct: 10,
    })),
    cg: r(0.9, 'm'),
    cp: r(1.2, 'm'),
    margin: r(2.2, 'cal'),
    totalMass: r(project.vehicle.components.length * massKgPerPart, 'kg'),
    length: 2.0,
    refDiameter: 0.1,
    notes: [],
    parts: [],
  };
}

function makeFakeFlightRun(
  apogeeM: number,
  shaHex: string,
  overrides?: {
    validity?: FlightRun['summary']['validity'];
    railExitSpeed?: number;
    landingSpeed?: number;
    drift?: number;
    apogeeTime?: number;
    flightTime?: number;
    gates?: Gate[];
  },
): FlightRun {
  const r = (value: number, unit: string) => ({ value, unit, confidence: 'modeled' as const });
  return {
    rev: 1,
    engineIdentity: { kind: 'production-rust-wasm', sha256: shaHex },
    summary: {
      validity: overrides?.validity ?? 'PASS',
      enveloped: true,
      offNominalExcursion: false,
      apogee: r(apogeeM, 'm'),
      apogeeTime: r(overrides?.apogeeTime ?? 12.3, 's'),
      maxSpeed: r(120, 'm/s'),
      maxMach: r(0.36, 'M'),
      maxAccelG: r(11.5, 'g'),
      railExitSpeed: r(overrides?.railExitSpeed ?? 24.5, 'm/s'),
      burnoutAltitude: r(140, 'm'),
      landingSpeed: r(overrides?.landingSpeed ?? 5.2, 'm/s'),
      landingEnergy: r(32, 'J'),
      drift: r(overrides?.drift ?? 85, 'm'),
      flightTime: r(overrides?.flightTime ?? 75, 's'),
      weathercockAngleDeg: r(2.1, 'deg'),
      landingNominal: true,
    },
    events: [],
    gates: overrides?.gates ?? [],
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

  it('records and compares qualified verification checks, ruleset identity, stability, and descent readouts', () => {
    const sha = 'a'.repeat(64);
    const p1 = makeBaseProject();
    p1.workspace.ruleset = 'nasa-sl';

    const p2 = makeBaseProject();
    p2.workspace.ruleset = 'nasa-sl';

    const s1 = createRevisionSnapshot({
      project: p1,
      variantId: 'variant-main',
      parentId: null,
      label: 'Passing NASA SL',
      liveRun: {
        freshness: 'current',
        inputKey: 'k1',
        run: makeFakeFlightRun(1500, sha, {
          validity: 'PASS',
          railExitSpeed: 22,
          landingSpeed: 5.0,
          drift: 200,
          apogeeTime: 15,
          flightTime: 85,
        }),
        engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
        liftoffStability: makeFakeLiftoffStability(2.3),
        stabilityBreakdown: makeFakeStabilityBreakdown(p1, 0.4),
      },
    });

    const s2 = createRevisionSnapshot({
      project: p2,
      variantId: 'variant-main',
      parentId: s1.id,
      label: 'Slow rail & long descent',
      liveRun: {
        freshness: 'current',
        inputKey: 'k2',
        run: makeFakeFlightRun(1400, sha, {
          validity: 'UNKNOWN',
          railExitSpeed: 12.0, // fails NASA SL 52 ft/s (~15.85 m/s)
          landingSpeed: 6.5,
          drift: 320,
          apogeeTime: 14,
          flightTime: 120, // descent 106 s > 90 s fails NASA SL
        }),
        engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
        liftoffStability: makeFakeLiftoffStability(1.6), // fails NASA SL >= 2.0 cal
        stabilityBreakdown: makeFakeStabilityBreakdown(p2, 0.4),
      },
    });

    expect(s1.metrics.staticMarginCal).toBeCloseTo(2.3, 6);
    expect(s1.metrics.descentTimeS).toBeCloseTo(70, 6);
    expect(s1.metrics.driftM).toBeCloseTo(200, 6);
    expect(s1.metrics.maxSectionEnergyJ).not.toBeNull();
    expect(s1.verification?.rulesetId).toBe('nasa-sl');
    expect(s1.verification?.rulesetLabel).toBe('NASA Student Launch');

    // Qualification on s2: run validity is UNKNOWN, so passing flight-derived rules become unknown, while failures remain fail.
    const s2DriftCheck = s2.verification?.checks.find((c) => c.key === 'rule:driftMaxM');
    const s2DescentCheck = s2.verification?.checks.find((c) => c.key === 'rule:descentTimeMaxS');
    const s2RailCheck = s2.verification?.checks.find((c) => c.key === 'rule:railExitMinMps');
    expect(s2DriftCheck?.status).toBe('unknown');
    expect(s2DescentCheck?.status).toBe('fail');
    expect(s2RailCheck?.status).toBe('fail');

    const cmp = compareSnapshots(s1, s2);
    expect(cmp.verification.rulesetChanged).toBe(false);
    expect(cmp.verification.baselineRulesetId).toBe('nasa-sl');
    expect(cmp.verification.variantRulesetId).toBe('nasa-sl');
    expect(cmp.verification.changedCount).toBeGreaterThanOrEqual(3);

    const marginDelta = cmp.metricDeltas.find((m) => m.id === 'staticMargin');
    expect(marginDelta?.status).toBe('compared');
    expect(marginDelta?.delta).toBeCloseTo(-0.7, 6);

    const descentDelta = cmp.metricDeltas.find((m) => m.id === 'descentTime');
    expect(descentDelta?.status).toBe('compared');
    expect(descentDelta?.delta).toBeCloseTo(36, 6);

    const driftDelta = cmp.metricDeltas.find((m) => m.id === 'drift');
    expect(driftDelta?.status).toBe('compared');
    expect(driftDelta?.delta).toBeCloseTo(120, 6);

    const descentRow = cmp.verification.checkRows.find((r) => r.key === 'rule:descentTimeMaxS');
    expect(descentRow?.baselineStatus).toBe('pass');
    expect(descentRow?.variantStatus).toBe('fail');
    expect(descentRow?.change).toBe('changed');
  });

  it('flags ruleset identity changes and added/removed checks between snapshots', () => {
    const sha = 'b'.repeat(64);
    const p1 = makeBaseProject();
    p1.workspace.ruleset = 'generic';
    const p2 = makeBaseProject();
    p2.workspace.ruleset = 'nasa-sl';

    const live: LiveRunContext = {
      freshness: 'current',
      inputKey: 'k1',
      run: makeFakeFlightRun(1500, sha),
      engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
      liftoffStability: makeFakeLiftoffStability(2.1),
    };
    const s1 = createRevisionSnapshot({ project: p1, variantId: 'variant-main', parentId: null, label: 'Generic', liveRun: live });
    const s2 = createRevisionSnapshot({ project: p2, variantId: 'variant-main', parentId: s1.id, label: 'NASA SL', liveRun: live });

    const cmp = compareSnapshots(s1, s2);
    expect(cmp.verification.rulesetChanged).toBe(true);
    expect(cmp.verification.baselineRulesetId).toBe('generic');
    expect(cmp.verification.variantRulesetId).toBe('nasa-sl');
    expect(cmp.verification.note).toMatch(/ruleset changed/i);
    expect(cmp.verification.checkRows.some((r) => r.key === 'rule:descentTimeMaxS' && r.change === 'added')).toBe(true);
  });

  it('reads imported older v1 history without verification or new metric fields and fails closed on malformed verification', () => {
    const project = makeBaseProject();
    project.workspace.ruleset = 'irec-10k';
    const ledger = createInitialLedger(projectKeyOf(project));
    const snap = createRevisionSnapshot({
      project,
      variantId: ledger.activeVariantId,
      parentId: null,
      label: 'Legacy v1 snapshot',
    });

    // Simulate an older v1 export written before verification, staticMarginCal, descentTimeS, driftM, maxSectionEnergyJ existed.
    const legacyRaw = JSON.parse(exportRevisionBundle({ ...ledger, revisions: [snap] }));
    delete legacyRaw.ledger.revisions[0].verification;
    delete legacyRaw.ledger.revisions[0].metrics.staticMarginCal;
    delete legacyRaw.ledger.revisions[0].metrics.descentTimeS;
    delete legacyRaw.ledger.revisions[0].metrics.driftM;
    delete legacyRaw.ledger.revisions[0].metrics.maxSectionEnergyJ;

    const imported = parseRevisionBundle(JSON.stringify(legacyRaw));
    const importedSnap = imported.ledger.revisions[0];
    expect(importedSnap.verification).toBeUndefined();
    expect(importedSnap.metrics.staticMarginCal).toBeNull();
    expect(importedSnap.metrics.descentTimeS).toBeNull();
    expect(importedSnap.metrics.driftM).toBeNull();
    expect(importedSnap.metrics.maxSectionEnergyJ).toBeNull();

    // Comparing an older snapshot against a newly recorded snapshot still resolves ruleset identity and notes unrecorded checks.
    const cmp = compareSnapshots(importedSnap, snap);
    expect(cmp.verification.baselineRulesetId).toBe('irec-10k');
    expect(cmp.verification.baselineRecorded).toBe(false);
    expect(cmp.verification.variantRecorded).toBe(true);
    expect(cmp.verification.note).toMatch(/not recorded/i);
    expect(cmp.verification.checkRows.every((r) => r.change === 'unavailable')).toBe(true);

    // Malformed verification payload fails closed.
    const malformed = JSON.parse(exportRevisionBundle({ ...ledger, revisions: [snap] }));
    malformed.ledger.revisions[0].verification.counts.pass++;
    expect(() => parseRevisionBundle(JSON.stringify(malformed))).toThrow(/inconsistent verification/i);
    malformed.ledger.revisions[0].verification.rulesetId = 'not-a-ruleset';
    expect(() => parseRevisionBundle(JSON.stringify(malformed))).toThrow(/invalid verification rulesetId/i);
  });

  it('preserves original results, provenance, and verification when creating a branched snapshot', () => {
    const sha = 'c'.repeat(64);
    const project = makeBaseProject();
    project.workspace.ruleset = 'nasa-sl';
    const source = createRevisionSnapshot({
      project,
      variantId: 'variant-main',
      parentId: null,
      label: 'Checkpoint with run',
      liveRun: {
        freshness: 'current',
        inputKey: 'key-branch',
        run: makeFakeFlightRun(1550, sha),
        engineIdentity: { kind: 'production-rust-wasm', sha256: sha },
        liftoffStability: makeFakeLiftoffStability(2.4),
      },
    });

    const branched = createBranchedRevisionSnapshot({
      source,
      variantId: 'var-new',
      label: 'Branch start',
      note: 'Branched from checkpoint',
    });

    expect(branched.parentId).toBe(source.id);
    expect(branched.kind).toBe('variant-branch');
    expect(branched.contentHash).toBe(source.contentHash);
    expect(branched.metrics).toEqual(source.metrics);
    expect(branched.evidence).toEqual(source.evidence);
    expect(branched.verification).toEqual(source.verification);
    expect(branched.metrics).not.toBe(source.metrics);
  });
});

describe('revision evidence binding', () => {
  function checkpoint(liveRun?: LiveRunContext) {
    const project = makeBaseProject();
    const ledger = createInitialLedger(projectKeyOf(project));
    const snapshot = createRevisionSnapshot({
      project, variantId: ledger.activeVariantId, parentId: null, label: 'Synthetic', liveRun,
    });
    ledger.revisions.push(snapshot);
    const reload = () => parseRevisionBundle(exportRevisionBundle(ledger)).ledger.revisions[0];
    return { snapshot, reload };
  }

  it('rejects changed inputs with a copied hash on import, restore, branch and comparison', () => {
    const { snapshot, reload } = checkpoint();
    const edited = JSON.parse(snapshot.projectJson);
    edited.vehicle.name += ' changed';
    snapshot.projectJson = JSON.stringify(edited);
    for (const action of [reload, () => parseSnapshotEnvelope(snapshot), () => compareSnapshots(snapshot, snapshot),
      () => createBranchedRevisionSnapshot({ source: snapshot, variantId: 'branch', label: 'Copy' })]) {
      expect(action).toThrow(/content hash mismatch/i);
    }
  });

  it('verifies pre-migration inputs and detaches prior approvals and results when defaults change', () => {
    const { snapshot, reload } = checkpoint({ freshness: 'current', inputKey: 'key', run: makeFakeFlightRun(100, 'a'.repeat(64)) });
    const legacy = JSON.parse(snapshot.projectJson);
    legacy.schemaVersion = '1.0.0';
    delete legacy.workspace;
    delete legacy.mission;
    delete legacy.ledger;
    snapshot.projectJson = JSON.stringify(legacy);
    snapshot.contentHash = projectContentHash(legacy);
    const migrated = reload();
    expect(migrated.contentHash).not.toBe(snapshot.contentHash);
    expect(migrated.contentHash).toBe(projectContentHash(parseSnapshotEnvelope(migrated)));
    expect(migrated.metrics.resultsFresh).toBe(false);
    legacy.vehicle.name += ' changed';
    snapshot.projectJson = JSON.stringify(legacy);
    expect(reload).toThrow(/content hash mismatch/i);
  });

  it.each(['stale', 'running', 'none', 'missing state', 'blank key', 'missing key', 'false flag'])(
    'withholds flight values during import and direct comparison for %s', condition => {
      const { snapshot, reload } = checkpoint({
        freshness: 'current', inputKey: 'key', run: makeFakeFlightRun(123, 'a'.repeat(64)),
        liftoffStability: makeFakeLiftoffStability(2),
      });
      const valid = reload();
      delete snapshot.verification;
      if (condition === 'missing state') Reflect.deleteProperty(snapshot.evidence, 'runFreshness');
      else if (condition === 'missing key') Reflect.deleteProperty(snapshot.evidence, 'linkedRunKey');
      else if (condition === 'blank key') snapshot.evidence.linkedRunKey = '  ';
      else if (condition === 'false flag') snapshot.metrics.resultsFresh = false;
      else Object.assign(snapshot.evidence, { runFreshness: condition });
      const imported = reload();
      expect(imported.metrics).toMatchObject({ resultsFresh: false, apogeeM: null, driftM: null, staticMarginCal: 2 });
      expect(imported.evidence.linkedRunKey).toBeNull();
      expect(imported.evidence.runFreshness).not.toBe('current');
      for (const source of [snapshot, imported]) {
        const comparison = compareSnapshots(source, valid);
        expect(comparison.freshnessWarning).toMatch(/fresh run/);
        expect(comparison.metricDeltas[0]).toMatchObject({ baseline: null, variant: 123, delta: null, status: 'unavailable' });
      }
    },
  );

  it('withholds run-based checks as well as metrics when a current checkpoint loses its key', () => {
    const run = makeFakeFlightRun(123, 'a'.repeat(64));
    const { snapshot, reload } = checkpoint({ freshness: 'current', inputKey: 'key', run });
    snapshot.evidence.linkedRunKey = null;
    expect(reload().verification).toBeUndefined();
    expect(compareSnapshots(snapshot, snapshot).verification.baselineRecorded).toBe(false);
    const live = checkpoint({ freshness: 'current', run }).snapshot;
    expect(live.metrics.resultsFresh).toBe(false);
    expect(live.verification?.verdictKind).toBe('needs-run');
  });

  it('derives the title from validated checks and rejects a conflicting verdict', () => {
    const { snapshot, reload } = checkpoint();
    snapshot.verification!.verdictTitle = 'All checks passed';
    expect(reload().verification).toMatchObject({ verdictKind: 'needs-run', verdictTitle: 'Needs a flight run' });
    snapshot.verification!.verdictKind = 'pass';
    expect(reload).toThrow(/inconsistent verification/i);
  });
});
