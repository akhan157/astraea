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
  bg: '#0A0B0D',
  panel: '#111317',
  raised: '#171A1F',
  sunken: '#0C0E11',
  hover: 'rgba(255,255,255,0.04)',
  line: 'rgba(255,255,255,0.075)',
  lineStrong: 'rgba(255,255,255,0.14)',
  fg: '#E8EAED',
  muted: '#A3AAB5',
  /** WCAG AA >= 5.3:1 on panel (#111317) and raised (#171A1F). */
  dim: '#878F9B',
  faint: '#4A515B',
  /** Instrument cyan: primary action, selection and focus only. */
  accent: '#6CC6DE',
  accentFg: '#04161C',
  changed: '#E9B24F',
  ok: '#4CC98F',
  warn: '#E9B24F',
  bad: '#F0788A',
  unknown: '#9AA3AD',
  cg: '#5BB6E8',
  cp: '#F0788A',
  /** Chart series, validated for the dark surface: blue, orange, violet in this order. */
  s1: '#4A9FCC',
  s2: '#D08A45',
  s3: '#9D82DD',
} as const;

/** Launch-Field palette: paper cards on a cool field, navy ink, readable in direct sunlight and on PDR/FRR prints. */
export const LIGHT_PALETTE = {
  bg: '#ECEFF3',
  panel: '#FFFFFF',
  raised: '#FFFFFF',
  sunken: '#F3F5F8',
  hover: 'rgba(11,18,32,0.045)',
  line: 'rgba(11,18,32,0.10)',
  lineStrong: 'rgba(11,18,32,0.19)',
  fg: '#0B1220',
  muted: '#3B4757',
  dim: '#525E70',
  faint: '#C7CFDA',
  accent: '#0B5CA0',
  accentFg: '#FFFFFF',
  changed: '#9A5300',
  ok: '#0D7448',
  warn: '#9A5300',
  bad: '#B42330',
  unknown: '#475569',
  cg: '#0369A1',
  cp: '#C81E45',
  s1: '#0B5CA0',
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
