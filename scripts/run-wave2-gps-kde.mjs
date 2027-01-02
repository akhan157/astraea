// Astraea 2.2 Wave 2: Development Widening & 2D KDE Contour Benchmark on the
// 8 complete Wave 2 GPS tracks (explicitly labeled DEVELOPMENT data — never
// distribution-free conformal calibration, which requires n >= 10 unseen tracks).
//
// Usage: node scripts/run-wave2-gps-kde.mjs [--data-root /path] [--soundings-dir /path] [--out results.json] [--n-runs 120]
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const opt = (flag, fallback) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : fallback);
const out = opt('--out', undefined);
const nRuns = Number(opt('--n-runs', '120'));
const root = resolve(new URL('..', import.meta.url).pathname);
const dataRoot = opt('--data-root', process.env.ROCKETRY_DATA_ROOT ?? join(homedir(), 'rocketry-data'));
const scratchDir = opt('--soundings-dir', join(dataRoot, 'soundings/raob'));
const dofRoot = join(dataRoot, 'dofpro-mirror');
const motorRoot = join(dataRoot, 'bench-root');
const qRoot = join(dataRoot, 'quarantine');

const EARTH_R = 6371000;
const DEG = Math.PI / 180;
const KNOT_TO_MPS = 0.514444;

function enu(lat0, lon0, lat, lon) {
  return {
    x: (lon - lon0) * DEG * EARTH_R * Math.cos(lat0 * DEG),
    y: (lat - lat0) * DEG * EARTH_R,
  };
}

function median(values) {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const mid = Math.floor(finite.length / 2);
  return finite.length % 2 === 1 ? finite[mid] : 0.5 * (finite[mid - 1] + finite[mid]);
}

async function loadRaob(filename) {
  const raw = JSON.parse(await readFile(join(scratchDir, filename), 'utf8'));
  const prof = raw.profiles?.[0]?.profile ?? [];
  const levels = [];
  for (const row of prof) {
    if (!Number.isFinite(row.hght) || !Number.isFinite(row.drct) || !Number.isFinite(row.sknt)) continue;
    const spd = row.sknt * KNOT_TO_MPS;
    const fromRad = row.drct * DEG;
    const u = -spd * Math.sin(fromRad);
    const v = -spd * Math.cos(fromRad);
    if (levels.length > 0 && row.hght <= levels[levels.length - 1].altM) continue;
    levels.push({ altM: row.hght, u, v, tempC: Number.isFinite(row.tmpc) ? row.tmpc : null });
  }
  return levels;
}

function interpProfile(levels, altM) {
  if (levels.length === 0) return { u: 0, v: 0, tempC: null };
  if (altM <= levels[0].altM) return levels[0];
  if (altM >= levels[levels.length - 1].altM) return levels[levels.length - 1];
  let i = 0;
  while (i < levels.length - 2 && levels[i + 1].altM < altM) i++;
  const a = levels[i];
  const b = levels[i + 1];
  const f = (altM - a.altM) / (b.altM - a.altM);
  return {
    u: a.u + f * (b.u - a.u),
    v: a.v + f * (b.v - a.v),
    tempC: a.tempC !== null && b.tempC !== null ? a.tempC + f * (b.tempC - a.tempC) : (a.tempC ?? b.tempC),
  };
}

async function buildWindTable(fileA, fileB, fracB, siteAltM, maxAltM = 14000) {
  const profA = await loadRaob(fileA);
  const profB = fileB ? await loadRaob(fileB) : null;
  const alts = [
    siteAltM,
    siteAltM + 100,
    siteAltM + 300,
    siteAltM + 600,
    siteAltM + 1000,
    siteAltM + 1500,
    siteAltM + 2000,
    siteAltM + 3000,
    siteAltM + 4500,
    siteAltM + 6500,
    siteAltM + 9000,
    Math.min(maxAltM, siteAltM + 12000),
  ];
  const table = [];
  let surfaceTempC = null;
  for (const h of alts) {
    const a = interpProfile(profA, h);
    const b = profB ? interpProfile(profB, h) : a;
    const u = (1 - fracB) * a.u + fracB * b.u;
    const v = (1 - fracB) * a.v + fracB * b.v;
    const spd = Math.hypot(u, v);
    const fromDeg = spd > 1e-6 ? ((Math.atan2(-u, -v) / DEG) + 360) % 360 : 0;
    table.push([h, spd, fromDeg]);
    if (surfaceTempC === null && a.tempC !== null) {
      surfaceTempC = b.tempC !== null ? (1 - fracB) * a.tempC + fracB * b.tempC : a.tempC;
    }
  }
  return { windTable: table, surfaceTempC, surfaceSpeed: table[0][1], surfaceFromDeg: table[0][2] };
}

function parseFwGps(text, windowSlice = null) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const hdr = lines[0].split(',').map((s) => s.trim().toUpperCase());
  const latI = hdr.indexOf('LAT');
  const lonI = hdr.indexOf('LON');
  const altI = hdr.indexOf('ALT');
  const fixI = hdr.indexOf('FIX');
  const unixI = hdr.indexOf('UNIXTIME');
  const timeI = hdr.includes('TIME') ? hdr.indexOf('TIME') : hdr.indexOf('UTCTIME');
  const pts = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const fix = fixI >= 0 ? Number(f[fixI]) : 3;
    const lat = Number(f[latI]);
    const lon = Number(f[lonI]);
    const alt = Number(f[altI]) * 0.3048;
    const ts = f[timeI] ?? '';
    const unix = unixI >= 0 ? Number(f[unixI]) : NaN;
    if (fix < 3 || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(alt)) continue;
    if (Math.abs(lat) < 1 || Math.abs(lon) < 1) continue;
    if (windowSlice && (ts < windowSlice[0] || ts > windowSlice[1])) continue;
    pts.push({ lat, lon, alt, ts, unix, row: i });
  }
  pts.sort((a, b) => (Number.isFinite(a.unix) && Number.isFinite(b.unix) ? a.unix - b.unix : a.ts.localeCompare(b.ts)));
  const baseAlt = pts[0].alt;
  let maxI = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].alt > pts[maxI].alt) maxI = i;
  const padPts = pts.slice(0, maxI).filter((p) => p.alt < baseAlt + 15);
  const pad = padPts.length > 0 ? padPts[padPts.length - 1] : pts[0];
  let landI = null;
  for (let i = maxI + 5; i < pts.length - 5; i++) {
    if (pts[i].alt < pad.alt + 25 && Math.abs(pts[i + 5].alt - pts[i].alt) < 3) {
      landI = i;
      break;
    }
  }
  const finalAltAglM = pts[pts.length - 1].alt - pad.alt;
  if (landI === null && finalAltAglM <= 25) landI = pts.length - 1;
  if (landI === null) {
    return { reachedGround: false, finalAltAglM, padLat: pad.lat, padLon: pad.lon, padAltM: pad.alt, apogeeAglM: pts[maxI].alt - pad.alt, touchdown: null };
  }
  const td = enu(pad.lat, pad.lon, pts[landI].lat, pts[landI].lon);
  return {
    reachedGround: true,
    finalAltAglM: pts[landI].alt - pad.alt,
    padLat: pad.lat,
    padLon: pad.lon,
    padAltM: pad.alt,
    apogeeAglM: pts[maxI].alt - pad.alt,
    touchdown: { x: td.x, y: td.y },
  };
}

function parseTeleMegaGps(text) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const hdr = lines[0].replace(/^#/, '').split(',').map((s) => s.trim().toLowerCase());
  const latI = hdr.indexOf('latitude');
  const lonI = hdr.indexOf('longitude');
  const hI = hdr.indexOf('height');
  const altI = hdr.indexOf('altitude');
  const tI = hdr.indexOf('time');
  const pts = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const lat = Number(f[latI]);
    const lon = Number(f[lonI]);
    const h = Number(f[hI]);
    const alt = Number(f[altI]);
    const t = Number(f[tI]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(t) || Math.abs(lat) < 1 || Math.abs(lon) < 1) continue;
    pts.push({ t, h: Number.isFinite(h) ? h : 0, alt: Number.isFinite(alt) ? alt : 0, lat, lon });
  }
  pts.sort((a, b) => a.t - b.t);
  const pad = pts[0];
  let maxI = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].h > pts[maxI].h) maxI = i;
  let landI = null;
  for (let i = maxI + 10; i < pts.length - 10; i++) {
    if (pts[i].h < 15 && Math.abs(pts[i + 10].h - pts[i].h) < 2) {
      landI = i;
      break;
    }
  }
  if (landI === null && pts[pts.length - 1].h <= 15) landI = pts.length - 1;
  if (landI === null) {
    return { reachedGround: false, finalAltAglM: pts[pts.length - 1].h, padLat: pad.lat, padLon: pad.lon, padAltM: pad.alt, apogeeAglM: pts[maxI].h, touchdown: null };
  }
  const td = enu(pad.lat, pad.lon, pts[landI].lat, pts[landI].lon);
  return {
    reachedGround: true,
    finalAltAglM: pts[landI].h,
    padLat: pad.lat,
    padLon: pad.lon,
    padAltM: pad.alt,
    apogeeAglM: pts[maxI].h,
    touchdown: { x: td.x, y: td.y },
  };
}

const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

try {
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const { parseOrkFileWithReport } = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const { parseRaspEng } = await server.ssrLoadModule('/src/formats/engParser.ts');
  const { computeKdeContours, isPointInKdeContour, clopperPearsonCI } = await server.ssrLoadModule('/src/sim/kdeContours.ts');

  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha256 = createHash('sha256').update(bytes).digest('hex');

  async function loadOrkVehicle(orkPath, motorPath, siteAlt, measuredDryMassKg = undefined) {
    const { vehicle: parsed } = await parseOrkFileWithReport(new Uint8Array(await readFile(orkPath)));
    const motor = parseRaspEng(await readFile(motorPath, 'utf8'));
    const comps = parsed.components.map((c) => {
      if (c.type === 'masscomponent' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
      if (c.type === 'parachute' && !(c.mass > 0)) return { ...c, mass: 1e-6 };
      return c;
    });
    const lastTube = comps.map((c) => c.type).lastIndexOf('bodytube');
    const vehicle = {
      ...parsed,
      launchSite: { altitudeM: siteAlt },
      ...(measuredDryMassKg !== undefined ? {
        measuredMass: [...(parsed.measuredMass ?? []), { name: 'weighed dry mass', massKg: measuredDryMassKg, source: 'manual' }],
      } : {}),
      components: comps.map((c, i) => (c.type === 'bodytube' ? {
        ...c,
        isMotorMount: i === lastTube,
        assignedMotorId: i === lastTube ? motor.id : undefined,
        innerDiameter: i === lastTube && c.innerDiameter < motor.diameter + 0.002 ? Math.min(c.outerDiameter - 0.0005, motor.diameter + 0.002) : c.innerDiameter,
      } : c)),
    };
    return { vehicle, motor };
  }

  const cases = [
    {
      id: 'Adventurer-J510W', airframe: 'adventurer', site: 'Lucerne, CA', raob: 'KVEF (185 km)',
      raobA: 'KVEF-202104171200.json', raobB: 'KVEF-202104180000.json', fracB: 7.1 / 12,
      mainAlt: 200, railLen: 2.44, railElev: 88,
      load: async () => {
        const motor = await prog.loadMotor(motorRoot, 'J510W');
        const vehicle = await prog.buildVehicle(dofRoot, 'adventurer', motor.id);
        const gps = parseFwGps(await readFile(join(dofRoot, 'Adventurer/20210417_Adventurer_J510W_1_GPS.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'Adventurer-J530', airframe: 'adventurer', site: 'Lucerne, CA', raob: 'KVEF (185 km)',
      raobA: 'KVEF-202104171200.json', raobB: 'KVEF-202104180000.json', fracB: 9.7 / 12,
      mainAlt: 200, railLen: 2.44, railElev: 88,
      load: async () => {
        const motor = await prog.loadMotor(motorRoot, 'J530');
        const vehicle = await prog.buildVehicle(dofRoot, 'adventurer', motor.id);
        const gps = parseFwGps(await readFile(join(dofRoot, 'Adventurer/20210417_Adventurer_J530_1_GPS.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'DDVulcanite-J270', airframe: 'ddvulcanite', site: 'Lucerne, CA', raob: 'KVEF (185 km)',
      raobA: 'KVEF-202307081200.json', raobB: null, fracB: 0,
      mainAlt: 200, railLen: 2.44, railElev: 88,
      load: async () => {
        const { vehicle, motor } = await loadOrkVehicle(join(dofRoot, 'SimModels/DDVulcanite.ork'), join(motorRoot, 'motors/AeroTech_J270_07e4.eng'), 870);
        const gps = parseFwGps(await readFile(join(dofRoot, 'DDVulcanite/2023-07-08_DDVulcanite_J270_14-37-34.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'MiniDX3-G77R', airframe: 'minidx3-std', site: 'Lucerne, CA', raob: 'KVEF (185 km)',
      raobA: 'KVEF-202102051200.json', raobB: 'KVEF-202102060000.json', fracB: 4.9 / 12,
      mainAlt: 150, railLen: 1.83, railElev: 88,
      load: async () => {
        const motor = await prog.loadMotor(motorRoot, 'G77RL');
        const vehicle = await prog.buildVehicle(dofRoot, 'minidx3-std', motor.id);
        const gps = parseFwGps(await readFile(join(dofRoot, 'First_Flight_DX3/20210205_MiniDX3_G77_and_G79_GPS_Log.csv'), 'utf8'), ['08:55:00', '08:57:35']);
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'B10-NUSTARS-FT1', airframe: 'B10-NUSTARS', site: 'Three Oaks, MI', raob: 'KDTX (260 km)',
      raobA: 'KDTX_202603081200.json', raobB: 'KDTX_202603090000.json', fracB: 3.65 / 12,
      mainAlt: 305, railLen: 3.66, railElev: 85,
      load: async () => {
        const { vehicle, motor } = await loadOrkVehicle(
          join(qRoot, 'b7-b14-inputs/B10-NUSTARS-IREC-2026/FT1.ork'),
          join(qRoot, 'b7-b14-inputs/motors/AeroTech_L1940X.eng'),
          244,
          11.3398,
        );
        const gps = parseTeleMegaGps(await readFile(join(qRoot, 'b7-b14-sealed/B10-NUSTARS-IREC-2026/plotting_data-2026_FT1_2026-03-08-serial-16162-flight-0003.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'B10-NUSTARS-Midland', airframe: 'B10-NUSTARS', site: 'Midland, TX', raob: 'KMAF (150 km)',
      raobA: 'KMAF_202606180000.json', raobB: null, fracB: 0,
      mainAlt: 305, railLen: 4.94, railElev: 86,
      load: async () => {
        const { vehicle, motor } = await loadOrkVehicle(join(qRoot, 'b7-b14-inputs/B10-NUSTARS-IREC-2026/84_ORK_PR3.ork'), join(qRoot, 'b7-b14-inputs/motors/AeroTech_M1315W.eng'), 890);
        const gps = parseTeleMegaGps(await readFile(join(qRoot, 'b7-b14-sealed/B10-NUSTARS-IREC-2026/plotting_data-2026_Midland_Rocket_TeleMega.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'B9-Reserve-FS3', airframe: 'B9-Reserve', site: 'Monterey, VA', raob: 'KRNK (140 km)',
      raobA: 'KRNK_202604041200.json', raobB: 'KRNK_202604050000.json', fracB: 7.0 / 12,
      mainAlt: 305, railLen: 3.66, railElev: 82.5,
      load: async () => {
        const { vehicle, motor } = await loadOrkVehicle(
          join(qRoot, 'b7-b14-inputs/B10-Reserve-NASA-SLI-2026/NASA_25-26_FRR_Rocket_FINAL_1.444lbs_Ballast_.ork'),
          join(qRoot, 'b7-b14-inputs/B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng'),
          748,
        );
        const gps = parseTeleMegaGps(await readFile(join(qRoot, 'b7-b14-sealed/B10-Reserve-NASA-SLI-2026/Full_Scale_Flight_Analysis_3_Primary_Flight_Data_3.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'B24-UTRGV-Itzamina', airframe: 'B24-UTRGV', site: 'Seymour, TX', raob: 'KFWD (195 km)',
      raobA: 'KFWD-202603301200.json', raobB: null, fracB: 0,
      mainAlt: 396, railLen: 3.66, railElev: 86,
      load: async () => {
        const { vehicle, motor } = await loadOrkVehicle(join(qRoot, 'b23-b26-inputs/B24-UTRGV-Itzamina/Lonestar_2026_Itzamina.ork'), join(qRoot, 'b23-b26-inputs/B24-UTRGV-Itzamina/AeroTech_M2500T.eng'), 415);
        const gps = parseFwGps(await readFile(join(qRoot, 'b23-b26-sealed/B24-UTRGV-Itzamina/UTRGV_GPS__03-29-2026_08_47_14.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
    {
      id: 'B27-BYU-FAR', airframe: 'B27-BYU-FAR', site: 'FAR Mojave, CA', raob: 'KVEF (245 km)',
      raobA: 'KVEF-202603211200.json', raobB: 'KVEF-202603220000.json', fracB: 6.9 / 12,
      mainAlt: 457, railLen: 5.49, railElev: 86,
      load: async () => {
        const { vehicle, motor } = await loadOrkVehicle(join(qRoot, 'b27-inputs/B27-BYU-FAR/FAR.ork'), join(qRoot, 'b27-inputs/motors/AeroTech_O5500X.eng'), 626);
        const gps = parseFwGps(await readFile(join(qRoot, 'b27-sealed/B27-BYU-FAR/GPSTrk05406_03-21-2026_11_52_18.csv'), 'utf8'));
        return { vehicle, motor, gps };
      },
    },
  ];

  // Synoptic RAOB-distance wind uncertainty (140-260 km away from pad):
  // vertically correlated (u, v) vector sigma = 4.0 m/s + 1.5 m/s local gust floor.
  const wave2UvSigmas = {
    windUvSigmaMps: 4.0,
    windGustFloorMps: 1.5,
    railAngleDegSigma: 1.5,
    impulsePctSigma: 3.0,
    dragPctSigma: 8.0,
    dryMassPctSigma: 2.0,
    chuteCdPctSigma: 15.0,
    mainDeployAltSigmaM: 25.0,
    drogueDelaySigmaS: 1.0,
  };

  const rows = [];
  const excluded = [];

  const engine = await core.instantiateEngine(bytes);
  idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));

  try {
    for (const c of cases) {
      const { vehicle, motor, gps } = await c.load();
      if (!gps.reachedGround || !gps.touchdown) {
        excluded.push({ id: c.id, airframe: c.airframe, reason: `airborne at log end (${gps.finalAltAglM.toFixed(1)} m AGL)` });
        continue;
      }
      const siteAlt = vehicle.launchSite?.altitudeM ?? gps.padAltM;
      const w = await buildWindTable(c.raobA, c.raobB, c.fracB, siteAlt);
      const veh = {
        ...vehicle,
        launchSite: { altitudeM: siteAlt, ...(w.surfaceTempC !== null ? { temperatureC: w.surfaceTempC } : {}) },
      };
      const simOpts = {
        launchAltitudeASL: siteAlt,
        railLength: c.railLen,
        railElevationDeg: c.railElev,
        railAzimuthDeg: 0,
        windSpeedSurface: w.surfaceSpeed,
        windAzimuthDeg: w.surfaceFromDeg,
        windTable: w.windTable,
        mainDeployAltitudeAGL: c.mainAlt,
      };
      const nom = await bridge.simulateFlight(veh, motor, simOpts);
      const ens = await bridge.runEnsembleClassified(
        { vehicle: veh, motor, options: simOpts },
        wave2UvSigmas,
        nRuns,
        202604,
        'per-run-v2',
      );
      // Use ALL finite endpoints (transparently recording supported vs unsupported counts — never silently collapsing B24!)
      const allPts = ens.landings;
      const errM = Math.hypot(nom.landingPosition.x - gps.touchdown.x, nom.landingPosition.y - gps.touchdown.y);
      const nomBrg = ((Math.atan2(nom.landingPosition.x, nom.landingPosition.y) / DEG) + 360) % 360;
      const actBrg = ((Math.atan2(gps.touchdown.x, gps.touchdown.y) / DEG) + 360) % 360;
      const brgErrDeg = Math.abs((((nomBrg - actBrg) + 540) % 360) - 180);

      const kde10 = computeKdeContours(allPts, { wideningScale: 1.0, gridResolution: 64 });
      const kde15 = computeKdeContours(allPts, { wideningScale: 1.5, gridResolution: 64 });
      const lv90_10 = kde10.levels.find((l) => l.levelPct === 90);
      const lv90_15 = kde15.levels.find((l) => l.levelPct === 90);
      const circR90Area = kde10.mahalanobis.circularR90AreaM2;
      const circR90Hit = Math.hypot(gps.touchdown.x - kde10.mahalanobis.mean.x, gps.touchdown.y - kde10.mahalanobis.mean.y) <= kde10.mahalanobis.circularR90M;

      rows.push({
        id: c.id,
        airframe: c.airframe,
        site: c.site,
        raob: c.raob,
        actualTd: gps.touchdown,
        nominalTd: { x: nom.landingPosition.x, y: nom.landingPosition.y },
        nominalErrorM: errM,
        bearingErrorDeg: brgErrDeg,
        outcomeCounts: ens.counts,
        circularR90M: kde10.mahalanobis.circularR90M,
        circularR90AreaKm2: circR90Area / 1e6,
        circularR90Hit: circR90Hit,
        kde10_90AreaKm2: lv90_10.areaKm2,
        kde10_90SharpnessRatio: circR90Area > 0 ? lv90_10.areaM2 / circR90Area : null,
        kde10_90Hit: isPointInKdeContour(gps.touchdown, lv90_10),
        kde15_90AreaKm2: lv90_15.areaKm2,
        kde15_90SharpnessRatio: circR90Area > 0 ? lv90_15.areaM2 / circR90Area : null,
        kde15_90Hit: isPointInKdeContour(gps.touchdown, lv90_15),
      });
    }
  } finally {
    idx.setTestEngine(null);
  }

  const hits10 = rows.filter((r) => r.kde10_90Hit).length;
  const hits15 = rows.filter((r) => r.kde15_90Hit).length;
  const hitsCirc = rows.filter((r) => r.circularR90Hit).length;
  const summary = {
    datasetRole: 'DEVELOPMENT_DATA_ONLY (NOT distribution-free conformal calibration; n=8 across 6 airframes)',
    engineSha256,
    nRuns,
    completeTracks: rows.length,
    excludedTracks: excluded.length,
    medianNominalErrorM: median(rows.map((r) => r.nominalErrorM)),
    medianBearingErrorDeg: median(rows.map((r) => r.bearingErrorDeg)),
    circularR90Hits: hitsCirc,
    kde10_90Hits: hits10,
    kde10_90CI: clopperPearsonCI(hits10, rows.length),
    kde10_medianSharpnessVsCircR90: median(rows.map((r) => r.kde10_90SharpnessRatio)),
    kde15_90Hits: hits15,
    kde15_90CI: clopperPearsonCI(hits15, rows.length),
    kde15_medianSharpnessVsCircR90: median(rows.map((r) => r.kde15_90SharpnessRatio)),
  };

  const payload = { summary, sigmas: wave2UvSigmas, excluded, rows };
  if (out) await writeFile(out, JSON.stringify(payload, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
  for (const r of rows) {
    console.log(
      `${r.id.padEnd(22)} err=${r.nominalErrorM.toFixed(0).padStart(5)}m brg=${r.bearingErrorDeg.toFixed(0).padStart(3)}deg | ` +
      `sup=${r.outcomeCounts.supportedNominalTerminal}/${r.outcomeCounts.requested} unsup=${r.outcomeCounts.unsupportedNominalTouchdown} | ` +
      `circR90=${r.circularR90Hit ? 'HIT ' : 'MISS'} (${r.circularR90AreaKm2.toFixed(2)}km2) ` +
      `KDE1.0=${r.kde10_90Hit ? 'HIT ' : 'MISS'} (${r.kde10_90AreaKm2.toFixed(2)}km2) ` +
      `KDE1.5=${r.kde15_90Hit ? 'HIT ' : 'MISS'} (${r.kde15_90AreaKm2.toFixed(2)}km2)`,
    );
  }
} finally {
  await server.close();
}
