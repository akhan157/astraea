/**
 * Wave 3b — Custom CSV Aerodynamic Table Importer & Interpolator
 * (University Lab Bridge for OpenVSP / VSPAERO / SU2 / Wind-Tunnel Tables).
 *
 * Fail-closed contract:
 * - RFC-4180 quote-aware CSV row parsing with strict column-count verification.
 * - Strips UTF-8 BOM, ignores `#` comments and blank lines while preserving physical
 *   1-based line numbers in error messages.
 * - Requires explicit `Mach` and `Cd_off` (or `Cd`) headers; rejects negative/non-finite
 *   values, duplicate Mach rows, partial optional columns, or `< 2` rows.
 * - Always labeled `engineering-model` (external user-supplied table).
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

/** RFC-4180 quote-aware single-line CSV splitter (throws on unclosed quotes). */
function parseCsvRow(line: string, lineNumber: number): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      if (cur.trim().length > 0) {
        throw new Error(`Line ${lineNumber}: unexpected quote inside unquoted CSV field.`);
      }
      cur = '';
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (inQuotes) {
    throw new Error(`Line ${lineNumber}: unclosed quoted CSV field.`);
  }
  fields.push(cur);
  return fields;
}

/** Parse a user-supplied custom CSV aero table (`Mach, Cd_off, [Cd_on], [CNa], [CP]`). */
export function parseCustomAeroCsv(csvText: string, sourceLabel: string = 'custom-aero.csv'): CustomAeroTable {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const indexedLines = cleaned
    .split(/\r?\n/)
    .map((text, i) => ({ lineNo: i + 1, text: text.trim() }))
    .filter((l) => l.text.length > 0 && !l.text.startsWith('#'));

  if (indexedLines.length < 3) {
    throw new Error('Custom aero CSV requires a header row plus at least 2 Mach data rows.');
  }

  const headerFields = parseCsvRow(indexedLines[0].text, indexedLines[0].lineNo);
  const headers = headerFields.map(normHeader);
  const expectedCols = headers.length;
  const idxMach = headers.findIndex((h) => h === 'mach' || h === 'machnumber');
  const idxCdOff = headers.findIndex((h) => h === 'cdoff' || h === 'cdpoweroff' || h === 'cd');
  const idxCdOn = headers.findIndex((h) => h === 'cdon' || h === 'cdpoweron');
  const idxCna = headers.findIndex((h) => h === 'cna' || h === 'cnalpha' || h === 'cnalphaperrad');
  const idxCp = headers.findIndex((h) => h === 'cp' || h === 'cpm' || h === 'cpfromnosem' || h === 'xcp');

  if (idxMach < 0 || idxCdOff < 0) {
    throw new Error('Custom aero CSV header must include "Mach" and "Cd_off" (or "Cd") columns.');
  }

  const rows: CustomAeroRow[] = [];
  let cdOnFilledCount = 0;
  let cnaFilledCount = 0;
  let cpFilledCount = 0;

  for (let i = 1; i < indexedLines.length; i++) {
    const { lineNo, text } = indexedLines[i];
    const cols = parseCsvRow(text, lineNo);
    if (cols.length !== expectedCols) {
      throw new Error(`Line ${lineNo}: expected ${expectedCols} CSV columns, got ${cols.length}.`);
    }
    const mach = parseStrictFinite(cols[idxMach]);
    const cdOff = parseStrictFinite(cols[idxCdOff]);
    if (!Number.isFinite(mach) || mach < 0 || mach > 20) {
      throw new RangeError(`Line ${lineNo}: invalid Mach value "${cols[idxMach]}" (expected finite in [0, 20]).`);
    }
    if (!Number.isFinite(cdOff) || cdOff <= 0 || cdOff > 20) {
      throw new RangeError(`Line ${lineNo}: invalid Cd_off value "${cols[idxCdOff]}" (expected finite in (0, 20]).`);
    }

    let cdOn = cdOff;
    if (idxCdOn >= 0 && cols[idxCdOn].trim() !== '') {
      cdOn = parseStrictFinite(cols[idxCdOn]);
      if (!Number.isFinite(cdOn) || cdOn <= 0 || cdOn > 20) {
        throw new RangeError(`Line ${lineNo}: invalid Cd_on value "${cols[idxCdOn]}".`);
      }
      cdOnFilledCount++;
    }

    let cnAlphaPerRad: number | undefined;
    if (idxCna >= 0 && cols[idxCna].trim() !== '') {
      const v = parseStrictFinite(cols[idxCna]);
      if (!Number.isFinite(v) || v < 0) {
        throw new RangeError(`Line ${lineNo}: invalid CNa value "${cols[idxCna]}".`);
      }
      cnAlphaPerRad = v;
      cnaFilledCount++;
    }

    let cpFromNoseM: number | undefined;
    if (idxCp >= 0 && cols[idxCp].trim() !== '') {
      const v = parseStrictFinite(cols[idxCp]);
      if (!Number.isFinite(v) || v < 0) {
        throw new RangeError(`Line ${lineNo}: invalid CP value "${cols[idxCp]}".`);
      }
      cpFromNoseM = v;
      cpFilledCount++;
    }

    rows.push({
      mach,
      cdPowerOff: cdOff,
      cdPowerOn: cdOn,
      ...(cnAlphaPerRad !== undefined ? { cnAlphaPerRad } : {}),
      ...(cpFromNoseM !== undefined ? { cpFromNoseM } : {}),
    });
  }

  // Reject partially filled optional columns so interpolation never has silent gaps or mixed Cd_on/Cd_off semantics.
  if (cdOnFilledCount > 0 && cdOnFilledCount < rows.length) {
    throw new Error(`Partial Cd_on column: ${cdOnFilledCount}/${rows.length} rows populated. Fill all rows or omit Cd_on.`);
  }
  if (cnaFilledCount > 0 && cnaFilledCount < rows.length) {
    throw new Error(`Partial CNa column: ${cnaFilledCount}/${rows.length} rows populated. Fill all rows or omit CNa.`);
  }
  if (cpFilledCount > 0 && cpFilledCount < rows.length) {
    throw new Error(`Partial CP column: ${cpFilledCount}/${rows.length} rows populated. Fill all rows or omit CP.`);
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
    hasPowerOnCd: cdOnFilledCount === rows.length,
    hasCnAlpha: cnaFilledCount === rows.length,
    hasCp: cpFilledCount === rows.length,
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
