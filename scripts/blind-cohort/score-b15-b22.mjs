// B15–B22 blind cohort scoring (run record RUN-RECORD-B15-B22-blind.md).
// Run ONLY after B15-B22-PREDICTIONS.json, B15-B22-SEALED-MANIFEST.json,
// RUN-RECORD-B15-B22-blind.md, and this script are committed.
// Verifies every sealed file's SHA-256 against B15-B22-SEALED-MANIFEST.json,
// then extracts apogee, time-to-apogee, main descent rate, and GPS drift
// (wherever present) using frozen, source-agnostic column rules.
//
// Usage: node scripts/blind-cohort/score-b15-b22.mjs [sealedRoot]
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const manifest = JSON.parse(await readFile('docs/internal/collegiate-1.0/B15-B22-SEALED-MANIFEST.json', 'utf8'));
const preds = JSON.parse(await readFile('docs/internal/collegiate-1.0/B15-B22-PREDICTIONS.json', 'utf8'));
const b26Scores = JSON.parse(await readFile('docs/internal/collegiate-1.0/B2-B6-SCORES.json', 'utf8'));
const b714Scores = JSON.parse(await readFile('docs/internal/collegiate-1.0/B7-B14-SCORES.json', 'utf8'));
const sealedRoot = process.argv[2] ?? manifest.sealedRoot ?? '/tmp/astraea-b15-b22-sealed';

// Frozen case -> sealed outcome mapping (decided strictly from manifest filenames before unsealing).
const CASE_FILES = {
  'B15-PSAS-Launch14': {
    manifestVehicleId: 'B15-PSAS-Launch14',
    primary: { path: 'data/PerfectFlite/altimeter.pf2', defaultUnit: 'ft' },
    secondary: { path: 'data/TeleMetrum/2026-05-16-serial-11511-flight-0001-via-7247.telem', defaultUnit: 'm' },
  },
  'B16-ICL-APEX-I': {
    manifestVehicleId: 'B16-ICL-APEX-I',
    primary: { path: 'APEX I/apexI-jul02.pf2', defaultUnit: 'ft' },
    secondary: { path: 'APEX I/APEXI-jul02-custom_parsed.csv', defaultUnit: 'm' },
  },
  'B17-ProjG-DX3-J415W': {
    manifestVehicleId: 'B17-ProjG-DX3',
    primary: { path: 'flight_data/DX3/2020-06-27 J415.txt', defaultUnit: 'ft' },
  },
  'B18-SpaceConcordia-Arcturus': {
    manifestVehicleId: 'B18-SpaceConcordia-Arcturus',
    primary: { path: 'data/Arcturus_Analysis/Arcturus Flight Data/RocketFlightCleanedBmp.csv', defaultUnit: 'm' },
    secondary: { path: 'data/Arcturus_Analysis/Arcturus Flight Data/RocketFlightCleaned.csv', defaultUnit: 'm' },
  },
  'B19-ICL-ASTRA-Mk1': {
    manifestVehicleId: 'B19-ICL-ASTRA-Mk1',
    primary: { path: 'ASTRA Mk 1/astra_apr11.pf2', defaultUnit: 'ft' },
    secondary: { path: 'ASTRA Mk 1/pnut_apr11.csv', defaultUnit: 'ft' },
  },
  'B20-Northeastern-PTR': {
    manifestVehicleId: 'B20-Northeastern-PTR',
    primary: { path: 'Flight Data - Recorded/10-28-17_NH_PTR/PTR_telemetry_10-28-17.txt', defaultUnit: 'm' },
    secondary: { path: 'Flight Data - Recorded/10-28-17_NH_PTR/PTR_F03.telem', defaultUnit: 'm' },
  },
  'B21-Hatcher-Phoenix75': {
    manifestVehicleId: 'B21-Hatcher-Phoenix75',
    primary: { path: 'phoenix/20230430-phoenix.pf2', defaultUnit: 'ft' },
    secondary: { path: 'phoenix/20230430-phoenix.csv', defaultUnit: 'ft' },
  },
  'B22-Procyon-Vega': {
    manifestVehicleId: 'B22-Procyon-Vega',
    primary: { path: 'strat data/vegarealflight.pf2', defaultUnit: 'ft' },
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
  if (delim === 'ws') return line.trim().split(/\s+/).map((c) => c.trim().replace(/^"|"$/g, ''));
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
  // Detect millisecond timestamps if time header did not already convert them.
  const dts = [];
  for (let i = 1; i < Math.min(rows.length, 60); i++) {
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

  // Baseline subtraction if altitude appears to be MSL (first valid non-zero block median > 50 m).
  const initialSlice = rows.slice(0, Math.min(15, rows.length)).map((r) => r[1]);
  const initialMed = medianOf(initialSlice);
  const nonZeroFirst = rows.filter(([, z]) => Math.abs(z) > 1e-3).slice(0, 15).map((r) => r[1]);
  const z0Candidate = Math.abs(initialMed) > 50
    ? initialMed
    : (initialSlice.every((z) => Math.abs(z) <= 1e-3) && nonZeroFirst.length >= 3 && Math.abs(medianOf(nonZeroFirst)) > 50
      ? medianOf(nonZeroFirst)
      : 0);
  const baselineSubtractedM = Math.abs(z0Candidate) > 50 ? z0Candidate : 0;
  const aglRows = rows.map(([t, z]) => [t, (baselineSubtractedM > 0 && Math.abs(z) <= 1e-3) ? 0 : z - baselineSubtractedM]);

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

function tryParseDelimitedTable(lines, entry, defaultUnit) {
  let delim = ',';
  let hi = -1;
  const candidates = [',', ';', '\t', 'ws'];
  for (let i = 0; i < Math.min(lines.length, 60); i++) {
    const line = lines[i];
    if (line.startsWith('<')) continue;
    for (const d of candidates) {
      if (d === ',' && !line.includes(',')) continue;
      if (d === ';' && (!line.includes(';') || line.includes(','))) continue;
      if (d === '\t' && !line.includes('\t')) continue;
      const cols = splitLine(line, d).map((c) => c.toLowerCase());
      if (cols.length < 2) continue;
      const hasTime = cols.some((c) => /time|^t$|^t\(|timestamp|^ts$|elapsed|millis/.test(c));
      const hasAlt = cols.some((c) => /alt|height|press/.test(c));
      if (hasTime && hasAlt) {
        delim = d;
        hi = i;
        break;
      }
    }
    if (hi >= 0) break;
  }
  if (hi < 0) return null;

  const header = splitLine(lines[hi], delim);
  const lower = header.map((h) => h.toLowerCase());

  let ti = lower.findIndex((h) => /flight.?time|elapsed/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /^time(\b|\s|\(|_|\[)|^t(\b|\(|\[)|^ts$/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /time|millis/.test(h));

  let ai = lower.findIndex((h) => /baro.*agl|agl.*alt|alt.*agl/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^height(\b|\s|\(|_|\[)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /baro.*alt|bmp.*alt/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^falt(\b|\s|\(|_|\[)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^altitude(\b|\s|\(|_|\[)|^alt(\b|\s|\(|_|\[)/.test(h));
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
  const explicitFeet = /\(ft\)|\[ft\]|_ft\b|feet/i.test(altHeader)
    || (/\bfeet\b|\bft\b/i.test(preamble) && !/\bmeters\b|\bmetres\b/i.test(altHeader));
  const defaultIsM = (defaultUnit ?? 'ft') === 'm';
  const toM = isPressureOnly
    ? 1.0
    : explicitFeet
      ? 0.3048
      : (explicitMeters || isAltus || defaultIsM ? 1.0 : 0.3048);

  const timeScale = /\(ms\)|\[ms\]|_ms\b|millis/i.test(timeHeader) ? 0.001 : 1.0;

  const latI = lower.findIndex((h) => /^lat(itude)?(\b|\s|\(|_|\[)/.test(h));
  const lonI = lower.findIndex((h) => /^lon(gitude)?(\b|\s|\(|_|\[)/.test(h));

  const rawRows = [];
  const gpsPts = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const cols = splitLine(lines[i], delim);
    if (cols.length <= Math.max(ti, ai)) continue;
    const t = parseTimeCell(cols[ti]) * timeScale;
    const val = Number(cols[ai]);
    if (Number.isFinite(t) && Number.isFinite(val)) {
      if (!isPressureOnly) {
        // Filter 16-bit unsigned wraparound glitches (e.g. 65535 ft) and impossible spikes
        if (toM < 0.5 && (val >= 65000 || val < -1000)) continue;
        const z = val * toM;
        if (Math.abs(z) < 50000) rawRows.push([t, z]);
      } else if (val > 0) {
        rawRows.push([t, val]);
      }
    }
    if (latI >= 0 && lonI >= 0 && cols.length > Math.max(latI, lonI)) {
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
    format: 'table',
    delim,
    timeCol: timeHeader,
    altCol: altHeader,
    unit: isPressureOnly ? 'Pa->m' : (toM === 1 ? 'm' : 'ft'),
    timeScale,
  });
}

function parsePf2OrHeaderless(text, entry, defaultUnit) {
  const lines = text.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);

  // First try delimited table parsing (handles CSV/tab/space-headered .pf2 and .txt exports).
  const tableRes = tryParseDelimitedTable(lines, entry, defaultUnit);
  if (tableRes && !tableRes.error) return tableRes;

  // Check if file is binary/hex Altus Metrum .telem
  if (lines.slice(0, 5).some((l) => /^TELEM\s+[0-9a-fA-F]{16,}/.test(l))) {
    return {
      error: 'binary/hex Altus Metrum .telem stream (requires AltOS packet decode)',
      file: entry.file,
      sha256Verified: true,
      format: 'altus-telem-hex',
    };
  }

  let sampleRate = 20;
  let toM = defaultUnit === 'm' ? 1.0 : 0.3048;
  let headerApogeeM = null;
  for (const l of lines.slice(0, 80)) {
    const sr = /(?:sample\s*rate|rate|hz)\s*[=:]\s*([\d.]+)/i.exec(l);
    if (sr && Number(sr[1]) > 0) sampleRate = Number(sr[1]);
    if (/(?:units?\s*[=:]\s*m\b|metric|meters|metres)/i.test(l) && !/feet/i.test(l)) toM = 1.0;
    if (/(?:units?\s*[=:]\s*f|imperial|feet)/i.test(l)) toM = 0.3048;
    const ap = /(?:apogee|peak\s*altitude)\s*[=:]\s*([\d.]+)\s*(ft|feet|m|meters|metres)?/i.exec(l);
    if (ap && Number(ap[1]) > 0) {
      const u = ap[2] ? (/^m/i.test(ap[2]) ? 1.0 : 0.3048) : toM;
      headerApogeeM = Number(ap[1]) * u;
    }
  }

  // Extract numeric rows (ignoring XML/comment/key=val lines).
  const numRows = [];
  for (const l of lines) {
    if (l.startsWith(';') || l.startsWith('#') || l.startsWith('[') || l.startsWith('<')) continue;
    if (/[A-Za-z=]/.test(l)) continue;
    const parts = l.split(/[,\s]+/).map(Number).filter(Number.isFinite);
    if (parts.length > 0) numRows.push(parts);
  }
  if (numRows.length < 5) {
    return { error: 'fewer than 5 numeric rows', file: entry.file, sha256Verified: true, format: 'pf2', headerApogeeM };
  }

  // Detect whether multi-column rows are (time, altitude, ...) vs (altitude, temp, volts).
  let col0IsTime = false;
  if (numRows[0].length >= 2) {
    const probe = numRows.slice(0, Math.min(80, numRows.length));
    let incCount = 0;
    const d0 = [];
    for (let i = 1; i < probe.length; i++) {
      const diff = probe[i][0] - probe[i - 1][0];
      if (diff > 0) {
        incCount++;
        d0.push(diff);
      }
    }
    const medD0 = medianOf(d0);
    const col1Vals = numRows.map((r) => r[1]).filter((v) => v > -1000 && v < 65000);
    const col1Max = Math.max(...col1Vals);
    const col1End = col1Vals[col1Vals.length - 1];
    if (
      incCount / Math.max(1, probe.length - 1) >= 0.9
      && probe[0][0] >= 0 && probe[0][0] < 10
      && medD0 > 0 && medD0 <= 2.0
      && col1Max > 50
      && col1End < col1Max * 0.85
    ) {
      col0IsTime = true;
    }
  }

  const rows = [];
  let idx = 0;
  for (const parts of numRows) {
    const rawAlt = col0IsTime ? parts[1] : parts[0];
    if (toM < 0.5 && (rawAlt >= 65000 || rawAlt < -1000)) {
      idx++;
      continue;
    }
    const z = rawAlt * toM;
    const t = col0IsTime ? parts[0] : idx / sampleRate;
    if (Math.abs(z) < 50000) rows.push([t, z]);
    idx++;
  }

  return summarizeSeries(rows, [], {
    file: entry.file,
    sha256Verified: true,
    format: col0IsTime ? 'pf2-time-alt' : 'pf2-alt-col0',
    sampleRateHz: col0IsTime ? null : sampleRate,
    unit: toM === 1 ? 'm' : 'ft',
    headerApogeeM,
  });
}

async function parseOutcome(manifestVehicleId, spec) {
  const entry = findEntry(manifestVehicleId, spec.path);
  const filePath = join(sealedRoot, manifestVehicleId, entry.file);
  const buf = await readFile(filePath);
  const actualSha = createHash('sha256').update(buf).digest('hex');
  if (actualSha !== entry.sha256) throw new Error(`SHA-256 mismatch for ${entry.file}: ${actualSha} !== ${entry.sha256}`);

  const text = buf.toString('utf8');
  return parsePf2OrHeaderless(text, entry, spec.defaultUnit ?? 'ft');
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
    const measuredDrift = m.driftM ?? row.secondary?.driftM ?? null;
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
  const overallBiasPct = validMedians.length ? validMedians.reduce((a, b) => a + b, 0) / validMedians.length : NaN;
  const totalFlights = vehicles.reduce((a, v) => a + v.flights, 0);
  const totalInside90 = vehicles.reduce((a, v) => a + v.inside90Count, 0);
  const coverage90Pct = totalFlights ? (100 * totalInside90) / totalFlights : NaN;
  const vehiclesWithin10 = vehicles.filter((v) => v.within10Pct).length;
  const independentSources = new Set(vehicles.map((v) => v.source.split('/')[0])).size;
  return {
    vehicles,
    distinctVehicles: vehicles.length,
    independentSources,
    passBreadth: vehicles.length >= 6 && independentSources >= 2,
    totalScoredFlights: totalFlights,
    vehiclesWithin10Pct: vehiclesWithin10,
    passAllVehicles10Pct: vehicles.length > 0 && vehiclesWithin10 === vehicles.length,
    overallVehicleWeightedBiasPct: overallBiasPct,
    passBias5Pct: Number.isFinite(overallBiasPct) && Math.abs(overallBiasPct) <= 5,
    interval90Inside: totalInside90,
    interval90CoveragePct: coverage90Pct,
    passCoverage80Pct: Number.isFinite(coverage90Pct) && coverage90Pct >= 80,
    passAllFour10Gates:
      vehicles.length >= 6
      && independentSources >= 2
      && vehiclesWithin10 === vehicles.length
      && Number.isFinite(overallBiasPct) && Math.abs(overallBiasPct) <= 5
      && Number.isFinite(coverage90Pct) && coverage90Pct >= 80,
  };
}

const b15toB22 = summarizeCohort(scoredCases);
const b15toB22Subsonic = summarizeCohort(scoredCases.filter((r) => (r.maxMach ?? 0) < 0.9));
const b15toB22TransonicSupersonic = summarizeCohort(scoredCases.filter((r) => (r.maxMach ?? 0) >= 0.9));

// Combined B1–B22 historical rollup across all 3 strictly blind cohorts
const combinedVehicles = [
  ...b26Scores.cohortB1toB6.vehicles,
  ...b714Scores.cohortB7toB14.vehicles,
  ...b15toB22.vehicles,
];
const combMedians = combinedVehicles.map((v) => v.medianApogeeErrorPct).filter(Number.isFinite);
const combFlights = combinedVehicles.reduce((a, v) => a + v.flights, 0);
const combInside90 = combinedVehicles.reduce((a, v) => a + v.inside90Count, 0);
const combinedB1toB22 = {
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
  engineVersion: preds.engineVersion,
  predictionsCommitEngine: preds.engineSha256,
  cases: scoredCases,
  cohortB15toB22: b15toB22,
  cohortB15toB22SubsonicOnly: b15toB22Subsonic,
  cohortB15toB22TransonicSupersonic: b15toB22TransonicSupersonic,
  combinedB1toB22,
};

await writeFile('docs/internal/collegiate-1.0/B15-B22-SCORES.json', JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
