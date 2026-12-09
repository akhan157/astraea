// B7–B14 blind cohort scoring (run record RUN-RECORD-B7-B14-blind.md).
// Run ONLY after B7-B14-PREDICTIONS.json and this script are committed.
// Verifies every sealed file's SHA-256 against B7-B14-SEALED-MANIFEST.json,
// then extracts apogee, time-to-apogee, main descent rate, and GPS drift
// (wherever present) using frozen, source-agnostic column rules.
//
// Usage: node scripts/blind-cohort/score-b7-b14.mjs [sealedRoot]
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const manifest = JSON.parse(await readFile('docs/internal/collegiate-1.0/B7-B14-SEALED-MANIFEST.json', 'utf8'));
const preds = JSON.parse(await readFile('docs/internal/collegiate-1.0/B7-B14-PREDICTIONS.json', 'utf8'));
const b26Scores = JSON.parse(await readFile('docs/internal/collegiate-1.0/B2-B6-SCORES.json', 'utf8'));
const sealedRoot = process.argv[2] ?? manifest.sealedRoot ?? '/tmp/astraea-b7-b14-sealed';

// Frozen case -> sealed outcome mapping (decided strictly from filenames before unsealing).
const CASE_FILES = {
  'B7-NCSU-Subscale': {
    manifestVehicleId: 'B7-NCSU-SLI-2024-Subscale',
    primary: { path: 'MATLAB/CDR/dtl31.csv', defaultUnit: 'ft' },
  },
  'B8-NCSU-VDF': {
    manifestVehicleId: 'B8-NCSU-SLI-2024-Full',
    primary: { path: 'MATLAB/FRR/VDF_Flight_Data.csv', defaultUnit: 'ft' },
    secondary: { path: 'MATLAB/FRR/dtl34.csv', defaultUnit: 'ft' },
  },
  'B8-NCSU-Huntsville': {
    manifestVehicleId: 'B8-NCSU-SLI-2024-Full',
    primary: { path: 'MATLAB/PLAR/HuntsvilleFlight.csv', defaultUnit: 'ft' },
  },
  'B9-Reserve-FS1': {
    manifestVehicleId: 'B10-Reserve-NASA-SLI-2026',
    primary: { path: 'Full Scale Flight Analysis/Full Scale Flight 1.csv', defaultUnit: 'ft' },
    secondary: { path: 'Full Scale Flight Analysis/flight data.csv', defaultUnit: 'ft' },
  },
  'B9-Reserve-FS2': {
    manifestVehicleId: 'B10-Reserve-NASA-SLI-2026',
    primary: { path: 'Full Scale Flight Analysis 2/Primary Flight Data 3.csv', defaultUnit: 'ft' },
    secondary: { path: 'Full Scale Flight Analysis 2/Secondary Flight Data 3.csv', defaultUnit: 'ft' },
  },
  'B9-Reserve-FS3': {
    manifestVehicleId: 'B10-Reserve-NASA-SLI-2026',
    primary: { path: 'Full Scale Flight Analysis 3/Primary Flight Data 3.csv', defaultUnit: 'ft' },
    secondary: { path: 'Full Scale Flight Analysis 3/Secondary Flight Data 3.csv', defaultUnit: 'ft' },
  },
  'B10-NUSTARS-FT1': {
    manifestVehicleId: 'B10-NUSTARS-IREC-2026',
    primary: { path: 'plotting/data-2026/FT1/2026-03-08-serial-16162-flight-0003.csv', defaultUnit: 'ft' },
  },
  'B10-NUSTARS-Midland': {
    manifestVehicleId: 'B10-NUSTARS-IREC-2026',
    primary: { path: 'plotting/data-2026/Midland/Rocket_TeleMega.csv', defaultUnit: 'ft' },
    secondary: { path: 'plotting/data-2026/Midland/Rocket_BlRv_LR.csv', defaultUnit: 'ft' },
  },
  'B11-RIT-OTIS': {
    manifestVehicleId: 'B11-RIT-OTIS-IREC-2025',
    primary: { path: '2025/OTIS/RRC3/OTIS Primary RRC3.csv', defaultUnit: 'ft' },
    secondary: { path: '2025/OTIS/RRC3/OTIS Secondary RRC3.csv', defaultUnit: 'ft' },
    gps: { path: '2025/OTIS/FeatherWeights/rocket_received.csv' },
  },
  'B12-RIT-OMEN': {
    manifestVehicleId: 'B12-RIT-OMEN-IREC-2024',
    primary: { path: '2024/OMEN/OMEN_RRC3_Secondary_SN2.csv', defaultUnit: 'ft' },
  },
  'B13-Stanford-L2a': {
    manifestVehicleId: 'B13-Stanford-SSI-4in',
    primary: { path: 'Avionics/Flight_Data/FAR_2017-4-15/FAR_4-15-17_Strato.csv', defaultUnit: 'ft' },
    secondary: { path: 'Avionics/Flight_Data/FAR_2017-4-15/FAR_4-15-17_Raven.csv', defaultUnit: 'ft' },
  },
  'B13-Stanford-L3b': {
    manifestVehicleId: 'B13-Stanford-SSI-4in',
    primary: { path: 'Avionics/Flight_Data/FAR_2017-5-20/FAR_2017-5-20_Strato.pf2', defaultUnit: 'ft' },
    secondary: { path: 'Avionics/Flight_Data/FAR_2017-5-20/FAR_2017-5-20_Skybass/bmp.csv', defaultUnit: 'm' },
  },
  'B14-EPFL-Wildhorn': {
    manifestVehicleId: 'B14-EPFL-Wildhorn-2022',
    primary: { path: 'EPFL/Wildhorn - 2022/SRAD_Telemetry_Logging_Data/Wildhorn_Telemetry_RAW.csv', defaultUnit: 'm' },
  },
};

function findEntry(manifestVehicleId, origPath) {
  const v = manifest.vehicles.find((x) => x.id === manifestVehicleId);
  const e = v?.sealed.find((s) => s.path === origPath);
  if (!e) throw new Error(`manifest entry missing: ${manifestVehicleId} :: ${origPath}`);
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

function splitLine(line, delim) {
  return line.split(delim).map((c) => c.trim().replace(/^"|"$/g, ''));
}

function parseTimeCell(raw) {
  if (!raw) return NaN;
  const n = Number(raw);
  if (Number.isFinite(n)) return n;
  const m = /(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(raw);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return NaN;
}

function summarizeSeries(rows, gpsPts, meta) {
  if (rows.length < 5) return { error: 'fewer than 5 numeric rows', ...meta };
  // Detect millisecond timestamps if time header didn't already convert them.
  const dts = [];
  for (let i = 1; i < Math.min(rows.length, 50); i++) {
    const dt = rows[i][0] - rows[i - 1][0];
    if (dt > 0) dts.push(dt);
  }
  const medDt = medianOf(dts);
  const tSpan = rows[rows.length - 1][0] - rows[0][0];
  let timeScale = meta.timeScale ?? 1.0;
  if (timeScale === 1.0 && tSpan > 20000 && medDt >= 5) {
    timeScale = 0.001;
    rows = rows.map(([t, z]) => [t * 0.001, z]);
  }

  // Baseline subtraction if altitude appears to be MSL (initial median > 50 m).
  const z0 = medianOf(rows.slice(0, Math.min(10, rows.length)).map((r) => r[1]));
  const baselineSubtractedM = Math.abs(z0) > 50 ? z0 : 0;
  const aglRows = rows.map(([t, z]) => [t, z - baselineSubtractedM]);

  let k = 0;
  for (let i = 1; i < aglRows.length; i++) if (aglRows[i][1] > aglRows[k][1]) k = i;

  const liftIdx = aglRows.findIndex(([, z]) => z >= 2.0);
  const t0 = liftIdx > 0 && aglRows[0][1] < 2.0 ? aglRows[Math.max(0, liftIdx - 1)][0] : aglRows[0][0];
  const apogeeTimeS = aglRows[k][0] - t0;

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
    ...meta,
    timeScale,
    baselineSubtractedM,
    samples: aglRows.length,
    apogeeM: aglRows[k][1],
    apogeeTimeS,
    mainDescentMps,
    driftM,
  };
}

function parsePf2(text, entry, defaultUnit) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let sampleRate = 20;
  let toM = defaultUnit === 'm' ? 1.0 : 0.3048;
  for (const l of lines.slice(0, 60)) {
    const sr = /(?:sample\s*rate|rate|hz)\s*[=:]\s*([\d.]+)/i.exec(l);
    if (sr && Number(sr[1]) > 0) sampleRate = Number(sr[1]);
    if (/metric|meters|metres/i.test(l) && !/feet/i.test(l)) toM = 1.0;
    if (/imperial|feet/i.test(l)) toM = 0.3048;
  }
  // PerfectFlite .pf2: either XML-like or key=val header followed by numeric rows (alt[,temp[,volts]] or t,alt,...)
  const rows = [];
  let idx = 0;
  for (const l of lines) {
    if (l.startsWith(';') || l.startsWith('#') || l.startsWith('[') || l.startsWith('<')) continue;
    if (/[A-Za-z=]/.test(l)) continue;
    const parts = l.split(/[,\s]+/).map(Number).filter(Number.isFinite);
    if (parts.length === 0) continue;
    if (parts.length === 1) {
      const z = parts[0] * toM;
      if (Math.abs(z) < 50000) rows.push([idx / sampleRate, z]);
      idx++;
    } else {
      // Check if col0 looks like monotonic time (0.00, 0.05, ...) or integer altitude sample.
      const z = parts[0] * toM;
      if (Math.abs(z) < 50000) rows.push([idx / sampleRate, z]);
      idx++;
    }
  }
  return summarizeSeries(rows, [], {
    file: entry.file,
    sha256Verified: true,
    format: 'pf2',
    sampleRateHz: sampleRate,
    unit: toM === 1 ? 'm' : 'ft',
  });
}

async function parseOutcome(manifestVehicleId, spec) {
  const entry = findEntry(manifestVehicleId, spec.path);
  const filePath = join(sealedRoot, manifestVehicleId, entry.file);
  const buf = await readFile(filePath);
  const actualSha = createHash('sha256').update(buf).digest('hex');
  if (actualSha !== entry.sha256) throw new Error(`SHA-256 mismatch for ${entry.file}: ${actualSha} !== ${entry.sha256}`);

  const text = buf.toString('utf8');
  if (entry.path.toLowerCase().endsWith('.pf2')) {
    return parsePf2(text, entry, spec.defaultUnit ?? 'ft');
  }

  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  let delim = ',';
  let hi = -1;
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const d = lines[i].includes(';') && !lines[i].includes(',') ? ';' : ',';
    const cols = splitLine(lines[i], d).map((c) => c.toLowerCase());
    const hasTime = cols.some((c) => /time|^t$|timestamp|^ts$/.test(c));
    const hasAlt = cols.some((c) => /alt|height|press/.test(c));
    if (hasTime && hasAlt) {
      delim = d;
      hi = i;
      break;
    }
  }
  if (hi < 0) return { error: 'no header with time and altitude/height/pressure columns', file: entry.file, sha256Verified: true };

  const header = splitLine(lines[hi], delim);
  const lower = header.map((h) => h.toLowerCase());

  let ti = lower.findIndex((h) => /flight.?time|elapsed/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /^time(\b|\s|\(|_)|^t$|^ts$/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /time/.test(h));

  let ai = lower.findIndex((h) => /baro.*agl|agl.*alt|alt.*agl/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^height(\b|\s|\(|_)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /baro.*alt/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^falt(\b|\s|\(|_)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^altitude(\b|\s|\(|_)|^alt(\b|\s|\(|_)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /alt|height/.test(h));

  let isPressureOnly = false;
  if (ai < 0) {
    ai = lower.findIndex((h) => /press/.test(h));
    isPressureOnly = ai >= 0;
  }
  if (ai < 0) return { error: 'no altitude or pressure column', file: entry.file, sha256Verified: true, header };

  const timeHeader = header[ti];
  const altHeader = header[ai];
  const preamble = lines.slice(0, hi).join(' ');
  const isAltus = lower.includes('state') && (lower.includes('height') || lower.includes('pressure') || lower.includes('battery'));
  const explicitMeters = /\(m\)|\[m\]|_m\b|meters|metres/i.test(altHeader)
    || (/\bmeters\b|\bmetres\b/i.test(preamble) && !/\bfeet\b|\bft\b/i.test(altHeader));
  const explicitFeet = /\(ft\)|\[ft\]|_ft\b|feet/i.test(altHeader);
  const defaultIsM = (spec.defaultUnit ?? 'ft') === 'm';
  const toM = isPressureOnly
    ? 1.0
    : explicitFeet
      ? 0.3048
      : (explicitMeters || isAltus || defaultIsM ? 1.0 : 0.3048);

  const timeScale = /\(ms\)|\[ms\]|_ms\b|millis/i.test(timeHeader) ? 0.001 : 1.0;

  const latI = lower.findIndex((h) => /^lat(itude)?(\b|\s|\(|_)/.test(h));
  const lonI = lower.findIndex((h) => /^lon(gitude)?(\b|\s|\(|_)/.test(h));

  const rawRows = [];
  const gpsPts = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const cols = splitLine(lines[i], delim);
    const t = parseTimeCell(cols[ti]) * timeScale;
    const val = Number(cols[ai]);
    if (Number.isFinite(t) && Number.isFinite(val)) {
      if (!isPressureOnly) {
        const z = val * toM;
        if (Math.abs(z) < 50000) rawRows.push([t, z]);
      } else if (val > 0) {
        rawRows.push([t, val]);
      }
    }
    if (latI >= 0 && lonI >= 0) {
      const lat = Number(cols[latI]);
      const lon = Number(cols[lonI]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) > 0.1 && Math.abs(lon) > 0.1) {
        gpsPts.push([lat, lon]);
      }
    }
  }

  let rows = rawRows;
  if (isPressureOnly && rawRows.length >= 5) {
    const p0 = medianOf(rawRows.slice(0, Math.min(20, rawRows.length)).map((r) => r[1]));
    rows = rawRows.map(([t, p]) => [t, 44330 * (1 - Math.pow(p / p0, 1 / 5.255))]);
  }

  return summarizeSeries(rows, gpsPts, {
    file: entry.file,
    sha256Verified: true,
    timeCol: timeHeader,
    altCol: altHeader,
    unit: isPressureOnly ? 'Pa->m' : (toM === 1 ? 'm' : 'ft'),
    timeScale,
  });
}

async function parseGpsOnlyDrift(manifestVehicleId, origPath) {
  const entry = findEntry(manifestVehicleId, origPath);
  const filePath = join(sealedRoot, manifestVehicleId, entry.file);
  const buf = await readFile(filePath);
  const actualSha = createHash('sha256').update(buf).digest('hex');
  if (actualSha !== entry.sha256) throw new Error(`SHA-256 mismatch for ${entry.file}`);
  const lines = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  const hi = lines.findIndex((l) => /lat/i.test(l) && /lon/i.test(l));
  if (hi < 0) return null;
  const delim = lines[hi].includes(';') && !lines[hi].includes(',') ? ';' : ',';
  const header = splitLine(lines[hi], delim).map((h) => h.toLowerCase());
  const latI = header.findIndex((h) => /lat/.test(h));
  const lonI = header.findIndex((h) => /lon/.test(h));
  const pts = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const cols = splitLine(lines[i], delim);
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
  row.primary = await parseOutcome(map.manifestVehicleId, map.primary);
  if (map.secondary) {
    row.secondary = await parseOutcome(map.manifestVehicleId, map.secondary);
  }
  if (map.gps) {
    row.gpsDriftM = await parseGpsOnlyDrift(map.manifestVehicleId, map.gps.path);
  }

  // Use primary outcome; if primary errored and secondary succeeded, fall back transparently.
  const m = (!row.primary?.error && row.primary?.apogeeM > 10)
    ? row.primary
    : (row.secondary && !row.secondary.error && row.secondary.apogeeM > 10 ? row.secondary : row.primary);
  row.usedSource = m === row.primary ? 'primary' : 'secondary-fallback';
  const p = c.primary;

  if (m && !m.error && p && !p.failure && m.apogeeM > 10) {
    row.predictedApogeeM = p.apogeeM;
    row.measuredApogeeM = m.apogeeM;
    row.maxMach = p.maxMach;
    row.apogeeErrorPct = 100 * (p.apogeeM / m.apogeeM - 1);
    row.insideInterval90 = m.apogeeM >= p.interval90M[0] && m.apogeeM <= p.interval90M[1];
    row.apogeeTimeDiffS = Number.isFinite(m.apogeeTimeS) ? p.apogeeTimeS - m.apogeeTimeS : null;
    row.mainDescentPredMps = Number.isFinite(p.mainDescentMps) ? p.mainDescentMps : null;
    row.mainDescentMeasMps = Number.isFinite(m.mainDescentMps) ? m.mainDescentMps : null;
    row.mainDescentDiffMps = Number.isFinite(m.mainDescentMps) && Number.isFinite(p.mainDescentMps)
      ? p.mainDescentMps - m.mainDescentMps : null;
    const measuredDrift = m.driftM ?? row.secondary?.driftM ?? row.gpsDriftM ?? null;
    row.measuredDriftM = measuredDrift;
    row.predictedDriftM = Number.isFinite(p.landingDriftM) ? p.landingDriftM : null;
    row.driftDiffM = measuredDrift !== null && Number.isFinite(p.landingDriftM) ? p.landingDriftM - measuredDrift : null;
    if (row.primary && !row.primary.error && row.secondary && !row.secondary.error && row.secondary.apogeeM > 10 && row.primary.apogeeM > 10) {
      row.primarySecondaryPct = 100 * (row.secondary.apogeeM / row.primary.apogeeM - 1);
    }
    if (c.sensitivity && !c.sensitivity.failure) {
      row.sensitivityApogeeM = c.sensitivity.apogeeM;
      row.sensitivityErrorPct = 100 * (c.sensitivity.apogeeM / m.apogeeM - 1);
    }
    row.wind0ErrorPct = 100 * (p.apogeeWind0M / m.apogeeM - 1);
    row.wind6ErrorPct = 100 * (p.apogeeWind6M / m.apogeeM - 1);
  }
  scoredCases.push(row);
}

function summarizeCohort(rows) {
  const byVehicle = new Map();
  for (const r of rows) {
    if (!byVehicle.has(r.vehicleId)) byVehicle.set(r.vehicleId, []);
    byVehicle.get(r.vehicleId).push(r);
  }
  const vehicles = [];
  for (const [vehicleId, vRows] of byVehicle.entries()) {
    const errs = vRows.map((r) => r.apogeeErrorPct).filter(Number.isFinite);
    const med = medianOf(errs);
    vehicles.push({
      vehicleId,
      source: vRows[0].source,
      flights: errs.length,
      medianApogeeErrorPct: med,
      within10Pct: Number.isFinite(med) && Math.abs(med) <= 10,
      inside90Count: vRows.filter((r) => r.insideInterval90).length,
      maxMach: Math.max(...vRows.map((r) => r.maxMach ?? 0)),
    });
  }
  const validMedians = vehicles.map((v) => v.medianApogeeErrorPct).filter(Number.isFinite);
  const overallBiasPct = validMedians.reduce((a, b) => a + b, 0) / validMedians.length;
  const totalFlights = vehicles.reduce((a, v) => a + v.flights, 0);
  const totalInside90 = vehicles.reduce((a, v) => a + v.inside90Count, 0);
  const coverage90Pct = totalFlights ? (100 * totalInside90) / totalFlights : NaN;
  const vehiclesWithin10 = vehicles.filter((v) => v.within10Pct).length;
  return {
    vehicles,
    distinctVehicles: vehicles.length,
    independentSources: new Set(vehicles.map((v) => v.source.split('/')[0])).size,
    totalScoredFlights: totalFlights,
    vehiclesWithin10Pct: vehiclesWithin10,
    passAllVehicles10Pct: vehiclesWithin10 === vehicles.length,
    overallVehicleWeightedBiasPct: overallBiasPct,
    passBias5Pct: Math.abs(overallBiasPct) <= 5,
    interval90Inside: totalInside90,
    interval90CoveragePct: coverage90Pct,
    passCoverage80Pct: coverage90Pct >= 80,
  };
}

const b7toB14 = summarizeCohort(scoredCases);
const b7toB14Subsonic = summarizeCohort(scoredCases.filter((r) => (r.maxMach ?? 0) < 0.9));

// Combined B1–B14 historical rollup
const combinedVehicles = [
  ...b26Scores.cohortB1toB6.vehicles,
  ...b7toB14.vehicles,
];
const combMedians = combinedVehicles.map((v) => v.medianApogeeErrorPct).filter(Number.isFinite);
const combFlights = combinedVehicles.reduce((a, v) => a + v.flights, 0);
const combInside90 = combinedVehicles.reduce((a, v) => a + v.inside90Count, 0);
const combinedB1toB14 = {
  distinctVehicles: combinedVehicles.length,
  independentSources: new Set(combinedVehicles.map((v) => v.source.split('/')[0])).size,
  totalScoredFlights: combFlights,
  vehiclesWithin10Pct: combinedVehicles.filter((v) => v.within10Pct).length,
  overallVehicleWeightedBiasPct: combMedians.reduce((a, b) => a + b, 0) / combMedians.length,
  interval90Inside: combInside90,
  interval90CoveragePct: combFlights ? (100 * combInside90) / combFlights : NaN,
};

const out = {
  scoredAt: new Date().toISOString(),
  predictionsCommitEngine: preds.engineSha256,
  cases: scoredCases,
  cohortB7toB14: b7toB14,
  cohortB7toB14SubsonicOnly: b7toB14Subsonic,
  combinedB1toB14,
};

await writeFile('docs/internal/collegiate-1.0/B7-B14-SCORES.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
