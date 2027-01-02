// Wave 2: Phase-specific recovery descent audit (drogue, main, touchdown) across
// DOFPro multi-flight airframes + B1–B27 collegiate/HPR flights on the shipped 2.1 WASM binary.
// Usage: node scripts/run-recovery-audit.mjs [--data-root /path] [--out results.json]
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const opt = (flag, fallback) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : fallback);
const hasFlag = (flag) => argv.includes(flag);
const out = opt('--out', undefined);
const enableCanopyInflation = hasFlag('--inflation');
const disableDrogueTumble = hasFlag('--no-drogue-tumble');
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

function pressureAltitude(pa) {
  return 44330.77 * (1 - (pa / 101325) ** 0.190263);
}

/** OLS linear descent rate (-dz/dt, positive downward) over a sample slice. */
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
 * Detect dual-deploy main-opening altitude from a descent trace using fixed
 * elapsed-time windows (independent of sampling rate): a sustained drop from
 * > 12 m/s before to > 1 m/s and < 65% of prior speed 2.0 s later.
 */
function detectMainOpening(descent) {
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
  for (let i = 0; i < rates.length; i++) {
    let prev = i;
    while (prev > 0 && rates[i].t - rates[prev].t < 2.0) prev--;
    let next = i;
    while (next < rates.length - 1 && rates[next].t - rates[i].t < 2.0) next++;
    if (rates[i].t - rates[prev].t < 1.5 || rates[next].t - rates[i].t < 1.5) continue;
    const vBefore = rates[prev].v;
    const vAfter = rates[next].v;
    if (vBefore > 12 && vAfter > 1 && vAfter < 0.65 * vBefore && (vBefore - vAfter) > bestDrop) {
      bestDrop = vBefore - vAfter;
      split = { t: rates[i].t, h: rates[i].h, vBefore, vAfter };
    }
  }
  return split;
}

/** Extract phase-specific vertical descent metrics from a time-sorted AGL trace [{t, h}]. */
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

  const detected = knownMainDeployM !== null ? detectMainOpening(desc) : null;
  const mainAltM = knownMainDeployM ?? detected?.h ?? null;
  const isDual = knownMainDeployM !== null && (detected !== null || (knownMainDeployM > 50 && apogee.h > knownMainDeployM + 250));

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
  const touchdownMps = reachedGround
    ? olsDescentRate(desc.filter((p) => p.h <= 55 && p.h >= 5))
    : null;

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

function parseTeleMega(text) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const hdrIdx = lines.findIndex((l) => l.includes('time') && (l.includes('height') || l.includes('altitude')));
  if (hdrIdx < 0) return [];
  const cols = lines[hdrIdx].replace(/^#/, '').split(',').map((s) => s.trim().toLowerCase());
  const ti = cols.indexOf('time');
  const hi = cols.indexOf('height') >= 0 ? cols.indexOf('height') : cols.indexOf('altitude');
  if (ti < 0 || hi < 0) return [];
  const pts = [];
  for (let i = hdrIdx + 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const t = Number(f[ti]), h = Number(f[hi]);
    if (Number.isFinite(t) && Number.isFinite(h)) pts.push({ t, h });
  }
  if (cols.indexOf('height') < 0 && pts.length > 0) {
    const h0 = pts[0].h;
    for (const p of pts) p.h -= h0;
  }
  return pts;
}

function parseFeatherweight(text) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const hdr = lines[0].split(',').map((s) => s.trim());
  const ti = hdr.findIndex((c) => /unixtime|flight_time/i.test(c));
  const hi = hdr.findIndex((c) => /altitude agl|baro_altitude_agl|baro_alt_agl|^alt$/i.test(c));
  if (ti < 0 || hi < 0) return [];
  const isFt = /ft|altitude agl|^alt$/i.test(hdr[hi]) && !/\(m\)/i.test(hdr[hi]);
  const raw = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const t = Number(f[ti]), h = Number(f[hi]);
    if (!Number.isFinite(t) || !Number.isFinite(h)) continue;
    raw.push({ t, h: isFt ? h * 0.3048 : h });
  }
  raw.sort((a, b) => a.t - b.t);
  if (raw.length === 0) return [];
  const t0 = raw[0].t;
  const h0 = /^alt$/i.test(hdr[hi]) ? raw[0].h : 0;
  return raw.map((p) => ({ t: p.t - t0, h: p.h - h0 }));
}

function parseStratoCsv(text) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const pts = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const t = Number(f[0]), hFt = Number(f[1]);
    if (Number.isFinite(t) && Number.isFinite(hFt)) pts.push({ t, h: hFt * 0.3048 });
  }
  return pts;
}

function parseRrc3Csv(text) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const hdrIdx = lines.findIndex((l) => /time/i.test(l) && /alt/i.test(l));
  if (hdrIdx < 0) return [];
  const cols = lines[hdrIdx].split(',').map((s) => s.trim().toLowerCase());
  const ti = cols.findIndex((c) => c.includes('time'));
  const hi = cols.findIndex((c) => c.includes('alt'));
  const isMeters = cols[hi]?.includes('(m)') || cols[hi]?.includes('meters');
  const pts = [];
  for (let i = hdrIdx + 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const t = Number(f[ti]), h = Number(f[hi]);
    if (Number.isFinite(t) && Number.isFinite(h)) pts.push({ t, h: isMeters ? h : h * 0.3048 });
  }
  return pts;
}

/** Pre-specified exclusions for stratified nominal recovery summaries (always retained in `rows`). */
const EXCLUSIONS = {
  singleDeployTangled: [
    'g69n-30JUN2017-5',
    'topshot-e12-2',
    'emerald-D13-10W-1',
    'emerald-QC6-5-1',
    'emerald-QC6-5-3',
  ],
  singleDeployChuteMismatch: ['u-vulcanite-j270w', 'u-vulcanite-h128w'],
  dualDeployEarlyMainAtApogee: ['B1-FS2'],
  dualDeployNoMainInLog: ['B2-Hyperion-II', 'B23-ITBA-Aconcagua'],
  singleDeployOrkDrogueless: ['B11-RIT-OTIS'],
};

try {
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const man = await server.ssrLoadModule('/src/validation/programme/manifest.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const { parseOrkFileWithReport } = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const { parseRaspEng } = await server.ssrLoadModule('/src/formats/engParser.ts');
  const { resolveRecoveryChutes } = await server.ssrLoadModule('/src/sim/parachuteRoles.ts');

  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha256 = createHash('sha256').update(bytes).digest('hex');
  const dataRoot = opt('--data-root', process.env.ROCKETRY_DATA_ROOT ?? join(homedir(), 'rocketry-data'));
  const dofRoot = join(dataRoot, 'dofpro-mirror');
  const motorRoot = join(dataRoot, 'bench-root');
  const qRoot = join(dataRoot, 'quarantine');

  async function simDescent(vehicle, motor, opts, dualMainDeployM) {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try {
      const r = await bridge.simulateFlight(vehicle, motor, opts);
      const agl = r.telemetry.map((p) => ({ t: p.time, h: p.altitude }));
      // Use identical dual-deploy flag for simulated and measured phase extraction.
      const phases = extractDescentPhases(agl, dualMainDeployM);
      return { sim: r, phases };
    } finally {
      idx.setTestEngine(null);
    }
  }

  const rows = [];

  // 1. All eligible DOFPro programme + untouched flights
  const dofFlights = [...man.FLIGHTS, ...man.UNTOUCHED].filter((f) => !f.anomaly && f.id !== 'u-dx3std-g138t');
  for (const f of dofFlights) {
    const text = new TextDecoder('latin1').decode(await readFile(join(dofRoot, f.log)));
    const parsed = f.format === 'raven-fip' ? prog.parseRaven(text) : prog.parseMs5(text);
    const elev = parsed.padPa !== null ? pressureAltitude(parsed.padPa) : 0;
    const motor = await prog.loadMotor(motorRoot, f.motor);
    const vehicle = await prog.buildVehicle(dofRoot, f.airframe, motor.id);
    const chutes = resolveRecoveryChutes(vehicle.components);
    const isDualCfg = Boolean(chutes.ok && chutes.drogue && chutes.main && chutes.drogue !== chutes.main);
    // ClassAdventurer.ork declares <deployaltitude>200.0</deployaltitude>; single-deploy uses null.
    const mainDeployM = isDualCfg ? 200 : null;
    const meas = extractDescentPhases(parsed.agl, mainDeployM);
    const { phases: pred } = await simDescent(
      { ...vehicle, launchSite: { altitudeM: elev, ...(f.tempC !== undefined ? { temperatureC: f.tempC } : {}) } },
      motor,
      {
        launchAltitudeASL: elev,
        railLength: 1.83,
        railElevationDeg: 88,
        railAzimuthDeg: 0,
        windSpeedSurface: f.windMs,
        windAzimuthDeg: 0,
        mainDeployAltitudeAGL: mainDeployM ?? 150,
        ...(enableCanopyInflation ? { enableCanopyInflation: true } : {}),
        ...(disableDrogueTumble ? { enableDrogueTumbleDrag: false } : {}),
      },
      mainDeployM,
    );
    const mainChute = chutes.ok ? chutes.main : null;
    const drogueChute = chutes.ok ? chutes.drogue : null;
    rows.push({
      source: 'dofpro',
      id: f.id,
      airframe: f.airframe,
      deployType: isDualCfg ? 'dual-deploy' : 'single-deploy',
      canopySpec: mainChute ? `D=${mainChute.diameter.toFixed(2)}m Cd=${mainChute.cd}` : 'none',
      drogueSpec: drogueChute && drogueChute !== mainChute ? `D=${drogueChute.diameter.toFixed(2)}m Cd=${drogueChute.cd}` : null,
      droguePredMps: isDualCfg ? pred?.drogueMps ?? null : null,
      drogueMeasMps: isDualCfg ? meas?.drogueMps ?? null : null,
      mainPredMps: pred?.mainMps ?? null,
      mainMeasMps: meas?.mainMps ?? null,
      touchdownPredMps: pred?.touchdownMps ?? null,
      touchdownMeasMps: meas?.touchdownMps ?? null,
      reachedGround: meas?.reachedGround ?? false,
    });
  }

  // 2. Collegiate B1–B27 + DDVulcanite flights (aligned with scripts/blind-cohort/predict-b7-b14.ts)
  const collegiateSpecs = [
    {
      id: 'DDVulcanite-J270', airframe: 'ddvulcanite', ork: join(dofRoot, 'SimModels/DDVulcanite.ork'),
      motor: join(motorRoot, 'motors/AeroTech_J270_07e4.eng'),
      log: join(dofRoot, 'DDVulcanite/2023-07-08_DDVulcanite_J270_14-37-34.csv'), parser: parseFeatherweight, siteAlt: 870, mainAlt: 200, railLen: 2.44, railElev: 88,
    },
    {
      id: 'B1-FRR', airframe: 'B1-UND-SLI-2023', ork: join(qRoot, 'und-arc-2023/inputs/NASA_Rocket_FRR_L1420_Nose_Shift.ork'),
      motor: join(qRoot, 'und-arc-2023/motor/L1420R-5f4294d20002e90000000471.eng'),
      log: join(qRoot, 'und-arc-2023/sealed/Full_Scale_2023_3_5_FRR_Primary.csv'), parser: parseStratoCsv, siteAlt: 254, mainAlt: 213, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B1-FS2', airframe: 'B1-UND-SLI-2023', ork: join(qRoot, 'und-arc-2023/inputs/NASA_Rocket_V3_L1420.ork'),
      motor: join(qRoot, 'und-arc-2023/motor/L1420R-5f4294d20002e90000000471.eng'),
      log: join(qRoot, 'und-arc-2023/sealed/Full_Scale_2_4-2-2023_Primary.csv'), parser: parseStratoCsv, siteAlt: 254, mainAlt: 213, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B1-NSL', airframe: 'B1-UND-SLI-2023', ork: join(qRoot, 'und-arc-2023/inputs/NASA_Rocket_V3_L1420.ork'),
      motor: join(qRoot, 'und-arc-2023/motor/L1420R-5f4294d20002e90000000471.eng'),
      log: join(qRoot, 'und-arc-2023/sealed/Full_Scale_NSLI_Launch_NASAFLIGHT_Primary.csv'), parser: parseStratoCsv, siteAlt: 190, mainAlt: 213, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B2-Hyperion-II', airframe: 'B2-Hyperion-II', ork: join(qRoot, 'cohort-b2-b6/inputs/B2-Hyperion-II/hyperion_II_v3.ork'),
      motor: join(qRoot, 'cohort-b2-b6/motors/Cesaroni_M2505.eng'),
      log: join(qRoot, 'cohort-b2-b6/sealed/B2-Hyperion-II/flight-data_2025-08-21_redundant_telemega.csv'), parser: parseTeleMega, siteAlt: 190, mainAlt: 300, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B3-UND-SLI-2024-FS1', airframe: 'B3-UND-SLI-2024-Full', ork: join(qRoot, 'cohort-b2-b6/inputs/B3-UND-SLI-2024-Full/2024_NASA_L1420.ork'),
      motor: join(qRoot, 'cohort-b2-b6/motors/AeroTech_L1420R.eng'),
      log: join(qRoot, 'cohort-b2-b6/sealed/B3-UND-SLI-2024-Full/Data_Full_Scale_Launch_1_Primary_Data.csv'), parser: parseStratoCsv, siteAlt: 254, mainAlt: 183, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B3-UND-SLI-2024-Huntsville', airframe: 'B3-UND-SLI-2024-Full', ork: join(qRoot, 'cohort-b2-b6/inputs/B3-UND-SLI-2024-Full/2024_NASA_L1420.ork'),
      motor: join(qRoot, 'cohort-b2-b6/motors/AeroTech_L1420R.eng'),
      log: join(qRoot, 'cohort-b2-b6/sealed/B3-UND-SLI-2024-Full/Data_Huntsville_University_of_North_Dakota_Raw_Altimeter_Data_-_Huntsville.csv'), parser: parseStratoCsv, siteAlt: 190, mainAlt: 183, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B4-UND-SLI-2024-Scale', airframe: 'B4-UND-SLI-2024-Scale', ork: join(qRoot, 'cohort-b2-b6/inputs/B4-UND-SLI-2024-Scale/2024_NASA_L1420_Scale.ork'),
      motor: join(qRoot, 'cohort-b2-b6/motors/AeroTech_H268R.eng'),
      log: join(qRoot, 'cohort-b2-b6/sealed/B4-UND-SLI-2024-Scale/Data_Scale_Scale_Stratologger.csv'), parser: parseStratoCsv, siteAlt: 254, mainAlt: 152, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B5-UND-IREC-2024', airframe: 'B5-UND-IREC-2024', ork: join(qRoot, 'cohort-b2-b6/inputs/B5-UND-IREC-2024/2024_IREC_30k_updated.ork'),
      motor: join(qRoot, 'cohort-b2-b6/motors/AeroTech_N3300R.eng'),
      log: join(qRoot, 'cohort-b2-b6/sealed/B5-UND-IREC-2024/Analysis_IREC_Primary_Flight_Data.csv'), parser: parseStratoCsv, siteAlt: 1400, mainAlt: 457, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B6-OSU-BSLI-Nomad-TF', airframe: 'B6-OSU-BSLI-Nomad', ork: join(qRoot, 'cohort-b2-b6/inputs/B6-OSU-BSLI-Nomad/IREC_4.22.26.ork'),
      motor: join(qRoot, 'cohort-b2-b6/inputs/B6-OSU-BSLI-Nomad/WW_4.22.26_OM_.eng'),
      log: join(qRoot, 'cohort-b2-b6/sealed/B6-OSU-BSLI-Nomad/flight-data-logs_nomad_test_flight_2026-4-11_nomad_test_flight_2026-4-11_flight_only.csv'), parser: parseTeleMega, siteAlt: 250, mainAlt: 305, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B8-NCSU-Huntsville', airframe: 'B8-NCSU-SLI-2024-Full', ork: join(qRoot, 'b7-b14-inputs/B8-NCSU-SLI-2024-Full/FullScale_v4_1_as_built.ork'),
      motor: join(qRoot, 'b7-b14-inputs/motors/AeroTech_L1940X.eng'),
      log: join(qRoot, 'b7-b14-sealed/B8-NCSU-SLI-2024-Full/MATLAB_PLAR_HuntsvilleFlight.csv'), parser: parseRrc3Csv, siteAlt: 190, mainAlt: 213, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B9-Reserve-FS3', airframe: 'B9-Reserve', ork: join(qRoot, 'b7-b14-inputs/B10-Reserve-NASA-SLI-2026/NASA_25-26_FRR_Rocket_FINAL_1.444lbs_Ballast_.ork'),
      motor: join(qRoot, 'b7-b14-inputs/B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng'),
      log: join(qRoot, 'b7-b14-sealed/B10-Reserve-NASA-SLI-2026/Full_Scale_Flight_Analysis_3_Primary_Flight_Data_3.csv'), parser: parseTeleMega, siteAlt: 193, mainAlt: 305, railLen: 3.66, railElev: 82.5,
    },
    {
      id: 'B10-NUSTARS-FT1', airframe: 'B10-NUSTARS', ork: join(qRoot, 'b7-b14-inputs/B10-NUSTARS-IREC-2026/FT1.ork'),
      motor: join(qRoot, 'b7-b14-inputs/motors/AeroTech_L1940X.eng'),
      log: join(qRoot, 'b7-b14-sealed/B10-NUSTARS-IREC-2026/plotting_data-2026_FT1_2026-03-08-serial-16162-flight-0003.csv'), parser: parseTeleMega, siteAlt: 244, mainAlt: 305, railLen: 3.66, railElev: 85, measuredDryMassKg: 11.3398,
    },
    {
      id: 'B10-NUSTARS-Midland', airframe: 'B10-NUSTARS', ork: join(qRoot, 'b7-b14-inputs/B10-NUSTARS-IREC-2026/84_ORK_PR3.ork'),
      motor: join(qRoot, 'b7-b14-inputs/motors/AeroTech_M1315W.eng'),
      log: join(qRoot, 'b7-b14-sealed/B10-NUSTARS-IREC-2026/plotting_data-2026_Midland_Rocket_TeleMega.csv'), parser: parseTeleMega, siteAlt: 890, mainAlt: 305, railLen: 4.94, railElev: 86,
    },
    {
      id: 'B11-RIT-OTIS', airframe: 'B11-RIT-OTIS', ork: join(qRoot, 'b7-b14-inputs/B11-RIT-OTIS-IREC-2025/otis.ork'),
      motor: join(qRoot, 'b7-b14-inputs/B11-RIT-OTIS-IREC-2025/AeroTech_M6000ST.eng'),
      log: join(qRoot, 'b7-b14-sealed/B11-RIT-OTIS-IREC-2025/2025_OTIS_RRC3_OTIS_Primary_RRC3.csv'), parser: parseRrc3Csv, siteAlt: 893, mainAlt: 457, railLen: 3.76, railElev: 86,
    },
    {
      id: 'B23-ITBA-Aconcagua', airframe: 'B23-ITBA-Aconcagua', ork: join(qRoot, 'b23-b26-inputs/B23-ITBA-Aconcagua/Aconcagua.ork'),
      motor: join(qRoot, 'b23-b26-inputs/motors/AeroTech_O5500X.eng'),
      log: join(qRoot, 'b23-b26-sealed/B23-ITBA-Aconcagua/AconcaguaIREC_TeleMega.csv'), parser: parseTeleMega, siteAlt: 890, mainAlt: 457, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B24-UTRGV-Itzamina', airframe: 'B24-UTRGV-Itzamina', ork: join(qRoot, 'b23-b26-inputs/B24-UTRGV-Itzamina/Lonestar_2026_Itzamina.ork'),
      motor: join(qRoot, 'b23-b26-inputs/B24-UTRGV-Itzamina/AeroTech_M2500T.eng'),
      log: join(qRoot, 'b23-b26-sealed/B24-UTRGV-Itzamina/UTRGV_GPS__03-29-2026_08_47_14.csv'), parser: parseFeatherweight, siteAlt: 415, mainAlt: 396, railLen: 3.66, railElev: 86,
    },
    {
      id: 'B27-BYU-FAR', airframe: 'B27-BYU-FAR', ork: join(qRoot, 'b27-inputs/B27-BYU-FAR/FAR.ork'),
      motor: join(qRoot, 'b27-inputs/motors/AeroTech_O5500X.eng'),
      log: join(qRoot, 'b27-sealed/B27-BYU-FAR/GPSTrk05406_03-21-2026_11_52_18.csv'), parser: parseFeatherweight, siteAlt: 626, mainAlt: 457, railLen: 5.49, railElev: 86,
    },
  ];

  for (const spec of collegiateSpecs) {
    try {
      const logText = await readFile(spec.log, 'utf8');
      const agl = spec.parser(logText);
      const { vehicle: parsed } = await parseOrkFileWithReport(new Uint8Array(await readFile(spec.ork)));
      const motor = parseRaspEng(await readFile(spec.motor, 'utf8'));
      const comps = parsed.components.map((c) => {
        if (c.type === 'masscomponent' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
        if (c.type === 'parachute' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
        return c;
      });
      const lastTube = comps.map((c) => c.type).lastIndexOf('bodytube');
      const v = {
        ...parsed,
        launchSite: { altitudeM: spec.siteAlt },
        ...(spec.measuredDryMassKg !== undefined ? {
          measuredMass: [...(parsed.measuredMass ?? []), { name: `${spec.id} weighed dry mass`, massKg: spec.measuredDryMassKg, source: 'manual' }],
        } : {}),
        components: comps.map((c, i) => (c.type === 'bodytube' ? {
          ...c,
          isMotorMount: i === lastTube,
          assignedMotorId: i === lastTube ? motor.id : undefined,
          innerDiameter: i === lastTube && c.innerDiameter < motor.diameter + 0.002 ? Math.min(c.outerDiameter - 0.0005, motor.diameter + 0.002) : c.innerDiameter,
        } : c)),
      };
      const chutes = resolveRecoveryChutes(v.components);
      const mainChute = chutes.ok ? chutes.main : null;
      const drogueChute = chutes.ok ? chutes.drogue : null;
      const isDualCfg = Boolean(drogueChute && mainChute && drogueChute !== mainChute);
      const dualMainAlt = isDualCfg ? spec.mainAlt : null;
      const meas = extractDescentPhases(agl, dualMainAlt);
      const { phases: pred } = await simDescent(v, motor, {
        launchAltitudeASL: spec.siteAlt,
        railLength: spec.railLen,
        railElevationDeg: spec.railElev,
        railAzimuthDeg: 0,
        windSpeedSurface: 3,
        windAzimuthDeg: 0,
        mainDeployAltitudeAGL: spec.mainAlt,
        ...(enableCanopyInflation ? { enableCanopyInflation: true } : {}),
        ...(disableDrogueTumble ? { enableDrogueTumbleDrag: false } : {}),
      }, dualMainAlt);
      rows.push({
        source: 'collegiate',
        id: spec.id,
        airframe: spec.airframe,
        deployType: isDualCfg ? 'dual-deploy' : 'single-deploy',
        canopySpec: mainChute ? `D=${mainChute.diameter.toFixed(2)}m Cd=${mainChute.cd}` : 'none',
        drogueSpec: drogueChute && drogueChute !== mainChute ? `D=${drogueChute.diameter.toFixed(2)}m Cd=${drogueChute.cd}` : null,
        droguePredMps: isDualCfg ? pred?.drogueMps ?? null : null,
        drogueMeasMps: isDualCfg ? meas?.drogueMps ?? null : null,
        mainPredMps: pred?.mainMps ?? null,
        mainMeasMps: meas?.mainMps ?? null,
        touchdownPredMps: pred?.touchdownMps ?? null,
        touchdownMeasMps: meas?.touchdownMps ?? null,
        reachedGround: meas?.reachedGround ?? false,
      });
    } catch (err) {
      rows.push({ source: 'collegiate', id: spec.id, airframe: spec.airframe, error: err.message });
    }
  }

  const summarisePhase = (list, pk, mk) => {
    const valid = list.filter((r) => !r.error && Number.isFinite(r[pk]) && Number.isFinite(r[mk]));
    if (valid.length === 0) return { n: 0 };
    const diffs = valid.map((r) => r[pk] - r[mk]);
    const rels = valid.map((r) => 100 * (r[pk] / r[mk] - 1));
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const rmse = (a) => Math.sqrt(mean(a.map((x) => x * x)));
    return {
      n: valid.length,
      airframes: new Set(valid.map((r) => r.airframe)).size,
      meanDiffMps: mean(diffs),
      maeMps: mean(diffs.map(Math.abs)),
      rmseMps: rmse(diffs),
      meanRelPct: mean(rels),
      maeRelPct: mean(rels.map(Math.abs)),
      within20Pct: rels.filter((x) => Math.abs(x) <= 20).length,
      slowBiasCount: diffs.filter((d) => d < 0).length,
    };
  };

  const exTangled = new Set(EXCLUSIONS.singleDeployTangled);
  const exVulc = new Set(EXCLUSIONS.singleDeployChuteMismatch);
  const exEarlyMain = new Set(EXCLUSIONS.dualDeployEarlyMainAtApogee);
  const exNoMain = new Set(EXCLUSIONS.dualDeployNoMainInLog);
  const exDrogueless = new Set(EXCLUSIONS.singleDeployOrkDrogueless);

  const singleClean = rows.filter((r) => r.deployType === 'single-deploy' && !exTangled.has(r.id) && !exVulc.has(r.id) && !exDrogueless.has(r.id));
  const dualDrogueClean = rows.filter((r) => r.deployType === 'dual-deploy' && !exEarlyMain.has(r.id));
  const dualMainClean = rows.filter((r) => r.deployType === 'dual-deploy' && !exNoMain.has(r.id));
  const dualAdventurer = dualMainClean.filter((r) => r.airframe === 'adventurer');
  const dualCollegiate = dualMainClean.filter((r) => r.source === 'collegiate');
  const allCleanTouchdown = rows.filter((r) => !exTangled.has(r.id) && !exVulc.has(r.id));

  const unfilteredSummary = {
    drogue: summarisePhase(rows, 'droguePredMps', 'drogueMeasMps'),
    mainAll: summarisePhase(rows, 'mainPredMps', 'mainMeasMps'),
    mainSingleDeploy: summarisePhase(rows.filter((r) => r.deployType === 'single-deploy'), 'mainPredMps', 'mainMeasMps'),
    mainDualDeploy: summarisePhase(rows.filter((r) => r.deployType === 'dual-deploy'), 'mainPredMps', 'mainMeasMps'),
    touchdown: summarisePhase(rows, 'touchdownPredMps', 'touchdownMeasMps'),
  };

  const stratifiedSummary = {
    singleDeployCleanMain: summarisePhase(singleClean, 'mainPredMps', 'mainMeasMps'),
    singleDeployCleanTouchdown: summarisePhase(singleClean, 'touchdownPredMps', 'touchdownMeasMps'),
    dualDeployCleanDrogue: summarisePhase(dualDrogueClean, 'droguePredMps', 'drogueMeasMps'),
    dualDeployAdventurerMain: summarisePhase(dualAdventurer, 'mainPredMps', 'mainMeasMps'),
    dualDeployCollegiateMain: summarisePhase(dualCollegiate, 'mainPredMps', 'mainMeasMps'),
    dualDeployCollegiateTouchdown: summarisePhase(dualCollegiate, 'touchdownPredMps', 'touchdownMeasMps'),
    allCleanTouchdown: summarisePhase(allCleanTouchdown, 'touchdownPredMps', 'touchdownMeasMps'),
  };

  // Airframe-grouped drogue diagnostics: each airframe carries equal weight so
  // multi-flight airframes (e.g., adventurer with 4 flights) cannot dominate
  // single-flight collegiate HPR airframes.
  const summariseByAirframe = (list, pk, mk) => {
    const valid = list.filter((r) => !r.error && Number.isFinite(r[pk]) && Number.isFinite(r[mk]));
    const groups = new Map();
    for (const r of valid) {
      if (!groups.has(r.airframe)) groups.set(r.airframe, []);
      groups.get(r.airframe).push(r);
    }
    const perAirframe = [];
    for (const [airframe, rs] of groups.entries()) {
      const diffs = rs.map((r) => r[pk] - r[mk]);
      const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const mae = diffs.reduce((a, b) => a + Math.abs(b), 0) / diffs.length;
      perAirframe.push({ airframe, n: rs.length, meanDiffMps: mean, maeMps: mae });
    }
    if (perAirframe.length === 0) return { airframes: 0, meanOfAirframeBiasMps: null, meanOfAirframeMaeMps: null, perAirframe: [] };
    const meanOfAirframeBiasMps = perAirframe.reduce((a, g) => a + g.meanDiffMps, 0) / perAirframe.length;
    const meanOfAirframeMaeMps = perAirframe.reduce((a, g) => a + g.maeMps, 0) / perAirframe.length;
    return { airframes: perAirframe.length, meanOfAirframeBiasMps, meanOfAirframeMaeMps, perAirframe };
  };

  // Retrospective airframe-grouped diagnostic split:
  //   - DOFPro small-drogue reference group: adventurer + DDVulcanite (2 airframes, 6 flights)
  //   - Collegiate HPR group: B1–B27 dual-deploy airframes (8 airframes, 11 flights)
  const drogueDofRef = dualDrogueClean.filter((r) => r.airframe === 'adventurer' || r.airframe === 'ddvulcanite');
  const drogueCollegiateHeldOut = dualDrogueClean.filter((r) => r.airframe !== 'adventurer' && r.airframe !== 'ddvulcanite');

  const airframeGroupedSummary = {
    dualDeployCleanDrogueAll: summariseByAirframe(dualDrogueClean, 'droguePredMps', 'drogueMeasMps'),
    dualDeployCleanDrogueDofRef: summariseByAirframe(drogueDofRef, 'droguePredMps', 'drogueMeasMps'),
    dualDeployCleanDrogueCollegiateHeldOut: summariseByAirframe(drogueCollegiateHeldOut, 'droguePredMps', 'drogueMeasMps'),
    dualDeployCollegiateMain: summariseByAirframe(dualCollegiate, 'mainPredMps', 'mainMeasMps'),
    singleDeployCleanMain: summariseByAirframe(singleClean, 'mainPredMps', 'mainMeasMps'),
  };

  const payload = {
    engineSha256,
    options: { enableCanopyInflation, enableDrogueTumbleDrag: !disableDrogueTumble },
    exclusions: EXCLUSIONS,
    stratifiedSummary,
    airframeGroupedSummary,
    unfilteredSummary,
    rows,
  };
  if (out) await writeFile(out, JSON.stringify(payload, null, 2) + '\n');

  console.log(`=== Phase-Specific Recovery Descent Audit (WASM ${engineSha256.slice(0, 12)}) ===`);
  console.log('Stratified Summary:');
  console.log(JSON.stringify(stratifiedSummary, null, 2));
  console.log('\n| Source | Flight | Type | Canopy | Drogue P/M (m/s) | Main P/M (m/s) | TD P/M (m/s) |');
  console.log('|---|---|---|---|---:|---:|---:|');
  const fmtPair = (p, m) => (Number.isFinite(p) && Number.isFinite(m) ? `${p.toFixed(2)}/${m.toFixed(2)} (${(p - m >= 0 ? '+' : '')}${(p - m).toFixed(2)})` : '—');
  for (const r of rows) {
    if (r.error) console.log(`| ${r.source} | ${r.id} | ERR: ${r.error.slice(0, 80)} | | | | |`);
    else console.log(`| ${r.source} | ${r.id} | ${r.deployType} | ${r.canopySpec} | ${fmtPair(r.droguePredMps, r.drogueMeasMps)} | ${fmtPair(r.mainPredMps, r.mainMeasMps)} | ${fmtPair(r.touchdownPredMps, r.touchdownMeasMps)} |`);
  }
} finally {
  await server.close();
}
