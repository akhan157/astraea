// B2–B6 blind cohort scoring (run record RUN-RECORD-B2-B6-blind.md).
// Run ONLY after B2-B6-PREDICTIONS.json and this script are committed.
// Verifies every sealed file's SHA-256 against B2-B6-SEALED-MANIFEST.json,
// then extracts apogee, time-to-apogee, main descent rate, and GPS drift
// (wherever present) using frozen, source-agnostic column rules.
//
// Usage: node scripts/blind-cohort/score-b2-b6.mjs <root dir>
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('usage: score-b2-b6.mjs <root dir>');

const manifest = JSON.parse(await readFile('docs/internal/collegiate-1.0/B2-B6-SEALED-MANIFEST.json', 'utf8'));
const preds = JSON.parse(await readFile('docs/internal/collegiate-1.0/B2-B6-PREDICTIONS.json', 'utf8'));
const b1Scores = JSON.parse(await readFile('docs/internal/collegiate-1.0/B1-SCORES.json', 'utf8'));

// Frozen case -> sealed outcome mapping (decided from filenames before unsealing).
const CASE_FILES = {
  'B2-Hyperion-II': {
    vehicleId: 'B2-Hyperion-II',
    primary: 'flight-data/2025-08-21_primary_blueraven_lr.csv',
    secondary: 'flight-data/2025-08-21_redundant_telemega.csv',
  },
  'B3-UND-SLI-2024-FS1': {
    vehicleId: 'B3-UND-SLI-2024-Full',
    primary: 'Data/Full Scale Launch 1/Primary_Data.csv',
    secondary: 'Data/Full Scale Launch 1/Secondary Data.csv',
  },
  'B3-UND-SLI-2024-NSL': {
    vehicleId: 'B3-UND-SLI-2024-Full',
    primary: 'Data/Huntsville/University of North Dakota Raw Altimeter Data - Huntsville.csv',
  },
  'B4-UND-SLI-2024-Scale': {
    vehicleId: 'B4-UND-SLI-2024-Scale',
    primary: 'Data/Scale/Scale_Stratologger.csv',
  },
  'B5-UND-IREC-2024': {
    vehicleId: 'B5-UND-IREC-2024',
    primary: 'Analysis/IREC_Primary_Flight_Data.csv',
    secondary: 'Analysis/IREC_Secondary_Flight_Data.csv',
  },
  'B6-OSU-Nomad-Test': {
    vehicleId: 'B6-OSU-BSLI-Nomad',
    primary: 'flight-data-logs/nomad_test_flight_2026-4-11/nomad_test_flight_2026-4-11_flight_only.csv',
    gps: 'flight-data-logs/nomad_test_flight_2026-4-11/TeleGPS_GPS_data.csv',
  },
  'B6-OSU-Nomad-IREC': {
    vehicleId: 'B6-OSU-BSLI-Nomad',
    primary: 'flight-data-logs/nomad_irec_2026_6_18/analysis/2026-06-17 Nomad IREC EasyMini Poland.csv',
  },
};

function findEntry(vehicleId, origPath) {
  const v = manifest.vehicles.find((x) => x.id === vehicleId);
  const e = v?.sealed.find((s) => s.path === origPath);
  if (!e) throw new Error(`manifest entry missing: ${vehicleId} :: ${origPath}`);
  return e;
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function medianOf(arr) {
  const s = arr.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function splitCsvLine(line) {
  return line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
}

async function parseOutcome(vehicleId, entry) {
  const filePath = join(root, 'sealed', vehicleId, entry.file);
  const buf = await readFile(filePath);
  const actualSha = createHash('sha256').update(buf).digest('hex');
  if (actualSha !== entry.sha256) throw new Error(`SHA-256 mismatch for ${entry.file}: ${actualSha} !== ${entry.sha256}`);

  const lines = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  const hi = lines.findIndex((l) => {
    const cols = splitCsvLine(l).map((c) => c.toLowerCase());
    const hasTime = cols.some((c) => /time|^t$|timestamp/.test(c));
    const hasAlt = cols.some((c) => /alt|height/.test(c));
    return hasTime && hasAlt;
  });
  if (hi < 0) return { error: 'no header with time and altitude/height columns', preview: lines.slice(0, 3) };

  const header = splitCsvLine(lines[hi]);
  const lower = header.map((h) => h.toLowerCase());

  // Time column: prefer flight_time / elapsed time over wall-clock timestamp.
  let ti = lower.findIndex((h) => /flight.?time|elapsed/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /^time(\b|\s|\(|_)|^t$/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /time/.test(h));

  // Altitude column: prefer baro/AGL/height over raw MSL/GPS altitude.
  let ai = lower.findIndex((h) => /baro.*agl|agl.*alt|alt.*agl/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^height(\b|\s|\(|_)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /baro.*alt/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^altitude(\b|\s|\(|_)|^alt(\b|\s|\(|_)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /alt|height/.test(h));

  const altHeader = header[ai];
  const preamble = lines.slice(0, hi).join(' ');
  const isAltus = lower.includes('state') && (lower.includes('height') || lower.includes('pressure') || lower.includes('battery'));
  const explicitMeters = /\(m\)|\[m\]|_m\b|meters|metres/i.test(altHeader) || (/\bmeters\b|\bmetres\b/i.test(preamble) && !/\bfeet\b|\bft\b/i.test(altHeader));
  const explicitFeet = /\(ft\)|\[ft\]|_ft\b|feet/i.test(altHeader);
  const toM = explicitFeet ? 0.3048 : (explicitMeters || isAltus ? 1.0 : 0.3048);

  // Optional GPS lat/lon columns for drift.
  const latI = lower.findIndex((h) => /^lat(itude)?(\b|\s|\(|_)/.test(h));
  const lonI = lower.findIndex((h) => /^lon(gitude)?(\b|\s|\(|_)/.test(h));

  const rows = [];
  const gpsPts = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const t = Number(cols[ti]);
    const z = Number(cols[ai]) * toM;
    if (Number.isFinite(t) && Number.isFinite(z)) rows.push([t, z]);
    if (latI >= 0 && lonI >= 0) {
      const lat = Number(cols[latI]);
      const lon = Number(cols[lonI]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) > 0.1 && Math.abs(lon) > 0.1) {
        gpsPts.push([lat, lon]);
      }
    }
  }
  if (rows.length < 5) return { error: 'fewer than 5 numeric rows', header };

  // Baseline subtraction if altitude appears to be MSL (initial median > 50 m).
  const z0 = medianOf(rows.slice(0, Math.min(10, rows.length)).map((r) => r[1]));
  const baselineSubtractedM = Math.abs(z0) > 50 ? z0 : 0;
  const aglRows = rows.map(([t, z]) => [t, z - baselineSubtractedM]);

  // Apogee index.
  let k = 0;
  for (let i = 1; i < aglRows.length; i++) if (aglRows[i][1] > aglRows[k][1]) k = i;

  // Liftoff time: first point reaching 2 m AGL (or rows[0][0] if log starts near liftoff).
  const liftIdx = aglRows.findIndex(([, z]) => z >= 2.0);
  const t0 = liftIdx > 0 && aglRows[0][1] < 2.0 ? aglRows[Math.max(0, liftIdx - 1)][0] : aglRows[0][0];
  const apogeeTimeS = aglRows[k][0] - t0;

  // Main descent rate: least-squares slope on descending samples between 120 m and 30 m AGL.
  const down = aglRows.slice(k).filter(([, z]) => z <= 120 && z >= 30);
  let mainDescentMps = NaN;
  if (down.length >= 2) {
    const n = down.length;
    const mt = down.reduce((a, r) => a + r[0], 0) / n;
    const mz = down.reduce((a, r) => a + r[1], 0) / n;
    const denom = down.reduce((a, r) => a + (r[0] - mt) ** 2, 0);
    if (denom > 0) mainDescentMps = -down.reduce((a, r) => a + (r[0] - mt) * (r[1] - mz), 0) / denom;
  }

  const driftM = gpsPts.length >= 2
    ? haversineM(gpsPts[0][0], gpsPts[0][1], gpsPts[gpsPts.length - 1][0], gpsPts[gpsPts.length - 1][1])
    : null;

  return {
    file: entry.file,
    sha256Verified: true,
    timeCol: header[ti],
    altCol: altHeader,
    unit: toM === 1 ? 'm' : 'ft',
    baselineSubtractedM,
    samples: aglRows.length,
    apogeeM: aglRows[k][1],
    apogeeTimeS,
    mainDescentMps,
    driftM,
  };
}

async function parseGpsOnlyDrift(vehicleId, entry) {
  const filePath = join(root, 'sealed', vehicleId, entry.file);
  const buf = await readFile(filePath);
  const actualSha = createHash('sha256').update(buf).digest('hex');
  if (actualSha !== entry.sha256) throw new Error(`SHA-256 mismatch for ${entry.file}`);
  const lines = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  const hi = lines.findIndex((l) => /lat/i.test(l) && /lon/i.test(l));
  if (hi < 0) return null;
  const header = splitCsvLine(lines[hi]).map((h) => h.toLowerCase());
  const latI = header.findIndex((h) => /lat/.test(h));
  const lonI = header.findIndex((h) => /lon/.test(h));
  const pts = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const lat = Number(cols[latI]);
    const lon = Number(cols[lonI]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) > 0.1 && Math.abs(lon) > 0.1) pts.push([lat, lon]);
  }
  return pts.length >= 2 ? haversineM(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]) : null;
}

const scoredCases = [];
for (const c of preds.cases) {
  const map = CASE_FILES[c.id];
  if (!map) throw new Error(`no file map for ${c.id}`);
  const row = { id: c.id, vehicleId: c.vehicleId, source: c.source };
  row.primary = await parseOutcome(map.vehicleId, findEntry(map.vehicleId, map.primary));
  if (map.secondary) {
    row.secondary = await parseOutcome(map.vehicleId, findEntry(map.vehicleId, map.secondary));
  }
  if (map.gps) {
    row.gpsDriftM = await parseGpsOnlyDrift(map.vehicleId, findEntry(map.vehicleId, map.gps));
  }

  const m = row.primary;
  const p = c.primary;
  if (m && !m.error && p && !p.failure && m.apogeeM > 10) {
    row.apogeeErrorPct = 100 * (p.apogeeM / m.apogeeM - 1);
    row.insideInterval90 = m.apogeeM >= p.interval90M[0] && m.apogeeM <= p.interval90M[1];
    row.apogeeTimeDiffS = Number.isFinite(m.apogeeTimeS) ? p.apogeeTimeS - m.apogeeTimeS : null;
    row.mainDescentDiffMps = Number.isFinite(m.mainDescentMps) && Number.isFinite(p.mainDescentMps)
      ? p.mainDescentMps - m.mainDescentMps : null;
    const measuredDrift = m.driftM ?? row.secondary?.driftM ?? row.gpsDriftM ?? null;
    row.measuredDriftM = measuredDrift;
    row.driftDiffM = measuredDrift !== null && Number.isFinite(p.landingDriftM) ? p.landingDriftM - measuredDrift : null;
    if (row.secondary && !row.secondary.error && row.secondary.apogeeM > 10) {
      row.primarySecondaryPct = 100 * (row.secondary.apogeeM / m.apogeeM - 1);
    }
    if (c.sensitivity && !c.sensitivity.failure) {
      row.sensitivityErrorPct = 100 * (c.sensitivity.apogeeM / m.apogeeM - 1);
    }
    row.wind0ErrorPct = 100 * (p.apogeeWind0M / m.apogeeM - 1);
    row.wind6ErrorPct = 100 * (p.apogeeWind6M / m.apogeeM - 1);
  }
  scoredCases.push(row);
}

// Per-vehicle medians (B2–B6) and combined B1–B6 cohort summary.
const byVehicle = new Map();
for (const r of scoredCases) {
  if (!byVehicle.has(r.vehicleId)) byVehicle.set(r.vehicleId, []);
  byVehicle.get(r.vehicleId).push(r);
}

const vehicleSummary = [
  {
    vehicleId: 'B1-UND-SLI-2023',
    source: 'UND-ARC/NASA-Student-Launch-2023',
    flights: b1Scores.cases.length,
    medianApogeeErrorPct: b1Scores.vehicleMedianErrorPct,
    within10Pct: Math.abs(b1Scores.vehicleMedianErrorPct) <= 10,
    inside90Count: b1Scores.cases.filter((x) => x.insideInterval90).length,
  },
];

for (const [vehicleId, rows] of byVehicle.entries()) {
  const errs = rows.map((r) => r.apogeeErrorPct).filter(Number.isFinite);
  const med = medianOf(errs);
  vehicleSummary.push({
    vehicleId,
    source: rows[0].source,
    flights: errs.length,
    medianApogeeErrorPct: med,
    within10Pct: Number.isFinite(med) && Math.abs(med) <= 10,
    inside90Count: rows.filter((r) => r.insideInterval90).length,
  });
}

const validVehicleMedians = vehicleSummary.map((v) => v.medianApogeeErrorPct).filter(Number.isFinite);
const overallBiasPct = validVehicleMedians.reduce((a, b) => a + b, 0) / validVehicleMedians.length;
const totalFlights = vehicleSummary.reduce((a, v) => a + v.flights, 0);
const totalInside90 = vehicleSummary.reduce((a, v) => a + v.inside90Count, 0);
const coverage90Pct = totalFlights ? (100 * totalInside90) / totalFlights : NaN;
const vehiclesWithin10 = vehicleSummary.filter((v) => v.within10Pct).length;

const summary = {
  scoredAt: new Date().toISOString(),
  predictionsCommitEngine: preds.engineSha256,
  cases: scoredCases,
  cohortB1toB6: {
    vehicles: vehicleSummary,
    distinctVehicles: vehicleSummary.length,
    independentSources: new Set(vehicleSummary.map((v) => v.source.split('/')[0])).size,
    totalScoredFlights: totalFlights,
    vehiclesWithin10Pct: vehiclesWithin10,
    overallVehicleWeightedBiasPct: overallBiasPct,
    passBias5Pct: Math.abs(overallBiasPct) <= 5,
    interval90Inside: totalInside90,
    interval90CoveragePct: coverage90Pct,
    passCoverage80Pct: coverage90Pct >= 80,
  },
};

await writeFile('docs/internal/collegiate-1.0/B2-B6-SCORES.json', JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
