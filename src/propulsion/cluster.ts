/**
 * Motor clusters (coverage-10pct row R9).
 *
 * A cluster of identical motors fired together in a symmetric pattern is
 * flown as one motor record whose thrust, impulse, propellant mass and casing
 * mass are the member values times N. Symmetry is what makes that exact: the
 * thrust lines of a ring of N equal motors (N ≥ 2), with or without one motor
 * on the axis, sum to a force on the axis with zero net moment, and their
 * combined centre of mass sits on the axis at the members' station.
 *
 * Not modelled, and therefore refused rather than approximated: mixed-motor
 * clusters, asymmetric patterns, staggered (airstart) ignition and motor-out
 * cases, all of which produce an off-axis thrust moment or a time-varying
 * mass asymmetry.
 *
 * The record's diameter is the pattern's enveloping circle (members touching
 * on the ring), so the bore-fit check applies to the whole pattern. Its pitch
 * inertia is approximated by the engine's uniform cylinder of that envelope;
 * this is recorded as an approximation, not an exact cluster inertia.
 */
import { impulseClassFor, validateMotorSpec, type MotorSpec } from './motorDatabase';

export interface ClusterPattern {
  /** Motors on the ring, ≥ 2 (or 0 with centre only, which is a single motor). */
  ring: number;
  /** One more motor on the vehicle axis. */
  centre: boolean;
}

export const MAX_CLUSTER_RING = 8;

export function clusterCount(p: ClusterPattern): number {
  return p.ring + (p.centre ? 1 : 0);
}

/** Enveloping diameter of the pattern with members touching on the ring. */
export function clusterEnvelopeDiameter(memberDiameter: number, p: ClusterPattern): number {
  const d = memberDiameter;
  if (p.ring === 0) return d;
  const touching = d / (2 * Math.sin(Math.PI / p.ring));
  const ringRadius = p.ring === 1 ? 0 : Math.max(touching, p.centre ? d : 0);
  return 2 * ringRadius + d;
}

export function validateClusterPattern(p: ClusterPattern): void {
  if (!Number.isInteger(p.ring) || p.ring < 0 || p.ring > MAX_CLUSTER_RING) {
    throw new Error(`cluster: ring count must be an integer from 0 to ${MAX_CLUSTER_RING} (got ${p.ring})`);
  }
  if (p.ring === 1) {
    throw new Error('cluster: one motor off the axis is asymmetric (it produces a thrust moment); use a ring of 2 or more, or a single motor');
  }
  if (clusterCount(p) < 2) throw new Error('cluster: a cluster needs at least two motors');
}

/** One motor record for a symmetric cluster of identical motors. */
export function clusterMotor(member: MotorSpec, p: ClusterPattern): MotorSpec {
  validateMotorSpec(member);
  validateClusterPattern(p);
  const n = clusterCount(p);
  const totalImpulse = member.totalImpulse * n;
  const motor: MotorSpec = {
    id: `${member.id}_cluster_${p.ring}${p.centre ? 'c' : ''}`,
    designation: `${n}× ${member.designation} (${p.ring}-ring${p.centre ? ' + centre' : ''})`,
    manufacturer: member.manufacturer,
    impulseClass: impulseClassFor(totalImpulse),
    diameter: clusterEnvelopeDiameter(member.diameter, p),
    length: member.length,
    totalImpulse,
    avgThrust: member.avgThrust * n,
    maxThrust: member.maxThrust * n,
    burnTime: member.burnTime,
    propellantMass: member.propellantMass * n,
    totalMass: member.totalMass * n,
    dryMass: member.dryMass * n,
    thrustCurve: member.thrustCurve.map((pt) => ({ time: pt.time, thrust: pt.thrust * n })),
  };
  validateMotorSpec(motor);
  return motor;
}
