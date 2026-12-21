import { describe, expect, it } from 'vitest';
import { RULESETS, evaluateRuleset, recoverySections, rulesetOf } from './rulesets';
import { verificationReportHtml, verificationReportMarkdown } from './verificationReport';
import { boosterLandingAvailability, landingAvailability } from './flightLanding';
import { parseWorkspace } from './workspace';
import { DEFAULT_WORKSPACE } from './workspace';
import { MARGIN_MAX, MARGIN_MIN } from '../console/data/adapter';

describe('competition rulesets', () => {
  it('NASA SL thresholds convert from the handbook units', () => {
    const t = RULESETS['nasa-sl'].thresholds;
    expect(t.railExitMinMps).toBeCloseTo(15.85, 2); // 52 ft/s
    expect(t.sectionEnergyMaxJ).toBeCloseTo(101.69, 2); // 75 ft-lbf
    expect(t.driftMaxM).toBeCloseTo(762, 0); // 2500 ft
    expect(t.marginMinCal).toBe(2);
  });

  it('every threshold a ruleset sets has a citation', () => {
    for (const rs of Object.values(RULESETS)) {
      for (const key of Object.keys(rs.thresholds)) {
        if (key === 'apogeeMaxM') continue;
        expect(rs.citations[key as keyof typeof rs.citations], `${rs.id}.${key}`).toBeTruthy();
      }
    }
  });

  it('evaluates pass, fail, unknown and informational apogee', () => {
    const checks = evaluateRuleset(RULESETS['nasa-sl'], { railExitMps: 20, marginAtRailExitCal: 1.8, driftM: 500, descentTimeS: 95, maxSectionEnergyJ: 80, apogeeM: 2000 });
    const by = Object.fromEntries(checks.map((c) => [c.id, c.status]));
    expect(by).toMatchObject({ railExitMinMps: 'pass', marginMinCal: 'fail', driftMaxM: 'pass', descentTimeMaxS: 'fail', sectionEnergyMaxJ: 'pass', apogee: 'info' });
    expect(evaluateRuleset(RULESETS['irec-10k'], {}).every((c) => c.status === 'unknown')).toBe(true);
    expect(evaluateRuleset(rulesetOf('custom', { driftMaxM: 100 }), { driftM: 150 })).toEqual([expect.objectContaining({ id: 'driftMaxM', status: 'fail' })]);
  });

  it('treats an over-stable margin as caution, the verdict the Verify stability gate gives (issue #20)', () => {
    // The generic screen band is the band the stability gate uses.
    expect(RULESETS.generic.thresholds.marginMinCal).toBe(MARGIN_MIN);
    expect(RULESETS.generic.thresholds.marginMaxCal).toBe(MARGIN_MAX);
    const status = (margin: number) => Object.fromEntries(evaluateRuleset(RULESETS.generic, { marginAtRailExitCal: margin }).map((c) => [c.id, c.status]));
    // 3.23 cal: the default NASA Student Launch template; the gate says Caution, so must this table.
    expect(status(3.23)).toMatchObject({ marginMinCal: 'pass', marginMaxCal: 'caution' });
    expect(status(3.0)).toMatchObject({ marginMinCal: 'pass', marginMaxCal: 'pass' });
    // Under-stable stays a fail: that one is a rule, not a screen.
    expect(status(0.8)).toMatchObject({ marginMinCal: 'fail', marginMaxCal: 'pass' });
    expect(evaluateRuleset(RULESETS.generic, { marginAtRailExitCal: 3.23 }).find((c) => c.id === 'marginMaxCal')?.threshold).toBe('≤ 3.00 cal');
    // Custom limits other than the over-stable screen still fail when exceeded.
    expect(evaluateRuleset(rulesetOf('custom', { landingSpeedMaxMps: 5 }), { landingSpeedMps: 6 })[0].status).toBe('fail');
  });

  it('splits sections at the nose and body tubes, honours joins and adds the motor case to its mount', () => {
    const parts = [
      { id: 'n', name: 'Nose', type: 'nosecone', mass: 1 },
      { id: 'p', name: 'Payload', type: 'bodytube', mass: 2 },
      { id: 'c', name: 'Chute', type: 'parachute', mass: 0.5 },
      { id: 'b', name: 'Booster', type: 'bodytube', mass: 3 },
      { id: 'f', name: 'Fins', type: 'trapezoidfinset', mass: 1 },
    ];
    const split = recoverySections(parts, new Set(), 0.5, 'b', 6);
    expect(split.map((s) => [s.name, s.massKg])).toEqual([['Nose', 1], ['Payload', 2.5], ['Booster', 4.5]]);
    expect(split[2].energyJ).toBeCloseTo(0.5 * 4.5 * 36, 9);
    const joined = recoverySections(parts, new Set(['p']), 0, undefined, undefined);
    expect(joined.map((s) => [s.name, s.massKg])).toEqual([['Nose', 3.5], ['Booster', 4]]);
    expect(joined[0].energyJ).toBeNull();
  });

  it('workspace keeps the ruleset, custom rules and joins; strict parsing refuses bad ones', () => {
    const ws = { ...DEFAULT_WORKSPACE, ruleset: 'nasa-sl' as const, customRules: { driftMaxM: 700 }, sectionJoins: ['p'] };
    expect(parseWorkspace(JSON.parse(JSON.stringify(ws)))).toEqual(ws);
    expect(() => parseWorkspace({ ...ws, ruleset: 'nar' })).toThrow(/ruleset/);
    expect(() => parseWorkspace({ ...ws, customRules: { driftMaxM: -1 } })).toThrow(/customRules/);
  });

  it('the PDR/FRR summary carries checks, sections, limits and provenance', () => {
    const rs = RULESETS['nasa-sl'];
    const inputs = {
      vehicleName: 'Test <Vehicle>', appVersion: '0.12.0', generatedAt: '2026-12-05T00:00:00Z', motor: 'AeroTech K550W', ruleset: rs,
      checks: evaluateRuleset(rs, { railExitMps: 20, landingSpeedMps: 5 }),
      sections: recoverySections([{ id: 'n', name: 'Nose', type: 'nosecone', mass: 2 }], new Set(), 0, undefined, 5),
      vehicle: { lengthM: 2, diameterM: 0.1, liftoffMassKg: 10, cgM: 1.2, cpM: 1.5, marginCal: 3 },
      flight: { apogeeM: 1500, railExitMps: 20, landingSpeedMps: 5, validity: 'PASS' },
      windModel: 'surface', uncertaintyLine: 'within ±10 %', provenance: { inputKey: 'abc', engine: 'wasm', runAt: '2026-12-05T00:00:00Z' },
    };
    const md = verificationReportMarkdown(inputs);
    expect(md).toMatch(/Ruleset: \*\*NASA Student Launch\*\*/);
    expect(md).toMatch(/\| Rail exit speed \| 20.0 m\/s \| ≥ 15.8 m\/s \| PASS \|/);
    expect(md).toMatch(/\| Nose \| 2.000 kg \| 25.0 J \(18.4 ft-lbf\) \|/);
    expect(md).toMatch(/numerically verified \(frictionless 1D kinematics\)/);
    expect(md).toMatch(/not flight-validated/);
    expect(md).not.toContain('3.11');
    expect(md).toMatch(/Mach 1\.79/);
    expect(md).toMatch(/Mach ≤ 2\.50/);
    expect(md).toMatch(/Run input key: `abc`/);
    const html = verificationReportHtml(inputs);
    expect(html).toMatch(/<td class="pass">PASS<\/td>/);
    expect(html).toContain('Test &lt;Vehicle&gt;');
    expect(html).not.toContain('<Vehicle>');
  });

  it('rejects FAIL validity in landingAvailability and non-terminated boosters in boosterLandingAvailability', () => {
    expect(landingAvailability({ summary: { landingNominal: true, validity: 'FAIL' }, terminationReason: 'touchdown' })).toEqual({
      available: false,
      reason: 'flight run failed validity checks',
    });
    expect(boosterLandingAvailability({ terminated: false })).toEqual({
      available: false,
      reason: 'booster did not reach ground before time limit',
    });
    expect(boosterLandingAvailability({ terminated: true })).toEqual({ available: true });
  });

  it('stops titling failed/timeout/non-nominal runs Nominal flight and withholds landing speed & non-terminated booster landing', () => {
    const rs = RULESETS['nasa-sl'];
    const base = {
      vehicleName: 'Timeout Rocket', appVersion: '2.0.0', generatedAt: '2026-12-14T00:00:00Z', motor: 'AeroTech K550W', ruleset: rs,
      checks: [], sections: [], vehicle: { lengthM: 2, diameterM: 0.1, liftoffMassKg: 10, cgM: 1.2, cpM: 1.5, marginCal: 3 },
      windModel: 'surface',
      provenance: {
        inputKey: 'abc', engine: 'wasm', runAt: '2026-12-14T00:00:00Z',
        staging: { stageCount: 2, boosterTerminated: false, boosterHasRecovery: false },
      },
    };
    const timeoutMd = verificationReportMarkdown({
      ...base,
      flight: { apogeeM: 1500, railExitMps: 20, landingSpeedMps: 45, driftM: 300, validity: 'FAIL', terminationReason: 'timeout', landingNominal: false },
    });
    expect(timeoutMd).not.toContain('## Nominal flight');
    expect(timeoutMd).toContain('## Flight run (invalid)');
    expect(timeoutMd).toMatch(/\| Total touchdown speed \(with drift\) \| unavailable \(/);
    expect(timeoutMd).not.toContain('45.00 m/s');
    expect(timeoutMd).toMatch(/Jettisoned booster landing: unavailable/);
  });
});
