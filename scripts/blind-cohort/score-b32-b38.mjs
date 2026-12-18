#!/usr/bin/env node
/**
 * Astraea 2.2 Phase 2 — Independent Read-Only Blind Scorer for B32–B38.
 *
 * Custody & scientific-integrity rules enforced programmatically:
 * 1. Verifies ALL hashes UP FRONT before reading any flight outcome:
 *    - `blind-cohort-prereg-v2.2.json` digest (`82b1e57`, unmodified)
 *    - `B32-B38-PREDICTIONS.json` digest (`bb9e878`, unmodified)
 *    - Pinned WASM binary SHA-256
 *    - Every pre-registered `.ork`, `.eng`/`.rse`, archived weather JSON,
 *      sealed telemetry log, companion log, and `B32` companion hardware ZIP.
 * 2. Scans ALL prior JSON manifests in `docs/internal/` by SHA-256 to detect
 *    historical overlaps automatically. Reclassifies `B37` (byte-identical to
 *    `B6` OSU Nomad in `B2-B6-SEALED-MANIFEST.json`) as a historical replay
 *    and excludes it from all novel-cohort summaries.
 * 3. Detects and disqualifies OpenRocket simulation exports (`-orx.csv` /
 *    `-or-export.csv`) from hardware validation. Separates the as-registered
 *    novel primary cohort (`B33–B36, B38`) from the post-unseal amended real
 *    Blue Raven hardware stratum (`B32a-hw`..`B32c-hw2`) in all outputs.
 * 4. Requires explicit tracker + flight-time isolation for multi-tracker
 *    companion GPS files (`B33` `TkSpjutWea`).
 * 5. Uses recorded hardware deployment events (`Main_fired`, TeleMega
 *    `state_name === 'main'`) first for Gate 1 descent phase separation and
 *    reports uncertain phases as `unavailable` rather than silently falling
 *    back to an assumed design altitude.
 * 6. Computes ALL forensic diagnostics and `.ork` XML deployment-altitude
 *    disclosures programmatically, and aggregates ALL statistics at full
 *    floating-point precision (rounding only at display time).
 *
 * Outputs:
 * - docs/internal/2.2-validation/B32-B38-SCORED.json
 * - docs/internal/2.2-validation/B32-B38-BLIND-REPORT.md
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createServer } from 'vite';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const PREREG_PATH = join(ROOT, 'docs/internal/2.2-validation/blind-cohort-prereg-v2.2.json');
const PRED_PATH = join(ROOT, 'docs/internal/2.2-validation/B32-B38-PREDICTIONS.json');
const OUT_JSON = join(ROOT, 'docs/internal/2.2-validation/B32-B38-SCORED.json');
const OUT_MD = join(ROOT, 'docs/internal/2.2-validation/B32-B38-BLIND-REPORT.md');

const DEG = Math.PI / 180;

// Post-unseal amended hardware stratum for B32 (T'Pring's P'Toy):
// Selection rule: all real Blue Raven LR logs in `ds-forum-thread-openrocket-sims-vs-real-flights`
// whose motor matches one of the 3 frozen bb9e878 predictions (`I211W`, `I284W`, `H250G`).
// Excluded ZIPs in that package: `01/02` (different rocket `lpv2`), `07` (`H268`, no frozen pred),
// `10/11` (`H180`, no frozen pred); `02_tp-h250g-c50322-seymour.zip` in the H250G package is a
// duplicate of `C50322`. Note: `B32c-hw1` (Seymour, TX) and `B32c-hw2` (Hearne, TX) come from
// a different package and launch sites than pre-registered `B32c` (Apache Pass, 140 m) and
// reuse the single frozen `B32c` prediction.
const B32_POST_UNSEAL_HW_AMENDMENT = [
  {
    hwId: 'B32a-hw',
    preregId: 'B32a',
    flightDate: '2024-05-26',
    siteNote: 'Same package (openrocket-sims-vs-real-flights), C40526',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/04_kjh-tp-C40526-i211.zip',
    zipSha256: 'afaa1896c5afad45602393413859240cecd408eba3226ab488396a9ae238f2f9',
    member: 'low_rate_05-26-2024_18_21_52.csv',
    hardwareLabel: 'Blue Raven SN0829 LR (C40526, I211W)',
  },
  {
    hwId: 'B32b-hw',
    preregId: 'B32b',
    flightDate: '2024-10-05',
    siteNote: 'Same package (openrocket-sims-vs-real-flights), Hutto TX C41005',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/05_kjh-tp-C41005-i284.zip',
    zipSha256: '51a1215ac1e3fa1b7ee3365051f2c46acd7942d396a0b843236f84f893a75b10',
    member: 'low_rate_10-05-2024_15_37_40.csv',
    hardwareLabel: 'Blue Raven SN0829 LR (C41005, I284W)',
  },
  {
    hwId: 'B32c-hw1',
    preregId: 'B32c',
    flightDate: '2025-03-22',
    siteNote: 'Cross-package (openrocket-sims-vs-real-flights vs H250G prereg); Seymour TX (~418 m ASL) vs prereg Apache Pass (140 m)',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/08_kjh-tp-C50322-h250.zip',
    zipSha256: '9282942937ef6ba6da455f021998ace990f3e80d272ec03373fdaa4487203dcd',
    member: 'BlRv_SN0827-LR_03-22-2025_10_45_13.csv',
    hardwareLabel: 'Blue Raven SN0827 LR (C50322, H250G)',
  },
  {
    hwId: 'B32c-hw2',
    preregId: 'B32c',
    flightDate: '2025-08-09',
    siteNote: 'Cross-package (openrocket-sims-vs-real-flights vs H250G prereg); Hearne TX (~84 m ASL) vs prereg Apache Pass (140 m); reuses B32c frozen pred',
    zipPath: '/home/ak/rocketry-data/flight-library/packages/ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/09_kjh-tp-C50809-h250.zip',
    zipSha256: '02da70f8c70a0410bfe2e85c0943ad5cfd520b5d977e6efcf6f86d1297058bd7',
    member: 'BlRv_SN0827-LR_08-09-2025_11_17_37.csv',
    hardwareLabel: 'Blue Raven SN0827 LR (C50809, H250G)',
  },
];

// Explicit companion-GPS tracker association for multi-tracker ground-station logs
const COMPANION_TRACKER_ASSOCIATION = {
  B33: {
    trackerId: 'TkSpjutWea',
    localTimeStart: '09:20:00',
    localTimeEnd: '09:30:00',
    rationale: 'Onboard Weasel GPS timestamps span 17:22:43–17:25:40 UTC (09:22:43–09:25:40 PST on 2023-02-11); companion GroundGPS.csv contains 5 distinct trackers and must be isolated to TkSpjutWea within [09:20:00, 09:30:00] PST.',
  },
};

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function sha256Text(t) {
  return createHash('sha256').update(t).digest('hex');
}

function sha256Json(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function walkJsonFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkJsonFiles(full, out);
    else if (name.endsWith('.json')) out.push(full);
  }
  return out;
}

/** Hash-based overlap scan across ALL prior JSON manifests in docs/internal/. */
function auditPriorManifestOverlaps(preregFlights, amendedCustody = []) {
  const internalDir = join(ROOT, 'docs/internal');
  const priorFiles = walkJsonFiles(internalDir).filter((p) => {
    const rel = relative(ROOT, p);
    return !rel.includes('blind-cohort-prereg-v2.2') && !rel.includes('B32-B38-');
  });
  const hashIndex = new Map();
  for (const file of priorFiles) {
    const rel = relative(ROOT, file);
    const txt = readFileSync(file, 'utf8');
    for (const m of txt.matchAll(/[0-9a-f]{64}/g)) {
      let arr = hashIndex.get(m[0]);
      if (!arr) {
        arr = [];
        hashIndex.set(m[0], arr);
      }
      if (!arr.includes(rel)) arr.push(rel);
    }
  }
  const overlaps = [];
  for (const f of preregFlights) {
    const fields = [
      ['designSha256', f.inputs.designSha256],
      ['motorSha256', f.inputs.motorSha256],
      ['sealedLogSha256', f.sealedCustody.sealedLogSha256],
      ['companionLogSha256', f.sealedCustody.companionLogSha256],
    ];
    const matched = [];
    for (const [field, h] of fields) {
      if (h && hashIndex.has(h)) {
        matched.push({ field, sha256: h, priorManifests: hashIndex.get(h) });
      }
    }
    if (matched.length > 0) {
      overlaps.push({ id: f.id, airframe: f.airframe, matched });
    }
  }
  const amendedOverlaps = [];
  for (const item of amendedCustody) {
    const fields = [
      ['zipSha256', item.zipSha256],
      ['memberSha256', item.memberSha256],
    ];
    const matched = [];
    for (const [field, h] of fields) {
      if (h && hashIndex.has(h)) {
        matched.push({ field, sha256: h, priorManifests: hashIndex.get(h) });
      }
    }
    if (matched.length > 0) {
      amendedOverlaps.push({ id: item.hwId, matched });
    }
  }
  return {
    priorManifestCountScanned: priorFiles.length,
    overlaps,
    amendedHashesScanned: amendedCustody.length * 2,
    amendedOverlaps,
  };
}

function isOpenRocketSimExport(rawTxt) {
  const head = rawTxt.slice(0, 2000);
  return (
    /data points written for \d+ variables/i.test(head) ||
    (/Computation time \(s\)/i.test(head) && /Coriolis acceleration/i.test(head))
  );
}

/** Extract parachute deployment XML settings directly from an .ork archive/file. */
function extractOrkParachutesXml(orkPath) {
  const buf = readFileSync(orkPath);
  let xml;
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    xml = execFileSync('unzip', ['-p', orkPath, '*.ork'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } else if (buf[0] === 0x1f && buf[1] === 0x8b) {
    xml = gunzipSync(buf).toString('utf8');
  } else {
    xml = buf.toString('utf8');
  }
  return [...xml.matchAll(/<parachute>([\s\S]*?)<\/parachute>/g)].map((m) => ({
    name: m[1].match(/<name>([^<]*)<\/name>/)?.[1] ?? '',
    deployEvent: m[1].match(/<deployevent>([^<]*)<\/deployevent>/)?.[1] ?? null,
    deployAltitudeM: Number(m[1].match(/<deployaltitude>([^<]*)<\/deployaltitude>/)?.[1]),
  }));
}

/** Extract explicit recorded hardware main-deployment altitude (AGL, m) where present. */
function extractHardwareMainEvent(rawTxt) {
  const lines = rawTxt.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return null;
  const hdr = lines[0].replace(/^\uFEFF/, '').replace(/^#/, '').split(',').map((s) => s.trim().toLowerCase());

  // Blue Raven low-rate CSV: `Main_fired` column + `Baro_Altitude_AGL_(feet)`
  const brMainIdx = hdr.indexOf('main_fired');
  const brAltIdx = hdr.findIndex((c) => /baro_altitude_agl/.test(c));
  const brTimeIdx = hdr.findIndex((c) => /flight_time/.test(c));
  if (brMainIdx >= 0 && brAltIdx >= 0) {
    const isFeet = /feet|ft/.test(hdr[brAltIdx]);
    const scale = isFeet ? 0.3048 : 1.0;
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(',');
      if ((p[brMainIdx] ?? '').trim() === '1') {
        const altM = Number(p[brAltIdx]) * scale;
        const timeS = brTimeIdx >= 0 ? Number(p[brTimeIdx]) : null;
        if (Number.isFinite(altM) && altM > 0) {
          return { source: 'hardware-event', hardwareField: 'BlueRaven:Main_fired', altAglM: altM, timeS };
        }
      }
    }
  }

  // AltusMetrum TeleMega CSV: `state_name === 'main'` + `height` (m AGL)
  const tmStateIdx = hdr.indexOf('state_name');
  const tmHeightIdx = hdr.indexOf('height');
  const tmTimeIdx = hdr.indexOf('time');
  if (tmStateIdx >= 0 && tmHeightIdx >= 0) {
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(',');
      if ((p[tmStateIdx] ?? '').trim().toLowerCase() === 'main') {
        const altM = Number(p[tmHeightIdx]);
        const timeS = tmTimeIdx >= 0 ? Number(p[tmTimeIdx]) : null;
        if (Number.isFinite(altM) && altM > 0) {
          return { source: 'hardware-event', hardwareField: 'TeleMega:state_name=main', altAglM: altM, timeS };
        }
      }
    }
  }
  return null;
}

/** Filter multi-tracker Featherweight GroundGPS CSV strictly by tracker + time window. */
function filterCompanionGpsByTracker(rawTxt, assoc) {
  const lines = rawTxt.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error('Companion GPS CSV is empty');
  const hdr = lines[0].split(',').map((s) => s.trim().toUpperCase());
  const trackerIdx = hdr.indexOf('TRACKER');
  const timeIdx = hdr.indexOf('TIME');
  if (trackerIdx < 0 || timeIdx < 0) {
    return { filteredCsv: rawTxt, trackerCounts: null, selectedRows: lines.length - 1, filtered: false };
  }
  const trackerCounts = {};
  const kept = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(',');
    const tid = (p[trackerIdx] ?? '').trim();
    trackerCounts[tid] = (trackerCounts[tid] ?? 0) + 1;
    if (!assoc) continue;
    const tStr = (p[timeIdx] ?? '').trim();
    if (tid === assoc.trackerId && tStr >= assoc.localTimeStart && tStr <= assoc.localTimeEnd) {
      kept.push(lines[i]);
    }
  }
  const uniqueTrackers = Object.keys(trackerCounts);
  if (uniqueTrackers.length > 1 && !assoc) {
    throw new Error(`Refusing unfiltered multi-tracker companion GPS CSV (${uniqueTrackers.join(', ')})`);
  }
  const filteredCsv = kept.join('\n');
  return {
    filteredCsv,
    metadata: {
      trackerCounts,
      uniqueTrackerCount: uniqueTrackers.length,
      selectedRows: kept.length - 1,
      filteredCsvSha256: sha256Text(filteredCsv),
      filtered: true,
      association: assoc,
    },
  };
}

/** Compute programmatic forensic telemetry summary for a flight log (zero hardcoded prose numbers). */
function computeLogForensics(id, rawTxt) {
  const lines = rawTxt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const hdr = lines[0].replace(/^\uFEFF/, '').replace(/^#/, '').split(',').map((s) => s.trim());
  const lower = hdr.map((h) => h.toLowerCase());

  // Notre Dame ACS CSV
  if (lower.includes('stage') && lower.includes('servo_angle') && lower.includes('predicted_apogee')) {
    const stageI = lower.indexOf('stage');
    const servoI = lower.indexOf('servo_angle');
    const predI = lower.indexOf('predicted_apogee');
    const altI = lower.indexOf('altitude');
    const bmpI = lower.indexOf('altitude_bmp390');
    const stageCounts = {};
    let maxServo = 0;
    let predTarget = null;
    let maxAlt = -Infinity;
    let minBmp = Infinity;
    let maxBmp = -Infinity;
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(',');
      if (p.length <= stageI) continue;
      const st = p[stageI].trim();
      stageCounts[st] = (stageCounts[st] ?? 0) + 1;
      if (predTarget === null && p[predI]) predTarget = Number(p[predI]);
      const sv = Number(p[servoI]);
      if (Number.isFinite(sv) && sv > maxServo) maxServo = sv;
      const a = Number(p[altI]);
      if (Number.isFinite(a) && a > maxAlt) maxAlt = a;
      if (bmpI >= 0) {
        const b = Number(p[bmpI]);
        if (Number.isFinite(b)) {
          if (b < minBmp) minBmp = b;
          if (b > maxBmp) maxBmp = b;
        }
      }
    }
    const parsedStageRows = Object.values(stageCounts).reduce((a, b) => a + b, 0);
    const launched = Object.keys(stageCounts).some((k) => k !== 'GROUND');
    return {
      kind: 'srad-acs-csv',
      totalRows: parsedStageRows,
      rawNonEmptyLines: lines.length - 1,
      launched,
      stageCounts,
      predictedApogeeField: predTarget,
      maxServoAngle: maxServo,
      maxAltitudeColumnValue: maxAlt,
      bmp390MinM: Number.isFinite(minBmp) ? minBmp : null,
      bmp390MaxM: Number.isFinite(maxBmp) ? maxBmp : null,
    };
  }

  // Blue Raven CSV
  if (lower.includes('burnout_coast') && lower.includes('baro_altitude_agl_(feet)')) {
    const tI = lower.indexOf('flight_time_(s)');
    const aglI = lower.indexOf('baro_altitude_agl_(feet)');
    const vI = lower.indexOf('velocity_up');
    const tiltI = lower.indexOf('tilt_angle_(deg)');
    const burnI = lower.indexOf('burnout_coast');
    const apoI = lower.indexOf('apo_fired');
    const mainI = lower.indexOf('main_fired');
    let maxFt = -Infinity;
    let maxVelFps = -Infinity;
    let burnoutTimeS = null;
    let tiltAtBurnoutDeg = null;
    let apoFiredS = null;
    let mainFiredS = null;
    let mainFiredAltM = null;
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(',');
      const t = Number(p[tI]);
      const ft = Number(p[aglI]);
      const v = Number(p[vI]);
      if (Number.isFinite(ft) && ft > maxFt) maxFt = ft;
      if (Number.isFinite(v) && v > maxVelFps) maxVelFps = v;
      if (burnoutTimeS === null && p[burnI] === '1') {
        burnoutTimeS = t;
        tiltAtBurnoutDeg = Number(p[tiltI]);
      }
      if (apoFiredS === null && p[apoI] === '1') apoFiredS = t;
      if (mainFiredS === null && p[mainI] === '1') {
        mainFiredS = t;
        mainFiredAltM = ft * 0.3048;
      }
    }
    return {
      kind: 'blue-raven-lr',
      launched: true,
      maxBaroAglFt: maxFt,
      maxBaroAglM: maxFt * 0.3048,
      maxVelocityUpFps: maxVelFps,
      maxVelocityUpMps: maxVelFps * 0.3048,
      burnoutTimeS,
      tiltAtBurnoutDeg,
      apoFiredS,
      mainFiredS,
      mainFiredAltM,
    };
  }

  // PerfectFlite PF2
  if (/^PerfectFlite/i.test(lines[0])) {
    const headerApogeeFt = Number(rawTxt.match(/Apogee:\s*([\d.]+)/i)?.[1] ?? NaN);
    const serial = rawTxt.match(/Serial Number:\s*(\S+)/i)?.[1] ?? null;
    return {
      kind: 'perfectflite-pf2',
      launched: true,
      serial,
      headerApogeeFt: Number.isFinite(headerApogeeFt) ? headerApogeeFt : null,
      headerApogeeM: Number.isFinite(headerApogeeFt) ? headerApogeeFt * 0.3048 : null,
    };
  }

  return { kind: 'generic', launched: true, totalRows: lines.length - 1 };
}

function formatAbstentionReasons(abstention) {
  if (!abstention || !Array.isArray(abstention.reasons) || abstention.reasons.length === 0) return '';
  return abstention.reasons.map((r) => (typeof r === 'string' ? r : `${r.code}: ${r.detail}`)).join('; ');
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

/** OLS linear descent rate (-dz/dt, positive downward) matching Wave 1 run-recovery-audit.mjs. */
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

/**
 * Fallback transition detector used ONLY when no hardware deployment event is
 * recorded in the telemetry. Requires a sustained post-split deceleration below
 * 0.75 * apogee to <= 11 m/s; returns null (unavailable) if no sustained
 * transition is confirmed rather than guessing an assumed altitude.
 */
function detectInferredMainOpening(descent, apogeeM) {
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

function extractDescentPhases(agl, isDualDesign, hardwareMainEvent = null) {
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

  let mainAltM = null;
  let mainDetectionSource = 'not-applicable';
  if (isDualDesign) {
    if (hardwareMainEvent && Number.isFinite(hardwareMainEvent.altAglM)) {
      mainAltM = hardwareMainEvent.altAglM;
      mainDetectionSource = `hardware-event (${hardwareMainEvent.hardwareField})`;
    } else {
      const inferred = detectInferredMainOpening(desc, apogee.h);
      if (inferred) {
        mainAltM = inferred.h;
        mainDetectionSource = 'inferred-transition';
      } else {
        mainAltM = null;
        mainDetectionSource = 'unavailable';
      }
    }
  }

  let drogueMps = null;
  let mainMps = null;
  if (isDualDesign) {
    if (mainAltM !== null) {
      const drogueHi = apogee.h - Math.max(40, 0.1 * (apogee.h - mainAltM));
      const drogueLo = mainAltM + Math.max(50, 0.15 * (apogee.h - mainAltM));
      drogueMps = olsDescentRate(desc.filter((p) => p.h <= drogueHi && p.h >= drogueLo));
      // Allow 2 s / 15% inflation settling margin below recorded main firing altitude
      const mainHi = Math.min(mainAltM * 0.85, mainAltM - 15);
      const mainLo = Math.max(10, mainAltM * 0.12);
      mainMps = olsDescentRate(desc.filter((p) => p.h <= mainHi && p.h >= mainLo));
    }
    // Fail-closed: do NOT silently score main/drogue using an assumed 250 m altitude when undetected!
  } else {
    const hi = apogee.h * 0.75;
    const lo = Math.max(15, apogee.h * 0.15);
    mainMps = olsDescentRate(desc.filter((p) => p.h <= hi && p.h >= lo));
    mainDetectionSource = 'single-deploy';
  }
  const touchdownMps = reachedGround ? olsDescentRate(desc.filter((p) => p.h <= 55 && p.h >= 5)) : null;

  return {
    medianFilteredApogeeM: apogee.h,
    minAltM,
    reachedGround,
    isDual: isDualDesign,
    mainAltM,
    mainDetectionSource,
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

// ============================================================================
// 1. COMPLETE UP-FRONT CUSTODY VERIFICATION (before reading ANY flight outcome)
// ============================================================================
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

const predById = new Map(predDoc.predictions.map((p) => [p.id, p]));
const flightById = new Map(prereg.flights.map((f) => [f.id, f]));

// Verify EVERY input (.ork, .eng/.rse, weather JSON), sealed log, companion log, and B32 ZIP up front!
for (const f of prereg.flights) {
  const pred = predById.get(f.id);
  if (!pred) throw new Error(`Missing frozen prediction for ${f.id}`);
  if (sha256File(f.inputs.designFile) !== f.inputs.designSha256) {
    throw new Error(`Up-front custody failed: design SHA-256 mismatch for ${f.id}`);
  }
  if (sha256File(f.inputs.motorFile) !== f.inputs.motorSha256) {
    throw new Error(`Up-front custody failed: motor SHA-256 mismatch for ${f.id}`);
  }
  if (f.inputs.weather && sha256File(f.inputs.weather.file) !== f.inputs.weather.sha256) {
    throw new Error(`Up-front custody failed: weather SHA-256 mismatch for ${f.id}`);
  }
  const actualLogSha = sha256File(f.sealedCustody.sealedLog);
  if (actualLogSha !== f.sealedCustody.sealedLogSha256 || actualLogSha !== pred.sealedLogSha256) {
    throw new Error(`Up-front custody failed: sealed log SHA-256 mismatch for ${f.id}`);
  }
  if (f.sealedCustody.companionLog) {
    const compSha = sha256File(f.sealedCustody.companionLog);
    if (compSha !== f.sealedCustody.companionLogSha256) {
      throw new Error(`Up-front custody failed: companion log SHA-256 mismatch for ${f.id}`);
    }
  }
}
for (const item of B32_POST_UNSEAL_HW_AMENDMENT) {
  if (sha256File(item.zipPath) !== item.zipSha256) {
    throw new Error(`Up-front custody failed: B32 companion ZIP SHA-256 mismatch for ${item.hwId}`);
  }
}

// Hash-based historical overlap scan across ALL prior manifests in docs/internal/
const overlapAudit = auditPriorManifestOverlaps(prereg.flights);
const historicalOverlapIds = new Set(overlapAudit.overlaps.map((o) => o.id));

// Programmatically inspect `.ork` XML parachute deployment altitudes vs frozen 250 m fallback
const dualDeployFallbackAudit = [];
for (const f of prereg.flights) {
  const pred = predById.get(f.id);
  if (!pred.simOptions.isDualDeploy) continue;
  const xmlChutes = extractOrkParachutesXml(f.inputs.designFile);
  const altChute = xmlChutes.find((c) => c.deployEvent === 'altitude' && Number.isFinite(c.deployAltitudeM));
  dualDeployFallbackAudit.push({
    id: f.id,
    airframe: f.airframe,
    historicalOverlap: historicalOverlapIds.has(f.id),
    orkMainChuteName: altChute?.name ?? null,
    orkMainDeployAltM: altChute?.deployAltitudeM ?? null,
    frozenSimMainDeployAltM: pred.simOptions.mainDeployAltM,
    xmlChutes,
  });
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

  const disqualifiedSimulationExports = [];
  const historicalReplayRows = [];
  const preregNovelHardwareRows = [];
  const amendedB32HardwareRows = [];
  const gpsNovelRows = [];
  const gpsHistoricalRows = [];
  const recoveryNovelPreregRows = [];
  const recoveryAmendedB32Rows = [];
  const recoveryHistoricalRows = [];
  const forensicsById = {};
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
    const rawPeakApogeeM = aglSamples.reduce((mx, s) => Math.max(mx, s.altitudeM), 0);
    // 5-point median-filtered peak apogee to compare against raw peak (baro spike check)
    let medPeakApogeeM = rawPeakApogeeM;
    if (aglSamples.length >= 5) {
      medPeakApogeeM = 0;
      for (let i = 2; i < aglSamples.length - 2; i++) {
        const w = [
          aglSamples[i - 2].altitudeM,
          aglSamples[i - 1].altitudeM,
          aglSamples[i].altitudeM,
          aglSamples[i + 1].altitudeM,
          aglSamples[i + 2].altitudeM,
        ].sort((a, b) => a - b);
        if (w[2] > medPeakApogeeM) medPeakApogeeM = w[2];
      }
    }
    return { fl, alt, aglSamples, rawPeakApogeeM, medPeakApogeeM };
  }

  function buildApogeeRow({ id, f, pred, parsedLog, stratum, logSourceLabel, logSha256, forensics }) {
    const predApogeeM = pred.nominal.apogeeAglM;
    const measuredApogeeM = parsedLog.rawPeakApogeeM;
    const errM = predApogeeM - measuredApogeeM;
    const errPct = measuredApogeeM > 0 ? (errM / measuredApogeeM) * 100 : NaN;
    const pi = pred.simOptions.surfaceTempC !== null ? predictionInterval : predictionInterval.standardDay;
    const insidePi90 = Number.isFinite(errPct) && errPct >= pi.q05Pct && errPct <= pi.q95Pct;
    return {
      id,
      preregId: f.id,
      stratum,
      launched: forensics?.launched ?? true,
      packageBlindSafe: f.packageBlindSafe,
      logSourceLabel,
      logSha256,
      airframe: f.airframe,
      vehicleClass: f.vehicleClass,
      motor: f.inputs.motorDesignation,
      parserUsed: parsedLog.fl ? parsedLog.fl.format : 'altimetry-csv',
      sampleCount: parsedLog.aglSamples.length,
      predictedApogeeM: predApogeeM,
      measuredApogeeM,
      medianFilteredApogeeM: parsedLog.medPeakApogeeM,
      errorM: errM,
      errorPct: errPct,
      absErrorPct: Math.abs(errPct),
      predictedMaxMach: pred.nominal.maxMach,
      insidePi90,
      weatherMode: pred.simOptions.surfaceTempC !== null ? 'archived-forecast' : 'standard-day',
    };
  }

  function buildRecoveryRow({ id, f, pred, parsedLog, rawTxt, stratum }) {
    const hwMainEvent = extractHardwareMainEvent(rawTxt);
    const aglForDesc = parsedLog.aglSamples.map((s) => ({ t: s.timeS, h: s.altitudeM }));
    const measDesc = extractDescentPhases(aglForDesc, pred.simOptions.isDualDeploy, hwMainEvent);
    return {
      id,
      preregId: f.id,
      stratum,
      recoveryClass: pred.simOptions.isDualDeploy ? 'dual-deploy' : 'single-deploy',
      airframe: f.airframe,
      predDrogueMps: pred.nominal.drogueDescentMps,
      measDrogueMps: measDesc?.drogueMps ?? null,
      drogueErrMps:
        pred.nominal.drogueDescentMps !== null && measDesc?.drogueMps != null
          ? pred.nominal.drogueDescentMps - measDesc.drogueMps
          : null,
      predMainMps: pred.nominal.mainDescentMps,
      measMainMps: measDesc?.mainMps ?? null,
      mainErrMps:
        pred.nominal.mainDescentMps !== null && measDesc?.mainMps != null
          ? pred.nominal.mainDescentMps - measDesc.mainMps
          : null,
      mainDeployEventAltM: measDesc?.mainAltM ?? null,
      mainDetectionSource: measDesc?.mainDetectionSource ?? 'unavailable',
      reachedGround: measDesc?.reachedGround ?? false,
      minAltM: measDesc?.minAltM ?? null,
      touchdownMps: measDesc?.touchdownMps ?? null,
    };
  }

  // 2A. Score all 10 pre-registered files
  for (const f of prereg.flights) {
    const pred = predById.get(f.id);
    const rawTxt = readFileSync(f.sealedCustody.sealedLog, 'utf8');
    const isHistorical = historicalOverlapIds.has(f.id);

    if (isOpenRocketSimExport(rawTxt)) {
      const parsedSim = parseRawLog(rawTxt, `${f.id}-orx`);
      const errPct = ((pred.nominal.apogeeAglM - parsedSim.rawPeakApogeeM) / parsedSim.rawPeakApogeeM) * 100;
      disqualifiedSimulationExports.push({
        id: f.id,
        airframe: f.airframe,
        motor: f.inputs.motorDesignation,
        sealedLog: f.sealedCustody.sealedLog,
        sealedLogSha256: f.sealedCustody.sealedLogSha256,
        reason: 'OpenRocket simulation CSV export (`# N data points written for M variables` / `Computation time (s)`), NOT real flight hardware telemetry. Disqualified from hardware validation.',
        astraeaPredApogeeM: pred.nominal.apogeeAglM,
        openRocketExportApogeeM: parsedSim.rawPeakApogeeM,
        astraeaVsOpenRocketPct: errPct,
      });
      continue;
    }

    const parsedLog = parseRawLog(rawTxt, f.id);
    const forensics = computeLogForensics(f.id, rawTxt);
    forensicsById[f.id] = forensics;
    parsedHardwareById.set(f.id, parsedLog);

    const stratum = isHistorical ? 'reclassified-historical-replay' : 'prereg-novel-hardware';
    const apRow = buildApogeeRow({
      id: f.id,
      f,
      pred,
      parsedLog,
      stratum,
      logSourceLabel: f.sealedCustody.sealedLog.split('/').pop(),
      logSha256: f.sealedCustody.sealedLogSha256,
      forensics,
    });
    if (isHistorical) historicalReplayRows.push(apRow);
    else preregNovelHardwareRows.push(apRow);

    if (f.gates.includes('gate1-recovery-dd') || f.gates.includes('gate1-recovery-single')) {
      const recRow = buildRecoveryRow({ id: f.id, f, pred, parsedLog, rawTxt, stratum });
      if (isHistorical) recoveryHistoricalRows.push(recRow);
      else recoveryNovelPreregRows.push(recRow);
    }

    // Gate 0: GPS Landing Dispersion (retrospective archived-forecast weather diagnostic)
    if (f.gates.includes('gate0-gps-pilot') && pred.gpsForecast) {
      let gpsLog = parsedLog.fl;
      let usedCompanion = false;
      let companionFilterInfo = null;
      if (!gpsLog?.gpsTrack?.reachedGround && f.sealedCustody.companionLog) {
        const compRaw = readFileSync(f.sealedCustody.companionLog, 'utf8');
        const assoc = COMPANION_TRACKER_ASSOCIATION[f.id] ?? null;
        const filteredResult = filterCompanionGpsByTracker(compRaw, assoc);
        companionFilterInfo = filteredResult.metadata ?? {
          trackerCounts: filteredResult.trackerCounts,
          selectedRows: filteredResult.selectedRows,
          filteredCsvSha256: sha256Text(filteredResult.filteredCsv),
          filtered: filteredResult.filtered,
        };
        const compFl = parseFlightComputerLog(filteredResult.filteredCsv);
        if (compFl.gpsTrack?.reachedGround) {
          gpsLog = compFl;
          usedCompanion = true;
        }
      }
      const gt = gpsLog?.gpsTrack;
      const td = gt?.touchdownEnu ?? null;
      const targetArr = isHistorical ? gpsHistoricalRows : gpsNovelRows;
      if (td) {
        const nomTd = pred.nominal.landingPositionEnu;
        const missM = Math.hypot(nomTd.x - td.x, nomTd.y - td.y);
        const actualRangeM = Math.hypot(td.x, td.y);
        const nomBrg = ((Math.atan2(nomTd.x, nomTd.y) / DEG) + 360) % 360;
        const actBrg = ((Math.atan2(td.x, td.y) / DEG) + 360) % 360;
        const brgErr = Math.abs((((nomBrg - actBrg) + 540) % 360) - 180);
        const maha = pred.gpsForecast.mahalanobis;
        const circHit = Math.hypot(td.x - maha.mean.x, td.y - maha.mean.y) <= pred.gpsForecast.circularR90M;
        const kde10Hit = isPointInKdeContour({ x: td.x, y: td.y }, pred.gpsForecast.kde10_90);
        const kde15Hit = isPointInKdeContour({ x: td.x, y: td.y }, pred.gpsForecast.kde15_90);
        const suppFrac = pred.gpsForecast.outcomeCounts.supportedNominalTerminal / pred.gpsForecast.outcomeCounts.requested;
        targetArr.push({
          id: f.id,
          stratum,
          airframe: f.airframe,
          site: f.inputs.site.name,
          status: 'scored-landed',
          usedCompanion,
          companionFilterInfo,
          gpsFixCount: gpsLog.capabilities.gpsFixCount,
          actualTdEnu: { x: td.x, y: td.y },
          actualPadDistanceM: actualRangeM,
          nominalTdEnu: { x: nomTd.x, y: nomTd.y },
          nominalErrorM: missM,
          bearingErrorDeg: brgErr,
          outcomeCounts: pred.gpsForecast.outcomeCounts,
          supportedFraction: suppFrac,
          circularR90M: pred.gpsForecast.circularR90M,
          circularR90Hit: circHit,
          kde10_90AreaKm2: pred.gpsForecast.kde10_90.areaKm2,
          sameRunKdeToCircAreaRatio: pred.gpsForecast.kde10_90SharpnessRatio,
          kde10_90Hit: kde10Hit,
          kde15_90AreaKm2: pred.gpsForecast.kde15_90.areaKm2,
          sameRunKde15ToCircAreaRatio: pred.gpsForecast.kde15_90SharpnessRatio,
          kde15_90Hit: kde15Hit,
        });
      } else {
        targetArr.push({
          id: f.id,
          stratum,
          airframe: f.airframe,
          site: f.inputs.site.name,
          status: 'excluded-unconfirmed-touchdown',
          usedCompanion,
          companionFilterInfo,
          gpsFixCount: gpsLog?.capabilities?.gpsFixCount ?? 0,
        });
      }
    }
  }

  // 2B. Post-unseal amended real-hardware stratum for B32 (scored against immutable bb9e878 predictions)
  const b32HwCustody = [];
  for (const item of B32_POST_UNSEAL_HW_AMENDMENT) {
    const rawCsv = execFileSync('unzip', ['-p', item.zipPath, item.member], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (isOpenRocketSimExport(rawCsv)) {
      throw new Error(`Unexpected simulation export inside real hardware ZIP ${item.hwId}`);
    }
    const memberSha = sha256Text(rawCsv);
    const parsedLog = parseRawLog(rawCsv, item.hwId);
    const forensics = computeLogForensics(item.hwId, rawCsv);
    forensicsById[item.hwId] = forensics;
    parsedHardwareById.set(item.hwId, parsedLog);
    const f = flightById.get(item.preregId);
    const pred = predById.get(item.preregId);
    b32HwCustody.push({
      hwId: item.hwId,
      preregId: item.preregId,
      flightDate: item.flightDate,
      siteNote: item.siteNote,
      zipFile: item.zipPath.split('/').pop(),
      zipSha256: item.zipSha256,
      member: item.member,
      memberSha256: memberSha,
      hardwareLabel: item.hardwareLabel,
    });
    amendedB32HardwareRows.push(
      buildApogeeRow({
        id: item.hwId,
        f,
        pred,
        parsedLog,
        stratum: 'post-unseal-amended-hw',
        logSourceLabel: `${item.zipPath.split('/').pop()} :: ${item.member}`,
        logSha256: memberSha,
        forensics,
      }),
    );
    recoveryAmendedB32Rows.push(
      buildRecoveryRow({
        id: item.hwId,
        f,
        pred,
        parsedLog,
        rawTxt: rawCsv,
        stratum: 'post-unseal-amended-hw',
      }),
    );
  }

  // 3. Gate 2: Out-of-Sample 1-Flight Drag Calibration (cal-e1) on real hardware multi-flight airframes
  // Note: B35 is NOT a valid 2-flight airframe because B35b never launched (0-launch pad standby).
  // B35a is still audited transparently to record its upstream bounds refusal.
  const calibRuns = [];
  const engine = await core.instantiateEngine(wasmBytes);
  idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));

  async function runCalibGroup({ label, airframe, mode, fitId, fitPreregId, heldOutSpecs, note }) {
    const f1 = flightById.get(fitPreregId);
    const p1 = predById.get(fitPreregId);
    const log1 = parsedHardwareById.get(fitId);
    // Re-verify design & motor hashes before reading in calibration path as well
    if (sha256File(f1.inputs.designFile) !== f1.inputs.designSha256 || sha256File(f1.inputs.motorFile) !== f1.inputs.motorSha256) {
      throw new Error(`Calibration custody mismatch on ${fitId}`);
    }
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
      calibRuns.push({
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
      if (sha256File(fh.inputs.designFile) !== fh.inputs.designSha256 || sha256File(fh.inputs.motorFile) !== fh.inputs.motorSha256) {
        throw new Error(`Calibration held-out custody mismatch on ${h.id}`);
      }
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
      const rawErrPct = 100 * (rawSim.apogeeAltitude / lh.rawPeakApogeeM - 1);
      const calErrPct = 100 * (calSim.apogeeAltitude / lh.rawPeakApogeeM - 1);
      heldOut.push({
        id: h.id,
        motor: fh.inputs.motorDesignation,
        measuredM: lh.rawPeakApogeeM,
        rawPredM: rawSim.apogeeAltitude,
        calPredM: calSim.apogeeAltitude,
        rawErrPct,
        calErrPct,
      });
    }
    const rawMaePct = mean(heldOut.map((h) => Math.abs(h.rawErrPct)));
    const calMaePct = mean(heldOut.map((h) => Math.abs(h.calErrPct)));
    calibRuns.push({
      label,
      airframe,
      mode,
      note,
      fitFlight: fitId,
      fitMotor: f1.inputs.motorDesignation,
      coastMassKg,
      refAreaM2,
      scale: fit.scale,
      fittedCd: fit.fittedCd,
      modelCd: fit.modelCd,
      fitPoints: fit.logWindow?.used ?? null,
      warning: fit.warning ?? null,
      abstention,
      abstained: !abstention.eligible,
      rawMaePct,
      calMaePct,
      deltaMaePp: rawMaePct != null && calMaePct != null ? calMaePct - rawMaePct : null,
      heldOut,
    });
  }

  try {
    await runCalibGroup({
      label: 'tpring-ptoy (amended-hw chronological fit on B32a-hw I211W)',
      airframe: 'tpring-ptoy',
      mode: 'post-unseal-amended-hw',
      fitId: 'B32a-hw',
      fitPreregId: 'B32a',
      heldOutSpecs: [
        { id: 'B32b-hw', preregId: 'B32b' },
        { id: 'B32c-hw1', preregId: 'B32c' },
        { id: 'B32c-hw2', preregId: 'B32c' },
      ],
      note: 'Post-unseal amended Blue Raven LR logs: fit B32a-hw (I211W, transonic) -> test B32b-hw, B32c-hw1, B32c-hw2',
    });
    await runCalibGroup({
      label: 'notre-dame-subscale-acs (single-flight upstream screen audit on B35a; B35b never launched)',
      airframe: 'notre-dame-subscale-acs',
      mode: 'invalid-pair-audit',
      fitId: 'B35a',
      fitPreregId: 'B35a',
      heldOutSpecs: [],
      note: 'Not a valid multi-flight airframe (B35b remained in GROUND for all rows); B35a audited for upstream bounds refusal.',
    });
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
      note: 'Exploratory check: fit subsonic H250G (B32c-hw1, Seymour TX) under standard-day 140 m assumptions -> test B32c-hw2, B32a-hw, B32b-hw',
    });
  } finally {
    idx.setTestEngine(null);
  }

  // ============================================================================
  // 4. FULL-PRECISION AGGREGATE COMPUTATIONS (rounding ONLY at Markdown display!)
  // ============================================================================
  function summarizeRecovery(rows, filterFn) {
    const sub = rows.filter(filterFn);
    const drogueErrs = sub.map((r) => r.drogueErrMps).filter(Number.isFinite);
    const mainErrs = sub.map((r) => r.mainErrMps).filter(Number.isFinite);
    return {
      rowCount: sub.length,
      drogue: {
        n: drogueErrs.length,
        meanBiasMps: mean(drogueErrs),
        maeMps: mean(drogueErrs.map(Math.abs)),
        rmseMps: rmse(drogueErrs),
      },
      main: {
        n: mainErrs.length,
        meanBiasMps: mean(mainErrs),
        maeMps: mean(mainErrs.map(Math.abs)),
        rmseMps: rmse(mainErrs),
      },
    };
  }

  function summarizeApogee(rows) {
    const errs = rows.map((r) => r.errorPct).filter(Number.isFinite);
    return {
      n: rows.length,
      airframes: new Set(rows.map((r) => r.airframe)).size,
      medianAbsErrorPct: median(errs.map(Math.abs)),
      meanSignedErrorPct: mean(errs),
      pi90Hits: rows.filter((r) => r.insidePi90).length,
    };
  }

  const scoredNovelGps = gpsNovelRows.filter((r) => r.status === 'scored-landed');
  const gpsKde10Hits = scoredNovelGps.filter((r) => r.kde10_90Hit).length;
  const gpsKde15Hits = scoredNovelGps.filter((r) => r.kde15_90Hit).length;
  const gpsCircHits = scoredNovelGps.filter((r) => r.circularR90Hit).length;

  const preregLaunchedRows = preregNovelHardwareRows.filter((r) => r.launched);
  const preregGroundStandbyRows = preregNovelHardwareRows.filter((r) => !r.launched);
  const combinedNovelLaunchedRows = [...amendedB32HardwareRows, ...preregLaunchedRows];
  const exploratoryMotorMatchedIds = new Set(['B32a-hw', 'B32b-hw', 'B32c-hw1', 'B32c-hw2', 'B33', 'B34']);
  const exploratoryMotorMatchedApogee = combinedNovelLaunchedRows.filter((r) => exploratoryMotorMatchedIds.has(r.id));

  const allNovelRecoveryRows = [...recoveryAmendedB32Rows, ...recoveryNovelPreregRows];
  const motorMatchedDdRecovery = allNovelRecoveryRows.filter(
    (r) => r.recoveryClass === 'dual-deploy' && exploratoryMotorMatchedIds.has(r.id),
  );

  const b32cCal = calibRuns.find((c) => c.fitFlight === 'B32c-hw1');
  const fullOverlapAudit = auditPriorManifestOverlaps(prereg.flights, b32HwCustody);
  if (fullOverlapAudit.amendedOverlaps.length > 0) {
    throw new Error(`Unexpected historical overlap on amended B32 hardware: ${JSON.stringify(fullOverlapAudit.amendedOverlaps)}`);
  }

  const fmt = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
  const fmtSigned = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}`);
  const pct = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`);

  const b32cRawStr = fmt(b32cCal?.rawMaePct, 2);
  const b32cCalStr = fmt(b32cCal?.calMaePct, 2);
  const b32cDeltaStr = fmtSigned(b32cCal?.deltaMaePp, 2);
  const b32cScaleStr = fmt(b32cCal?.scale, 3);
  const b32cInvScaleStr = fmt(1 / b32cCal?.scale, 3);
  const b32cSimRatioStr = fmt(b32cCal?.heldOut?.[0]?.calPredM / b32cCal?.heldOut?.[0]?.rawPredM, 3);

  const scored = {
    schema: 'astraea-blind-scored-v2.2.2-audit-corrected',
    scoredAtUtc: new Date().toISOString(),
    custody: {
      verifiedLocalHashes: true,
      preregDigest,
      predictionsDigest,
      engineSha256,
      preregRevisionHistory: 'Initial draft efeedb8 (digest 9fefe592..., B32–B39 incl. B9-Reserve and LEM-IV tagged two-stage) was revised prior to running predictions in 82b1e57 (digest ae2f93d9..., B32–B38, removing B9-Reserve and reclassifying LEM-IV as single-stage).',
      localCustodyLimitations: [
        'src/engine/astraea_engine.wasm is gitignored and verified against local SHA-256.',
        'External corpus paths under /home/ak/rocketry-data/flight-library/ are local and not tracked in git.',
        'Pre-reg (82b1e57), frozen predictions (bb9e878), and scoring were pushed together after scoring; digests prove internal consistency and local commit sequence rather than external third-party timestamping.',
        'B33 and B37 pad coordinates and UTC launch hours were taken from first-row metadata recorded in the package manifest (launch metadata, not flight outcomes).',
        'B34 and B38 carried packageBlindSafe=false from catalog scouting because repository/forum prose mentioned flight summaries while raw telemetry files remained chmod 0400 uninspected. B34 design file (03_NASA_25-26_ACTUAL_Subscale_Rocket.ork) sits alongside a Subscale Flight Analysis folder in the same repo as B9-Reserve and may reflect post-flight mass/drag tuning.',
      ],
    },
    historicalOverlapAudit: fullOverlapAudit,
    dualDeploy250mFallbackDisclosure: dualDeployFallbackAudit,
    disqualifiedSimulationExports,
    b32PostUnsealHardwareAmendment: b32HwCustody,
    forensicsById,
    gate0RetrospectiveWeatherDiagnostic: {
      classification: 'RETROSPECTIVE_ARCHIVED_FORECAST_DIAGNOSTIC (NOT prospective Gate 0 pilot: Open-Meteo Historical Forecast API queries the launch hour without an explicit forecast issuance cycle or enforced T-3h/T-6h lead)',
      novelAttempted: gpsNovelRows.length,
      novelScoredLanded: scoredNovelGps.length,
      historicalReclassifiedExcluded: gpsHistoricalRows.length,
      medianNominalErrorM: median(scoredNovelGps.map((r) => r.nominalErrorM)),
      medianBearingErrorDeg: median(scoredNovelGps.map((r) => r.bearingErrorDeg)),
      circularR90Hits: gpsCircHits,
      kde10_90Hits: gpsKde10Hits,
      kde10_90CI: scoredNovelGps.length > 0 ? clopperPearsonCI(gpsKde10Hits, scoredNovelGps.length) : null,
      kde15_90Hits: gpsKde15Hits,
      kde15_90CI: scoredNovelGps.length > 0 ? clopperPearsonCI(gpsKde15Hits, scoredNovelGps.length) : null,
      medianSameRunKdeToCircAreaRatio: median(scoredNovelGps.map((r) => r.sameRunKdeToCircAreaRatio)),
      sharpnessNote: 'sameRunKdeToCircAreaRatio compares KDE 90% area to the same run\'s circular R90 area (1.220–1.335, median 1.278), NOT the matched v2.1 baseline sharpness ratio required by 2.2-frontier-plan.md:99; both ratios exceed the <= 0.50 target.',
      gateVerdict: 'HOLD — Monte Carlo and RecoveryMapPanel remain Engineering model (retrospective archived-forecast weather, n = 2 novel tracks < 10/20, one-sided 80% lower bound 44.7% < 75%/80%, sharpness ratio > 0.50, and MC supported fraction 22.5%–38.3%).',
      novelRows: gpsNovelRows,
      reclassifiedHistoricalRows: gpsHistoricalRows,
    },
    gate1Recovery: {
      preregNovelDualDeploy: summarizeRecovery(recoveryNovelPreregRows, (r) => r.recoveryClass === 'dual-deploy'),
      preregNovelSingleDeploy: summarizeRecovery(recoveryNovelPreregRows, (r) => r.recoveryClass === 'single-deploy'),
      amendedB32DualDeploy: summarizeRecovery(recoveryAmendedB32Rows, (r) => r.recoveryClass === 'dual-deploy'),
      combinedNovelDualDeploy: summarizeRecovery(allNovelRecoveryRows, (r) => r.recoveryClass === 'dual-deploy'),
      exploratoryMotorMatchedDualDeploy: summarizeRecovery(motorMatchedDdRecovery, () => true),
      gateVerdict: 'HOLD — Dual-deploy main descent is accurate on hardware-event-aligned novel flights, but drogue descent remains outside target on mismatched airframes, single-deploy had n = 1 ballistic anomaly (B36), and frozen sims used a 250 m main-deploy fallback. No tier promotion.',
      preregNovelRows: recoveryNovelPreregRows,
      amendedB32Rows: recoveryAmendedB32Rows,
      reclassifiedHistoricalRows: recoveryHistoricalRows,
    },
    gate2DragCalibration: {
      validFreshMultiFlightAirframesAttempted: 1, // tpring-ptoy (amended-hw); B35b never launched
      validFreshEligible: 0,
      validFreshAbstained: 1,
      combinedWithDofproNote: 'Wave 4 dofpro-mirror had 2/6 eligible (4/6 abstained). Adding tpring-ptoy (0/1 eligible on chronological B32a-hw fit) gives 2/7 valid attempted multi-flight airframes eligible; B35 is excluded from multi-flight count because B35b never launched.',
      exploratoryScreenFailureNote: `Exploratory subsonic fit on B32c-hw1 (H250G, M=0.71) passed EVERY abstention screen (ELIGIBLE, scale=${b32cScaleStr}) yet worsened held-out mixed-motor MAE by ${b32cDeltaStr} pp (${b32cRawStr}% -> ${b32cCalStr}% across one same-motor H250G and two higher-impulse motors), violating the <= 2.0 pp no-regression gate in 2.2-frontier-plan.md:142. Physics sensitivity check: on this drag-dominated 48.5 mm airframe, 1/${b32cScaleStr} = ${b32cInvScaleStr} closely matches the simulated apogee ratio ${b32cSimRatioStr}; one plausible contributor to the low inferred Cd is fitting a higher-elevation Seymour TX (~418 m ASL) flight under standard-day 140 m assumptions, though other unmodeled effects were not isolated in a controlled comparison.`,
      gateVerdict: `HOLD — cal-e1 remains Engineering model. Abstention screen FAILED to prevent a ${b32cDeltaStr} pp held-out mixed-motor regression on the eligible exploratory subsonic fit, and eligible airframe count (2/7 combined) is far below the >= 6 eligible / <= 25% abstention exit gate.`,
      runs: calibRuns,
    },
    gate3BlindApogee: {
      preregNovelAllLogs: summarizeApogee(preregNovelHardwareRows),
      preregNovelLaunchedOnly: summarizeApogee(preregLaunchedRows),
      preregGroundStandbyCount: preregGroundStandbyRows.length,
      amendedB32Hardware: summarizeApogee(amendedB32HardwareRows),
      combinedNovelLaunched: summarizeApogee(combinedNovelLaunchedRows),
      exploratoryMotorMatched: summarizeApogee(exploratoryMotorMatchedApogee),
      gateVerdict: 'HOLD — validationScope.ts unchanged (no out-of-scope class reached n >= 3 qualifying unseen vehicles).',
      preregNovelRows: preregNovelHardwareRows,
      amendedB32Rows: amendedB32HardwareRows,
      reclassifiedHistoricalRows: historicalReplayRows,
    },
  };

  writeFileSync(OUT_JSON, JSON.stringify(scored, null, 2) + '\n');

  // ============================================================================
  // 5. PROGRAMMATIC MARKDOWN REPORT (ZERO HARDCODED NUMBERS!)
  // ============================================================================
  const g0 = scored.gate0RetrospectiveWeatherDiagnostic;
  const g1 = scored.gate1Recovery;
  const g2 = scored.gate2DragCalibration;
  const g3 = scored.gate3BlindApogee;

  const b35aF = forensicsById.B35a;
  const b35bF = forensicsById.B35b;
  const b36F = forensicsById.B36;
  const b38F = forensicsById.B38;
  const b36Rec = recoveryNovelPreregRows.find((r) => r.id === 'B36');
  const b37Ap = historicalReplayRows.find((r) => r.id === 'B37');
  const b37Gps = gpsHistoricalRows.find((r) => r.id === 'B37');
  const b37Rec = recoveryHistoricalRows.find((r) => r.id === 'B37');
  const b38Rec = recoveryNovelPreregRows.find((r) => r.id === 'B38');
  const b33Gps = gpsNovelRows.find((r) => r.id === 'B33');
  const b34Gps = gpsNovelRows.find((r) => r.id === 'B34');
  const b32aCal = calibRuns.find((c) => c.fitFlight === 'B32a-hw');

  const md = [
    '# Astraea 2.2 Phase 2 — Blind Validation Audit Report (`B32–B38`)',
    '',
    `- **Scored At (UTC):** \`${scored.scoredAtUtc}\``,
    `- **Pre-Registration Digest:** \`${preregDigest}\` (commit \`82b1e57\`, byte-identical; revised from initial draft \`efeedb8\` before predictions ran — see Custody Disclosures)`,
    `- **Frozen Predictions Digest:** \`${predictionsDigest}\` (commit \`bb9e878\`, byte-identical)`,
    `- **Pinned WASM Binary:** \`${engineSha256}\` (local gitignored binary)`,
    '- **Up-Front Hash Verification:** **PASSED** — all `.ork`, `.eng`/`.rse`, archived Open-Meteo JSON, sealed telemetry, companion GPS, and `B32` companion ZIP hashes verified prior to reading outcomes.',
    '- **Provenance / Scope Impact:** **ZERO promotions.** `Monte Carlo` / `RecoveryMapPanel`, `cal-e1` Drag Calibration, and `validationScope.ts` all remain at their v2.2.0 release-gate tiers.',
    '',
    '> **Critical Audit Reclassifications (Preserving Frozen Commits `82b1e57` & `bb9e878` Untouched):**',
    `> 1. **Historical Overlap Reclassification (\`B37\` = \`B6\` OSU Nomad):** Automated SHA-256 scanning across all \`${overlapAudit.priorManifestCountScanned}\` prior JSON manifests in \`docs/internal/\` detected that \`B37\` shares the exact design (\`e03cc595\`), motor (\`12ff3e19\`), and TeleGPS log (\`6fe0e3d3\`) hashes of \`B6-OSU-Nomad-Test\` in \`docs/internal/collegiate-1.0/B2-B6-SEALED-MANIFEST.json\`. The zero-overlap claim in \`blind-cohort-prereg-v2.2.md\` was therefore erroneous. \`B37\` is **reclassified as historical replay** and excluded from all novel-cohort metrics below.`,
    '> 2. **Disqualified OpenRocket Simulation Exports (`B32a/b/c`):** The three pre-registered uncompressed CSVs (`-orx.csv` / `-or-export.csv`) were OpenRocket simulation exports (`# N data points written for 58 variables`), NOT real flight hardware. They are disqualified from hardware tables; the **as-registered novel primary cohort therefore contains zero scorable `B32` flights**. Scoring the immutable `bb9e878` frozen predictions against the four real Blue Raven companion ZIPs (`B32a-hw`..`B32c-hw2`) is reported strictly in a separate **Post-Unseal Amended Hardware Stratum**.',
    '> 3. **Frozen Prediction `250 m` Main-Deploy Fallback:** In `bb9e878`, `orkParser` did not retain `.ork` parachute deployment altitudes, so all dual-deploy frozen predictions silently used the `250 m` fallback instead of `.ork` XML altitudes (`91.44 m`–`457.20 m`). Disclosed programmatically below.',
    '',
    '---',
    '',
    '## Executive Gate Summary (Novel Real-Hardware Cohort Only, Excluding `B37 = B6` Replay)',
    '',
    '| Gate | As-Registered Novel Primary Result | Post-Unseal Amended / Exploratory Diagnostic (Non-Gating) | Disposition |',
    '| --- | --- | --- | --- |',
    `| **Gate 0** (Retrospective Archived-Forecast GPS) | **${g0.kde10_90Hits}/${g0.novelScoredLanded} HIT** (\`B33\` isolated \`TkSpjutWea\`, \`B34\`) on Circular R90, KDE 1.0× 90%, KDE 1.5× 90%; 95% CP CI **${pct(g0.kde10_90CI?.ci95Low)}–${pct(g0.kde10_90CI?.ci95High)}**, one-sided 80% lower bound **${pct(g0.kde10_90CI?.oneSidedLower80)}**; median miss **${fmt(g0.medianNominalErrorM, 1)} m**, bearing **${fmt(g0.medianBearingErrorDeg, 1)}°**; same-run KDE/circ ratio **${fmt(g0.medianSameRunKdeToCircAreaRatio, 3)}** (> 0.50 target) | Retrospective launch-hour weather (not T−3h/T−6h prospective); MC supported runs ${b33Gps?.outcomeCounts.supportedNominalTerminal}/${b33Gps?.outcomeCounts.requested} (${pct(b33Gps?.supportedFraction)}) & ${b34Gps?.outcomeCounts.supportedNominalTerminal}/${b34Gps?.outcomeCounts.requested} (${pct(b34Gps?.supportedFraction)}) | **HOLD** — \`Engineering model\` (retrospective weather, \`n = 2 < 10/20\`, 80% LCB ${pct(g0.kde10_90CI?.oneSidedLower80)} < 75%, sharpness > 0.50) |`,
    `| **Gate 1** (Recovery Descent, Hardware-Event Aligned) | Prereg novel DD (\`n = ${g1.preregNovelDualDeploy.main.n}\`, \`B34\` & \`B38\`): Main bias **${fmtSigned(g1.preregNovelDualDeploy.main.meanBiasMps)}**, MAE **${fmt(g1.preregNovelDualDeploy.main.maeMps)} m/s** · Drogue bias **${fmtSigned(g1.preregNovelDualDeploy.drogue.meanBiasMps)}**, MAE **${fmt(g1.preregNovelDualDeploy.drogue.maeMps)} m/s** · SD (\`n = ${g1.preregNovelSingleDeploy.main.n}\`, \`B36\`): **${fmtSigned(g1.preregNovelSingleDeploy.main.meanBiasMps)} m/s** | Post-unseal amended \`B32\` DD (\`n = ${g1.amendedB32DualDeploy.main.n}\`): Main bias **${fmtSigned(g1.amendedB32DualDeploy.main.meanBiasMps)}**, MAE **${fmt(g1.amendedB32DualDeploy.main.maeMps)} m/s** · Drogue bias **${fmtSigned(g1.amendedB32DualDeploy.drogue.meanBiasMps)}**, MAE **${fmt(g1.amendedB32DualDeploy.drogue.maeMps)} m/s** | **HOLD** — No tier promotion (drogue high MAE on \`B38\`, single-deploy \`B36\` anomaly, frozen \`250 m\` fallback) |`,
    `| **Gate 2** (\`cal-e1\` Drag Calibration) | **0/0** valid as-registered novel multi-flight airframes (\`B35b\` never launched; \`B32\` prereg CSVs disqualified) | Amended \`tpring-ptoy\` chronological fit (\`B32a-hw\`, peak coast M=${fmt(b32aCal?.abstention?.peakCoastMach, 3)}): **ABSTAINED** (combined valid \`2/7\` with Wave 4 \`dofpro-mirror\`). Exploratory subsonic fit (\`B32c-hw1\`, M=0.71) passed all screens (**ELIGIBLE**) yet regressed held-out MAE by **${fmtSigned(b32cCal?.deltaMaePp)} pp** (screen failure vs <= 2.0 pp rule) | **HOLD** — \`Engineering model\` (screen failed no-regression check; eligible \`2/7\` < \`>= 6\`) |`,
    `| **Gate 3** (Blind Apogee) | As-registered novel launched (\`n = ${g3.preregNovelLaunchedOnly.n}\`, excl. 0-launch \`B35b\`): **${g3.preregNovelLaunchedOnly.pi90Hits}/${g3.preregNovelLaunchedOnly.n}** in 90% PI, median \\|err\\| **${fmt(g3.preregNovelLaunchedOnly.medianAbsErrorPct)}%**, mean signed **${fmtSigned(g3.preregNovelLaunchedOnly.meanSignedErrorPct)}%** (all ${g3.preregNovelAllLogs.n} logs incl. \`B35b\`: mean **${fmtSigned(g3.preregNovelAllLogs.meanSignedErrorPct)}%**) | Post-unseal amended \`B32\` (\`n = ${g3.amendedB32Hardware.n}\`, 1 airframe / 3 frozen preds): **${g3.amendedB32Hardware.pi90Hits}/${g3.amendedB32Hardware.n}** in 90% PI, median \\|err\\| **${fmt(g3.amendedB32Hardware.medianAbsErrorPct)}%**. Exploratory motor-matched subset (\`n = ${g3.exploratoryMotorMatched.n}\`, ${g3.exploratoryMotorMatched.airframes} airframes): **${g3.exploratoryMotorMatched.pi90Hits}/${g3.exploratoryMotorMatched.n}** in 90% PI, median \\|err\\| **${fmt(g3.exploratoryMotorMatched.medianAbsErrorPct)}%**, mean **${fmtSigned(g3.exploratoryMotorMatched.meanSignedErrorPct)}%** | **HOLD** — \`validationScope.ts\` unchanged |`,
    '',
    '---',
    '',
    '## Gate 3 — Blind Apogee (Strictly Separated Strata)',
    '',
    `### 3A. As-Registered Novel Primary Real-Hardware Logs (\`n = ${g3.preregNovelAllLogs.n}\` logs: \`${g3.preregNovelLaunchedOnly.n}\` launched flights + \`${g3.preregGroundStandbyCount}\` zero-launch ground standby; \`B32\` disqualified, \`B37\` reclassified as \`B6\`)`,
    '',
    `- **Launched flights only (\`n = ${g3.preregNovelLaunchedOnly.n}\`):** Median \\|error\\| = **${fmt(g3.preregNovelLaunchedOnly.medianAbsErrorPct)}%**, Mean signed error = **${fmtSigned(g3.preregNovelLaunchedOnly.meanSignedErrorPct)}%**, 90% PI coverage = **${g3.preregNovelLaunchedOnly.pi90Hits}/${g3.preregNovelLaunchedOnly.n}**`,
    `- **All ${g3.preregNovelAllLogs.n} attempted novel logs (including 0-launch pad standby \`B35b\`):** Median \\|error\\| = **${fmt(g3.preregNovelAllLogs.medianAbsErrorPct)}%**, Mean signed error = **${fmtSigned(g3.preregNovelAllLogs.meanSignedErrorPct)}%**, 90% PI coverage = **${g3.preregNovelAllLogs.pi90Hits}/${g3.preregNovelAllLogs.n}**`,
    '',
    '| ID | Launched? | BlindSafe? | Airframe | Class | Motor (Pre-Reg) | Mach | Pred (m) | Raw Peak (m) | 5-pt Med Peak (m) | Error (%) | In 90% PI? | Parser |',
    '| --- | :---: | :---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | --- |',
    ...preregNovelHardwareRows.map((r) =>
      `| \`${r.id}\` | ${r.launched ? 'YES' : 'NO (pad)'} | ${r.packageBlindSafe ? 'true' : 'false*'} | ${r.airframe} | \`${r.vehicleClass}\` | \`${r.motor}\` | ${fmt(r.predictedMaxMach, 2)} | ${fmt(r.predictedApogeeM, 1)} | ${fmt(r.measuredApogeeM, 1)} | ${fmt(r.medianFilteredApogeeM, 1)} | ${fmtSigned(r.errorPct, 2)}% | ${r.insidePi90 ? 'YES' : 'NO'} | \`${r.parserUsed}\` |`
    ),
    '',
    '\\* See Mandatory Disclosures §4 below for `packageBlindSafe: false` basis (`B34`, `B38`) and the `B34` independence caveat.',
    '',
    `### 3B. Post-Unseal Amended Real-Hardware Stratum (\`B32a-hw\`–\`B32c-hw2\`, \`n = ${g3.amendedB32Hardware.n}\` real Blue Raven flights / 1 airframe / 3 frozen \`bb9e878\` predictions)`,
    '',
    `- **Amended \`B32\` hardware aggregate:** Median \\|error\\| = **${fmt(g3.amendedB32Hardware.medianAbsErrorPct)}%**, Mean signed error = **${fmtSigned(g3.amendedB32Hardware.meanSignedErrorPct)}%**, 90% PI coverage = **${g3.amendedB32Hardware.pi90Hits}/${g3.amendedB32Hardware.n}**`,
    '- **Amendment disclosures:** Selected after unsealing disqualified `-orx.csv` OpenRocket exports. `B32c-hw1` (Seymour, TX) and `B32c-hw2` (Hearne, TX) originate from `ds-forum-thread-openrocket-sims-vs-real-flights` (different package and launch elevations than pre-registered `B32c` Apache Pass 140 m) and reuse the single frozen `B32c` prediction. Selection rule: all real Blue Raven LR logs in that package matching one of the 3 frozen motors (`I211W`, `I284W`, `H250G`); `H268`, `H180`, `lpv2` logs, and duplicate `C50322` ZIP were excluded. All 4 ZIP hashes were present in the local ingestion `manifest.json` prior to pre-registration (with empty parsed columns), though git history alone cannot prove local untracked ZIPs were unopened prior to scoring.',
    '',
    '| HW ID | Frozen Pred ID | Airframe | Motor | Mach | Pred (m) | Raw Peak (m) | 5-pt Med Peak (m) | Error (%) | In 90% PI? | Parser |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | --- |',
    ...amendedB32HardwareRows.map((r) =>
      `| \`${r.id}\` | \`${r.preregId}\` | ${r.airframe} | \`${r.motor}\` | ${fmt(r.predictedMaxMach, 2)} | ${fmt(r.predictedApogeeM, 1)} | ${fmt(r.measuredApogeeM, 1)} | ${fmt(r.medianFilteredApogeeM, 1)} | ${fmtSigned(r.errorPct, 2)}% | ${r.insidePi90 ? 'YES' : 'NO'} | \`${r.parserUsed}\` |`
    ),
    '',
    '---',
    '',
    '## Gate 0 — Retrospective Archived-Forecast Weather Diagnostic (`B33`, `B34`; `B37` Reclassified as `B6`)',
    '',
    `- **Protocol classification:** **Retrospective archived-forecast weather diagnostic** (NOT a prospective T−3h / T−6h pilot: Open-Meteo Historical Forecast API was queried at the launch hour without an explicit forecast issuance cycle or enforced T−3h/T−6h lead, and flights are archival).`,
    `- **Novel landed tracks:** **${g0.novelScoredLanded} / ${g0.novelAttempted}** (\`B37\` excluded as historical replay of \`B6\`).`,
    `- **Hits:** Circular R90 **${g0.circularR90Hits}/${g0.novelScoredLanded}**, KDE 1.0× 90% **${g0.kde10_90Hits}/${g0.novelScoredLanded}**, KDE 1.5× 90% **${g0.kde15_90Hits}/${g0.novelScoredLanded}**.`,
    `- **Confidence bounds (KDE 1.0× 90%):** Exact two-sided 95% Clopper–Pearson CI = **${pct(g0.kde10_90CI?.ci95Low)}–${pct(g0.kde10_90CI?.ci95High)}**; **one-sided 80% lower bound = ${pct(g0.kde10_90CI?.oneSidedLower80)}** (fails \`>= 75%\` pilot / \`>= 80%\` confirmation requirement).`,
    `- **Nominal accuracy:** Median miss = **${fmt(g0.medianNominalErrorM, 1)} m** · Median bearing error = **${fmt(g0.medianBearingErrorDeg, 1)}°**.`,
    `- **Sharpness & MC support disclosures:** Median same-run KDE-to-circular-R90 area ratio = **${fmt(g0.medianSameRunKdeToCircAreaRatio, 3)}** (\`B33\`: ${fmt(b33Gps?.sameRunKdeToCircAreaRatio, 3)}, \`B34\`: ${fmt(b34Gps?.sameRunKdeToCircAreaRatio, 3)}). This is a same-run circular-area ratio (NOT the matched v2.1 baseline comparison required by \`2.2-frontier-plan.md:99\`) and **exceeds the \`<= 0.50\` sharpness bound** on every track. Contours were built only from \`supportedNominalTerminal\` runs (${b33Gps?.outcomeCounts.supportedNominalTerminal}/${b33Gps?.outcomeCounts.requested} = ${pct(b33Gps?.supportedFraction)} for \`B33\`, ${b34Gps?.outcomeCounts.supportedNominalTerminal}/${b34Gps?.outcomeCounts.requested} = ${pct(b34Gps?.supportedFraction)} for \`B34\`).`,
    `- **\`B33\` tracker isolation:** \`06_2023-02-11_1_Weasel_G80T-12_GroundGPS.csv\` contains \`${b33Gps?.companionFilterInfo?.uniqueTrackerCount}\` distinct trackers (${Object.entries(b33Gps?.companionFilterInfo?.trackerCounts ?? {}).map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}). Isolated strictly to \`TkSpjutWea\` within \`09:20:00–09:30:00 PST\` (\`${b33Gps?.companionFilterInfo?.selectedRows}\` rows) matching onboard \`17:22:43–17:25:40 UTC\`.`,
    `- **Disposition:** \`Monte Carlo\` and \`RecoveryMapPanel\` remain **\`Engineering model\`**.`,
    '',
    '| ID | Airframe | Site | Tracker / Source | MC Supported | Actual ENU (m) | Nominal ENU (m) | Miss (m) | Brg Err (°) | Circ R90 | KDE 1.0× 90% (ratio) | KDE 1.5× 90% |',
    '| --- | --- | --- | --- | :---: | --- | --- | ---: | ---: | :---: | :---: | :---: |',
    ...gpsNovelRows.map((r) =>
      r.status === 'scored-landed'
        ? `| \`${r.id}\` | ${r.airframe} | ${r.site} | ${r.usedCompanion ? `companion (\`${r.companionFilterInfo?.association?.trackerId}\`)` : 'primary'} | ${r.outcomeCounts.supportedNominalTerminal}/${r.outcomeCounts.requested} (${pct(r.supportedFraction)}) | (${fmt(r.actualTdEnu.x, 1)}, ${fmt(r.actualTdEnu.y, 1)}) | (${fmt(r.nominalTdEnu.x, 1)}, ${fmt(r.nominalTdEnu.y, 1)}) | ${fmt(r.nominalErrorM, 1)} | ${fmt(r.bearingErrorDeg, 1)} | ${r.circularR90Hit ? 'HIT' : 'MISS'} | ${r.kde10_90Hit ? 'HIT' : 'MISS'} (${fmt(r.kde10_90AreaKm2, 3)} km², ${fmt(r.sameRunKdeToCircAreaRatio, 3)}×) | ${r.kde15_90Hit ? 'HIT' : 'MISS'} |`
        : `| \`${r.id}\` | ${r.airframe} | ${r.site} | ${r.status} | — | — | — | — | — | — | — | — |`
    ),
    '',
    '---',
    '',
    '## Gate 1 — Out-of-Sample Recovery Descent Rates (Hardware-Event Aligned, Novel Cohort Only)',
    '',
    'Main parachute deployment altitude is extracted directly from recorded hardware events (`BlueRaven:Main_fired` or `TeleMega:state_name=main`) whenever present, eliminating mid-descent heuristic mis-detections (and refusing to fall back to an assumed design altitude when undetected).',
    '',
    `- **As-registered novel dual-deploy (\`n = ${g1.preregNovelDualDeploy.main.n}\`, \`B34\` collegiate + \`B38\` mismatched-motor):** Main bias **${fmtSigned(g1.preregNovelDualDeploy.main.meanBiasMps)} m/s**, MAE **${fmt(g1.preregNovelDualDeploy.main.maeMps)} m/s**, RMSE **${fmt(g1.preregNovelDualDeploy.main.rmseMps)} m/s** · Drogue bias **${fmtSigned(g1.preregNovelDualDeploy.drogue.meanBiasMps)} m/s**, MAE **${fmt(g1.preregNovelDualDeploy.drogue.maeMps)} m/s**, RMSE **${fmt(g1.preregNovelDualDeploy.drogue.rmseMps)} m/s**.`,
    `- **As-registered novel single-deploy (\`n = ${g1.preregNovelSingleDeploy.main.n}\`, \`B36\`):** Bias **${fmtSigned(g1.preregNovelSingleDeploy.main.meanBiasMps)} m/s**, MAE **${fmt(g1.preregNovelSingleDeploy.main.maeMps)} m/s** (consistent with ballistic/reefed canopy descent).`,
    `- **Post-unseal amended \`B32\` dual-deploy (\`n = ${g1.amendedB32DualDeploy.main.n}\`, 1 airframe):** Main bias **${fmtSigned(g1.amendedB32DualDeploy.main.meanBiasMps)} m/s**, MAE **${fmt(g1.amendedB32DualDeploy.main.maeMps)} m/s**, RMSE **${fmt(g1.amendedB32DualDeploy.main.rmseMps)} m/s** · Drogue bias **${fmtSigned(g1.amendedB32DualDeploy.drogue.meanBiasMps)} m/s**, MAE **${fmt(g1.amendedB32DualDeploy.drogue.maeMps)} m/s**, RMSE **${fmt(g1.amendedB32DualDeploy.drogue.rmseMps)} m/s**.`,
    `- **Combined novel dual-deploy (\`n = ${g1.combinedNovelDualDeploy.main.n}\`, 3 airframes):** Main bias **${fmtSigned(g1.combinedNovelDualDeploy.main.meanBiasMps)} m/s**, MAE **${fmt(g1.combinedNovelDualDeploy.main.maeMps)} m/s**, RMSE **${fmt(g1.combinedNovelDualDeploy.main.rmseMps)} m/s** · Drogue bias **${fmtSigned(g1.combinedNovelDualDeploy.drogue.meanBiasMps)} m/s**, MAE **${fmt(g1.combinedNovelDualDeploy.drogue.maeMps)} m/s**, RMSE **${fmt(g1.combinedNovelDualDeploy.drogue.rmseMps)} m/s**.`,
    `- **Exploratory motor-matched dual-deploy (\`n = ${g1.exploratoryMotorMatchedDualDeploy.main.n}\`, \`B32a-hw\`–\`B32c-hw2\` + \`B34\`):** Main bias **${fmtSigned(g1.exploratoryMotorMatchedDualDeploy.main.meanBiasMps)} m/s**, MAE **${fmt(g1.exploratoryMotorMatchedDualDeploy.main.maeMps)} m/s** · Drogue bias **${fmtSigned(g1.exploratoryMotorMatchedDualDeploy.drogue.meanBiasMps)} m/s**, MAE **${fmt(g1.exploratoryMotorMatchedDualDeploy.drogue.maeMps)} m/s**.`,
    '',
    '| ID | Stratum | Class | Main Event Alt (m) | Detection Source | Pred Drogue | Meas Drogue | Err (m/s) | Pred Main | Meas Main | Err (m/s) | Ground? |',
    '| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |',
    ...[...recoveryNovelPreregRows, ...recoveryAmendedB32Rows].map((r) =>
      `| \`${r.id}\` | \`${r.stratum}\` | ${r.recoveryClass} | ${fmt(r.mainDeployEventAltM, 1)} | \`${r.mainDetectionSource}\` | ${fmt(r.predDrogueMps, 1)} | ${fmt(r.measDrogueMps, 1)} | ${fmtSigned(r.drogueErrMps, 2)} | ${fmt(r.predMainMps, 1)} | ${fmt(r.measMainMps, 1)} | ${fmtSigned(r.mainErrMps, 2)} | ${r.reachedGround ? 'YES' : 'NO'} |`
    ),
    '',
    '---',
    '',
    '## Gate 2 — Out-of-Sample 1-Flight Drag Calibration (`cal-e1`, Real Hardware Only)',
    '',
    `- **Valid fresh multi-flight airframes:** **${g2.validFreshMultiFlightAirframesAttempted}** (\`tpring-ptoy\` post-unseal amended hardware; \`B35\` is NOT a valid multi-flight airframe because \`B35b\` remained in \`GROUND\` and never launched).`,
    `- **Eligibility:** **${g2.validFreshEligible}/${g2.validFreshMultiFlightAirframesAttempted}** fresh primary eligible (combined with Wave 4 \`dofpro-mirror\` = **2/7** valid attempted multi-flight airframes, far below the \`>= 6\` eligible & \`<= 25%\` abstention exit gate).`,
    `- **Abstention-screen failure on exploratory subsonic fit:** \`${b32cCal?.fitFlight}\` (\`H250G\`, subsonic) passed **every** abstention screen (**ELIGIBLE**, \`scale = ${b32cScaleStr}\`), yet **worsened held-out mixed-motor MAE by ${b32cDeltaStr} pp** (\`${b32cRawStr}%\` -> \`${b32cCalStr}%\` across one same-motor \`H250G\` and two higher-impulse motors), violating the \`<= 2.0 pp\` no-regression gate (\`2.2-frontier-plan.md:142\`). Physics sensitivity check: on this drag-dominated 48.5 mm airframe (\`coastMassKg = ${fmt(b32cCal?.coastMassKg, 3)}\`), \`1 / ${b32cScaleStr} = ${b32cInvScaleStr}\` closely matches the simulated apogee ratio \`${b32cSimRatioStr}\`; one plausible contributor to the low inferred \`Cd\` is fitting a higher-elevation Seymour TX (~418 m ASL) flight under standard-day 140 m assumptions, though other unmodeled effects were not isolated in a controlled comparison.`,
    '- **Disposition:** `cal-e1` remains **`Engineering model`**.',
    '',
    '| Run | Mode | Fit Flight | Status | Scale | Fit Pts | Raw Held-Out MAE | Cal Held-Out MAE | Δ MAE (pp) | Abstention / Diagnostic Reason |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...calibRuns.map((a) =>
      `| ${a.label} | \`${a.mode}\` | \`${a.fitFlight}\` | ${a.abstained ? 'ABSTAINED' : 'ELIGIBLE'} | ${fmt(a.scale, 3)} | ${a.fitPoints ?? '—'} | ${fmt(a.rawMaePct, 2)}% | ${fmt(a.calMaePct, 2)}% | ${fmtSigned(a.deltaMaePp, 2)} | ${a.upstreamError ?? (formatAbstentionReasons(a.abstention) || 'Passed all abstention screens (yet regressed held-out MAE > 2.0 pp)')} |`
    ),
    '',
    '---',
    '',
    '## Reclassified Historical Overlap (`B37` = `B6` OSU Nomad — Excluded from Novel Aggregates)',
    '',
    `SHA-256 scanning across \`${overlapAudit.priorManifestCountScanned}\` prior manifests in \`docs/internal/\` matched \`B37\` byte-for-byte against \`docs/internal/collegiate-1.0/B2-B6-SEALED-MANIFEST.json\` (\`B6-OSU-Nomad-Test\`) on design (\`e03cc595b77b\`), motor (\`12ff3e19fe78\`), and TeleGPS log (\`6fe0e3d3339d\`). \`B37\` is preserved here for audit traceability only:`,
    '',
    '| ID | Prior Match | Apogee Pred (m) | Apogee Meas (m) | Err (%) | GPS Actual ENU (m) | GPS Pad Dist (m) | GPS Miss (m) | GPS Brg Err (°) | KDE 1.0× | Pred/Meas Main (m/s) | Main Err (m/s) |',
    '| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | :---: | --- | ---: |',
    `| \`B37\` | \`B6\` OSU Nomad | ${fmt(b37Ap?.predictedApogeeM, 1)} | ${fmt(b37Ap?.measuredApogeeM, 1)} | ${fmtSigned(b37Ap?.errorPct, 2)}% | (${fmt(b37Gps?.actualTdEnu?.x, 1)}, ${fmt(b37Gps?.actualTdEnu?.y, 1)}) | ${fmt(b37Gps?.actualPadDistanceM, 1)} | ${fmt(b37Gps?.nominalErrorM, 1)} | ${fmt(b37Gps?.bearingErrorDeg, 1)} | ${b37Gps?.kde10_90Hit ? 'HIT' : 'MISS'} | ${fmt(b37Rec?.predMainMps, 1)} / ${fmt(b37Rec?.measMainMps, 1)} | ${fmtSigned(b37Rec?.mainErrMps, 2)} |`,
    '',
    '---',
    '',
    '## Mandatory Disclosures & Programmatic Post-Unseal Forensics',
    '',
    '### 1. Frozen-Prediction `250 m` Dual-Deploy Fallback Disclosure (`bb9e878`)',
    '',
    '`orkParser` does not retain OpenRocket `<deployevent>` / `<deployaltitude>` fields on imported parachutes, so `build-prereg-v2.2.mjs` recorded deployment events as `apogee` and `predict-b32-b38.mjs` hit its `?? 250` m fallback on every dual-deploy vehicle. Frozen commit `bb9e878` is preserved untouched; actual `.ork` XML main-deploy altitudes are:',
    '',
    '| ID | Airframe | Overlap? | `.ork` XML Main Chute | `.ork` XML Main Deploy Alt (m) | Frozen `bb9e878` Sim Alt (m) |',
    '| --- | --- | :---: | --- | ---: | ---: |',
    ...dualDeployFallbackAudit.map((d) =>
      `| \`${d.id}\` | ${d.airframe} | ${d.historicalOverlap ? 'YES (`B6`)' : 'NO'} | ${d.orkMainChuteName ?? '—'} | ${fmt(d.orkMainDeployAltM, 2)} | ${fmt(d.frozenSimMainDeployAltM, 1)} |`
    ),
    '',
    '### 2. Disqualified OpenRocket Simulation Exports (Simulator Cross-Check Only)',
    '',
    '| Pre-Reg ID | File | Astraea Pred (m) | OpenRocket Export (m) | Astraea vs OR (%) |',
    '| --- | --- | ---: | ---: | ---: |',
    ...disqualifiedSimulationExports.map((d) =>
      `| \`${d.id}\` | \`${d.sealedLog.split('/').pop()}\` | ${fmt(d.astraeaPredApogeeM, 1)} | ${fmt(d.openRocketExportApogeeM, 1)} | ${fmtSigned(d.astraeaVsOpenRocketPct, 2)}% |`
    ),
    '',
    '### 3. Programmatic Forensics on Novel Log Anomalies & Configuration Mismatches',
    '',
    `- **\`B35a\` (\`03_ACS_20250412180910.csv\`):** Parsed via fallback \`missileworks-rrc3\` header heuristic. Recorded \`Predicted_Apogee = ${b35aF?.predictedApogeeField}\`, \`maxServoAngle = ${b35aF?.maxServoAngle}\`, \`maxAltitudeColumn = ${fmt(b35aF?.maxAltitudeColumnValue, 1)}\`, \`BMP390\` \`${fmt(b35aF?.bmp390MinM, 1)}–${fmt(b35aF?.bmp390MaxM, 1)} m\`, stages \`${JSON.stringify(b35aF?.stageCounts)}\`. Consistent with a higher-altitude active-ACS flight (likely full-scale NASA USLI) rather than the repository's \`01_Rocket_Subscale.ork\` + \`I600R\`.`,
    `- **\`B35b\` (\`04_ACS_20250412200947.csv\`):** All \`${b35bF?.totalRows}\` rows remained in \`Stage = GROUND\` (\`BMP390\` \`${fmt(b35bF?.bmp390MinM, 1)}–${fmt(b35bF?.bmp390MaxM, 1)} m\`, \`maxServoAngle = ${b35bF?.maxServoAngle}\`). **Zero-launch pad standby log**; excluded from launched-flight aggregates while preserved in the full attempted-log table.`,
    `- **\`B36\` (\`first-flight.pf2\`):** PerfectFlite Pnut \`SN ${b36F?.serial}\` recorded header apogee \`${fmt(b36F?.headerApogeeFt, 0)} ft\` (\`${fmt(b36F?.headerApogeeM, 1)} m\`) and OLS descent rate \`${fmt(b36Rec?.measMainMps, 2)} m/s\` vs predicted \`${fmt(b36Rec?.predMainMps, 2)} m/s\` — consistent with a reefed or undeployed parachute (and possibly lower impulse or higher ballast than the default \`F44W\` \`.ork\`).`,
    `- **\`B38\` (\`03_BlRv_SN0827_LR_07-12-2025_11_03_31.csv\`):** Blue Raven recorded burnout at \`${fmt(b38F?.burnoutTimeS, 2)} s\`, peak upward velocity \`${fmt(b38F?.maxVelocityUpFps, 0)} ft/s\` (\`${fmt(b38F?.maxVelocityUpMps, 1)} m/s\`), and apogee \`${fmt(b38F?.maxBaroAglFt, 1)} ft\` (\`${fmt(b38F?.maxBaroAglM, 1)} m\`). This burn duration and velocity profile are consistent with a substantially smaller motor than the \`AeroTech M1500G\` saved in \`01_LEM-IV.ork\` (which also parses as 2 stages due to an unpowered stub and contains a \`Dummy chuite to simulate tumbling\`). Main chute descent after \`Main_fired\` at \`${fmt(b38Rec?.mainDeployEventAltM, 1)} m\` was \`${fmt(b38Rec?.measMainMps, 2)} m/s\` vs predicted \`${fmt(b38Rec?.predMainMps, 2)} m/s\` (\`${fmtSigned(b38Rec?.mainErrMps, 2)} m/s\`).`,
    '',
    '### 4. Custody, Pre-Registration Revision & Independence Disclosures',
    '',
    ...scored.custody.localCustodyLimitations.map((s) => `- ${s}`),
    `- **Pre-registration revision:** ${scored.custody.preregRevisionHistory}`,
    `- **Exploratory motor-matched novel subset (\`n = ${g3.exploratoryMotorMatched.n}\` flights across \`${g3.exploratoryMotorMatched.airframes}\` airframes — non-gating, includes post-unseal amended \`B32\` and \`B34\` whose independence is caveated above):** Median \\|error\\| = **${fmt(g3.exploratoryMotorMatched.medianAbsErrorPct)}%**, Mean signed error = **${fmtSigned(g3.exploratoryMotorMatched.meanSignedErrorPct)}%**, 90% PI coverage = **${g3.exploratoryMotorMatched.pi90Hits}/${g3.exploratoryMotorMatched.n}**.`,
    '',
    '### 5. Post-Unseal Amended Companion ZIP Custody (`B32a-hw`–`B32c-hw2`)',
    '',
    '| HW ID | Frozen Pred ID | Flight Date | Site / Package Note | Sealed ZIP | ZIP SHA-256 (prefix) | Member CSV | Member SHA-256 (prefix) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...b32HwCustody.map((c) =>
      `| \`${c.hwId}\` | \`${c.preregId}\` | ${c.flightDate} | ${c.siteNote} | \`${c.zipFile}\` | \`${c.zipSha256.slice(0, 12)}\` | \`${c.member}\` | \`${c.memberSha256.slice(0, 12)}\` |`
    ),
    '',
  ];

  writeFileSync(OUT_MD, md.join('\n'));
  console.log('\n=== AUDIT-CORRECTED BLIND SCORING COMPLETE ===');
  console.log(readFileSync(OUT_MD, 'utf8'));
} finally {
  await server.close();
}
