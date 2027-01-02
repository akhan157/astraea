// Wave 3 Pre-Sealed Blind Cohort B31 Frozen Scorer
// Committed BEFORE unsealing quarantine/b31-sealed/. Verifies SHA-256 of every sealed
// Raven flight file against B31-SEALED-MANIFEST.json before reading.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(new URL('../..', import.meta.url).pathname);
const qRoot = process.env.B31_QUARANTINE_ROOT ?? join(homedir(), 'rocketry-data/quarantine');
const sealedDir = join(qRoot, 'b31-sealed');
const manifestPath = join(root, 'docs/internal/2.1-validation/B31-SEALED-MANIFEST.json');
const predPath = join(root, 'docs/internal/2.1-validation/B31-PREDICTIONS.json');
const outPath = join(root, 'docs/internal/2.1-validation/B31-SCORES.json');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
function maxOf(arr) { let m = -Infinity; for (let i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i]; return m; }
function isaAlt(pa) { return 44330.77 * (1 - (pa / 101325) ** 0.190263); }

function extractRavenPeak(text) {
  const lines = text.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 10) return { ok: false, reason: 'fewer than 10 lines' };
  // Featherweight Raven / FIP CSV or tab/comma-delimited text
  const hdrIdx = lines.findIndex((l) => /alt|baro|press|height/i.test(l) && /[,;\t]/.test(l));
  if (hdrIdx < 0) return { ok: false, reason: `no recognized header in first lines: ${lines[0].slice(0, 120)}` };
  const sep = lines[hdrIdx].includes(',') ? ',' : lines[hdrIdx].includes('\t') ? '\t' : ';';
  const hdr = lines[hdrIdx].split(sep).map((s) => s.trim());
  const lhdr = hdr.map((s) => s.toLowerCase());
  let altIdx = lhdr.findIndex((c) => /baro.*alt|alt.*agl|altitude|baro_alt|agl/.test(c));
  if (altIdx < 0) altIdx = lhdr.findIndex((c) => c.includes('alt') || c.includes('height'));
  const presIdx = altIdx < 0 ? lhdr.findIndex((c) => c.includes('press') || c === 'baro') : -1;

  if (altIdx >= 0) {
    const colName = hdr[altIdx];
    const isFt = /ft|feet/i.test(colName) && !/\(m\)|meter/i.test(colName);
    const vals = [];
    for (let i = hdrIdx + 1; i < lines.length; i++) {
      const v = Number(lines[i].split(sep)[altIdx]);
      if (Number.isFinite(v)) vals.push(isFt ? v * 0.3048 : v);
    }
    if (vals.length < 5) return { ok: false, reason: `col ${colName} < 5 numeric values` };
    const base = vals.slice(0, Math.min(20, vals.length)).sort((a, b) => a - b)[Math.floor(Math.min(20, vals.length) / 2)];
    const peak = maxOf(vals);
    const agl = peak - (Math.abs(base) > 50 ? base : 0);
    return { ok: true, column: colName, units: isFt ? 'ft->m' : 'm', samples: vals.length, baselineM: base, peakRawM: peak, apogeeAglM: agl };
  }
  if (presIdx >= 0) {
    const colName = hdr[presIdx];
    const vals = [];
    for (let i = hdrIdx + 1; i < lines.length; i++) {
      const v = Number(lines[i].split(sep)[presIdx]);
      if (Number.isFinite(v) && v > 0) vals.push(v);
    }
    if (vals.length < 5) return { ok: false, reason: `pres col ${colName} < 5 positive values` };
    const p0 = vals.slice(0, Math.min(20, vals.length)).sort((a, b) => a - b)[Math.floor(Math.min(20, vals.length) / 2)];
    const scale = /psi/i.test(colName) ? 6894.757293 : p0 < 5 ? 100000 : p0 < 2000 ? 100 : 1;
    const alts = vals.map((p) => isaAlt(p * scale));
    const base = isaAlt(p0 * scale);
    const peak = maxOf(alts);
    return { ok: true, column: colName, units: `pres*${scale}->ISA m`, samples: vals.length, baselineM: base, peakRawM: peak, apogeeAglM: peak - base };
  }
  return { ok: false, reason: `no alt/pressure column in ${hdr.slice(0, 12).join(', ')}` };
}

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const preds = JSON.parse(await readFile(predPath, 'utf8'));

const extractions = [];
for (const entry of manifest.sealedOutcomes) {
  const buf = await readFile(join(sealedDir, entry.local));
  const actual = sha256(buf);
  if (actual !== entry.sha256) throw new Error(`CUSTODY FAILURE on ${entry.local}`);
  extractions.push({ file: entry.local, sha256: entry.sha256, ...extractRavenPeak(buf.toString('utf8')) });
}

const pred = preds.predictions[0];
const primary = extractions.find((e) => e.ok && e.apogeeAglM > 100);
const errPct = primary ? 100 * (pred.predictedApogeeM / primary.apogeeAglM - 1) : null;

const payload = {
  cohort: 'B31',
  scoredAtUtc: new Date().toISOString(),
  engineSha256: preds.engineSha256,
  custodyVerified: true,
  scores: [{
    id: pred.id,
    class: pred.class,
    predictedApogeeM: pred.predictedApogeeM,
    predictedMaxMach: pred.predictedMaxMach,
    measuredApogeeAglM: primary?.apogeeAglM ?? null,
    errorPct: errPct,
    pass10Pct: errPct !== null ? Math.abs(errPct) <= 10 : null,
    extractions,
  }],
};

await writeFile(outPath, JSON.stringify(payload, null, 2) + '\n');
console.log(`=== Pre-Sealed Blind Cohort B31 Verbatim Score (WASM ${preds.engineSha256.slice(0, 12)}) ===`);
console.log(`  ${pred.id}  pred=${pred.predictedApogeeM.toFixed(1)} m (M ${pred.predictedMaxMach.toFixed(2)})  meas=${primary ? primary.apogeeAglM.toFixed(1) + ' m' : 'UNSCORABLE'}  err=${errPct !== null ? (errPct >= 0 ? '+' : '') + errPct.toFixed(2) + '%' : '—'}`);
