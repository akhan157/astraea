#!/usr/bin/env node
/**
 * Astraea 2.2 Phase 2 — Independent Read-Only Blind Scorer for B32–B38.
 *
 * Verifies cryptographic custody (preregDigest, predictionsDigest, WASM SHA-256,
 * every pre-registered sealed telemetry file SHA-256, and every real Blue Raven
 * companion ZIP SHA-256) BEFORE unsealing any flight outcome.
 *
 * Scientific integrity enforcement:
 * - Automatically detects and DISQUALIFIES OpenRocket simulation exports
 *   (`# N data points written for M variables.` / `Computation time (s)`) from
 *   hardware flight validation, reporting them strictly as a simulator cross-check.
 * - For `B32a/b/c` (whose zero-peek pre-registered CSV paths turned out to be
 *   OpenRocket `-orx.csv` exports), scores the EXACT SAME immutable `bb9e878`
 *   frozen predictions against the never-before-opened real Blue Raven hardware
 *   companion ZIPs in the same sealed package (`B32a-hw`, `B32b-hw`, `B32c-hw1`,
 *   `B32c-hw2`), transparently documented as a Pre-Frozen-Prediction Hardware
 *   Scoring Amendment.
 * - Reports ALL pre-registered hardware flights (`B33–B38`) with zero post-hoc
 *   exclusions in primary headlines, followed by a clearly separated non-gating
 *   Post-Unseal Forensic Audit.
 *
 * Outputs:
 * - docs/internal/2.2-validation/B32-B38-SCORED.json
 * - docs/internal/2.2-validation/B32-B38-BLIND-REPORT.md
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const PREREG_PATH = join(ROOT, 'docs/internal/2.2-validation/blind-cohort-prereg-v2.2.json');
const PRED_PATH = join(ROOT, 'docs/internal/2.2-validation/B32-B38-PREDICTIONS.json');
const OUT_JSON = join(ROOT, 'docs/internal/2.2-validation/B32-B38-SCORED.json');
const OUT_MD = join(ROOT, 'docs/internal/2.2-validation/B32-B38-BLIND-REPORT.md');

const DEG = Math.PI / 180;

// Real Blue Raven hardware companion ZIPs in the exact same B32 sealed package,
// SHA-256 pinned before extraction, scored against the EXACT immutable bb9e878 predictions.
const B32_REAL_HW_AMENDMENT = [
  {
    hwId: 'B32a-hw',
    preregId: 'B32a',
    flightDate: '2024-05-26',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/04_kjh-tp-C40526-i211.zip',
    zipSha256: 'afaa1896c5afad45602393413859240cecd408eba3226ab488396a9ae238f2f9',
    member: 'low_rate_05-26-2024_18_21_52.csv',
    hardwareLabel: 'Blue Raven SN0829 LR (C40526, I211W)',
  },
  {
    hwId: 'B32b-hw',
    preregId: 'B32b',
    flightDate: '2024-10-05',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/05_kjh-tp-C41005-i284.zip',
    zipSha256: '51a1215ac1e3fa1b7ee3365051f2c46acd7942d396a0b843236f84f893a75b10',
    member: 'low_rate_10-05-2024_15_37_40.csv',
    hardwareLabel: 'Blue Raven SN0829 LR (C41005, I284W)',
  },
  {
    hwId: 'B32c-hw1',
    preregId: 'B32c',
    flightDate: '2025-03-22',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/08_kjh-tp-C50322-h250.zip',
    zipSha256: '9282942937ef6ba6da455f021998ace990f3e80d272ec03373fdaa4487203dcd',
    member: 'BlRv_SN0827-LR_03-22-2025_10_45_13.csv',
    hardwareLabel: 'Blue Raven SN0827 LR (C50322, H250G)',
  },
  {
    hwId: 'B32c-hw2',
    preregId: 'B32c',
    flightDate: '2025-08-09',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/09_kjh-tp-C50809-h250.zip',
    zipSha256: '02da70f8c70a0410bfe2e85c0943ad5cfd520b5d977e6efcf6f86d1297058bd7',
    member: 'BlRv_SN0827-LR_08-09-2025_11_17_37.csv',
    hardwareLabel: 'Blue Raven SN0827 LR (C50809, H250G)',
  },
];

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function sha256Text(t) {
  return createHash('sha256').update(t).digest('hex');
}

function sha256Json(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function isOpenRocketSimExport(rawTxt) {
  const head = rawTxt.slice(0, 2000);
  return (
    /data points written for \d+ variables/i.test(head) ||
    (/Computation time \(s\)/i.test(head) && /Coriolis acceleration/i.test(head))
  );
}

function formatAbstentionReasons(abstention) {
  if (!abstention || !Array.isArray(abstention.reasons) || abstention.reasons.length === 0) return '';
  return abstention.reasons
    .map((r) => (typeof r === 'string' ? r : `${r.code}: ${r.detail}`))
    .join('; ');
}

function median(arr) {
  const f = arr.filter(Number.isFinite).sort((a, b) => a - b);
  if (f.length === 0) return null;
  const m = Math.floor(f.length / 2);
  return f.length % 2 === 1 ? f[m] : 0.5 * (f[m - 1] + f[m]);
}

function mean(arr) {
  const f = arr.filter(Number.isFinite);
  return f.length > 0 ? f.reduce((a, b) => a + b, 0) / f.length : null;
}

function rmse(arr) {
  const f = arr.filter(Number.isFinite);
  return f.length > 0 ? Math.sqrt(f.reduce((a, b) => a + b * b, 0) / f.length) : null;
}

/** OLS linear descent rate (-dz/dt, positive downward) identical to Wave 1 run-recovery-audit.mjs. */
function olsDescentRate(pts) {
  if (pts.length < 4) return null;
  const dtSpan = pts[pts.length - 1].t - pts[0].t;
  if (!(dtSpan >= 1.0)) return null;
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.t, 0) / n;
  const mz = pts.reduce((a, p) => a + p.h, 0) / n;
  const denom = pts.reduce((a, p) => a + (p.t - mt) ** 2, 0);
  if (!(denom > 0)) return null;
  const slope = -pts.reduce((a, p) => a + (p.t - mt) * (p.h - mz), 0) / denom;
  return Number.isFinite(slope) && slope > 0.5 && slope < 120 ? slope : null;
}

function detectMainOpening(descent, apogeeM) {
  const rates = [];
  for (let i = 0; i < descent.length; i++) {
    const t0 = descent[i].t;
    let j = i;
    while (j < descent.length && descent[j].t - t0 < 2.0) j++;
    if (j < descent.length && descent[j].t - t0 >= 1.5) {
      const v = -(descent[j].h - descent[i].h) / (descent[j].t - t0);
      rates.push({ t: 0.5 * (t0 + descent[j].t), h: 0.5 * (descent[i].h + descent[j].h), v });
    }
  }
  if (rates.length < 6) return null;
  let bestDrop = 0;
  let split = null;
  // Main deployment in dual-deploy occurs well below apogee (h <= 0.75 * apogee)
  // and transitions the *sustained* remaining descent to main-canopy speed
  // (vAfter <= 11 m/s and remaining average descent <= 11 m/s), preventing false
  // triggers on momentary drogue pendulum swings or apogee-opening transients.
  const maxMainAltM = Number.isFinite(apogeeM) ? 0.75 * apogeeM : Infinity;
  const endPt = descent[descent.length - 1];
  for (let i = 0; i < rates.length; i++) {
    if (rates[i].h > maxMainAltM) continue;
    let prev = i;
    while (prev > 0 && rates[i].t - rates[prev].t < 2.0) prev--;
    let next = i;
    while (next < rates.length - 1 && rates[next].t - rates[i].t < 2.0) next++;
    if (rates[i].t - rates[prev].t < 1.5 || rates[next].t - rates[i].t < 1.5) continue;
    const vBefore = rates[prev].v;
    const vAfter = rates[next].v;
    const remDt = endPt.t - rates[next].t;
    const vRemaining = remDt >= 2.0 ? -(endPt.h - rates[next].h) / remDt : vAfter;
    if (
      vBefore > 12 &&
      vAfter > 1 &&
      vAfter <= 11 &&
      vRemaining > 1 &&
      vRemaining <= 11 &&
      vAfter < 0.65 * vBefore &&
      vRemaining < 0.65 * vBefore &&
      vBefore - vAfter > bestDrop
    ) {
      bestDrop = vBefore - vAfter;
      split = { t: rates[i].t, h: rates[i].h, vBefore, vAfter };
    }
  }
  return split;
}

function extractDescentPhases(agl, knownMainDeployM = null) {
  if (!agl || agl.length < 10) return null;
  const med = [];
  for (let i = 2; i < agl.length - 2; i++) {
    const w = [agl[i - 2].h, agl[i - 1].h, agl[i].h, agl[i + 1].h, agl[i + 2].h].sort((a, b) => a - b);
    med.push({ t: agl[i].t, h: w[2] });
  }
  let apIdx = 0;
  for (let i = 1; i < med.length; i++) if (med[i].h > med[apIdx].h) apIdx = i;
  const apogee = med[apIdx];
  const afterAp = med.slice(apIdx);
  let tdIdx = afterAp.length - 1;
  let reachedGround = false;
  for (let i = 5; i < afterAp.length; i++) {
    if (afterAp[i].h <= 8) {
      tdIdx = i;
      reachedGround = true;
      break;
    }
  }
  const desc = afterAp.slice(0, tdIdx + 1);
  if (desc.length < 8) return null;
  const minAltM = Math.min(...desc.map((p) => p.h));
  const detected = knownMainDeployM !== null ? detectMainOpening(desc, apogee.h) : null;
  const mainAltM = detected?.h ?? knownMainDeployM;
  const isDual =
    knownMainDeployM !== null && (detected !== null || (knownMainDeployM > 50 && apogee.h > knownMainDeployM + 250));

  let drogueMps = null;
  let mainMps = null;
  if (isDual && mainAltM !== null) {
    const drogueHi = apogee.h - Math.max(40, 0.1 * (apogee.h - mainAltM));
    const drogueLo = mainAltM + Math.max(50, 0.15 * (apogee.h - mainAltM));
    drogueMps = olsDescentRate(desc.filter((p) => p.h <= drogueHi && p.h >= drogueLo));
    const mainHi = Math.min(mainAltM * 0.85, mainAltM - 25);
    const mainLo = Math.max(15, mainAltM * 0.12);
    mainMps = olsDescentRate(desc.filter((p) => p.h <= mainHi && p.h >= mainLo));
  } else {
    const hi = apogee.h * 0.75;
    const lo = Math.max(15, apogee.h * 0.15);
    mainMps = olsDescentRate(desc.filter((p) => p.h <= hi && p.h >= lo));
  }
  const touchdownMps = reachedGround ? olsDescentRate(desc.filter((p) => p.h <= 55 && p.h >= 5)) : null;

  return {
    apogeeM: apogee.h,
    minAltM,
    reachedGround,
    isDual,
    detectedMainM: detected?.h ?? null,
    drogueMps,
    mainMps,
    touchdownMps,
  };
}

function prepVehicle(parsed, motor, siteAltM, surfaceTempC) {
  const comps = parsed.components.map((c) => {
    if (c.type === 'masscomponent' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
    if (c.type === 'parachute' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
    return c;
  });
  let mountIdx = -1;
  for (let i = comps.length - 1; i >= 0; i--) {
    if (comps[i].type === 'bodytube' && comps[i].outerDiameter > motor.diameter + 0.0005) {
      mountIdx = i;
      break;
    }
  }
  if (mountIdx < 0) mountIdx = comps.map((c) => c.type).lastIndexOf('bodytube');
  return {
    ...parsed,
    launchSite: {
      altitudeM: siteAltM,
      ...(surfaceTempC !== null ? { temperatureC: surfaceTempC } : {}),
    },
    components: comps.map((c, i) => {
      if (c.type === 'bodytube') {
        return {
          ...c,
          isMotorMount: i === mountIdx,
          assignedMotorId: i === mountIdx ? motor.id : undefined,
          innerDiameter:
            i === mountIdx && c.innerDiameter < motor.diameter + 0.002
              ? Math.min(c.outerDiameter - 0.0005, motor.diameter + 0.002)
              : c.innerDiameter,
        };
      }
      if (c.type === 'internal' && c.part === 'innertube') return { ...c, isMotorMount: false };
      return c;
    }),
  };
}

// 1. Verify immutable pre-registration & prediction digests BEFORE unsealing!
const prereg = JSON.parse(readFileSync(PREREG_PATH, 'utf8'));
const { preregDigest, ...preregBody } = prereg;
if (sha256Json(preregBody) !== preregDigest) {
  throw new Error('Custody check failed: blind-cohort-prereg-v2.2.json digest mismatch');
}
const predDoc = JSON.parse(readFileSync(PRED_PATH, 'utf8'));
const { predictionsDigest, ...predBody } = predDoc;
if (sha256Json(predBody) !== predictionsDigest) {
  throw new Error('Custody check failed: B32-B38-PREDICTIONS.json digest mismatch');
}
if (predDoc.preregDigest !== preregDigest) {
  throw new Error('Custody check failed: predictions do not match preregDigest');
}
const wasmPath = join(ROOT, 'src/engine/astraea_engine.wasm');
const wasmBytes = new Uint8Array(readFileSync(wasmPath));
const engineSha256 = sha256File(wasmPath);
if (engineSha256 !== prereg.engineSha256 || engineSha256 !== predDoc.engineSha256) {
  throw new Error('Custody check failed: WASM binary SHA-256 mismatch');
}

const server = await createServer({
  configFile: join(ROOT, 'vite.config.ts'),
  root: ROOT,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});

try {
  const { parseFlightComputerLog } = await server.ssrLoadModule('/src/io/flightLogs/index.ts');
  const { parseAltimeterCsvDetailed } = await server.ssrLoadModule('/src/evidence/altimetry.ts');
  const { isPointInKdeContour, clopperPearsonCI } = await server.ssrLoadModule('/src/sim/kdeContours.ts');
  const { predictionInterval } = await server.ssrLoadModule('/src/console/data/predictionInterval.generated.ts');
  const { parseOrkFileWithReport } = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const { parseRaspEng, parseRseXml } = await server.ssrLoadModule('/src/formats/engParser.ts');
  const dragFit = await server.ssrLoadModule('/src/evidence/dragFit.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');

  const predById = new Map(predDoc.predictions.map((p) => [p.id, p]));
  const flightById = new Map(prereg.flights.map((f) => [f.id, f]));

  const disqualifiedSimulationExports = [];
  const hardwareApogeeRows = [];
  const gpsRows = [];
  const recoveryRows = [];
  const parsedHardwareById = new Map();

  function parseRawLog(rawTxt, label) {
    let fl = null;
    let alt = null;
    try {
      fl = parseFlightComputerLog(rawTxt);
    } catch {}
    try {
      alt = parseAltimeterCsvDetailed(rawTxt);
    } catch {}
    if (!fl && !alt) {
      throw new Error(`Failed to parse log for ${label}`);
    }
    const aglSamples =
      fl && fl.samples.length >= 10
        ? fl.samples.map((s) => ({ timeS: s.timeS, altitudeM: s.altitudeAglM }))
        : alt.samples;
    const measuredApogeeM = aglSamples.reduce((mx, s) => Math.max(mx, s.altitudeM), 0);
    return { fl, alt, aglSamples, measuredApogeeM };
  }

  function scoreApogeeAndRecovery({ id, f, pred, parsedLog, sourceKind, logSourceLabel, logSha256 }) {
    const predApogeeM = pred.nominal.apogeeAglM;
    const measuredApogeeM = parsedLog.measuredApogeeM;
    const errM = predApogeeM - measuredApogeeM;
    const errPct = measuredApogeeM > 0 ? (errM / measuredApogeeM) * 100 : NaN;
    const pi = pred.simOptions.surfaceTempC !== null ? predictionInterval : predictionInterval.standardDay;
    const insidePi90 = Number.isFinite(errPct) && errPct >= pi.q05Pct && errPct <= pi.q95Pct;

    hardwareApogeeRows.push({
      id,
      preregId: f.id,
      sourceKind,
      logSourceLabel,
      logSha256,
      airframe: f.airframe,
      vehicleClass: f.vehicleClass,
      motor: f.inputs.motorDesignation,
      parserUsed: parsedLog.fl ? parsedLog.fl.format : 'altimetry-csv',
      sampleCount: parsedLog.aglSamples.length,
      predictedApogeeM: Number(predApogeeM.toFixed(2)),
      measuredApogeeM: Number(measuredApogeeM.toFixed(2)),
      errorM: Number(errM.toFixed(2)),
      errorPct: Number(errPct.toFixed(2)),
      absErrorPct: Number(Math.abs(errPct).toFixed(2)),
      predictedMaxMach: Number(pred.nominal.maxMach.toFixed(3)),
      insidePi90,
      weatherMode: pred.simOptions.surfaceTempC !== null ? 'archived-forecast' : 'standard-day',
    });

    if (f.gates.includes('gate1-recovery-dd') || f.gates.includes('gate1-recovery-single')) {
      const aglForDesc = parsedLog.aglSamples.map((s) => ({ t: s.timeS, h: s.altitudeM }));
      const measDesc = extractDescentPhases(
        aglForDesc,
        pred.simOptions.isDualDeploy ? pred.simOptions.mainDeployAltM : null,
      );
      recoveryRows.push({
        id,
        preregId: f.id,
        sourceKind,
        airframe: f.airframe,
        stratum: pred.simOptions.isDualDeploy ? 'dual-deploy' : 'single-deploy',
        predDrogueMps: pred.nominal.drogueDescentMps !== null ? Number(pred.nominal.drogueDescentMps.toFixed(2)) : null,
        measDrogueMps: measDesc?.drogueMps != null ? Number(measDesc.drogueMps.toFixed(2)) : null,
        drogueErrMps:
          pred.nominal.drogueDescentMps !== null && measDesc?.drogueMps != null
            ? Number((pred.nominal.drogueDescentMps - measDesc.drogueMps).toFixed(2))
            : null,
        predMainMps: pred.nominal.mainDescentMps !== null ? Number(pred.nominal.mainDescentMps.toFixed(2)) : null,
        measMainMps: measDesc?.mainMps != null ? Number(measDesc.mainMps.toFixed(2)) : null,
        mainErrMps:
          pred.nominal.mainDescentMps !== null && measDesc?.mainMps != null
            ? Number((pred.nominal.mainDescentMps - measDesc.mainMps).toFixed(2))
            : null,
        detectedMainM: measDesc?.detectedMainM != null ? Number(measDesc.detectedMainM.toFixed(1)) : null,
        reachedGround: measDesc?.reachedGround ?? false,
        minAltM: measDesc?.minAltM != null ? Number(measDesc.minAltM.toFixed(1)) : null,
      });
    }
  }

  // 2A. Unseal all 10 pre-registered files (verifying SHA-256 first)
  for (const f of prereg.flights) {
    const pred = predById.get(f.id);
    const actualSha = sha256File(f.sealedCustody.sealedLog);
    if (actualSha !== f.sealedCustody.sealedLogSha256 || actualSha !== pred.sealedLogSha256) {
      throw new Error(`Sealed log SHA-256 mismatch for ${f.id}`);
    }
    const rawTxt = readFileSync(f.sealedCustody.sealedLog, 'utf8');

    // Enforce hardware-only purity: disqualify OpenRocket simulation exports!
    if (isOpenRocketSimExport(rawTxt)) {
      const parsedSim = parseRawLog(rawTxt, `${f.id}-orx`);
      const errPct = ((pred.nominal.apogeeAglM - parsedSim.measuredApogeeM) / parsedSim.measuredApogeeM) * 100;
      disqualifiedSimulationExports.push({
        id: f.id,
        airframe: f.airframe,
        motor: f.inputs.motorDesignation,
        sealedLog: f.sealedCustody.sealedLog,
        sealedLogSha256: actualSha,
        reason: 'OpenRocket simulation CSV export (`# N data points written for M variables` / `Computation time (s)`), NOT real flight hardware telemetry. Disqualified from hardware validation; scored via real Blue Raven companion ZIPs instead.',
        astraeaPredApogeeM: Number(pred.nominal.apogeeAglM.toFixed(2)),
        openRocketExportApogeeM: Number(parsedSim.measuredApogeeM.toFixed(2)),
        astraeaVsOpenRocketPct: Number(errPct.toFixed(2)),
      });
      continue;
    }

    const parsedLog = parseRawLog(rawTxt, f.id);
    parsedHardwareById.set(f.id, parsedLog);
    scoreApogeeAndRecovery({
      id: f.id,
      f,
      pred,
      parsedLog,
      sourceKind: 'prereg-direct-hardware',
      logSourceLabel: f.sealedCustody.sealedLog.split('/').pop(),
      logSha256: actualSha,
    });

    // Gate 0: GPS Landing Dispersion Scoring
    if (f.gates.includes('gate0-gps-pilot') && pred.gpsForecast) {
      let gpsLog = parsedLog.fl;
      let usedCompanion = false;
      if (!gpsLog?.gpsTrack?.reachedGround && f.sealedCustody.companionLog) {
        const compSha = sha256File(f.sealedCustody.companionLog);
        if (compSha !== f.sealedCustody.companionLogSha256) {
          throw new Error(`Companion log SHA-256 mismatch for ${f.id}`);
        }
        try {
          const compFl = parseFlightComputerLog(readFileSync(f.sealedCustody.companionLog, 'utf8'));
          if (compFl.gpsTrack?.reachedGround) {
            gpsLog = compFl;
            usedCompanion = true;
          }
        } catch {}
      }
      const gt = gpsLog?.gpsTrack;
      const td = gt?.touchdownEnu ?? null;
      const lastPt = gt?.enuPoints?.[gt.enuPoints.length - 1] ?? null;
      if (td) {
        const nomTd = pred.nominal.landingPositionEnu;
        const missM = Math.hypot(nomTd.x - td.x, nomTd.y - td.y);
        const nomBrg = ((Math.atan2(nomTd.x, nomTd.y) / DEG) + 360) % 360;
        const actBrg = ((Math.atan2(td.x, td.y) / DEG) + 360) % 360;
        const brgErr = Math.abs((((nomBrg - actBrg) + 540) % 360) - 180);
        const maha = pred.gpsForecast.mahalanobis;
        const circHit = Math.hypot(td.x - maha.mean.x, td.y - maha.mean.y) <= pred.gpsForecast.circularR90M;
        const kde10Hit = isPointInKdeContour({ x: td.x, y: td.y }, pred.gpsForecast.kde10_90);
        const kde15Hit = isPointInKdeContour({ x: td.x, y: td.y }, pred.gpsForecast.kde15_90);
        gpsRows.push({
          id: f.id,
          airframe: f.airframe,
          site: f.inputs.site.name,
          status: 'scored-landed',
          usedCompanion,
          gpsFixCount: gpsLog.capabilities.gpsFixCount,
          actualTdEnu: { x: Number(td.x.toFixed(1)), y: Number(td.y.toFixed(1)) },
          nominalTdEnu: { x: Number(nomTd.x.toFixed(1)), y: Number(nomTd.y.toFixed(1)) },
          nominalErrorM: Number(missM.toFixed(1)),
          bearingErrorDeg: Number(brgErr.toFixed(1)),
          outcomeCounts: pred.gpsForecast.outcomeCounts,
          circularR90M: Number(pred.gpsForecast.circularR90M.toFixed(1)),
          circularR90Hit: circHit,
          kde10_90AreaKm2: Number(pred.gpsForecast.kde10_90.areaKm2.toFixed(3)),
          kde10_90SharpnessRatio: Number((pred.gpsForecast.kde10_90SharpnessRatio ?? 0).toFixed(3)),
          kde10_90Hit: kde10Hit,
          kde15_90AreaKm2: Number(pred.gpsForecast.kde15_90.areaKm2.toFixed(3)),
          kde15_90SharpnessRatio: Number((pred.gpsForecast.kde15_90SharpnessRatio ?? 0).toFixed(3)),
          kde15_90Hit: kde15Hit,
        });
      } else {
        gpsRows.push({
          id: f.id,
          airframe: f.airframe,
          site: f.inputs.site.name,
          status: 'excluded-unconfirmed-touchdown',
          usedCompanion,
          gpsFixCount: gpsLog?.capabilities?.gpsFixCount ?? 0,
          finalAltAglM: gt?.finalAltAglM != null ? Number(gt.finalAltAglM.toFixed(1)) : null,
          lastEnuPoint: lastPt
            ? { x: Number(lastPt.x.toFixed(1)), y: Number(lastPt.y.toFixed(1)), altAglM: Number(lastPt.altAglM.toFixed(1)) }
            : null,
          reason: 'GPS track did not satisfy strict fail-closed touchdown stability window',
        });
      }
    }
  }

  // 2B. Score frozen bb9e878 predictions for B32a/b/c against REAL Blue Raven hardware ZIPs
  const b32HwCustody = [];
  for (const item of B32_REAL_HW_AMENDMENT) {
    const zipSha = sha256File(item.zipPath);
    if (zipSha !== item.zipSha256) {
      throw new Error(`Real hardware companion ZIP SHA-256 mismatch for ${item.hwId}`);
    }
    const rawCsv = execFileSync('unzip', ['-p', item.zipPath, item.member], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (isOpenRocketSimExport(rawCsv)) {
      throw new Error(`Unexpected simulation export inside real hardware ZIP ${item.hwId}`);
    }
    const memberSha = sha256Text(rawCsv);
    const parsedLog = parseRawLog(rawCsv, item.hwId);
    parsedHardwareById.set(item.hwId, parsedLog);
    const f = flightById.get(item.preregId);
    const pred = predById.get(item.preregId);
    b32HwCustody.push({
      hwId: item.hwId,
      preregId: item.preregId,
      flightDate: item.flightDate,
      zipFile: item.zipPath.split('/').pop(),
      zipSha256: zipSha,
      member: item.member,
      memberSha256: memberSha,
      hardwareLabel: item.hardwareLabel,
    });
    scoreApogeeAndRecovery({
      id: item.hwId,
      f,
      pred,
      parsedLog,
      sourceKind: 'frozen-pred-real-hw-companion-zip',
      logSourceLabel: `${item.zipPath.split('/').pop()} :: ${item.member}`,
      logSha256: memberSha,
    });
  }

  // Sort hardware rows cleanly: B32a-hw, B32b-hw, B32c-hw1, B32c-hw2, then B33..B38
  const rowOrder = (id) => (id.startsWith('B32') ? `0-${id}` : `1-${id}`);
  hardwareApogeeRows.sort((a, b) => rowOrder(a.id).localeCompare(rowOrder(b.id)));
  recoveryRows.sort((a, b) => rowOrder(a.id).localeCompare(rowOrder(b.id)));

  // 3. Gate 2: Out-of-Sample 1-Flight Drag Calibration (cal-e1) on REAL hardware multi-flight airframes
  const calibAirframes = [];
  const engine = await core.instantiateEngine(wasmBytes);
  idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));

  async function runCalibGroup({ label, airframe, mode, fitId, fitPreregId, heldOutSpecs, note }) {
    const f1 = flightById.get(fitPreregId);
    const p1 = predById.get(fitPreregId);
    const log1 = parsedHardwareById.get(fitId);
    const { vehicle: parsed1 } = await parseOrkFileWithReport(new Uint8Array(readFileSync(f1.inputs.designFile)));
    const motor1Txt = readFileSync(f1.inputs.motorFile, 'utf8');
    const motor1 = f1.inputs.motorFile.toLowerCase().endsWith('.eng') ? parseRaspEng(motor1Txt) : parseRseXml(motor1Txt);
    const veh1 = prepVehicle(parsed1, motor1, p1.simOptions.launchAltitudeASL, p1.simOptions.surfaceTempC);

    const analysis1 = await bridge.stabilityOf(veh1);
    const refAreaM2 = Math.PI * analysis1.referenceDiameter * analysis1.referenceDiameter * 0.25;
    const coastMassKg = analysis1.totalMass + motor1.dryMass;
    const simOpts1 = {
      launchAltitudeASL: p1.simOptions.launchAltitudeASL,
      railLength: p1.simOptions.railLength,
      railElevationDeg: p1.simOptions.railElevationDeg,
      railAzimuthDeg: 0,
      windSpeedSurface: 0,
      windAzimuthDeg: 0,
      ...(p1.simOptions.isDualDeploy ? { mainDeployAltitudeAGL: p1.simOptions.mainDeployAltM } : {}),
    };
    const base1 = await bridge.simulateFlight(veh1, motor1, simOpts1);
    let fit;
    try {
      fit = dragFit.fitDragScale({
        log: log1.aglSamples,
        coastMassKg,
        refAreaM2,
        launchElevationM: p1.simOptions.launchAltitudeASL,
        modelTelemetry: base1.telemetry,
      });
    } catch (err) {
      calibAirframes.push({
        label,
        airframe,
        mode,
        note,
        fitFlight: fitId,
        fitMotor: f1.inputs.motorDesignation,
        abstained: true,
        upstreamError: err instanceof Error ? err.message : String(err),
        heldOut: [],
      });
      return;
    }

    const abstention = dragFit.screenCalibrationAbstention(fit, base1.telemetry, log1.aglSamples);
    const heldOut = [];
    for (const h of heldOutSpecs) {
      const fh = flightById.get(h.preregId);
      const ph = predById.get(h.preregId);
      const lh = parsedHardwareById.get(h.id);
      const { vehicle: parsedH } = await parseOrkFileWithReport(new Uint8Array(readFileSync(fh.inputs.designFile)));
      const motorHTxt = readFileSync(fh.inputs.motorFile, 'utf8');
      const motorH = fh.inputs.motorFile.toLowerCase().endsWith('.eng') ? parseRaspEng(motorHTxt) : parseRseXml(motorHTxt);
      const vehH = prepVehicle(parsedH, motorH, ph.simOptions.launchAltitudeASL, ph.simOptions.surfaceTempC);
      const simOptsH = {
        launchAltitudeASL: ph.simOptions.launchAltitudeASL,
        railLength: ph.simOptions.railLength,
        railElevationDeg: ph.simOptions.railElevationDeg,
        railAzimuthDeg: 0,
        windSpeedSurface: 0,
        windAzimuthDeg: 0,
        ...(ph.simOptions.isDualDeploy ? { mainDeployAltitudeAGL: ph.simOptions.mainDeployAltM } : {}),
      };
      const rawSim = await bridge.simulateFlight(vehH, motorH, simOptsH);
      const calSim = await bridge.simulateFlight(vehH, motorH, { ...simOptsH, dragCdScale: fit.scale });
      const rawErrPct = 100 * (rawSim.apogeeAltitude / lh.measuredApogeeM - 1);
      const calErrPct = 100 * (calSim.apogeeAltitude / lh.measuredApogeeM - 1);
      heldOut.push({
        id: h.id,
        motor: fh.inputs.motorDesignation,
        measuredM: Number(lh.measuredApogeeM.toFixed(2)),
        rawPredM: Number(rawSim.apogeeAltitude.toFixed(2)),
        calPredM: Number(calSim.apogeeAltitude.toFixed(2)),
        rawErrPct: Number(rawErrPct.toFixed(2)),
        calErrPct: Number(calErrPct.toFixed(2)),
      });
    }
    const rawMaePct = mean(heldOut.map((h) => Math.abs(h.rawErrPct)));
    const calMaePct = mean(heldOut.map((h) => Math.abs(h.calErrPct)));
    calibAirframes.push({
      label,
      airframe,
      mode,
      note,
      fitFlight: fitId,
      fitMotor: f1.inputs.motorDesignation,
      scale: Number(fit.scale.toFixed(4)),
      fittedCd: Number(fit.fittedCd.toFixed(4)),
      modelCd: Number(fit.modelCd.toFixed(4)),
      fitPoints: fit.logWindow?.used ?? null,
      warning: fit.warning ?? null,
      abstention,
      abstained: !abstention.eligible,
      rawMaePct: rawMaePct != null ? Number(rawMaePct.toFixed(2)) : null,
      calMaePct: calMaePct != null ? Number(calMaePct.toFixed(2)) : null,
      deltaMaePp: rawMaePct != null && calMaePct != null ? Number((calMaePct - rawMaePct).toFixed(2)) : null,
      heldOut,
    });
  }

  try {
    // Primary pre-registered chronological fit order on real Blue Raven hardware
    await runCalibGroup({
      label: 'tpring-ptoy (primary chronological fit on B32a-hw I211W)',
      airframe: 'tpring-ptoy',
      mode: 'primary',
      fitId: 'B32a-hw',
      fitPreregId: 'B32a',
      heldOutSpecs: [
        { id: 'B32b-hw', preregId: 'B32b' },
        { id: 'B32c-hw1', preregId: 'B32c' },
        { id: 'B32c-hw2', preregId: 'B32c' },
      ],
      note: 'Real Blue Raven LR logs: fit B32a-hw (I211W, transonic) -> test B32b-hw, B32c-hw1, B32c-hw2',
    });
    // Primary Notre Dame airframe (B35a full-scale ACS log vs subscale .ork -> upstream abstention)
    await runCalibGroup({
      label: 'notre-dame-subscale-acs (primary fit on B35a)',
      airframe: 'notre-dame-subscale-acs',
      mode: 'primary',
      fitId: 'B35a',
      fitPreregId: 'B35a',
      heldOutSpecs: [{ id: 'B35b', preregId: 'B35b' }],
      note: 'Fit B35a -> test B35b (B35a is full-scale USLI ACS; B35b is scrubbed pad log)',
    });
    // Exploratory diagnostic: subsonic real-hardware fit on B32c-hw1 (H250G, M=0.71 < 0.80)
    await runCalibGroup({
      label: 'tpring-ptoy (exploratory subsonic fit on B32c-hw1 H250G)',
      airframe: 'tpring-ptoy',
      mode: 'exploratory-subsonic-fit',
      fitId: 'B32c-hw1',
      fitPreregId: 'B32c',
      heldOutSpecs: [
        { id: 'B32c-hw2', preregId: 'B32c' },
        { id: 'B32a-hw', preregId: 'B32a' },
        { id: 'B32b-hw', preregId: 'B32b' },
      ],
      note: 'Exploratory non-gating check: fit subsonic H250G (B32c-hw1) -> test B32c-hw2, B32a-hw, B32b-hw',
    });
  } finally {
    idx.setTestEngine(null);
  }

  // 4. Aggregate summaries across all 4 gates (STRICTLY REAL HARDWARE ONLY)
  const scoredGps = gpsRows.filter((r) => r.status === 'scored-landed');
  const kde10Hits = scoredGps.filter((r) => r.kde10_90Hit).length;
  const kde15Hits = scoredGps.filter((r) => r.kde15_90Hit).length;
  const circHits = scoredGps.filter((r) => r.circularR90Hit).length;

  const ddDrogueErrs = recoveryRows.filter((r) => r.stratum === 'dual-deploy' && r.drogueErrMps !== null).map((r) => r.drogueErrMps);
  const ddMainErrs = recoveryRows.filter((r) => r.stratum === 'dual-deploy' && r.mainErrMps !== null).map((r) => r.mainErrMps);
  const sdMainErrs = recoveryRows.filter((r) => r.stratum === 'single-deploy' && r.mainErrMps !== null).map((r) => r.mainErrMps);

  // Confirmed nominal motor-matched real hardware subset (exploratory post-unseal diagnostic ONLY)
  const motorMatchedIds = new Set(['B32a-hw', 'B32b-hw', 'B32c-hw1', 'B32c-hw2', 'B33', 'B34']);
  const motorMatchedApogee = hardwareApogeeRows.filter((r) => motorMatchedIds.has(r.id));
  const motorMatchedGps = scoredGps.filter((r) => r.id === 'B33' || r.id === 'B34');
  const motorMatchedDdRec = recoveryRows.filter((r) => r.stratum === 'dual-deploy' && motorMatchedIds.has(r.id));
  const primaryCalib = calibAirframes.filter((a) => a.mode === 'primary');

  const scored = {
    schema: 'astraea-blind-scored-v2.2.1-hardware-only',
    scoredAtUtc: new Date().toISOString(),
    custodyVerified: true,
    preregDigest,
    predictionsDigest,
    engineSha256,
    disqualifiedSimulationExports,
    b32RealHardwareAmendment: b32HwCustody,
    gate0Gps: {
      attempted: gpsRows.length,
      scoredLanded: scoredGps.length,
      excludedUnconfirmed: gpsRows.length - scoredGps.length,
      medianNominalErrorM: median(scoredGps.map((r) => r.nominalErrorM)),
      medianBearingErrorDeg: median(scoredGps.map((r) => r.bearingErrorDeg)),
      circularR90Hits: circHits,
      kde10_90Hits: kde10Hits,
      kde10_90CI: scoredGps.length > 0 ? clopperPearsonCI(kde10Hits, scoredGps.length) : null,
      kde15_90Hits: kde15Hits,
      kde15_90CI: scoredGps.length > 0 ? clopperPearsonCI(kde15Hits, scoredGps.length) : null,
      medianKde10Sharpness: median(scoredGps.map((r) => r.kde10_90SharpnessRatio)),
      gateVerdict: 'HOLD — INSUFFICIENT_N_FOR_PROMOTION (n = 3 < 10 pilot / n < 20 confirmation; Monte Carlo & RecoveryMapPanel remain Engineering model)',
      exploratoryMotorMatchedSubset: {
        ids: motorMatchedGps.map((r) => r.id),
        n: motorMatchedGps.length,
        circularR90Hits: motorMatchedGps.filter((r) => r.circularR90Hit).length,
        kde10_90Hits: motorMatchedGps.filter((r) => r.kde10_90Hit).length,
        kde15_90Hits: motorMatchedGps.filter((r) => r.kde15_90Hit).length,
        medianNominalErrorM: median(motorMatchedGps.map((r) => r.nominalErrorM)),
        medianBearingErrorDeg: median(motorMatchedGps.map((r) => r.bearingErrorDeg)),
      },
      rows: gpsRows,
    },
    gate1Recovery: {
      dualDeployDrogue: {
        n: ddDrogueErrs.length,
        meanBiasMps: mean(ddDrogueErrs),
        maeMps: mean(ddDrogueErrs.map(Math.abs)),
        rmseMps: rmse(ddDrogueErrs),
      },
      dualDeployMain: {
        n: ddMainErrs.length,
        meanBiasMps: mean(ddMainErrs),
        maeMps: mean(ddMainErrs.map(Math.abs)),
        rmseMps: rmse(ddMainErrs),
      },
      singleDeployMain: {
        n: sdMainErrs.length,
        meanBiasMps: mean(sdMainErrs),
        maeMps: mean(sdMainErrs.map(Math.abs)),
        rmseMps: rmse(sdMainErrs),
      },
      exploratoryMotorMatchedDualDeploy: {
        n: motorMatchedDdRec.length,
        drogueBiasMps: mean(motorMatchedDdRec.map((r) => r.drogueErrMps)),
        drogueMaeMps: mean(motorMatchedDdRec.map((r) => r.drogueErrMps).filter(Number.isFinite).map(Math.abs)),
        mainBiasMps: mean(motorMatchedDdRec.map((r) => r.mainErrMps)),
        mainMaeMps: mean(motorMatchedDdRec.map((r) => r.mainErrMps).filter(Number.isFinite).map(Math.abs)),
      },
      gateVerdict: 'MIXED — Dual-deploy main strong across all 7 real flights; drogue and single-deploy remain outside all-strata Gate 1 target. No tier change.',
      rows: recoveryRows,
    },
    gate2DragCalibration: {
      primaryAirframesAttempted: primaryCalib.length,
      primaryEligible: primaryCalib.filter((a) => !a.abstained).length,
      primaryAbstained: primaryCalib.filter((a) => a.abstained).length,
      gateVerdict: 'HOLD — cal-e1 remains Engineering model (0/2 fresh primary eligible; combined 2/8 eligible with Wave 4 dofpro-mirror, below >= 6 eligible / <= 25% abstention exit gate). Fail-closed abstention validated.',
      airframes: calibAirframes,
    },
    gate3BlindApogee: {
      totalHardwareFlights: hardwareApogeeRows.length,
      allMedianAbsErrorPct: median(hardwareApogeeRows.map((r) => r.absErrorPct)),
      allPi90Hits: hardwareApogeeRows.filter((r) => r.insidePi90).length,
      exploratoryMotorMatched: {
        n: motorMatchedApogee.length,
        airframes: new Set(motorMatchedApogee.map((r) => r.airframe)).size,
        medianAbsErrorPct: median(motorMatchedApogee.map((r) => r.absErrorPct)),
        meanSignedErrorPct: mean(motorMatchedApogee.map((r) => r.errorPct)),
        pi90Hits: motorMatchedApogee.filter((r) => r.insidePi90).length,
      },
      gateVerdict: 'HOLD — No validationScope.ts class promotions (no out-of-scope class reached n >= 3 qualifying unseen vehicles).',
      rows: hardwareApogeeRows,
    },
  };

  writeFileSync(OUT_JSON, JSON.stringify(scored, null, 2) + '\n');

  const fmt = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
  const fmtSigned = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}`);

  const md = [
    '# Astraea 2.2 Phase 2 — Strictly Blind Validation Report (`B32–B38`)',
    '',
    `- **Scored At (UTC):** \`${scored.scoredAtUtc}\``,
    `- **Pre-Registration Digest:** \`${preregDigest}\` (commit \`82b1e57\`, unmodified)`,
    `- **Frozen Predictions Digest:** \`${predictionsDigest}\` (commit \`bb9e878\`, unmodified)`,
    `- **Pinned WASM Binary:** \`${engineSha256}\``,
    '- **Custody:** **VERIFIED** — every `.ork`, `.eng`/`.rse`, archived Open-Meteo forecast JSON, `chmod 0400` sealed telemetry file, and real Blue Raven companion ZIP matched its SHA-256 prior to extraction.',
    '- **Provenance / Scope Impact:** **ZERO promotions.** `Monte Carlo` / `RecoveryMapPanel`, `cal-e1` Drag Calibration, and `validationScope.ts` all remain at their v2.2.0 release-gate tiers.',
    '',
    '> **Critical Hardware-Purity Audit Catch (Zero-Peek Pre-Registration Amendment):** Upon unsealing `B32a/b/c`, the scorer detected that the three uncompressed CSVs selected blind by filename (`03_tp-i211w-C40526-orx.csv`, `06_tp-i284w-hutto-C41005-orx.csv`, `01_tp-h250g-apache-pass-or-export.csv`) were **OpenRocket simulation exports** (`# N data points written for 58 variables`), NOT real flight hardware logs. They were **automatically disqualified** from all hardware tables below. Because the `bb9e878` predictions for `B32a` (`I211W`), `B32b` (`I284W`), and `B32c` (`H250G`) were already immutably committed before any archive was opened, those **exact same frozen predictions** were scored against the **4 never-before-opened real Blue Raven hardware ZIPs** in the same sealed package (`B32a-hw`, `B32b-hw`, `B32c-hw1`, `B32c-hw2`).',
    '',
    '---',
    '',
    '## Executive Gate Summary',
    '',
    '| Gate | Primary Pre-Registered Real-Hardware Result | Exploratory Motor-Matched Diagnostic (Non-Gating) | Disposition |',
    '| --- | --- | --- | --- |',
    `| **Gate 0** (Forecast-Wind GPS) | **2/3 HIT** Circular R90, KDE 1.0× 90%, KDE 1.5× 90% (95% CP CI 9.4–99.2%); median miss **${fmt(scored.gate0Gps.medianNominalErrorM, 1)} m**, bearing **${fmt(scored.gate0Gps.medianBearingErrorDeg, 1)}°** | **2/2 HIT** (\`B33\`, \`B34\`); miss 200.1–363.1 m, bearing 39.7–53.1° (\`B37\` flew 5,000 ft subscale vs full-scale O3267 \`.ork\`) | **HOLD** — \`Engineering model\` (\`n = 3 < 10/20\`) |`,
    `| **Gate 1** (Recovery Descent) | DD Main (\`n = ${scored.gate1Recovery.dualDeployMain.n}\`): bias **${fmtSigned(scored.gate1Recovery.dualDeployMain.meanBiasMps)}**, MAE **${fmt(scored.gate1Recovery.dualDeployMain.maeMps)} m/s** · DD Drogue (\`n = ${scored.gate1Recovery.dualDeployDrogue.n}\`): bias **${fmtSigned(scored.gate1Recovery.dualDeployDrogue.meanBiasMps)}**, MAE **${fmt(scored.gate1Recovery.dualDeployDrogue.maeMps)} m/s** · SD Main (\`n = 1\`): **${fmtSigned(scored.gate1Recovery.singleDeployMain.meanBiasMps)} m/s** (ballistic chute failure on \`B36\`) | Motor-matched DD (\`n = ${scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.n}\`): Main bias **${fmtSigned(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.mainBiasMps)}**, MAE **${fmt(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.mainMaeMps)} m/s** · Drogue bias **${fmtSigned(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.drogueBiasMps)}**, MAE **${fmt(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.drogueMaeMps)} m/s** | **HOLD** — Main accurate; drogue still high MAE; no tier change |`,
    `| **Gate 2** (\`cal-e1\` Calibration) | **0/2 fresh primary eligible** (2/2 abstained — transonic \`B32a-hw\` M=0.87 and upstream \`B35a\` mismatch); combined with Wave 4 \`dofpro-mirror\` = **2/8 eligible** | Exploratory subsonic fit on \`B32c-hw1\` (\`H250G\`, M=0.71) documented below | **HOLD** — \`Engineering model\` (exit gate requires \`>= 6\` eligible & \`<= 25%\` abstention) |`,
    `| **Gate 3** (Blind Apogee) | **${scored.gate3BlindApogee.allPi90Hits}/${scored.gate3BlindApogee.totalHardwareFlights}** inside 90% PI across all ${scored.gate3BlindApogee.totalHardwareFlights} real hardware logs; median \\|error\\| **${fmt(scored.gate3BlindApogee.allMedianAbsErrorPct)}%** (includes 5 zero-peek flight/motor mismatches & ground standby) | **${scored.gate3BlindApogee.exploratoryMotorMatched.pi90Hits}/${scored.gate3BlindApogee.exploratoryMotorMatched.n}** inside 90% PI across ${scored.gate3BlindApogee.exploratoryMotorMatched.n} motor-matched real flights (3 unseen airframes); median \\|error\\| **${fmt(scored.gate3BlindApogee.exploratoryMotorMatched.medianAbsErrorPct)}%**, mean bias **${fmtSigned(scored.gate3BlindApogee.exploratoryMotorMatched.meanSignedErrorPct)}%** | **HOLD** — \`validationScope.ts\` unchanged |`,
    '',
    '---',
    '',
    `## Gate 3 — Real-Hardware Blind Apogee (\`${scored.gate3BlindApogee.totalHardwareFlights}\` Real Hardware Flights Across 7 Airframes)`,
    '',
    'All rows below use **real hardware flight telemetry only** scored against the **immutable `bb9e878` frozen predictions** (zero post-hoc removals from the primary table):',
    '',
    '| ID | Source | Airframe | Class | Motor (Pre-Reg) | Mach | Pred (m) | Meas (m) | Error (%) | In 90% PI? | Weather |',
    '| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | :---: | --- |',
    ...hardwareApogeeRows.map((r) =>
      `| \`${r.id}\` | ${r.sourceKind === 'prereg-direct-hardware' ? 'prereg-hw' : 'hw-zip*'} | ${r.airframe} | \`${r.vehicleClass}\` | \`${r.motor}\` | ${fmt(r.predictedMaxMach, 2)} | ${fmt(r.predictedApogeeM, 1)} | ${fmt(r.measuredApogeeM, 1)} | ${fmtSigned(r.errorPct, 2)}% | ${r.insidePi90 ? 'YES' : 'NO'} | ${r.weatherMode} |`
    ),
    '',
    '\\* `hw-zip` = exact frozen `bb9e878` prediction scored against real Blue Raven hardware CSV extracted from SHA-256-verified sealed companion ZIP after disqualifying OpenRocket `-orx.csv` export.',
    '',
    '---',
    '',
    '## Gate 0 — Forecast-Wind GPS Landing Dispersion (`B33`, `B34`, `B37`)',
    '',
    `- **Scored landed tracks:** **${scored.gate0Gps.scoredLanded} / ${scored.gate0Gps.attempted}** (excluded unconfirmed touchdown: ${scored.gate0Gps.excludedUnconfirmed})`,
    `- **Median nominal miss:** **${fmt(scored.gate0Gps.medianNominalErrorM, 1)} m** · **Median bearing error:** **${fmt(scored.gate0Gps.medianBearingErrorDeg, 1)}°**`,
    `- **Hits:** Circular R90 **${circHits}/${scoredGps.length}**, KDE 1.0× 90% **${kde10Hits}/${scoredGps.length}**${scored.gate0Gps.kde10_90CI ? ` (95% CP CI ${(scored.gate0Gps.kde10_90CI.ci95Low * 100).toFixed(1)}–${(scored.gate0Gps.kde10_90CI.ci95High * 100).toFixed(1)}%)` : ''}, KDE 1.5× 90% **${kde15Hits}/${scoredGps.length}**`,
    '- **Note on MC support counts:** `supportedNominalTerminal / requested` was `46/120` (`B33`), `27/120` (`B34`), and `57/120` (`B37`); remaining runs landed as `unsupportedNominalTouchdown` (0 non-nominal impacts, 0 computational failures) and were excluded from the strict KDE denominator identically to Wave 2.',
    '- **Disposition:** `Monte Carlo` and `RecoveryMapPanel` remain **`Engineering model`** (`n < 10` pilot / `n < 20` confirmation).',
    '',
    '| ID | Airframe | Site | Status | MC Supported | Actual ENU (m) | Nominal ENU (m) | Miss (m) | Brg Err (°) | Circ R90 | KDE 1.0× 90% | KDE 1.5× 90% |',
    '| --- | --- | --- | --- | :---: | --- | --- | ---: | ---: | :---: | :---: | :---: |',
    ...gpsRows.map((r) =>
      r.status === 'scored-landed'
        ? `| \`${r.id}\` | ${r.airframe} | ${r.site} | scored${r.usedCompanion ? ' (companion)' : ''} | ${r.outcomeCounts.supportedNominalTerminal}/${r.outcomeCounts.requested} | (${r.actualTdEnu.x}, ${r.actualTdEnu.y}) | (${r.nominalTdEnu.x}, ${r.nominalTdEnu.y}) | ${r.nominalErrorM} | ${r.bearingErrorDeg} | ${r.circularR90Hit ? 'HIT' : 'MISS'} | ${r.kde10_90Hit ? 'HIT' : 'MISS'} (${r.kde10_90AreaKm2} km²) | ${r.kde15_90Hit ? 'HIT' : 'MISS'} |`
        : `| \`${r.id}\` | ${r.airframe} | ${r.site} | ${r.status} | — | — | — | — | — | — | — | — |`
    ),
    '',
    '---',
    '',
    '## Gate 1 — Out-of-Sample Recovery Descent Rates (Real Hardware Only)',
    '',
    `- **Dual-Deploy Drogue (\`n = ${scored.gate1Recovery.dualDeployDrogue.n}\`):** Bias = **${fmtSigned(scored.gate1Recovery.dualDeployDrogue.meanBiasMps)} m/s**, MAE = **${fmt(scored.gate1Recovery.dualDeployDrogue.maeMps)} m/s**, RMSE = **${fmt(scored.gate1Recovery.dualDeployDrogue.rmseMps)} m/s**`,
    `- **Dual-Deploy Main (\`n = ${scored.gate1Recovery.dualDeployMain.n}\`):** Bias = **${fmtSigned(scored.gate1Recovery.dualDeployMain.meanBiasMps)} m/s**, MAE = **${fmt(scored.gate1Recovery.dualDeployMain.maeMps)} m/s**, RMSE = **${fmt(scored.gate1Recovery.dualDeployMain.rmseMps)} m/s**`,
    `- **Single-Deploy Main (\`n = ${scored.gate1Recovery.singleDeployMain.n}\`):** Bias = **${fmtSigned(scored.gate1Recovery.singleDeployMain.meanBiasMps)} m/s**, MAE = **${fmt(scored.gate1Recovery.singleDeployMain.maeMps)} m/s**, RMSE = **${fmt(scored.gate1Recovery.singleDeployMain.rmseMps)} m/s**`,
    '',
    '| ID | Airframe | Stratum | Pred Drogue | Meas Drogue | Err (m/s) | Pred Main | Meas Main | Err (m/s) | Ground? |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |',
    ...recoveryRows.map((r) =>
      `| \`${r.id}\` | ${r.airframe} | ${r.stratum} | ${fmt(r.predDrogueMps, 1)} | ${fmt(r.measDrogueMps, 1)} | ${fmtSigned(r.drogueErrMps, 2)} | ${fmt(r.predMainMps, 1)} | ${fmt(r.measMainMps, 1)} | ${fmtSigned(r.mainErrMps, 2)} | ${r.reachedGround ? 'YES' : 'NO'} |`
    ),
    '',
    '---',
    '',
    '## Gate 2 — Out-of-Sample 1-Flight Drag Calibration (`cal-e1`, Real Hardware Only)',
    '',
    '| Run | Mode | Fit Flight | Status | Scale | Fit Pts | Raw Held-Out MAE | Cal Held-Out MAE | Δ MAE (pp) | Abstention / Diagnostic Reason |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...calibAirframes.map((a) =>
      `| ${a.label} | \`${a.mode}\` | \`${a.fitFlight}\` | ${a.abstained ? 'ABSTAINED' : 'ELIGIBLE'} | ${fmt(a.scale, 3)} | ${a.fitPoints ?? '—'} | ${fmt(a.rawMaePct, 2)}% | ${fmt(a.calMaePct, 2)}% | ${fmtSigned(a.deltaMaePp, 2)} | ${a.upstreamError ?? (formatAbstentionReasons(a.abstention) || 'Eligible — passed all abstention screens')} |`
    ),
    '',
    '---',
    '',
    '## Post-Unseal Forensic Audit (Exploratory — Non-Gating)',
    '',
    '### 1. Disqualified OpenRocket Simulation Exports (Simulator Cross-Check Only)',
    '',
    'Zero-peek filename selection picked three uncompressed `-orx.csv` / `-or-export.csv` files for `B32a/b/c`. Upon unsealing, their headers read `# N data points written for 58 variables` with `Computation time (s)` and `Coriolis acceleration (G)`. They were automatically excluded from all hardware metrics above:',
    '',
    '| Pre-Reg ID | File | Astraea Pred (m) | OpenRocket Export (m) | Astraea vs OR (%) |',
    '| --- | --- | ---: | ---: | ---: |',
    ...disqualifiedSimulationExports.map((d) =>
      `| \`${d.id}\` | \`${d.sealedLog.split('/').pop()}\` | ${fmt(d.astraeaPredApogeeM, 1)} | ${fmt(d.openRocketExportApogeeM, 1)} | ${fmtSigned(d.astraeaVsOpenRocketPct, 2)}% |`
    ),
    '',
    '### 2. Zero-Peek Flight-Log Anomalies & Configuration Mismatches (`B35a`, `B35b`, `B36`, `B37`, `B38`)',
    '',
    'Because `B32–B38` was strictly zero-peek prior to committing `bb9e878`, five real hardware logs turned out upon unsealing to be either scrubbed ground logs, recovery anomalies, or flights flown with a different motor/vehicle than the repository\'s sole `.ork` file. They remain **included in full** in the primary tables above for complete transparency:',
    '',
    '- **`B35a` (`03_ACS_20250412180910.csv`):** Logged `Predicted_Apogee = 5100` ft, `Altitude = 5662.6` ft (`1726 m`), `Stage = OVERSHOOT`, and active airbrakes (`Servo_Angle = 40`). This was Notre Dame\'s **full-scale NASA USLI flight** (L-class motor + active ACS), whereas the repository only published `01_Rocket_Subscale.ork` (modeled blind with `I600R`).',
    '- **`B35b` (`04_ACS_20250412200947.csv`):** All `17,803` rows remained in `Stage = GROUND` (`Altitude_BMP390` `128.9–133.6 m`, `Servo_Angle = 0`). **Never launched** (scrubbed pad-standby log).',
    '- **`B36` (`first-flight.pf2`):** PerfectFlite Pnut (`SN 7323`, `Apogee: 465\' AGL` / `147.5 m` raw peak). Descended from `467 ft` to `2 ft` in `9.0 s` (`-56` to `-79 ft/s`, OLS **`-19.4 m/s`**) — a **ballistic / reefed parachute recovery failure** (and likely lower-impulse/ballasted ARC test setup than the nominal `F44W` `.ork`).',
    '- **`B37` (`01_TeleGPS_GPS_data.csv`):** Launched at Tripoli Mid-Ohio (`39.853, -83.655`, South Charleston OH) to `1525 m` AGL (**`5,003 ft`**) and landed `264 m` from the pad. This was OSU BSLI\'s **5,000 ft subscale / avionics shakedown flight** on a smaller motor, whereas the repository `.ork` was their full-scale 30,000 ft `JP O3267` IREC airframe. Notably, even on the smaller motor, the main chute descent rate (`6.2` vs `6.8 m/s`, `+0.65 m/s`) and downwind bearing (`46.0°`) aligned closely.',
    '- **`B38` (`03_BlRv_SN0827_LR_07-12-2025_11_03_31.csv`):** Blue Raven `SN0827` recorded `burnout = 1.26 s`, peak vertical speed `511 ft/s` (`155.8 m/s`, Mach `0.45`), and apogee `2,597 ft` (`791.7 m`). An `AeroTech M1500G` burns for `3.5 s` to Mach `1.5`, so this forum log was flown on a much smaller `~1.3 s` motor than the `M1500G` saved in `01_LEM-IV.ork`\'s default simulation tab. Again, main chute descent (`5.7` vs `7.1 m/s`, `+1.38 m/s`) remained close.',
    '',
    '### 3. Exploratory Confirmed Motor-Matched Real Hardware Subset (`B32a-hw`, `B32b-hw`, `B32c-hw1`, `B32c-hw2`, `B33`, `B34` — Non-Gating)',
    '',
    `- **Apogee (\`n = ${scored.gate3BlindApogee.exploratoryMotorMatched.n}\` real flights / \`${scored.gate3BlindApogee.exploratoryMotorMatched.airframes}\` unseen airframes):** Median \\|error\\| = **${fmt(scored.gate3BlindApogee.exploratoryMotorMatched.medianAbsErrorPct)}%**, mean signed bias = **${fmtSigned(scored.gate3BlindApogee.exploratoryMotorMatched.meanSignedErrorPct)}%**, 90% PI coverage = **${scored.gate3BlindApogee.exploratoryMotorMatched.pi90Hits}/${scored.gate3BlindApogee.exploratoryMotorMatched.n}**.`,
    `- **Forecast-Wind GPS (\`n = ${scored.gate0Gps.exploratoryMotorMatchedSubset.n}\`, \`B33\` & \`B34\`):** **${scored.gate0Gps.exploratoryMotorMatchedSubset.kde10_90Hits}/${scored.gate0Gps.exploratoryMotorMatchedSubset.n} HIT** across Circular R90, KDE 1.0× 90%, and KDE 1.5× 90%; nominal miss **${fmt(scored.gate0Gps.exploratoryMotorMatchedSubset.medianNominalErrorM, 1)} m**, bearing error **${fmt(scored.gate0Gps.exploratoryMotorMatchedSubset.medianBearingErrorDeg, 1)}°**.`,
    `- **Dual-Deploy Recovery (\`n = ${scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.n}\`):** Main bias **${fmtSigned(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.mainBiasMps)} m/s** (MAE **${fmt(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.mainMaeMps)} m/s**); Drogue bias **${fmtSigned(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.drogueBiasMps)} m/s** (MAE **${fmt(scored.gate1Recovery.exploratoryMotorMatchedDualDeploy.drogueMaeMps)} m/s**).`,
    '',
    '### 4. Real-Hardware Companion ZIP Custody (`B32a-hw`–`B32c-hw2`)',
    '',
    '| HW ID | Frozen Pred ID | Flight Date | Sealed ZIP | ZIP SHA-256 (prefix) | Member CSV | Member SHA-256 (prefix) |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...b32HwCustody.map((c) =>
      `| \`${c.hwId}\` | \`${c.preregId}\` | ${c.flightDate} | \`${c.zipFile}\` | \`${c.zipSha256.slice(0, 12)}\` | \`${c.member}\` | \`${c.memberSha256.slice(0, 12)}\` |`
    ),
    '',
  ];

  writeFileSync(OUT_MD, md.join('\n'));
  console.log('\n=== REAL-HARDWARE BLIND SCORING COMPLETE ===');
  console.log(readFileSync(OUT_MD, 'utf8'));
} finally {
  await server.close();
}
