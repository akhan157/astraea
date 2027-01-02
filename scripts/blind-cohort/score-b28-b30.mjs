// Wave 3 Pre-Sealed Blind Cohort B28–B30 Frozen Scorer
// Committed BEFORE unsealing quarantine/b28-sealed/. Verifies SHA-256 of every sealed
// outcome file against B28-B30-SEALED-MANIFEST.json before reading, then scores against
// B28-B30-PREDICTIONS.json.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(new URL('../..', import.meta.url).pathname);
const qRoot = process.env.B28_QUARANTINE_ROOT ?? join(homedir(), 'rocketry-data/quarantine');
const sealedDir = join(qRoot, 'b28-sealed');
const manifestPath = join(root, 'docs/internal/2.1-validation/B28-B30-SEALED-MANIFEST.json');
const predPath = join(root, 'docs/internal/2.1-validation/B28-B30-PREDICTIONS.json');
const outPath = join(root, 'docs/internal/2.1-validation/B28-B30-SCORES.json');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function maxOf(arr) {
  let m = -Infinity;
  for (let i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i];
  return m;
}

function isaPressureAltitude(pa) {
  return 44330.77 * (1 - (pa / 101325) ** 0.190263);
}

/** Robust generic CSV peak-altitude extractor (auto-detects header/units, checks sanity). */
function extractPeakFromCsv(text, label) {
  const lines = text.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 5) return { ok: false, reason: 'fewer than 5 lines' };
  const hdr = lines[0].replace(/^#/, '').split(',').map((s) => s.trim());
  const lhdr = hdr.map((s) => s.toLowerCase());

  // 1. Prefer explicit altitude/height column
  let altIdx = lhdr.findIndex((c) => /\b(falt|alt|altitude|height|baro_alt|agl)\b/.test(c));
  if (altIdx < 0) altIdx = lhdr.findIndex((c) => c.includes('alt') || c.includes('height'));
  // 2. Otherwise check pressure column (Pa, mbar/hPa)
  const presIdx = altIdx < 0 ? lhdr.findIndex((c) => c.includes('press') || c === 'p' || c === 'pa' || c === 'baro') : -1;

  if (altIdx >= 0) {
    const colName = hdr[altIdx];
    const isFt = /\bft\b|feet/i.test(colName) || (label.includes('Eggtimer') && !/\(m\)|meters/i.test(colName));
    const vals = [];
    for (let i = 1; i < lines.length; i++) {
      const v = Number(lines[i].split(',')[altIdx]);
      if (Number.isFinite(v)) vals.push(isFt ? v * 0.3048 : v);
    }
    if (vals.length < 5) return { ok: false, reason: `column ${colName} had < 5 numeric values` };
    const startVal = vals.slice(0, Math.min(10, vals.length)).sort((a, b) => a - b)[Math.floor(Math.min(10, vals.length) / 2)];
    const peakRaw = maxOf(vals);
    const agl = peakRaw - (Math.abs(startVal) > 50 ? startVal : 0);
    return { ok: true, column: colName, units: isFt ? 'ft->m' : 'm', samples: vals.length, baselineM: startVal, peakRawM: peakRaw, apogeeAglM: agl };
  }

  if (presIdx >= 0) {
    const colName = hdr[presIdx];
    const vals = [];
    for (let i = 1; i < lines.length; i++) {
      const v = Number(lines[i].split(',')[presIdx]);
      if (Number.isFinite(v) && v > 0) vals.push(v);
    }
    if (vals.length < 5) return { ok: false, reason: `pressure column ${colName} had < 5 positive values` };
    // Detect Pa (~80000-105000) vs hPa/mbar (~800-1050) vs bar (~0.8-1.05)
    const p0 = vals.slice(0, Math.min(20, vals.length)).sort((a, b) => a - b)[Math.floor(Math.min(20, vals.length) / 2)];
    const scale = p0 < 5 ? 100000 : p0 < 2000 ? 100 : 1;
    const alts = vals.map((p) => isaPressureAltitude(p * scale));
    const base = isaPressureAltitude(p0 * scale);
    const peak = maxOf(alts);
    return { ok: true, column: colName, units: `pressure*${scale}->ISA m`, samples: vals.length, baselineM: base, peakRawM: peak, apogeeAglM: peak - base };
  }

  // 3. Headerless numeric CSV fallback (e.g. time, alt or pressure): inspect first numeric columns
  const cols = lines[0].split(',').map((s) => Number(s.trim()));
  if (cols.every(Number.isFinite) && cols.length >= 2) {
    const c1 = [];
    for (const l of lines) {
      const v = Number(l.split(',')[1]);
      if (Number.isFinite(v)) c1.push(v);
    }
    const p0 = c1[0];
    if (p0 > 50000 && p0 < 120000) {
      const alts = c1.map((p) => isaPressureAltitude(p));
      const base = isaPressureAltitude(p0);
      const peak = maxOf(alts);
      return { ok: true, column: 'col[1] (headerless Pa)', units: 'Pa->ISA m', samples: c1.length, baselineM: base, peakRawM: peak, apogeeAglM: peak - base };
    }
    const peak = maxOf(c1);
    return { ok: true, column: 'col[1] (headerless)', units: 'raw-unverified', samples: c1.length, baselineM: p0, peakRawM: peak, apogeeAglM: peak - p0 };
  }

  return { ok: false, reason: `no recognized altitude/pressure column in header: ${hdr.slice(0, 12).join(', ')}` };
}

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const preds = JSON.parse(await readFile(predPath, 'utf8'));

// Step 1: Verify SHA-256 custody of ALL sealed files before scoring.
const verifiedFiles = new Map();
for (const entry of manifest.sealedOutcomes) {
  const full = join(sealedDir, entry.local);
  const buf = await readFile(full);
  const actual = sha256(buf);
  if (actual !== entry.sha256) {
    throw new Error(`CUSTODY FAILURE on ${entry.local}: expected ${entry.sha256}, got ${actual}`);
  }
  verifiedFiles.set(entry.local, { entry, text: buf.toString('utf8') });
}

const byId = new Map();
for (const [, v] of verifiedFiles) {
  const arr = byId.get(v.entry.id) ?? [];
  arr.push(v);
  byId.set(v.entry.id, arr);
}

const scores = [];
for (const pred of preds.predictions) {
  const files = byId.get(pred.id) ?? [];
  const extracted = files.map(({ entry, text }) => ({
    file: entry.local,
    sha256: entry.sha256,
    ...extractPeakFromCsv(text, entry.local),
  }));
  const primary = extracted.find((e) => e.ok && e.apogeeAglM > 50);
  const errPct = primary ? 100 * (pred.predictedApogeeM / primary.apogeeAglM - 1) : null;
  scores.push({
    id: pred.id,
    class: pred.class,
    predictedApogeeM: pred.predictedApogeeM,
    predictedMaxMach: pred.predictedMaxMach,
    measuredApogeeAglM: primary?.apogeeAglM ?? null,
    errorPct: errPct,
    pass10Pct: errPct !== null ? Math.abs(errPct) <= 10 : null,
    extractions: extracted,
  });
}

const payload = {
  cohort: 'B28-B30',
  scoredAtUtc: new Date().toISOString(),
  engineSha256: preds.engineSha256,
  custodyVerified: true,
  scores,
};
await writeFile(outPath, JSON.stringify(payload, null, 2) + '\n');
console.log(`=== Pre-Sealed Blind Cohort B28–B30 Verbatim Scores (WASM ${preds.engineSha256.slice(0, 12)}) ===`);
for (const s of scores) {
  const m = s.measuredApogeeAglM !== null ? `${s.measuredApogeeAglM.toFixed(1)} m` : 'UNSCORABLE';
  const e = s.errorPct !== null ? `${s.errorPct >= 0 ? '+' : ''}${s.errorPct.toFixed(2)}% (${s.pass10Pct ? 'PASS' : 'MISS'})` : '—';
  console.log(`  ${s.id.padEnd(26)} pred=${s.predictedApogeeM.toFixed(1)} m  meas=${m}  err=${e}`);
}
