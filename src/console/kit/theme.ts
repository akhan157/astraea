/**
 * Console palette tokens.
 *
 * `DARK_PALETTE` and `LIGHT_PALETTE` hold concrete hex/rgba colors for
 * non-CSS consumers (Three.js materials, standalone SVG exports, contrast
 * calculations). `C` exposes CSS custom properties with dark-mode fallbacks
 * so every DOM/inline-SVG component switches cleanly between the default dark
 * workstation and the high-contrast Light / Launch-Field theme (`[data-theme="light"]`).
 *
 * Amber (`changed`) is reserved for "changed since the committed run".
 */
export const DARK_PALETTE = {
  bg: '#0B0C0E',
  panel: '#101215',
  raised: '#16191D',
  sunken: '#0D0F11',
  hover: 'rgba(255,255,255,0.035)',
  line: 'rgba(255,255,255,0.08)',
  lineStrong: 'rgba(255,255,255,0.14)',
  fg: '#E7E9EC',
  muted: '#9FA7B3',
  /** WCAG AA >= 5.2:1 on panel (#101215) and raised (#16191D). */
  dim: '#858D99',
  faint: '#4B525C',
  accent: '#6EE7F7',
  accentFg: '#06222A',
  changed: '#F5B544',
  ok: '#3DD68C',
  warn: '#F5B544',
  bad: '#F87185',
  unknown: '#9AA3AD',
  cg: '#38BDF8',
  cp: '#FB7185',
  /** Chart series, validated for the dark surface: blue, orange, violet in this order. */
  s1: '#3A98C8',
  s2: '#C9803A',
  s3: '#9877DD',
} as const;

/** High-contrast paper / slate Launch-Field palette (readable in direct sunlight & PDR/FRR exports). */
export const LIGHT_PALETTE = {
  bg: '#F4F6F8',
  panel: '#FFFFFF',
  raised: '#F8FAFC',
  sunken: '#EEF2F6',
  hover: 'rgba(15,23,42,0.05)',
  line: 'rgba(15,23,42,0.12)',
  lineStrong: 'rgba(15,23,42,0.22)',
  fg: '#0F172A',
  muted: '#475569',
  dim: '#526071',
  faint: '#CBD5E1',
  accent: '#0369A1',
  accentFg: '#FFFFFF',
  changed: '#B45309',
  ok: '#047857',
  warn: '#B45309',
  bad: '#BE123C',
  unknown: '#475569',
  cg: '#0284C7',
  cp: '#E11D48',
  s1: '#0369A1',
  s2: '#C2410C',
  s3: '#6D28D9',
} as const;

export const PALETTE = {
  dark: DARK_PALETTE,
  light: LIGHT_PALETTE,
} as const;

export const C = {
  bg: `var(--c-bg, ${DARK_PALETTE.bg})`,
  panel: `var(--c-panel, ${DARK_PALETTE.panel})`,
  raised: `var(--c-raised, ${DARK_PALETTE.raised})`,
  sunken: `var(--c-sunken, ${DARK_PALETTE.sunken})`,
  hover: `var(--c-hover, ${DARK_PALETTE.hover})`,
  line: `var(--c-line, ${DARK_PALETTE.line})`,
  lineStrong: `var(--c-line-strong, ${DARK_PALETTE.lineStrong})`,
  fg: `var(--c-fg, ${DARK_PALETTE.fg})`,
  muted: `var(--c-muted, ${DARK_PALETTE.muted})`,
  dim: `var(--c-dim, ${DARK_PALETTE.dim})`,
  faint: `var(--c-faint, ${DARK_PALETTE.faint})`,
  accent: `var(--c-accent, ${DARK_PALETTE.accent})`,
  accentFg: `var(--c-accent-fg, ${DARK_PALETTE.accentFg})`,
  changed: `var(--c-changed, ${DARK_PALETTE.changed})`,
  ok: `var(--c-ok, ${DARK_PALETTE.ok})`,
  warn: `var(--c-warn, ${DARK_PALETTE.warn})`,
  bad: `var(--c-bad, ${DARK_PALETTE.bad})`,
  unknown: `var(--c-unknown, ${DARK_PALETTE.unknown})`,
  cg: `var(--c-cg, ${DARK_PALETTE.cg})`,
  cp: `var(--c-cp, ${DARK_PALETTE.cp})`,
  s1: `var(--c-s1, ${DARK_PALETTE.s1})`,
  s2: `var(--c-s2, ${DARK_PALETTE.s2})`,
  s3: `var(--c-s3, ${DARK_PALETTE.s3})`,
} as const;
