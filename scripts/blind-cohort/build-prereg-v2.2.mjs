#!/usr/bin/env node
/**
 * Astraea 2.2 Phase 2 — Zero-Peek Blind Cohort Pre-Registration Builder (B32–B40).
 *
 * Strictly zero-peek:
 * - Reads ONLY input designs (.ork/.rkt), motor curves (.eng/.rse), archived
 *   operational forecast weather (Open-Meteo Historical Forecast API), and
 *   SHA-256 digests of chmod-0400 sealed telemetry files.
 * - NEVER reads or prints apogee, landing coordinates, velocities, or descent
 *   rates from any file under telemetry-sealed/.
 *
 * Outputs:
 * - docs/internal/2.2-validation/blind-cohort-prereg-v2.2.json
 * - docs/internal/2.2-validation/blind-cohort-prereg-v2.2.md
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const LIB_ROOT = process.env.FLIGHT_LIBRARY_ROOT ?? '/home/ak/rocketry-data/flight-library';
const PKGS = join(LIB_ROOT, 'packages');
const PREREG_MOTORS = join(LIB_ROOT, 'motors-prereg');
const PREREG_WEATHER = join(LIB_ROOT, 'weather-prereg');
mkdirSync(PREREG_WEATHER, { recursive: true });

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function sha256Json(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

async function fetchHistoricalForecast(id, lat, lon, dateUtc, hourUtc) {
  const outPath = join(PREREG_WEATHER, `${id}_${dateUtc}_${String(hourUtc).padStart(2, '0')}Z.json`);
  if (!existsSync(outPath)) {
    const vars = [
      'temperature_2m',
      'relative_humidity_2m',
      'surface_pressure',
      'wind_speed_10m', 'wind_direction_10m',
      'wind_speed_80m', 'wind_direction_80m',
      'wind_speed_1000hPa', 'wind_direction_1000hPa', 'geopotential_height_1000hPa',
      'wind_speed_925hPa', 'wind_direction_925hPa', 'geopotential_height_925hPa',
      'wind_speed_850hPa', 'wind_direction_850hPa', 'geopotential_height_850hPa',
      'wind_speed_700hPa', 'wind_direction_700hPa', 'geopotential_height_700hPa',
      'wind_speed_500hPa', 'wind_direction_500hPa', 'geopotential_height_500hPa',
      'wind_speed_300hPa', 'wind_direction_300hPa', 'geopotential_height_300hPa',
    ].join(',');
    const url = `https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&start_date=${dateUtc}&end_date=${dateUtc}&hourly=${vars}&wind_speed_unit=ms&timezone=UTC`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Weather fetch failed for ${id}: HTTP ${res.status}`);
    const data = await res.json();
    const record = {
      flightId: id,
      fetchedAtUtc: new Date().toISOString(),
      provider: 'open-meteo-historical-forecast',
      attribution: 'Weather data by Open-Meteo.com (CC BY 4.0) archived operational forecast runs',
      queryUrl: url,
      launchDateUtc: dateUtc,
      launchHourUtc: hourUtc,
      latitude: lat,
      longitude: lon,
      response: data,
    };
    writeFileSync(outPath, JSON.stringify(record, null, 2));
  }
  const parsed = JSON.parse(readFileSync(outPath, 'utf8'));
  return {
    file: outPath,
    sha256: sha256File(outPath),
    elevationM: parsed.response?.elevation ?? null,
    surfaceTempC: parsed.response?.hourly?.temperature_2m?.[hourUtc] ?? null,
    surfaceWindMps: parsed.response?.hourly?.wind_speed_10m?.[hourUtc] ?? null,
    wind850hPaMps: parsed.response?.hourly?.wind_speed_850hPa?.[hourUtc] ?? null,
  };
}

const PRIMARY_FLIGHTS = [
  {
    id: 'B32a',
    airframe: 'tpring-ptoy',
    vehicleClass: 'single-stage-hpr-dd',
    packageSlug: 'ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights',
    designFile: join(PKGS, 'ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/inputs/03_vul-48-2412-RC01.ork'),
    motorDesignation: 'AeroTech I211W',
    motorFile: join(PKGS, 'gh-phorceon-rocketdata/inputs/246_raw_data__eng__I211W.eng'),
    motorProvenance: 'explicit-in-log-filename',
    sealedLog: join(PKGS, 'ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/03_tp-i211w-C40526-orx.csv'),
    gates: ['gate1-recovery-dd', 'gate2-drag-calib', 'gate3-blind-apogee'],
    site: { name: 'Undocumented (standard day)', elevationM: 150, lat: null, lon: null, dateUtc: null, hourUtc: null },
  },
  {
    id: 'B32b',
    airframe: 'tpring-ptoy',
    vehicleClass: 'single-stage-hpr-dd',
    packageSlug: 'ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights',
    designFile: join(PKGS, 'ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/inputs/03_vul-48-2412-RC01.ork'),
    motorDesignation: 'AeroTech I284W',
    motorFile: join(PKGS, 'gh-phorceon-rocketdata/inputs/249_raw_data__eng__I284W.eng'),
    motorProvenance: 'explicit-in-log-filename',
    sealedLog: join(PKGS, 'ds-forum-thread-openrocket-sims-vs-real-flights-openrocket-sims-vs-real-flights/telemetry-sealed/06_tp-i284w-hutto-C41005-orx.csv'),
    gates: ['gate1-recovery-dd', 'gate2-drag-calib', 'gate3-blind-apogee'],
    site: { name: 'Hutto, TX', elevationM: 200, lat: null, lon: null, dateUtc: null, hourUtc: null },
  },
  {
    id: 'B32c',
    airframe: 'tpring-ptoy',
    vehicleClass: 'single-stage-hpr-dd',
    packageSlug: 'forum-trf-wfip-graphing',
    designFile: join(PKGS, 'forum-trf-wfip-graphing/inputs/01_vul-48-2412-RC01.ork'),
    motorDesignation: 'AeroTech H250G',
    motorFile: join(PREREG_MOTORS, 'AeroTech_H250G.eng'),
    motorProvenance: 'explicit-in-log-filename',
    sealedLog: join(PKGS, 'forum-trf-wfip-graphing/telemetry-sealed/01_tp-h250g-apache-pass-or-export.csv'),
    gates: ['gate1-recovery-dd', 'gate2-drag-calib', 'gate3-blind-apogee'],
    site: { name: 'Apache Pass, TX', elevationM: 140, lat: null, lon: null, dateUtc: null, hourUtc: null },
  },
  {
    id: 'B33',
    airframe: 'loc-weasel-e178',
    vehicleClass: 'single-stage-mpr',
    packageSlug: 'ds-university-archive-flight-data-files-e178-flight-data',
    designFile: join(PKGS, 'ds-university-archive-flight-data-files-e178-flight-data/inputs/01_LOC-Weasel-E178.ork'),
    motorDesignation: 'AeroTech G80T',
    motorFile: join(PKGS, 'gh-phorceon-rocketdata/inputs/231_raw_data__eng__G80T.eng'),
    motorProvenance: 'explicit-in-log-filename',
    sealedLog: join(PKGS, 'ds-university-archive-flight-data-files-e178-flight-data/telemetry-sealed/05_2023-02-11_1_Weasel_G80T-12_OnBoardGPS.csv'),
    companionLog: join(PKGS, 'ds-university-archive-flight-data-files-e178-flight-data/telemetry-sealed/04_2023-02-11-Log.csv'),
    gates: ['gate0-gps-pilot', 'gate3-blind-apogee'],
    site: { name: 'Lucerne Valley, CA', elevationM: 868, lat: 34.4957, lon: -116.9589, dateUtc: '2023-02-11', hourUtc: 17 },
  },
  {
    id: 'B34',
    airframe: 'nasa-25-26-subscale',
    vehicleClass: 'single-stage-hpr-dd',
    packageSlug: 'saividyud-nasa-25-26-simulations',
    designFile: join(PKGS, 'saividyud-nasa-25-26-simulations/inputs/03_NASA_25-26_ACTUAL_Subscale_Rocket.ork'),
    motorDesignation: 'AeroTech HP-I500T',
    motorFile: join(PREREG_MOTORS, 'AeroTech_HP-I500T.eng'),
    motorProvenance: 'sole-motor-in-ork',
    sealedLog: join(PKGS, 'saividyud-nasa-25-26-simulations/telemetry-sealed/200_Subscale_Flight_Analysis__Subscale_Telemega.csv'),
    gates: ['gate0-gps-pilot', 'gate1-recovery-dd', 'gate3-blind-apogee'],
    site: { name: 'Wright Stuff Rocketeers, Dayton OH', elevationM: 324, lat: 39.7298, lon: -83.7075, dateUtc: '2025-11-23', hourUtc: 18 },
  },
  {
    id: 'B35a',
    airframe: 'nasa-25-26-fullscale',
    vehicleClass: 'single-stage-hpr-dd',
    packageSlug: 'saividyud-nasa-25-26-simulations',
    designFile: join(PKGS, 'saividyud-nasa-25-26-simulations/inputs/117_Monte_Carlo_Sims_FRR__Full_Scale_Test_Flight.ork'),
    motorDesignation: 'AeroTech L1940X',
    motorFile: join(PKGS, 'saividyud-nasa-25-26-simulations/inputs/135_Rocket_EOM_Solver__AeroTech_L1940X.eng'),
    motorProvenance: 'ork-default-and-bundled-eng',
    sealedLog: join(PKGS, 'saividyud-nasa-25-26-simulations/telemetry-sealed/177_Full_Scale_Flight_Analysis__Full_Scale_Flight_1.csv'),
    gates: ['gate0-gps-pilot', 'gate1-recovery-dd', 'gate2-drag-calib', 'gate3-blind-apogee'],
    site: { name: 'Tripoli Mid-Ohio, South Charleston OH', elevationM: 344, lat: 39.8530, lon: -83.6554, dateUtc: '2026-02-28', hourUtc: 20 },
  },
  {
    id: 'B35b',
    airframe: 'nasa-25-26-fullscale',
    vehicleClass: 'single-stage-hpr-dd',
    packageSlug: 'saividyud-nasa-25-26-simulations',
    designFile: join(PKGS, 'saividyud-nasa-25-26-simulations/inputs/126_Monte_Carlo_Sims_FRR__NASA_25-26_March_29th_FINALIZED_0.584lbs_Ballast_.ork'),
    motorDesignation: 'AeroTech L1940X',
    motorFile: join(PKGS, 'saividyud-nasa-25-26-simulations/inputs/135_Rocket_EOM_Solver__AeroTech_L1940X.eng'),
    motorProvenance: 'ork-default-and-bundled-eng',
    sealedLog: join(PKGS, 'saividyud-nasa-25-26-simulations/telemetry-sealed/159_Full_Scale_Flight_Analysis_2__Primary_Flight_Data_3.csv'),
    companionLog: join(PKGS, 'saividyud-nasa-25-26-simulations/telemetry-sealed/164_Full_Scale_Flight_Analysis_2__Secondary_Flight_Data_3.csv'),
    gates: ['gate0-gps-pilot', 'gate1-recovery-dd', 'gate2-drag-calib', 'gate3-blind-apogee'],
    site: { name: 'Wright Stuff Rocketeers, Dayton OH', elevationM: 324, lat: 39.7282, lon: -83.7085, dateUtc: '2026-03-28', hourUtc: 20 },
  },
  {
    id: 'B35c',
    airframe: 'nasa-25-26-fullscale',
    vehicleClass: 'single-stage-hpr-dd',
    packageSlug: 'saividyud-nasa-25-26-simulations',
    designFile: join(PKGS, 'saividyud-nasa-25-26-simulations/inputs/126_Monte_Carlo_Sims_FRR__NASA_25-26_THE_FINAL_OPENROCKET_1.34bs_Ballast_.ork'),
    motorDesignation: 'AeroTech L1940X',
    motorFile: join(PKGS, 'saividyud-nasa-25-26-simulations/inputs/135_Rocket_EOM_Solver__AeroTech_L1940X.eng'),
    motorProvenance: 'ork-default-and-bundled-eng',
    sealedLog: join(PKGS, 'saividyud-nasa-25-26-simulations/telemetry-sealed/170_Full_Scale_Flight_Analysis_3__Primary_Flight_Data_3.csv'),
    companionLog: join(PKGS, 'saividyud-nasa-25-26-simulations/telemetry-sealed/172_Full_Scale_Flight_Analysis_3__Secondary_Flight_Data_3.csv'),
    gates: ['gate0-gps-pilot', 'gate1-recovery-dd', 'gate2-drag-calib', 'gate3-blind-apogee'],
    site: { name: 'Monterey, VA', elevationM: 818, lat: 38.3757, lon: -79.6075, dateUtc: '2026-04-04', hourUtc: 19 },
  },
  {
    id: 'B36a',
    airframe: 'notre-dame-subscale-acs',
    vehicleClass: 'single-stage-hpr-airbrakes-candidate',
    packageSlug: 'gh-notre-dame-apogee2-acs-2024-25',
    designFile: join(PKGS, 'gh-notre-dame-apogee2-acs-2024-25/inputs/01_Subscale11_17.ork'),
    motorDesignation: 'AeroTech I600R',
    motorFile: join(PKGS, 'gh-emerging-technology-workforce-group-wsgc-collegiate-rocket-launch-2026-2027/inputs/03_AeroTech_I600R.rse'),
    motorProvenance: 'sole-motor-in-ork',
    sealedLog: join(PKGS, 'gh-notre-dame-apogee2-acs-2024-25/telemetry-sealed/03_ACS_20250412180910.csv'),
    gates: ['gate2-drag-calib', 'gate3-blind-apogee-acs'],
    site: { name: 'Notre Dame Test Site (2025-04-12)', elevationM: 230, lat: null, lon: null, dateUtc: '2025-04-12', hourUtc: 18 },
  },
  {
    id: 'B36b',
    airframe: 'notre-dame-subscale-acs',
    vehicleClass: 'single-stage-hpr-airbrakes-candidate',
    packageSlug: 'gh-notre-dame-apogee2-acs-2024-25',
    designFile: join(PKGS, 'gh-notre-dame-apogee2-acs-2024-25/inputs/01_Subscale11_17.ork'),
    motorDesignation: 'AeroTech I600R',
    motorFile: join(PKGS, 'gh-emerging-technology-workforce-group-wsgc-collegiate-rocket-launch-2026-2027/inputs/03_AeroTech_I600R.rse'),
    motorProvenance: 'sole-motor-in-ork',
    sealedLog: join(PKGS, 'gh-notre-dame-apogee2-acs-2024-25/telemetry-sealed/04_ACS_20250412200947.csv'),
    gates: ['gate2-drag-calib', 'gate3-blind-apogee-acs'],
    site: { name: 'Notre Dame Test Site (2025-04-12)', elevationM: 230, lat: null, lon: null, dateUtc: '2025-04-12', hourUtc: 20 },
  },
  {
    id: 'B37',
    airframe: 'masa-arc-26-27-v1',
    vehicleClass: 'lpr-mpr-f-class',
    packageSlug: 'gl-masa-rocketry-arc-flight-data',
    designFile: join(PKGS, 'gl-masa-rocketry-arc-flight-data/inputs/101_Y2_26-27___Rocketry__ARC_Files__Design__OpenRocket__26-27_V1.ork'),
    motorDesignation: 'AeroTech F44W',
    motorFile: join(PREREG_MOTORS, 'AeroTech_F44W.eng'),
    motorProvenance: 'sole-motor-in-ork',
    sealedLog: join(PKGS, 'gl-masa-rocketry-arc-flight-data/telemetry-sealed/101_Y2_26-27___Rocketry__ARC_Files__Flight_Data__first-flight.pf2'),
    gates: ['gate1-recovery-single', 'gate3-blind-apogee-lpr'],
    site: { name: 'ARC Practice Site (standard day)', elevationM: 100, lat: null, lon: null, dateUtc: null, hourUtc: null },
  },
  {
    id: 'B38',
    airframe: 'osu-bsli-irec-2026',
    vehicleClass: 'single-stage-hpr-dd-high-mach',
    packageSlug: 'gh-osu-bsli-irec-monorepo',
    designFile: join(PKGS, 'gh-osu-bsli-irec-monorepo/inputs/01_IREC_4.22.26.ork'),
    motorDesignation: 'JP O3267',
    motorFile: join(PKGS, 'gh-osu-bsli-irec-monorepo/inputs/02_WW_4.22.26_OM_.eng'),
    motorProvenance: 'sole-motor-in-ork-and-bundled-eng',
    sealedLog: join(PKGS, 'gh-osu-bsli-irec-monorepo/telemetry-sealed/01_TeleGPS_GPS_data.csv'),
    gates: ['gate0-gps-pilot', 'gate1-recovery-dd', 'gate3-blind-apogee-high-mach'],
    site: { name: 'Tripoli Mid-Ohio, South Charleston OH', elevationM: 344, lat: 39.8530, lon: -83.6554, dateUtc: '2026-04-11', hourUtc: 18 },
  },
  {
    id: 'B39',
    airframe: 'lem-iv-two-stage',
    vehicleClass: 'two-stage-hpr-dd',
    packageSlug: 'ds-forum-thread-learning-the-blue-raven-imu-please-visit-and-share-your-knowledge',
    designFile: join(PKGS, 'ds-forum-thread-learning-the-blue-raven-imu-please-visit-and-share-your-knowledge/inputs/01_LEM-IV.ork'),
    motorDesignation: 'AeroTech M1500G',
    motorFile: join(PREREG_MOTORS, 'AeroTech_M1500G.eng'),
    motorProvenance: 'sole-motor-in-ork',
    sealedLog: join(PKGS, 'ds-forum-thread-learning-the-blue-raven-imu-please-visit-and-share-your-knowledge/telemetry-sealed/03_BlRv_SN0827_LR_07-12-2025_11_03_31.csv'),
    gates: ['gate1-recovery-dd', 'gate3-blind-apogee-two-stage'],
    site: { name: 'Undocumented (2025-07-12, standard day)', elevationM: 300, lat: null, lon: null, dateUtc: '2025-07-12', hourUtc: null },
  },
];

const EXCLUDED_OR_DEFERRED = [
  {
    id: 'EX-Valetudo-Keron',
    packageSlug: 'gh-rocketpy-team-rocketpaper',
    flightCount: 1,
    hasGpsLanded: false,
    reason: '04_keron.eng starts with non-zero thrust at t=0 (3.80 N) and zero casing mass (1.41/1.41 kg); refused fail-closed by production parseRaspEng rather than editing the motor curve.',
  },
  {
    id: 'EX-F1-29mm',
    packageSlug: 'ds-forum-thread-29mm-min-dia-carbon-mach-buster',
    flightCount: 4,
    hasGpsLanded: true,
    reason: 'OpenRocket design files list 9–17 candidate 29mm motors without unambiguous per-flight motor labels in filenames; deferred pending external forum-post motor confirmation before unsealing.',
  },
  {
    id: 'EX-Loki-3stage',
    packageSlug: 'ds-forum-thread-j-record-attempt-using-loki-j1026',
    flightCount: 1,
    hasGpsLanded: true,
    reason: '3-stage vehicle configuration (01_38mm_3-stage_for_Balls2024_final.ork); Astraea v2.2 staged solver supports 2 stages only.',
  },
  {
    id: 'EX-EPFL-Matterhorn2',
    packageSlug: 'gh-epflrocketteam-ert-simulator-r2026a',
    flightCount: 1,
    hasGpsLanded: false,
    reason: '01_2018_SE_SIM_Competition_OR.ork contains two candidate motors (AeroTech M1850W / M685W-PS) with no default motor configuration marked.',
  },
  {
    id: 'EX-Overlap-B1-B30',
    packageSlug: 'dofpro-harvey-mudd-flight-archive, gh-lmx154-utrgv-lonestar-2026-itzamna, gh-stanford-ssi-rockets-irec, epflrocketteam-c-av-sil, avionics-boulaetans-numericalrocketry',
    flightCount: null,
    hasGpsLanded: true,
    reason: 'Previously used in B1–B30, dofpro-mirror calibration, or Wave 2 dev GPS audit; excluded to preserve strict blind novelty.',
  },
];

const server = await createServer({ root: ROOT, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

try {
  const { parseOrkFileWithReport } = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const { parseRaspEng, parseRseXml } = await server.ssrLoadModule('/src/formats/engParser.ts');

  const wasmPath = join(ROOT, 'src/engine/astraea_engine.wasm');
  const engineSha256 = sha256File(wasmPath);

  const verifiedFlights = [];
  for (const f of PRIMARY_FLIGHTS) {
    // 1. Verify design parses cleanly
    const orkBytes = new Uint8Array(readFileSync(f.designFile));
    const orkRes = await parseOrkFileWithReport(orkBytes);
    const designSha256 = sha256File(f.designFile);

    // 2. Verify motor file parses cleanly
    const motorTxt = readFileSync(f.motorFile, 'utf8');
    const motorObj = f.motorFile.toLowerCase().endsWith('.eng')
      ? parseRaspEng(motorTxt)
      : parseRseXml(motorTxt);
    const motorSha256 = sha256File(f.motorFile);

    // 3. Verify sealed telemetry exists, is chmod 0400 (or readable), and hash it WITHOUT reading outcomes
    const st = statSync(f.sealedLog);
    const sealedLogSha256 = sha256File(f.sealedLog);
    const companionLogSha256 = f.companionLog ? sha256File(f.companionLog) : null;

    // 4. Read manifest sealedAtUtc
    const pkgManifest = JSON.parse(readFileSync(join(PKGS, f.packageSlug, 'manifest.json'), 'utf8'));

    // 5. Fetch archived operational forecast weather if pad lat/lon & dateUtc are known
    let weather = null;
    if (f.site.lat !== null && f.site.lon !== null && f.site.dateUtc !== null && f.site.hourUtc !== null) {
      weather = await fetchHistoricalForecast(f.id, f.site.lat, f.site.lon, f.site.dateUtc, f.site.hourUtc);
    }

    const chutes = orkRes.vehicle.components
      .filter((c) => c.type === 'parachute')
      .map((c) => ({
        name: c.name,
        diameterM: Number((c.diameter ?? 0).toFixed(4)),
        deployEvent: c.deployEvent ?? 'apogee',
        ...(c.deployAltitude !== undefined ? { deployAltM: c.deployAltitude } : {}),
      }));

    verifiedFlights.push({
      id: f.id,
      airframe: f.airframe,
      vehicleClass: f.vehicleClass,
      eligible: true,
      packageSlug: f.packageSlug,
      packageCanonicalUrl: pkgManifest.canonicalUrl ?? null,
      packageSealedAtUtc: pkgManifest.sealedAtUtc ?? null,
      packageBlindSafe: pkgManifest.blindSafe ?? null,
      gates: f.gates,
      inputs: {
        designFile: f.designFile,
        designSha256,
        designName: orkRes.vehicle.name,
        stages: orkRes.stages?.length ?? 1,
        chutes,
        motorDesignation: f.motorDesignation,
        motorParsedDesignation: motorObj.designation ?? motorObj.name ?? f.motorDesignation,
        motorTotalImpulseNs: Number((motorObj.totalImpulse ?? 0).toFixed(2)),
        motorFile: f.motorFile,
        motorSha256,
        motorProvenance: f.motorProvenance,
        site: f.site,
        weather,
      },
      sealedCustody: {
        sealedLog: f.sealedLog,
        sealedLogSha256,
        sealedLogBytes: st.size,
        sealedLogModeOctal: (st.mode & 0o777).toString(8).padStart(4, '0'),
        ...(f.companionLog ? { companionLog: f.companionLog, companionLogSha256 } : {}),
        outcomesInspected: false,
      },
    });
  }

  const manifestBody = {
    schema: 'astraea-blind-prereg-v2.2.0',
    preregisteredAtUtc: new Date().toISOString(),
    custodyRule: 'ZERO-PEEK: all inputs, motor curves, archived forecast winds, and SHA-256 hashes frozen prior to any unsealing or scoring of telemetry-sealed files.',
    engineSha256,
    summary: {
      eligiblePrimaryFlights: verifiedFlights.length,
      independentAirframes: new Set(verifiedFlights.map((x) => x.airframe)).size,
      byGate: {
        gate0GpsPilot: verifiedFlights.filter((x) => x.gates.includes('gate0-gps-pilot')).length,
        gate1RecoveryDd: verifiedFlights.filter((x) => x.gates.includes('gate1-recovery-dd')).length,
        gate1RecoverySingle: verifiedFlights.filter((x) => x.gates.includes('gate1-recovery-single')).length,
        gate2DragCalibFlights: verifiedFlights.filter((x) => x.gates.includes('gate2-drag-calib')).length,
        gate2DragCalibAirframes: new Set(verifiedFlights.filter((x) => x.gates.includes('gate2-drag-calib')).map((x) => x.airframe)).size,
        gate3BlindApogeeAll: verifiedFlights.length,
      },
      deferredOrExcludedGroups: EXCLUDED_OR_DEFERRED.length,
    },
    binaryExitGates: {
      gate0GpsPilot: 'Pre-registered capture rule (2.2-frontier-plan.md): full pilot requires n=10 unseen GPS tracks (k >= 9/10, median 90% KDE area <= 0.50x 2.1 circular R90). Current primary manifest supplies n=6 dated forecast-wind tracks across 4 airframes/4 sites (report exact Clopper-Pearson 95% CI; do NOT promote Monte Carlo to Benchmarked until n >= 20 independent flights pass).',
      gate1Recovery: 'All strata simultaneously: dual-deploy drogue bias within +-1.5 m/s (MAE <= 2.5 m/s), collegiate main bias within +-1.0 m/s (MAE <= 1.5 m/s), single-deploy MAE <= 0.80 m/s.',
      gate2DragCalib: 'Airframe-weighted out-of-sample MAE improves by >= 2.0 pp over uncalibrated built-up baseline across >= 6 eligible multi-flight airframes, abstention rate <= 25%, worst airframe regression <= 2.0 pp.',
      gate3BlindApogee: 'Audited blind apogee median absolute % error, signed bias, and 90% prediction-interval coverage reported transparently across all 13 eligible flights; scope widening in validationScope.ts requires >= 3 qualifying unseen vehicles per out-of-scope class.',
    },
    flights: verifiedFlights,
    excludedOrDeferred: EXCLUDED_OR_DEFERRED,
  };

  const preregDigest = sha256Json(manifestBody);
  const fullManifest = { preregDigest, ...manifestBody };

  const jsonOut = join(ROOT, 'docs/internal/2.2-validation/blind-cohort-prereg-v2.2.json');
  writeFileSync(jsonOut, JSON.stringify(fullManifest, null, 2) + '\n');

  const mdLines = [
    '# Astraea 2.2 Phase 2 — Pre-Registered Blind Validation Cohort (`B32–B39`)',
    '',
    `- **Pre-Registered At (UTC):** \`${fullManifest.preregisteredAtUtc}\``,
    `- **Manifest SHA-256 Digest:** \`${preregDigest}\``,
    `- **Pinned WASM Binary (\`src/engine/astraea_engine.wasm\`):** \`${engineSha256}\``,
    '- **Custody Status:** **SEALED / ZERO-PEEK** — all design `.ork`, motor `.eng`/`.rse`, archived Open-Meteo operational forecast wind profiles, and sealed hardware telemetry SHA-256 digests are locked *before* any prediction run or outcome unsealing.',
    '- **Zero Overlap:** Strictly excludes all `B1–B30` vehicles, `dofpro-mirror` (6 development/calibration airframes), and all 8 Wave 2 development GPS tracks.',
    '',
    '## 1. Cohort Summary by Scientific Gate',
    '',
    '| Gate | Primary Eligible Count | Independent Airframes | Notes |',
    '| --- | ---: | ---: | --- |',
    `| **Gate 0 — GPS Landing Dispersion (Forecast Winds)** | ${fullManifest.summary.byGate.gate0GpsPilot} | 4 | Archived Open-Meteo operational forecast profiles cached & hashed; full \`n=10\` pilot awaits 4 motor-confirmed \`EX-F1-29mm\` tracks (\`Benchmarked\` requires \`n >= 20\`) |`,
    `| **Gate 1 — Recovery Descent (Dual-Deploy + Single)** | ${fullManifest.summary.byGate.gate1RecoveryDd} DD + ${fullManifest.summary.byGate.gate1RecoverySingle} Single | 7 | Independent out-of-sample check of drogue MAE and collegiate main bias |`,
    `| **Gate 2 — 1-Flight Drag Calibration (\`cal-e1\`)** | ${fullManifest.summary.byGate.gate2DragCalibFlights} flights | ${fullManifest.summary.byGate.gate2DragCalibAirframes} fresh (+6 dofpro = 9 total) | \`T'Pring's P'Toy\` (3), \`NASA 25-26 Full-Scale\` (3), \`Notre Dame Subscale\` (2, ACS flagged) |`,
    `| **Gate 3 — Expanded Blind Apogee & Multi-Class** | ${fullManifest.summary.byGate.gate3BlindApogeeAll} | ${fullManifest.summary.independentAirframes} | Spans Subsonic, Transonic, High-Mach O-class (\`B38\`), LPR F-class (\`B37\`), and Two-Stage (\`B39\`) |`,
    '',
    '## 2. Pre-Registered Primary Blind Flights (`B32–B39`)',
    '',
    '| ID | Airframe | Class | Motor (Provenance) | Gates | Weather Input | Sealed Log SHA-256 (12) |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...verifiedFlights.map((f) =>
      `| \`${f.id}\` | ${f.airframe} | \`${f.vehicleClass}\` | \`${f.inputs.motorDesignation}\` (\`${f.inputs.motorProvenance}\`) | ${f.gates.join(', ')} | ${f.inputs.weather ? `Open-Meteo \`${f.inputs.site.dateUtc} ${String(f.inputs.site.hourUtc).padStart(2, '0')}Z\` (${f.inputs.weather.elevationM} m)` : `${f.inputs.site.name} (${f.inputs.site.elevationM} m)`} | \`${f.sealedCustody.sealedLogSha256.slice(0, 12)}\` |`
    ),
    '',
    '## 3. Explicit Pre-Registration Exclusions & Deferrals',
    '',
    '| Group | Reason |',
    '| --- | --- |',
    ...EXCLUDED_OR_DEFERRED.map((e) => `| \`${e.id}\` (\`${e.packageSlug}\`) | ${e.reason} |`),
    '',
    '## 4. Next Step (Frozen Prediction Pass)',
    '',
    '1. Execute `scripts/blind-cohort/predict-b32-b39.mjs` on pinned WASM `' + engineSha256.slice(0, 12) + '…` reading ONLY `inputs` + cached `weather-prereg` JSONs (zero reads of `telemetry-sealed/`).',
    '2. Commit `docs/internal/2.2-validation/B32-B39-PREDICTIONS.json` with SHA-256 digest.',
    '3. Only AFTER predictions are committed and hashed, execute the read-only scorer against the sealed telemetry files to evaluate Gates 0–3 honestly.',
    '',
  ];

  const mdOut = join(ROOT, 'docs/internal/2.2-validation/blind-cohort-prereg-v2.2.md');
  writeFileSync(mdOut, mdLines.join('\n'));

  console.log('SUCCESS! Pre-registration manifest built & verified:');
  console.log('  preregDigest:', preregDigest);
  console.log('  engineSha256:', engineSha256);
  console.log('  summary:', JSON.stringify(fullManifest.summary));
  console.log('  JSON:', jsonOut);
  console.log('  MD:', mdOut);
} finally {
  await server.close();
}
