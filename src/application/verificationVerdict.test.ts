import { describe, expect, it } from 'vitest';
import type { RuleCheck } from './rulesets';
import { combineChecks, countVerdict, overallVerdict, qualifyGates, qualifyRuleChecks, stricter } from './verificationVerdict';

const rule = (id: RuleCheck['id'], status: RuleCheck['status'], value: number | null = 1): RuleCheck => ({ id, label: id, value, unit: 'm/s', threshold: '', status });
const gate = (id: string, status: 'pass' | 'fail' | 'caution' | 'unknown' | 'invalid' | 'n/a') => ({ id, label: id, status });

describe('verification verdict', () => {
  it('keeps a failing competition rule in the overall count when a generic screen passes (IREC rail exit)', () => {
    const rules = qualifyRuleChecks([rule('railExitMinMps', 'fail'), rule('marginMinCal', 'pass'), rule('landingSpeedMaxMps', 'pass')], { hasRun: true, validity: 'PASS' });
    const entries = combineChecks([gate('static_margin', 'pass'), gate('rail_exit', 'pass'), gate('landing_speed', 'pass'), gate('flutter', 'pass')], rules);
    const counts = countVerdict(entries);
    expect(counts.fail).toBe(1);
    expect(entries.find((e) => e.key === 'rail_exit')).toMatchObject({ status: 'fail', sources: ['rail_exit', 'rule:railExitMinMps'] });
    expect(overallVerdict(counts, { hasRun: true, outdated: false })).toMatchObject({ kind: 'fail', title: '1 check failing' });
  });

  it('counts every failed rule at least once, whatever the screens say', () => {
    const statuses: RuleCheck['status'][] = ['pass', 'fail', 'caution', 'unknown', 'info'];
    const ids: RuleCheck['id'][] = ['railExitMinMps', 'marginMinCal', 'marginMaxCal', 'driftMaxM', 'descentTimeMaxS', 'landingSpeedMaxMps', 'sectionEnergyMaxJ'];
    for (let seed = 0; seed < 200; seed++) {
      const checks = ids.map((id, i) => rule(id, statuses[(seed * 7 + i * 3) % statuses.length]));
      const gates = ['static_margin', 'rail_exit', 'landing_speed', 'flutter'].map((id, i) => gate(id, (['pass', 'fail', 'caution', 'unknown'] as const)[(seed + i) % 4]));
      const entries = combineChecks(gates, qualifyRuleChecks(checks, { hasRun: true, validity: 'PASS' }));
      for (const c of checks.filter((c) => c.status === 'fail')) {
        expect(entries.some((e) => e.sources.includes(`rule:${c.id}`) && e.status === 'fail')).toBe(true);
      }
      const failedKeys = new Set(entries.filter((e) => e.sources.some((s) => checks.some((c) => c.status === 'fail' && `rule:${c.id}` === s))).map((e) => e.key));
      expect(countVerdict(entries).fail).toBeGreaterThanOrEqual(failedKeys.size);
      if (checks.some((c) => c.status === 'fail') || gates.some((g) => g.status === 'fail')) {
        expect(overallVerdict(countVerdict(entries), { hasRun: true, outdated: false }).kind).toBe('fail');
      }
    }
  });

  it('combines only equivalent checks and keeps unrelated rules separate', () => {
    const entries = combineChecks([gate('rail_exit', 'pass')], [{ ...rule('driftMaxM', 'pass') }, { ...rule('railExitMinMps', 'caution') }]);
    expect(entries.map((e) => e.key)).toEqual(['rail_exit', 'rule:driftMaxM']);
    expect(entries[0].status).toBe('caution');
    // With no safety screens (candidate or before stability), every rule counts on its own.
    expect(combineChecks([], [rule('railExitMinMps', 'fail')]).map((e) => e.key)).toEqual(['rule:railExitMinMps']);
  });

  it('orders strictness so a failure always wins and an unverified result beats a pass', () => {
    expect(stricter('pass', 'fail')).toBe('fail');
    expect(stricter('fail', 'unknown')).toBe('fail');
    expect(stricter('pass', 'unknown')).toBe('unknown');
    expect(stricter('caution', 'needs-run')).toBe('needs-run');
    expect(stricter('invalid', 'fail')).toBe('fail');
  });

  it('qualifies passes from an invalid run as unknown, never softens a failure, and keeps live margin rules', () => {
    const q = qualifyRuleChecks([rule('railExitMinMps', 'pass'), rule('driftMaxM', 'fail'), rule('marginMinCal', 'pass')], { hasRun: true, validity: 'UNKNOWN' });
    expect(q.map((c) => c.status)).toEqual(['unknown', 'fail', 'pass']);
    expect(q[0].rawStatus).toBe('pass');
    expect(q[0].qualifier).toMatch(/Run validity is UNKNOWN/);
  });

  it('marks flight rules and flight gates without a current run as needing one', () => {
    const q = qualifyRuleChecks([rule('railExitMinMps', 'unknown', null), rule('marginMinCal', 'pass')], { hasRun: false });
    expect(q.map((c) => c.status)).toEqual(['needs-run', 'pass']);
    const g = qualifyGates([gate('static_margin', 'fail'), gate('rail_exit', 'fail')], { outdated: true });
    expect(g.map((x) => x.status)).toEqual(['fail', 'needs-run']);
    expect(g[1].qualifier).toMatch(/earlier inputs \(was fail\)/);
  });

  it('never hides a live failure behind "out of date" or "needs a run"', () => {
    const counts = countVerdict([{ status: 'fail' }, { status: 'needs-run' }]);
    expect(overallVerdict(counts, { hasRun: false, outdated: true }).kind).toBe('fail');
    expect(overallVerdict(countVerdict([{ status: 'pass' }, { status: 'needs-run' }]), { hasRun: true, outdated: true }).kind).toBe('stale');
    expect(overallVerdict(countVerdict([{ status: 'pass' }, { status: 'needs-run' }]), { hasRun: false, outdated: false }).kind).toBe('needs-run');
    expect(overallVerdict(countVerdict([{ status: 'pass' }, { status: 'unknown' }, { status: 'caution' }]), { hasRun: true, outdated: false }).kind).toBe('unknown');
    expect(overallVerdict(countVerdict([]), { hasRun: true, outdated: false }).kind).toBe('empty');
  });

  it('requires a valid flight run for NASA SL / IREC rail-exit stability rules and prevents All checks pass when apogee band is missed', () => {
    const noRun = qualifyRuleChecks([rule('marginMinCal', 'pass')], { hasRun: false, rulesetId: 'nasa-sl' });
    expect(noRun[0].status).toBe('needs-run');
    expect(noRun[0].qualifier).toMatch(/rail exit/i);

    const invalidRun = qualifyRuleChecks([rule('marginMinCal', 'pass')], { hasRun: true, validity: 'UNKNOWN', rulesetId: 'irec-10k' });
    expect(invalidRun[0].status).toBe('unknown');

    const failWithoutRun = qualifyRuleChecks([rule('marginMinCal', 'fail')], { hasRun: false, rulesetId: 'nasa-sl' });
    expect(failWithoutRun[0].status).toBe('fail');

    const outOfBand = overallVerdict(countVerdict([{ status: 'pass' }, { status: 'info' }]), {
      hasRun: true,
      outdated: false,
      apogeeOutOfBand: true,
    });
    expect(outOfBand.kind).toBe('caution');
    expect(outOfBand.title).not.toBe('All checks pass');
    expect(outOfBand.title).toMatch(/apogee outside target band/i);
  });
});
