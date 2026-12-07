import { describe, expect, it } from 'vitest';
import { CERTIFIED_MOTORS } from './motorDatabase';
import { clusterEnvelopeDiameter, clusterMotor } from './cluster';

const c6 = CERTIFIED_MOTORS.estes_c6;

describe('motor clusters (coverage-10pct R9 subsystem check)', () => {
  it('sums thrust exactly at every curve sample, and impulse and masses by N', () => {
    const m = clusterMotor(c6, { ring: 3, centre: false });
    expect(m.thrustCurve).toHaveLength(c6.thrustCurve.length);
    m.thrustCurve.forEach((p, i) => {
      expect(p.time).toBe(c6.thrustCurve[i].time);
      expect(p.thrust).toBe(c6.thrustCurve[i].thrust * 3);
    });
    expect(m.totalImpulse).toBeCloseTo(3 * c6.totalImpulse, 12);
    expect(m.propellantMass).toBeCloseTo(3 * c6.propellantMass, 12);
    expect(m.totalMass).toBeCloseTo(3 * c6.totalMass, 12);
    expect(m.dryMass).toBeCloseTo(3 * c6.dryMass, 12);
    expect(m.burnTime).toBe(c6.burnTime);
  });

  it('counts a centre motor and labels the pattern', () => {
    const m = clusterMotor(c6, { ring: 6, centre: true });
    expect(m.totalImpulse).toBeCloseTo(7 * c6.totalImpulse, 12);
    expect(m.designation).toContain('7×');
  });

  it('envelopes touching members (3-ring: 2.1547 d; 6 + centre: 3 d)', () => {
    expect(clusterEnvelopeDiameter(1, { ring: 3, centre: false })).toBeCloseTo(1 + 2 / Math.sqrt(3), 12);
    expect(clusterEnvelopeDiameter(1, { ring: 6, centre: true })).toBeCloseTo(3, 12);
    expect(clusterEnvelopeDiameter(1, { ring: 2, centre: false })).toBeCloseTo(2, 12);
  });

  it('refuses asymmetric or degenerate patterns', () => {
    expect(() => clusterMotor(c6, { ring: 1, centre: true })).toThrow(/asymmetric/);
    expect(() => clusterMotor(c6, { ring: 0, centre: true })).toThrow(/at least two/);
    expect(() => clusterMotor(c6, { ring: 9, centre: false })).toThrow(/0 to 8/);
  });
});
