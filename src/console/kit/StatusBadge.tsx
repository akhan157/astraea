/**
 * RIVAL S2 — StatusBadge: shared labeled status with a secondary (non-color)
 * encoding, so meaning never rides on color alone.
 *
 * `pass` is only rendered when the caller has already qualified the result as
 * current and valid (see application/runDisplay); this component never
 * upgrades a stale/invalid state itself.
 */
import React from 'react';
import { C } from './theme';

export type BadgeStatus =
  | 'pass'
  | 'fail'
  | 'stale'
  | 'invalid'
  | 'unknown'
  | 'running'
  | 'idle'
  | 'info';

const GLYPH: Record<BadgeStatus, string> = {
  pass: '●',
  fail: '■',
  stale: '▲',
  invalid: '✕',
  unknown: '?',
  running: '◌',
  idle: '○',
  info: 'ℹ',
};

const TONE_STYLE: Record<BadgeStatus, React.CSSProperties> = {
  pass: {
    color: C.ok,
    background: `color-mix(in srgb, ${C.ok} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${C.ok} 40%, transparent)`,
  },
  fail: {
    color: C.bad,
    background: `color-mix(in srgb, ${C.bad} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${C.bad} 40%, transparent)`,
  },
  stale: {
    color: C.warn,
    background: `color-mix(in srgb, ${C.warn} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${C.warn} 40%, transparent)`,
  },
  invalid: {
    color: C.bad,
    background: `color-mix(in srgb, ${C.bad} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${C.bad} 40%, transparent)`,
  },
  unknown: {
    color: C.unknown,
    background: `color-mix(in srgb, ${C.unknown} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${C.unknown} 40%, transparent)`,
  },
  running: {
    color: C.accent,
    background: `color-mix(in srgb, ${C.accent} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${C.accent} 40%, transparent)`,
  },
  idle: {
    color: C.muted,
    background: C.sunken,
    borderColor: C.lineStrong,
  },
  info: {
    color: C.muted,
    background: C.sunken,
    borderColor: C.line,
  },
};

export interface StatusBadgeProps {
  status: BadgeStatus;
  /** Human-readable label, e.g. "Stale — motor edited". Always rendered. */
  label: string;
  /** Optional longer explanation for title/aria. */
  detail?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, label, detail }) => (
  <span
    role="status"
    aria-label={`${status}: ${label}`}
    title={detail ?? label}
    data-status={status}
    className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap"
    style={TONE_STYLE[status]}
  >
    <span aria-hidden="true" className="font-mono">
      {GLYPH[status]}
    </span>
    <span>{label}</span>
  </span>
);