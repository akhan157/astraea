/**
 * Wave 3b — Custom CSV Aerodynamic Table Importer & Interpolator
 * (University Lab Bridge for OpenVSP / VSPAERO / SU2 / Wind-Tunnel Tables).
 *
 * Fail-closed contract:
 * - Parses headered CSV containing `Mach`, `Cd_off` (or `Cd`), optional `Cd_on`,
 *   optional `CNa` (per rad), and optional `CP` (m from nose tip).
 * - Strips UTF-8 BOM, ignores `#` comment lines, rejects non-finite/negative Mach,
 *   negative Cd, duplicate Mach rows, or tables with `< 2` rows.
 * - Always labeled `engineering-model` (external user-supplied table, not Astraea benchmarked).
 */

export interface CustomAeroRow {
  mach: number;
  cdPowerOff: number;
  cdPowerOn: number;
  cnAlphaPerRad?: number;
  cpFromNoseM?: number;
}

export interface CustomAeroTable {
  sourceLabel: string;
  provenanceTier: 'engineering-model';
  rows: CustomAeroRow[];
  minMach: number;
  maxMach: number;
  hasPowerOnCd: boolean;
  hasCnAlpha: boolean;
  hasCp: boolean;
}

export interface CustomAeroEval {
  machQueried: number;
  machClamped: number;
  extrapolated: boolean;
  cdPowerOff: number;
  cdPowerOn: number;
  cnAlphaPerRad?: number;
  cpFromNoseM?: number;
}

function parseStrictFinite(raw: string | undefined): number {
  if (raw === undefined) return Number.NaN;
  const trimmed = raw.trim();
  if (trimmed === '') return Number.NaN;
  const val = Number(trimmed);
  return Number.isFinite(val) ? val : Number.NaN;
}

function normHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Parse a user-supplied custom CSV aero table (`Mach, Cd_off, [Cd_on], [CNa], [CP]`). */
export function parseCustomAeroCsv(csvText: string, sourceLabel: string = 'custom-aero.csv'): CustomAeroTable {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rawLines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (rawLines.length < 3) {
    throw new Error('Custom aero CSV requires a header row plus at least 2 Mach data rows.');
  }

  const headers = rawLines[0].split(',').map(normHeader);
  const idxMach = headers.findIndex((h) => h === 'mach' || h === 'm');
  const idxCdOff = headers.findIndex((h) => h === 'cdoff' || h === 'cdpoweroff' || h === 'cd');
  const idxCdOn = headers.findIndex((h) => h === 'cdon' || h === 'cdpoweron');
  const idxCna = headers.findIndex((h) => h === 'cna' || h === 'cnalpha' || h === 'cnalphaperrad');
  const idxCp = headers.findIndex((h) => h === 'cp' || h === 'cpm' || h === 'cpfromnosem' || h === 'xcp');

  if (idxMach < 0 || idxCdOff < 0) {
    throw new Error('Custom aero CSV header must include "Mach" and "Cd_off" (or "Cd") columns.');
  }

  const rows: CustomAeroRow[] = [];
  for (let i = 1; i < rawLines.length; i++) {
    const cols = rawLines[i].split(',');
    const mach = parseStrictFinite(cols[idxMach]);
    const cdOff = parseStrictFinite(cols[idxCdOff]);
    if (!Number.isFinite(mach) || mach < 0 || mach > 20) {
      throw new RangeError(`Row ${i + 1}: invalid Mach value "${cols[idxMach] ?? ''}" (expected finite in [0, 20]).`);
    }
    if (!Number.isFinite(cdOff) || cdOff <= 0 || cdOff > 20) {
      throw new RangeError(`Row ${i + 1}: invalid Cd_off value "${cols[idxCdOff] ?? ''}" (expected finite in (0, 20]).`);
    }
    let cdOn = cdOff;
    if (idxCdOn >= 0 && cols[idxCdOn] !== undefined && cols[idxCdOn].trim() !== '') {
      cdOn = parseStrictFinite(cols[idxCdOn]);
      if (!Number.isFinite(cdOn) || cdOn <= 0 || cdOn > 20) {
        throw new RangeError(`Row ${i + 1}: invalid Cd_on value "${cols[idxCdOn]}".`);
      }
    }
    let cnAlphaPerRad: number | undefined;
    if (idxCna >= 0 && cols[idxCna] !== undefined && cols[idxCna].trim() !== '') {
      const v = parseStrictFinite(cols[idxCna]);
      if (!Number.isFinite(v) || v < 0) {
        throw new RangeError(`Row ${i + 1}: invalid CNa value "${cols[idxCna]}".`);
      }
      cnAlphaPerRad = v;
    }
    let cpFromNoseM: number | undefined;
    if (idxCp >= 0 && cols[idxCp] !== undefined && cols[idxCp].trim() !== '') {
      const v = parseStrictFinite(cols[idxCp]);
      if (!Number.isFinite(v) || v < 0) {
        throw new RangeError(`Row ${i + 1}: invalid CP value "${cols[idxCp]}".`);
      }
      cpFromNoseM = v;
    }
    rows.push({
      mach,
      cdPowerOff: cdOff,
      cdPowerOn: cdOn,
      ...(cnAlphaPerRad !== undefined ? { cnAlphaPerRad } : {}),
      ...(cpFromNoseM !== undefined ? { cpFromNoseM } : {}),
    });
  }

  rows.sort((a, b) => a.mach - b.mach);
  for (let i = 1; i < rows.length; i++) {
    if (Math.abs(rows[i].mach - rows[i - 1].mach) < 1e-9) {
      throw new RangeError(`Duplicate Mach entry at M = ${rows[i].mach}.`);
    }
  }

  return {
    sourceLabel,
    provenanceTier: 'engineering-model',
    rows,
    minMach: rows[0].mach,
    maxMach: rows[rows.length - 1].mach,
    hasPowerOnCd: idxCdOn >= 0,
    hasCnAlpha: rows.every((r) => r.cnAlphaPerRad !== undefined),
    hasCp: rows.every((r) => r.cpFromNoseM !== undefined),
  };
}

/** Linearly interpolate a `CustomAeroTable` at Mach `m`, clamping transparently at table bounds. */
export function evaluateCustomAeroTable(table: CustomAeroTable, mach: number): CustomAeroEval {
  if (!Number.isFinite(mach) || mach < 0) {
    throw new RangeError(`Mach must be finite and non-negative (got ${mach}).`);
  }
  const rows = table.rows;
  if (rows.length < 2) {
    throw new RangeError('Custom aero table must contain at least 2 rows.');
  }
  const clamped = Math.max(table.minMach, Math.min(table.maxMach, mach));
  const extrapolated = mach < table.minMach || mach > table.maxMach;

  let hi = 1;
  while (hi < rows.length - 1 && rows[hi].mach < clamped) {
    hi++;
  }
  const lo = hi - 1;
  const r0 = rows[lo];
  const r1 = rows[hi];
  const t = r1.mach > r0.mach ? (clamped - r0.mach) / (r1.mach - r0.mach) : 0;
  const lerp = (a: number, b: number) => a + t * (b - a);

  return {
    machQueried: mach,
    machClamped: clamped,
    extrapolated,
    cdPowerOff: lerp(r0.cdPowerOff, r1.cdPowerOff),
    cdPowerOn: lerp(r0.cdPowerOn, r1.cdPowerOn),
    ...(r0.cnAlphaPerRad !== undefined && r1.cnAlphaPerRad !== undefined
      ? { cnAlphaPerRad: lerp(r0.cnAlphaPerRad, r1.cnAlphaPerRad) }
      : {}),
    ...(r0.cpFromNoseM !== undefined && r1.cpFromNoseM !== undefined
      ? { cpFromNoseM: lerp(r0.cpFromNoseM, r1.cpFromNoseM) }
      : {}),
  };
}
