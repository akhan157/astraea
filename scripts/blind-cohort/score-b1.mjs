// B1 scoring (run record RUN-RECORD-B1-und-arc-blind.md). Run only after
// B1-PREDICTIONS.json is committed. Verifies each sealed file's SHA-256, then
// applies the frozen measurement definitions.
// Usage: node scripts/blind-cohort/score-b1.mjs <root dir>
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = process.argv[2];
const manifest = JSON.parse(await readFile(join(root, 'SEALED-MANIFEST.json'), 'utf8'));
const preds = JSON.parse(await readFile('docs/internal/collegiate-1.0/B1-PREDICTIONS.json', 'utf8'));
const FOLDERS = { 'B1-FRR': 'Full Scale/2023_3_5_FRR', 'B1-FS2': 'Full Scale 2; 4-2-2023', 'B1-NSL': 'Full Scale/NSLI Launch' };

async function series(entry) {
  const buf = await readFile(join(root, 'sealed', entry.file));
  if (createHash('sha256').update(buf).digest('hex') !== entry.sha256) throw new Error(`hash mismatch: ${entry.file}`);
  const lines = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  const hi = lines.findIndex((l) => /time/i.test(l) && /alt/i.test(l));
  if (hi < 0) return { error: 'no header with time and altitude columns', header: lines.slice(0, 3) };
  const header = lines[hi].split(',').map((h) => h.trim());
  const ti = header.findIndex((h) => /time/i.test(h));
  const ai = header.findIndex((h) => /alt/i.test(h));
  const unitText = `${header[ai]} ${lines.slice(0, hi).join(' ')}`;
  const toM = /\(m\)|meters|metres/i.test(header[ai]) ? 1 : 0.3048; // PerfectFlite default ft
  const rows = lines.slice(hi + 1).map((l) => l.split(',')).map((c) => [Number(c[ti]), Number(c[ai]) * toM]).filter(([t, z]) => Number.isFinite(t) && Number.isFinite(z));
  return { header, unit: toM === 1 ? 'm' : 'ft', unitText: unitText.slice(0, 120), rows };
}

function measure(rows) {
  let k = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i][1] > rows[k][1]) k = i;
  const dt = rows.length > 1 ? (rows[rows.length - 1][0] - rows[0][0]) / (rows.length - 1) : NaN;
  const down = rows.slice(k).filter(([, z]) => z <= 120 && z >= 30);
  let descent = NaN;
  if (down.length >= 2) {
    const n = down.length, mt = down.reduce((a, r) => a + r[0], 0) / n, mz = down.reduce((a, r) => a + r[1], 0) / n;
    descent = -down.reduce((a, r) => a + (r[0] - mt) * (r[1] - mz), 0) / down.reduce((a, r) => a + (r[0] - mt) ** 2, 0);
  }
  return { apogeeM: rows[k][1], apogeeTimeS: rows[k][0], samplePeriodS: dt, mainDescentMps: descent, samples: rows.length };
}

const out = [];
for (const c of preds.cases) {
  const folder = FOLDERS[c.id];
  const files = manifest.sealed.filter((s) => s.path.includes(folder + '/') && s.path.endsWith('.csv'));
  const prim = files.find((f) => /Primary\.csv$/.test(f.path));
  const sec = files.find((f) => /Secondary\.csv$/.test(f.path));
  const row = { id: c.id };
  for (const [label, f] of [['primary', prim], ['secondary', sec]]) {
    if (!f) { row[label] = { error: 'file missing' }; continue; }
    const s = await series(f);
    row[label] = s.error ? s : { unit: s.unit, header: s.header, ...measure(s.rows) };
  }
  const m = row.primary;
  const p = c.primary;
  if (m && !m.error && p && !p.failure) {
    row.apogeeErrorPct = 100 * (p.apogeeM / m.apogeeM - 1);
    row.insideInterval90 = m.apogeeM >= p.interval90M[0] && m.apogeeM <= p.interval90M[1];
    row.apogeeTimeDiffS = p.apogeeTimeS - m.apogeeTimeS;
    row.mainDescentDiffMps = p.mainDescentMps - m.mainDescentMps;
    if (row.secondary && !row.secondary.error) row.primarySecondaryPct = 100 * (row.secondary.apogeeM / m.apogeeM - 1);
    if (c.sensitivity && !c.sensitivity.failure) row.sensitivityErrorPct = 100 * (c.sensitivity.apogeeM / m.apogeeM - 1);
    row.wind0ErrorPct = 100 * (p.apogeeWind0M / m.apogeeM - 1);
    row.wind6ErrorPct = 100 * (p.apogeeWind6M / m.apogeeM - 1);
  }
  out.push(row);
}
const errs = out.map((r) => r.apogeeErrorPct).filter(Number.isFinite).sort((a, b) => a - b);
const median = errs.length ? (errs.length % 2 ? errs[(errs.length - 1) / 2] : (errs[errs.length / 2 - 1] + errs[errs.length / 2]) / 2) : NaN;
const result = { scoredAt: new Date().toISOString(), predictionsCommitEngine: preds.engineSha256, cases: out, vehicleMedianErrorPct: median, passTenPct: Math.abs(median) <= 10 };
await writeFile('docs/internal/collegiate-1.0/B1-SCORES.json', JSON.stringify(result, (k, v) => (k === 'rows' ? undefined : v), 2));
console.log(JSON.stringify(result, (k, v) => (k === 'header' ? undefined : v), 2));
