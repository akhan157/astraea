/**
 * Full Mach-sweep aerodynamic data helpers & CSV table export.
 *
 * Pure and DOM-free so CSV formatting, summary selection and filenames can be
 * tested independently of React or browser download APIs.
 */
import { slugify } from '../../formats/exportPreview';

export interface AeroSweepPoint {
  mach: number;
  off: number;
  on: number;
  cp: number;
  cnAlpha?: number;
}

/** Fixed summary Mach numbers shown in the compact preview table. */
export const SUMMARY_MACH_POINTS = [0.5, 0.9, 1.2, 2, 3] as const;

/** Picks the 5 compact summary rows from a full Mach sweep. */
export function summaryMachRows(points: readonly AeroSweepPoint[]): AeroSweepPoint[] {
  return points.filter((p) => SUMMARY_MACH_POINTS.some((m) => Math.abs(p.mach - m) < 1e-8));
}

/** Suggested CSV filename for a vehicle's Mach sweep export. */
export function aeroSweepCsvFilename(vehicleName: string): string {
  return `${slugify(vehicleName || 'vehicle') || 'vehicle'}-aero.csv`;
}

/**
 * Formats the full computed Mach sweep into a standard RASAero-style CSV table:
 * `mach,cd_power_off,cd_power_on,cp_m` (plus `cn_alpha` when supplied).
 * When `cpSupported` is false, `cp_m` is left blank rather than exporting an
 * unsupported number.
 */
export function formatAeroSweepCsv(
  points: readonly AeroSweepPoint[],
  opts: { cpSupported?: boolean } = {},
): string {
  const cpSupported = opts.cpSupported ?? true;
  const includeCnAlpha = points.some((p) => p.cnAlpha !== undefined && Number.isFinite(p.cnAlpha));
  const header = includeCnAlpha
    ? 'mach,cd_power_off,cd_power_on,cp_m,cn_alpha'
    : 'mach,cd_power_off,cd_power_on,cp_m';
  const lines = [header];
  for (const p of points) {
    if (!Number.isFinite(p.mach) || !Number.isFinite(p.off) || !Number.isFinite(p.on)) {
      throw new Error('formatAeroSweepCsv: sweep contains non-finite Mach or Cd values');
    }
    if (cpSupported && !Number.isFinite(p.cp)) {
      throw new Error('formatAeroSweepCsv: sweep contains non-finite CP value');
    }
    const cols = [
      p.mach.toFixed(3),
      p.off.toFixed(5),
      p.on.toFixed(5),
      cpSupported ? p.cp.toFixed(5) : '',
    ];
    if (includeCnAlpha) {
      cols.push(p.cnAlpha !== undefined && Number.isFinite(p.cnAlpha) ? p.cnAlpha.toFixed(4) : '');
    }
    lines.push(cols.join(','));
  }
  return `${lines.join('\n')}\n`;
}
