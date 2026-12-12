// B27-BYU-FAR strictly blind scoring (Primary Raven + Secondary Raven + GPS Tracker).
// Run ONLY after B27-PREDICTIONS.json, B27-SEALED-MANIFEST.json, RUN-RECORD-B27-blind.md,
// and this script are committed. Verifies EVERY sealed file's SHA-256 before parsing.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const manifest = JSON.parse(await readFile('docs/internal/collegiate-1.0/B27-SEALED-MANIFEST.json', 'utf8'));
const preds = JSON.parse(await readFile('docs/internal/collegiate-1.0/B27-PREDICTIONS.json', 'utf8'));
const sealedRoot = process.argv[2] ?? manifest.sealedRoot ?? '/tmp/astraea-b27-sealed';

// Verify EVERY sealed file SHA-256 first
for (const v of manifest.vehicles) {
  for (const s of v.sealed) {
    const buf = await readFile(join(sealedRoot, v.id, s.file));
    const actual = createHash('sha256').update(buf).digest('hex');
    if (actual !== s.sha256) throw new Error(`SHA-256 mismatch for ${v.id}/${s.file}`);
  }
}

function medianOf(arr) {
  const s = arr.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function splitLine(line) {
  return line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
}

function parseTimeCell(raw) {
  if (!raw) return NaN;
  const n = Number(raw);
  if (Number.isFinite(n)) return n;
  const m = /(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(raw);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
}

async function parseBaroCsv(vehicleId, file) {
  const text = await readFile(join(sealedRoot, vehicleId, file), 'utf8');
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
  let hi = -1;
  for (let i = 0; i < Math.min(40, lines.length); i++) {
    const cols = splitLine(lines[i]).map((c) => c.toLowerCase());
    if (cols.some((c) => /time/.test(c)) && cols.some((c) => /alt|height|press/.test(c))) {
      hi = i;
      break;
    }
  }
  if (hi < 0) return { error: 'no CSV header found', file, sha256Verified: true };

  const header = splitLine(lines[hi]);
  const lower = header.map((h) => h.toLowerCase());
  const ti = lower.findIndex((h) => /flight.?time|elapsed/.test(h)) >= 0
    ? lower.findIndex((h) => /flight.?time|elapsed/.test(h))
    : lower.findIndex((h) => /^time(\b|\(|_)/.test(h));

  // Prefer Baro ASL minus pad median (avoids Raven/BlueRaven unzeroed AGL offset),
  // falling back to Baro AGL / Altitude.
  let ai = lower.findIndex((h) => /baro.*asl/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /baro.*agl/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /baro.*alt|altitude|^alt\b|^height\b/.test(h));
  if (ai < 0) return { error: 'no altitude column', file, sha256Verified: true, header };

  const altHeader = header[ai];
  const isMeters = /\(m\)|\[m\]|_m\b|meters|metres/i.test(altHeader);
  const toM = isMeters ? 1.0 : 0.3048;

  const rows = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const c = splitLine(lines[i]);
    const t = parseTimeCell(c[ti]);
    const v = Number(c[ai]);
    if (Number.isFinite(t) && Number.isFinite(v)) rows.push([t, v * toM]);
  }
  if (rows.length < 5) return { error: 'fewer than 5 rows', file, sha256Verified: true };

  const z0 = medianOf(rows.slice(0, Math.min(20, rows.length)).map((r) => r[1]));
  const agl = rows.map(([t, z]) => [t, z - z0]);
  let k = 0;
  for (let i = 1; i < agl.length; i++) if (agl[i][1] > agl[k][1]) k = i;

  // Detect any single-sample barometric ejection blast discontinuity (> 100 m in <= 0.25 s)
  const liftIdx = agl.findIndex(([, z]) => z >= 2.0);
  const t0 = liftIdx > 0 ? agl[liftIdx - 1][0] : agl[0][0];
  let spikeIdx = -1;
  for (let i = Math.max(2, liftIdx + 2); i < agl.length; i++) {
    const dt = agl[i][0] - agl[i - 1][0];
    if (agl[i][0] - t0 > 1.0 && dt > 0 && dt <= 0.25 && Math.abs(agl[i][1] - agl[i - 1][1]) > 100) {
      spikeIdx = i;
      break;
    }
  }
  const searchEnd = spikeIdx > 0 && agl[spikeIdx - 1][1] > 0.5 * agl[k][1] ? spikeIdx - 1 : agl.length - 1;
  let kNat = 0;
  for (let i = 1; i <= searchEnd; i++) if (agl[i][1] > agl[kNat][1]) kNat = i;

  return {
    file,
    sha256Verified: true,
    timeCol: header[ti],
    altCol: altHeader,
    unit: isMeters ? 'm' : 'ft',
    samples: agl.length,
    baselineSubtractedM: z0,
    apogeeM: agl[kNat][1],
    rawMaxM: agl[k][1],
    apogeeTimeS: agl[kNat][0] - t0,
    ejectionSpikeIdx: spikeIdx >= 0 ? spikeIdx : null,
  };
}

async function parseGpsCsv(vehicleId, file) {
  const text = await readFile(join(sealedRoot, vehicleId, file), 'utf8');
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
  const hi = lines.findIndex((l) => /alt/i.test(l) && /lat/i.test(l));
  if (hi < 0) return { error: 'no GPS header found', file, sha256Verified: true };
  const header = splitLine(lines[hi]);
  const lower = header.map((h) => h.toLowerCase());
  const aglI = lower.findIndex((h) => /altitude\s*agl/.test(h));
  const altI = aglI >= 0 ? aglI : lower.findIndex((h) => /^alt(\b|\s|\(|_)/.test(h));
  const fixI = lower.findIndex((h) => /^fix$/.test(h));
  const isMeters = /\(m\)|\[m\]|meters|metres/i.test(header[altI]);
  const toM = isMeters ? 1.0 : 0.3048;

  const vals = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const c = splitLine(lines[i]);
    if (fixI >= 0 && Number(c[fixI]) < 3) continue;
    const v = Number(c[altI]);
    if (Number.isFinite(v)) vals.push(v * toM);
  }
  if (vals.length < 5) return { error: 'fewer than 5 3D-fix GPS rows', file, sha256Verified: true };
  const z0 = aglI >= 0 ? 0 : medianOf(vals.slice(0, Math.min(10, vals.length)));
  const maxAglM = Math.max(...vals.map((z) => z - z0));
  return { file, sha256Verified: true, altCol: header[altI], unit: isMeters ? 'm' : 'ft', samples: vals.length, apogeeM: maxAglM };
}

const c = preds.cases[0];
const primary = await parseBaroCsv('B27-BYU-FAR', 'Primary_lowrate.csv');
const secondary = await parseBaroCsv('B27-BYU-FAR', 'Secondary_lowrate.csv');
const gps = await parseGpsCsv('B27-BYU-FAR', 'GPSTrk05406_03-21-2026_11_52_18.csv');

const used = !primary.error && primary.apogeeM > 100 ? primary : (!secondary.error && secondary.apogeeM > 100 ? secondary : gps);
const p = c.primary;
const errPct = 100 * (p.apogeeM / used.apogeeM - 1);
const inside90 = used.apogeeM >= p.interval90M[0] && used.apogeeM <= p.interval90M[1];

const out = {
  scoredAt: new Date().toISOString(),
  engineCommit: preds.engineCommit,
  engineSha256: preds.engineSha256,
  allManifestSha256Verified: true,
  case: {
    id: c.id,
    vehicleId: c.vehicleId,
    source: c.source,
    primary,
    secondary,
    gps,
    usedSource: used === primary ? 'primary-raven' : (used === secondary ? 'secondary-raven' : 'gps'),
    predictedApogeeM: p.apogeeM,
    measuredApogeeM: used.apogeeM,
    maxMach: p.maxMach,
    apogeeErrorPct: errPct,
    within10Pct: Math.abs(errPct) <= 10,
    insideInterval90: inside90,
    gpsErrorPct: !gps.error ? 100 * (p.apogeeM / gps.apogeeM - 1) : null,
    primarySecondaryPct: (!primary.error && !secondary.error) ? 100 * (secondary.apogeeM / primary.apogeeM - 1) : null,
  },
};

await writeFile('docs/internal/collegiate-1.0/B27-SCORES.json', JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
