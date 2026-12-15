/**
 * Quiet 3-tier maturity badge shared across Astraea stages.
 *
 * Every user-facing calculation maps to one of three honest tiers:
 *  - `benchmarked`: compared against physical flight or wind-tunnel data within
 *    a stated Mach and airframe envelope on a tracked binary.
 *  - `engineering-model`: standard analytical, textbook, or cross-code model
 *    paired with in-sim regime warnings and user overrides.
 *  - `labs`: unbenchmarked or exploratory tool separated from flight-readiness.
 *
 * Intentionally never styled as a bright green "Pass" badge.
 */
import type { JSX } from 'react';
import { C } from './theme';

export type ProvenanceTier = 'benchmarked' | 'engineering-model' | 'labs';

const META: Record<ProvenanceTier, { label: string; color: string; title: string }> = {
  benchmarked: {
    label: 'Benchmarked',
    color: C.accent,
    title: 'Compared against physical flight or wind-tunnel data within the stated Mach and airframe scope.',
  },
  'engineering-model': {
    label: 'Engineering model',
    color: C.muted,
    title: 'Standard analytical or cross-code verified engineering model paired with regime warnings.',
  },
  labs: {
    label: 'Labs',
    color: C.warn,
    title: 'Exploratory or unbenchmarked tool, kept separate from flight-readiness checks.',
  },
};

export function ProvenancePill({
  tier,
  detail,
  className,
}: {
  tier: ProvenanceTier;
  detail?: string;
  className?: string;
}): JSX.Element {
  const m = META[tier];
  const border = tier === 'engineering-model'
    ? C.lineStrong
    : `color-mix(in srgb, ${m.color} 35%, transparent)`;
  const bg = tier === 'engineering-model'
    ? 'transparent'
    : `color-mix(in srgb, ${m.color} 8%, transparent)`;
  return (
    <span
      data-provenance-tier={tier}
      title={detail ? `${m.title} ${detail}` : m.title}
      className={`inline-flex shrink-0 items-center rounded px-1.5 py-px text-[10px] font-medium tracking-[0.02em] whitespace-nowrap${className ? ` ${className}` : ''}`}
      style={{ color: m.color, border: `1px solid ${border}`, background: bg }}
    >
      {m.label}
    </span>
  );
}
