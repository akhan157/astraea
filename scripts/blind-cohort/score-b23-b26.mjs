// B23–B26 strictly blind addendum scoring (run record RUN-RECORD-B23-B26-blind.md).
// Run ONLY after B23-B26-PREDICTIONS.json, B23-B26-SEALED-MANIFEST.json,
// RUN-RECORD-B23-B26-blind.md, and this script are committed.
// Verifies EVERY sealed file's SHA-256 against B23-B26-SEALED-MANIFEST.json,
// then extracts natural pre-deployment apogee, time-to-apogee, main descent rate,
// GPS drift, and early-deployment anomaly status using frozen, source-agnostic rules.
//
// Usage: node scripts/blind-cohort/score-b23-b26.mjs [sealedRoot]
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const manifest = JSON.parse(await readFile('docs/internal/collegiate-1.0/B23-B26-SEALED-MANIFEST.json', 'utf8'));
const preds = JSON.parse(await readFile('docs/internal/collegiate-1.0/B23-B26-PREDICTIONS.json', 'utf8'));
const sealedRoot = process.argv[2] ?? manifest.sealedRoot ?? '/tmp/astraea-b23-b26-sealed';

// Verify EVERY sealed file in the manifest before parsing anything.
for (const v of manifest.vehicles) {
  for (const s of v.sealed) {
    const buf = await readFile(join(sealedRoot, v.id, s.file));
    const actual = createHash('sha256').update(buf).digest('hex');
    if (actual !== s.sha256) {
      throw new Error(`SHA-256 custody mismatch for ${v.id}/${s.file}: ${actual} !== ${s.sha256}`);
    }
  }
}

// Frozen case -> sealed file mapping (decided strictly from manifest filenames before unsealing).
const CASE_FILES = {
  'B23-ITBA-Aconcagua': {
    manifestVehicleId: 'B23-ITBA-Aconcagua',
    primary: { path: 'flightModel/flightData/AconcaguaIREC_TeleMega.csv', defaultUnit: 'm' },
  },
  'B24-UTRGV-Itzamina': {
    manifestVehicleId: 'B24-UTRGV-Itzamina',
    primary: { path: 'data/Lonestar_2026_Itzamina/BlRv_SN2487 LR_03-29-2026_08_47_13.csv', defaultUnit: 'ft' },
    gps: { path: 'data/Lonestar_2026_Itzamina/UTRGV GPS _03-29-2026_08_47_14.csv' },
  },
  'B25-PSP-DarkMatter2': {
    manifestVehicleId: 'B25-PSP-DarkMatter2',
    primary: { path: 'Real Time State Estimation (MATLAB)/DM2-2023-04-15-serial-8183-flight-0001-via-5324.csv', defaultUnit: 'm' },
  },
  'B25-PSP-DarkMatter3': {
    manifestVehicleId: 'B25-PSP-DarkMatter2',
    primary: { path: 'Real Time State Estimation (MATLAB)/DM3-2023-11-12-serial-8183-flight-0002.csv', defaultUnit: 'm' },
  },
  'B26-GreenEggs': {
    manifestVehicleId: 'B26-GreenEggs',
    primary: { path: 'data/green_eggs_real_flight_raw.csv', defaultUnit: 'm' },
  },
};

// Independently audited clean normal flights from B15–B22 (v0.16.1 engine, dual-model audited in RESULTS-B15-B22-blind.md).
const B15_B22_CLEAN_VEHICLES = [
  { vehicleId: 'B15-PSAS-Launch14', source: 'psas/Launch-14', flights: 1, medianApogeeErrorPct: 2.00, within10Pct: true, inside90Count: 1, maxMach: 1.13 },
  { vehicleId: 'B16-ICL-APEX-I', source: 'icl-rocketry/art-designs', flights: 1, medianApogeeErrorPct: 6.39, within10Pct: true, inside90Count: 1, maxMach: 1.07 },
  { vehicleId: 'B18-SpaceConcordia-Arcturus', source: 'spaceconcordia/rocketry-performance', flights: 1, medianApogeeErrorPct: -4.61, within10Pct: true, inside90Count: 1, maxMach: 0.97 },
  { vehicleId: 'B19-ICL-ASTRA-Mk1', source: 'icl-rocketry/art-designs', flights: 1, medianApogeeErrorPct: -0.05, within10Pct: true, inside90Count: 1, maxMach: 0.29 },
  { vehicleId: 'B20-Northeastern-PTR', source: 'AIAANortheastern/KarmanSims', flights: 1, medianApogeeErrorPct: 2.51, within10Pct: true, inside90Count: 1, maxMach: 0.29 },
  { vehicleId: 'B22-Procyon-Vega', source: 'prs2026/Procyon', flights: 1, medianApogeeErrorPct: 8.84, within10Pct: true, inside90Count: 1, maxMach: 0.47 },
];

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

function isAscentOrCoastState(rawState) {
  if (!rawState) return false;
  const s = String(rawState).toLowerCase().trim();
  if (/^(pad|boost|fast|coast|apogee)$/.test(s)) return true;
  const n = Number(s);
  return Number.isFinite(n) && n >= 1 && n <= 4; // AltOS: 1=pad, 2=boost, 3=fast, 4=coast
}

function isDrogueOrDescentState(rawState) {
  if (!rawState) return false;
  const s = String(rawState).toLowerCase().trim();
  if (/^(drogue|main|landed)$/.test(s)) return true;
  const n = Number(s);
  return Number.isFinite(n) && n >= 5 && n <= 7; // AltOS: 5=drogue, 6=main, 7=landed
}

function summarizeSeries(rawRows, gpsPts, meta) {
  if (rawRows.length < 5) return { error: 'fewer than 5 numeric rows', ...meta };

  // Deduplicate exact identical timestamps (keeping first valid reading per timestamp)
  const dedup = [];
  for (const r of rawRows) {
    if (dedup.length > 0 && Math.abs(r.t - dedup[dedup.length - 1].t) < 1e-9 && Math.abs(r.z - dedup[dedup.length - 1].z) < 1e-6) {
      continue;
    }
    dedup.push(r);
  }
  let rows = dedup;

  // Detect millisecond timestamps if header did not already scale them.
  const dts = [];
  for (let i = 1; i < Math.min(rows.length, 60); i++) {
    const dt = rows[i].t - rows[i - 1].t;
    if (dt > 0) dts.push(dt);
  }
  const medDt = medianOf(dts);
  const tSpan = rows[rows.length - 1].t - rows[0].t;
  let timeScale = meta.timeScale ?? 1.0;
  if (timeScale === 1.0 && tSpan > 20000 && medDt >= 5) {
    timeScale = 0.001;
    rows = rows.map((r) => ({ ...r, t: r.t * 0.001 }));
  }

  // Baseline subtraction if altitude appears to be MSL (initial median > 50 m).
  const initialSlice = rows.slice(0, Math.min(20, rows.length)).map((r) => r.z);
  const initialMed = medianOf(initialSlice);
  const baselineSubtractedM = Math.abs(initialMed) > 50 ? initialMed : 0;
  const aglRows = rows.map((r) => ({ ...r, z: r.z - baselineSubtractedM }));

  // Raw overall maximum
  let kRaw = 0;
  for (let i = 1; i < aglRows.length; i++) if (aglRows[i].z > aglRows[kRaw].z) kRaw = i;
  const rawMaxM = aglRows[kRaw].z;

  // Liftoff index
  const liftIdx = aglRows.findIndex((r) => r.z >= 2.0);
  const t0 = liftIdx > 0 && aglRows[0].z < 2.0 ? aglRows[Math.max(0, liftIdx - 1)].t : aglRows[0].t;

  // Pre-registered natural-apogee extraction + early-deployment anomaly check:
  // 1) If AltOS flight state is present, locate first drogue/descent transition after liftoff.
  // 2) Also scan for barometric ejection-blast discontinuities (|dz| > 100 m in <= 0.25 s after t0 + 1 s).
  let drogueIdx = -1;
  if (meta.hasState) {
    for (let i = Math.max(0, liftIdx); i < aglRows.length; i++) {
      if (isDrogueOrDescentState(aglRows[i].state)) {
        drogueIdx = i;
        break;
      }
    }
  }

  let spikeIdx = -1;
  for (let i = Math.max(2, liftIdx + 2); i < aglRows.length; i++) {
    const dt = aglRows[i].t - aglRows[i - 1].t;
    const dz = Math.abs(aglRows[i].z - aglRows[i - 1].z);
    if (aglRows[i].t - t0 > 1.0 && dt > 0 && dt <= 0.25 && dz > 100) {
      spikeIdx = i;
      break;
    }
  }

  // Compute climb velocity over the 0.5 s immediately before any detected discontinuity or drogue event.
  const climbVelocityBefore = (idx) => {
    if (idx < 3) return 0;
    const tEnd = aglRows[idx - 1].t;
    let j = idx - 1;
    while (j > 0 && tEnd - aglRows[j].t < 0.5) j--;
    const dt = aglRows[idx - 1].t - aglRows[j].t;
    return dt > 0.05 ? (aglRows[idx - 1].z - aglRows[j].z) / dt : 0;
  };

  let earlyDeploymentAnomaly = false;
  let anomalyDetail = null;
  if (spikeIdx > 0) {
    const vz = climbVelocityBefore(spikeIdx);
    if (vz > 25) {
      earlyDeploymentAnomaly = true;
      anomalyDetail = `ejection blast discontinuity at t=${(aglRows[spikeIdx].t - t0).toFixed(2)}s while climbing at ${vz.toFixed(1)} m/s`;
    }
  }
  if (!earlyDeploymentAnomaly && drogueIdx > 0) {
    const vz = climbVelocityBefore(drogueIdx);
    if (vz > 25) {
      earlyDeploymentAnomaly = true;
      anomalyDetail = `drogue deployment state at t=${(aglRows[drogueIdx].t - t0).toFixed(2)}s while climbing at ${vz.toFixed(1)} m/s`;
    }
  }

  // Natural apogee: if AltOS state or ejection spike exists, take max over ascent/coast before the blast spike
  // (or up to drogueIdx when AltOS state cleanly marks apogee/drogue).
  let searchEnd = aglRows.length - 1;
  if (drogueIdx > 0 && aglRows[drogueIdx].z > 0.5 * rawMaxM) {
    searchEnd = Math.min(searchEnd, drogueIdx);
  }
  if (spikeIdx > 0 && aglRows[spikeIdx - 1].z > 0.5 * rawMaxM) {
    searchEnd = Math.min(searchEnd, spikeIdx - 1);
  }
  let k = 0;
  for (let i = 1; i <= searchEnd; i++) {
    if (aglRows[i].z > aglRows[k].z) k = i;
  }

  const apogeeM = aglRows[k].z;
  const apogeeTimeS = aglRows[k].t - t0;

  // Main descent rate (120 m -> 30 m AGL, or 50% -> 15% of apogee for low-altitude LPR < 150 m)
  const hiBand = apogeeM < 150 ? apogeeM * 0.65 : 120;
  const loBand = apogeeM < 150 ? apogeeM * 0.15 : 30;
  const down = aglRows.slice(k).filter((r) => r.z <= hiBand && r.z >= loBand);
  let mainDescentMps = NaN;
  if (down.length >= 2) {
    const n = down.length;
    const mt = down.reduce((a, r) => a + r.t, 0) / n;
    const mz = down.reduce((a, r) => a + r.z, 0) / n;
    const denom = down.reduce((a, r) => a + (r.t - mt) ** 2, 0);
    if (denom > 0) mainDescentMps = -down.reduce((a, r) => a + (r.t - mt) * (r.z - mz), 0) / denom;
  }

  const driftM = gpsPts.length >= 2
    ? haversineM(gpsPts[0][0], gpsPts[0][1], gpsPts[gpsPts.length - 1][0], gpsPts[gpsPts.length - 1][1])
    : null;

  return {
    ...meta,
    timeScale,
    baselineSubtractedM,
    samples: aglRows.length,
    apogeeM,
    rawMaxM,
    apogeeTimeS,
    mainDescentMps,
    driftM,
    drogueStateIdx: drogueIdx >= 0 ? drogueIdx : null,
    ejectionSpikeIdx: spikeIdx >= 0 ? spikeIdx : null,
    earlyDeploymentAnomaly,
    anomalyDetail,
  };
}

async function parseOutcome(manifestVehicleId, spec) {
  const entry = findEntry(manifestVehicleId, spec.path);
  const filePath = join(sealedRoot, manifestVehicleId, entry.file);
  const buf = await readFile(filePath);
  const text = buf.toString('utf8');
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');

  let delim = ',';
  let hi = -1;
  for (let i = 0; i < Math.min(lines.length, 60); i++) {
    const line = lines[i];
    for (const d of [',', ';', '\t']) {
      if (d === ',' && !line.includes(',')) continue;
      if (d === ';' && (!line.includes(';') || line.includes(','))) continue;
      if (d === '\t' && !line.includes('\t')) continue;
      const cols = splitLine(line, d).map((c) => c.toLowerCase());
      if (cols.length < 2) continue;
      const hasTime = cols.some((c) => /time|^t$|timestamp|^ts$|elapsed/.test(c));
      const hasAlt = cols.some((c) => /alt|height|press/.test(c));
      if (hasTime && hasAlt) {
        delim = d;
        hi = i;
        break;
      }
    }
    if (hi >= 0) break;
  }
  if (hi < 0) return { error: 'no CSV header with time and altitude/height/pressure columns', file: entry.file, sha256Verified: true };

  const header = splitLine(lines[hi], delim);
  const lower = header.map((h) => h.toLowerCase());

  let ti = lower.findIndex((h) => /flight.?time|elapsed/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /^time(\b|\s|\(|_|\[)|^t(\b|\(|\[)|^ts$/.test(h));
  if (ti < 0) ti = lower.findIndex((h) => /time/.test(h));

  let ai = lower.findIndex((h) => /baro.*agl|agl.*alt|alt.*agl/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^height(\b|\s|\(|_|\[)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /baro.*alt/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /^altitude(\b|\s|\(|_|\[)|^alt(\b|\s|\(|_|\[)/.test(h));
  if (ai < 0) ai = lower.findIndex((h) => /alt|height/.test(h));

  let isPressureOnly = false;
  if (ai < 0) {
    ai = lower.findIndex((h) => /press/.test(h));
    isPressureOnly = ai >= 0;
  }
  if (ai < 0) return { error: 'no altitude or pressure column', file: entry.file, sha256Verified: true, header };

  const stateI = lower.findIndex((h) => /^state_name$|^state$/.test(h));
  const timeHeader = header[ti];
  const altHeader = header[ai];
  const isAltus = (lower.includes('state') || lower.includes('state_name'))
    && (lower.includes('height') || lower.includes('pressure') || lower.includes('battery'));

  const explicitFeet = /\(ft\)|\(feet\)|\[ft\]|_ft\b|feet/i.test(altHeader);
  const explicitMeters = /\(m\)|\[m\]|_m\b|meters|metres/i.test(altHeader);
  const defaultIsM = (spec.defaultUnit ?? 'm') === 'm';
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
        if (toM < 0.5 && (val >= 100000 || val < -1000)) continue;
        const z = val * toM;
        if (Math.abs(z) < 50000) rawRows.push({ t, z, state: stateI >= 0 ? cols[stateI] : null });
      } else if (val > 0) {
        rawRows.push({ t, z: val, state: stateI >= 0 ? cols[stateI] : null });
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
    const p0 = medianOf(rawRows.slice(0, Math.min(20, rawRows.length)).map((r) => r.z));
    const h0 = 44330 * (1 - Math.pow(p0 / 101325, 1 / 5.255));
    rows = rawRows.map((r) => ({ ...r, z: 44330 * (1 - Math.pow(r.z / 101325, 1 / 5.255)) - h0 }));
  }

  return summarizeSeries(rows, gpsPts, {
    file: entry.file,
    sha256Verified: true,
    format: 'table',
    delim,
    timeCol: timeHeader,
    altCol: altHeader,
    hasState: stateI >= 0,
    unit: isPressureOnly ? 'Pa->ISA_m' : (toM === 1 ? 'm' : 'ft'),
    timeScale,
  });
}

async function parseGpsOnlyDrift(manifestVehicleId, origPath) {
  const entry = findEntry(manifestVehicleId, origPath);
  const buf = await readFile(join(sealedRoot, manifestVehicleId, entry.file));
  const lines = buf.toString('utf8').split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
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
  if (map.gps) {
    row.gpsDriftM = await parseGpsOnlyDrift(map.manifestVehicleId, map.gps.path);
  }
  const m = row.primary;
  const p = c.primary;

  if (m && !m.error && p && !p.failure && m.apogeeM > 5) {
    row.predictedApogeeM = p.apogeeM;
    row.measuredApogeeM = m.apogeeM;
    row.rawMaxMeasuredM = m.rawMaxM;
    row.maxMach = p.maxMach;
    row.earlyDeploymentAnomaly = Boolean(m.earlyDeploymentAnomaly);
    row.anomalyDetail = m.anomalyDetail ?? null;
    row.apogeeErrorPct = 100 * (p.apogeeM / m.apogeeM - 1);
    row.insideInterval90 = m.apogeeM >= p.interval90M[0] && m.apogeeM <= p.interval90M[1];
    row.apogeeTimeDiffS = Number.isFinite(m.apogeeTimeS) ? p.apogeeTimeS - m.apogeeTimeS : null;
    row.mainDescentPredMps = Number.isFinite(p.mainDescentMps) ? p.mainDescentMps : null;
    row.mainDescentMeasMps = Number.isFinite(m.mainDescentMps) ? m.mainDescentMps : null;
    row.mainDescentDiffMps = Number.isFinite(m.mainDescentMps) && Number.isFinite(p.mainDescentMps)
      ? p.mainDescentMps - m.mainDescentMps : null;
    const measuredDrift = m.driftM ?? row.gpsDriftM ?? null;
    row.measuredDriftM = measuredDrift;
    row.predictedDriftM = Number.isFinite(p.landingDriftM) ? p.landingDriftM : null;
    row.driftDiffM = measuredDrift !== null && Number.isFinite(p.landingDriftM) ? p.landingDriftM - measuredDrift : null;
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
  return rollupVehicles(vehicles);
}

function rollupVehicles(vehicles) {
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

const b23toB26All = summarizeCohort(scoredCases);
const b23toB26Normal = summarizeCohort(scoredCases.filter((r) => !r.earlyDeploymentAnomaly));
const v0161CombinedAllB23B26 = rollupVehicles([...B15_B22_CLEAN_VEHICLES, ...b23toB26All.vehicles]);
const v0161CombinedNormal = rollupVehicles([...B15_B22_CLEAN_VEHICLES, ...b23toB26Normal.vehicles]);

const out = {
  scoredAt: new Date().toISOString(),
  engineVersion: preds.engineVersion,
  publishedEngineSha256: preds.engineSha256,
  allManifestSha256Verified: true,
  cases: scoredCases,
  cohortB23toB26All: b23toB26All,
  cohortB23toB26NormalFlightsOnly: b23toB26Normal,
  v0161BlindCohortCombinedAllB23B26: v0161CombinedAllB23B26,
  v0161BlindCohortCombinedNormalOnly: v0161CombinedNormal,
};

await writeFile('docs/internal/collegiate-1.0/B23-B26-SCORES.json', JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
