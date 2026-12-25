// Wave 3 (Retrospective / Exposed Public Flight Benchmarks):
// Evaluates RocketPy's 4 public real-flight vehicles outside the standard single-stage
// composite HPR cohort on the shipped Astraea 2.1 WASM binary:
//   1. Camoes (EuRoC 2023) — Active Airbrakes (closed baseline, recorded actuation.csv replay,
//      and closed-loop 3,000 m apogee-targeting controller)
//   2. Halcyon (ASTG EuRoC 2023) — Hybrid motor (N2O + paraffin)
//   3. Hedy (TU Stuttgart EuRoC 2025) — Liquid motor (Ethanol/LOX) + 4x freeform fins
//   4. NDRT 2020 (Notre Dame) — Stepped body (203 mm -> 155 mm mid-body transition)
// Explicitly disclosed as retrospective/exposed benchmarks (datasets already on disk), NOT blind.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const opt = (flag, fallback) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : fallback);
const out = opt('--out', undefined);
const root = resolve(new URL('..', import.meta.url).pathname);
const rpRoot = opt('--rocketpy-root', process.env.ROCKETPY_DATA_ROOT ?? join(homedir(), 'rocketry-data/rocketpy/RocketPy/data'));

function parseTwoColCsv(text, skipHeader = false) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const pts = [];
  for (let i = skipHeader ? 1 : 0; i < lines.length; i++) {
    const f = lines[i].split(',').map((s) => Number(s.trim()));
    if (Number.isFinite(f[0]) && Number.isFinite(f[1])) pts.push([f[0], f[1]]);
  }
  return pts;
}

function makeMotor(id, name, diameter, length, dryMass, propMass, thrustPts) {
  const curve = thrustPts.map(([time, thrust]) => ({ time, thrust: Math.max(0, thrust) }));
  if (curve[0].time === 0 && curve[0].thrust > 0) {
    for (const p of curve) p.time += 0.01;
    curve.unshift({ time: 0, thrust: 0 });
  } else if (curve[0].time > 0) {
    curve.unshift({ time: 0, thrust: 0 });
  }
  if (curve[curve.length - 1].thrust > 0) curve.push({ time: curve[curve.length - 1].time + 0.01, thrust: 0 });
  const burnTime = curve[curve.length - 1].time;
  let totalImpulse = 0;
  let maxThrust = 0;
  for (let i = 1; i < curve.length; i++) {
    totalImpulse += 0.5 * (curve[i - 1].thrust + curve[i].thrust) * (curve[i].time - curve[i - 1].time);
    maxThrust = Math.max(maxThrust, curve[i].thrust);
  }
  return {
    id,
    designation: name,
    manufacturer: 'RocketPy-Retro',
    diameter,
    length,
    totalMass: dryMass + propMass,
    propellantMass: propMass,
    dryMass,
    burnTime,
    averageThrust: totalImpulse / Math.max(1e-6, burnTime),
    maxThrust,
    totalImpulse,
    delays: [0],
    thrustCurve: curve,
  };
}

function parseAirbrakesTable(text) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean).slice(1);
  const map = new Map();
  const levelSet = new Set();
  const machSet = new Set();
  for (const l of lines) {
    const [lvl, m, cd] = l.split(',').map((s) => Number(s.trim()));
    if (!Number.isFinite(lvl) || !Number.isFinite(m) || !Number.isFinite(cd)) continue;
    levelSet.add(lvl);
    machSet.add(m);
    map.set(`${lvl}|${m}`, cd);
  }
  const levels = [...levelSet].sort((a, b) => a - b);
  const machs = [...machSet].sort((a, b) => a - b);
  const cd = levels.map((lvl) => machs.map((m) => map.get(`${lvl}|${m}`) ?? 0));
  return { levels, machs, cd };
}

function maxColumn(text, colName, toMeters = 1) {
  const lines = text.split(/\r\n|\n|\r/).filter(Boolean);
  const hdr = lines[0].split(',').map((s) => s.trim());
  const idx = hdr.indexOf(colName);
  if (idx < 0) throw new Error(`Column ${colName} not found in ${hdr.join(',')}`);
  let mx = -Infinity;
  for (let i = 1; i < lines.length; i++) {
    const v = Number(lines[i].split(',')[idx]);
    if (Number.isFinite(v) && v * toMeters > mx) mx = v * toMeters;
  }
  return mx;
}

const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

try {
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const { parseRaspEng } = await server.ssrLoadModule('/src/formats/engParser.ts');

  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha256 = createHash('sha256').update(bytes).digest('hex');

  async function runSim(vehicle, motor, opts) {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try {
      return await bridge.simulateFlight(vehicle, motor, opts);
    } finally {
      idx.setTestEngine(null);
    }
  }

  const results = [];

  // ---------------------------------------------------------------------------
  // 1. Camoes (EuRoC 2023) — Active Airbrakes
  //    RocketPy notebook: r=0.0715m (D=0.143m), dry mass=22.8kg (incl. motor casing),
  //    6 grains rho=1637 r_in=0.015 r_out=0.045 h=0.15 => propMass = 8.332 kg,
  //    nose=0.455m vonKarman, body=2.020m, tail=0.048m (0.143->0.074m),
  //    4 trap fins cr=0.185 ct=0.15 span=0.155, rail=12m @ 84 deg, elev=107m.
  // ---------------------------------------------------------------------------
  {
    const camThrust = parseTwoColCsv(await readFile(join(rpRoot, 'rockets/camoes/thrust_source.csv'), 'utf8'));
    const propMass = 6 * 1637 * Math.PI * (0.045 ** 2 - 0.015 ** 2) * 0.15; // 8.3324 kg
    const motor = makeMotor('camoes-mariachi', 'Mariachi Solid', 0.098, 0.925, 0.001, propMass, camThrust);
    const abTable = parseAirbrakesTable(await readFile(join(rpRoot, 'rockets/camoes/drag_airbrakes.csv'), 'utf8'));
    const rawSched = parseTwoColCsv(await readFile(join(rpRoot, 'rockets/camoes/actuation.csv'), 'utf8'));
    // Deduplicate strictly increasing timestamps and enforce zero deployment prior to t = 3.8 s
    // (per camoes_flight_sim.ipynb: `if time < 3.8: new_deployment_level = 0`), preventing linear
    // interpolation between (0, 0) and (3.8, 1) from opening airbrakes during powered ascent.
    const schedule = [[0, 0], [3.799, 0]];
    for (const [t, lvl] of rawSched) {
      if (t < 3.8) continue;
      if (t > schedule[schedule.length - 1][0]) {
        schedule.push([t, Math.max(0, Math.min(1, lvl))]);
      }
    }
    const measApogeeM = maxColumn(await readFile(join(rpRoot, 'rockets/camoes/flight_data.csv'), 'utf8'), 'filtered_altitude_AGL');
    const baseVehicle = {
      id: 'retro-camoes',
      name: 'Camoes (EuRoC 2023)',
      version: '1.0',
      author: 'RocketPy/IST',
      launchSite: { altitudeM: 107 },
      nozzleExitDiameter: 0.068,
      // Notebook: tail_to_nose, center_of_mass_without_motor=0, nose tip at +1.1884 -> dry CG = 1.1884 m from nose.
      measuredMass: [{ name: 'weighed dry', massKg: 22.8, cgFromFrontM: 1.1884, source: 'measured' }],
      components: [
        { id: 'c-nose', name: 'Von Karman Nose', type: 'nosecone', shape: 'vonkarman', length: 0.455, baseDiameter: 0.143, wallThickness: 0.003, isHollow: true, materialId: 'fiberglass' },
        { id: 'c-body', name: 'Main Body', type: 'bodytube', length: 2.020, outerDiameter: 0.143, innerDiameter: 0.137, materialId: 'fiberglass', isMotorMount: true, assignedMotorId: motor.id },
        { id: 'c-fins', name: 'Fins', type: 'trapezoidfinset', finCount: 4, rootChord: 0.185, tipChord: 0.150, span: 0.155, sweepLength: 0.035, thickness: 0.004, crossSection: 'rounded', axialOffset: 1.820, materialId: 'fiberglass' },
        { id: 'c-tail', name: 'Boattail', type: 'transition', length: 0.048, foreDiameter: 0.143, aftDiameter: 0.074, wallThickness: 0.003, isHollow: true, materialId: 'fiberglass' },
        { id: 'c-chute', name: 'Drogue', type: 'parachute', diameter: 0.90, cd: 0.8, mass: 0.2, axialOffset: 0.5, materialId: 'cardboard', deployRole: 'drogue' },
      ],
    };
    const camOpts = { launchAltitudeASL: 107, railLength: 12, railElevationDeg: 84, railAzimuthDeg: 133, windSpeedSurface: 3.5, windAzimuthDeg: 270, mainDeployAltitudeAGL: 450 };
    const refArea = Math.PI * 0.0715 ** 2;

    const rClosed = await runSim(baseVehicle, motor, camOpts);
    const rReplay = await runSim({
      ...baseVehicle,
      airbrakes: { refAreaM2: refArea, ...abTable, schedule, overrideAirframeDrag: true },
    }, motor, camOpts);
    const rCtrl = await runSim({
      ...baseVehicle,
      airbrakes: { refAreaM2: refArea, ...abTable, targetApogeeM: 3000, bandM: 150, overrideAirframeDrag: true },
    }, motor, camOpts);

    for (const [mode, r, dragLabel, note] of [
      ['airbrakes-closed-baseline', rClosed, rClosed.runManifest?.axialDrag ?? 'unknown', 'Airbrakes locked closed (Astraea built-up drag baseline; constant 3.5 m/s wind approximation vs notebook reanalysis).'],
      ['airbrakes-recorded-replay', rReplay, 'team-cfd-airbrakes-table-override (overrideAirframeDrag=true)', 'Integration/replay check: recorded actuation.csv (zero for t < 3.8 s) with team full-vehicle drag_airbrakes.csv replacing Astraea airframe drag; exercises mass/thrust/schedule integration, not Astraea drag prediction.'],
      ['airbrakes-closed-loop-3000m', rCtrl, 'team-cfd-airbrakes-table-override (overrideAirframeDrag=true)', 'Controller integration check: Astraea closed-loop controller targeting 3,000 m with team drag_airbrakes.csv (targeting 3,000 m vs 3,016 m flight tests controller convergence, not predictive drag accuracy).'],
    ]) {
      results.push({
        id: `Camoes-${mode}`,
        category: 'active-airbrakes-integration',
        mode,
        measuredApogeeM: measApogeeM,
        predictedApogeeM: r.apogeeAltitude,
        errorPct: 100 * (r.apogeeAltitude / measApogeeM - 1),
        maxMach: r.maxMach,
        dragSource: dragLabel,
        note,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Halcyon (ASTG EuRoC 2023) — Hybrid Motor (N2O + Paraffin)
  //    Notebook: D=0.1524m, L=3.556m (nose 0.46 + body 2.842 + tail 0.254 -> 0.0992m),
  //    rocket dry=14.613kg (CG=2.344m from tail -> 1.212m from nose) + motor dry=10.670kg,
  //    prop = 4.2kg N2O + 1.201kg paraffin = 5.401kg, burn_time=5.0s (cropped per notebook),
  //    4 trap fins cr=0.247 ct=0.045 span=0.125 LE at 0.263m from tail (3.293m from nose -> 2.833m on body),
  //    rail=12m @ inclination 85 deg / heading 90 deg, elev=130m.
  // ---------------------------------------------------------------------------
  {
    const engText = await readFile(join(rpRoot, 'rockets/astg/engine_Halcyon_4thHotfire.eng'), 'utf8');
    const rawEngPts = engText.split(/\r\n|\n|\r/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith(';') && /^[0-9]/.test(l))
      .map((l) => l.split(/\s+/).map(Number))
      .filter((p) => p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
    // Crop thrust curve to burn_time = 5.0 s per halcyon_flight_sim.ipynb (`burn_time=5`, `flux_time=(5)`).
    const engPts = rawEngPts.filter(([t]) => t <= 5.0);
    if (engPts[engPts.length - 1][0] < 5.0) {
      const nextPt = rawEngPts.find(([t]) => t > 5.0);
      const prevPt = engPts[engPts.length - 1];
      if (nextPt) {
        const frac = (5.0 - prevPt[0]) / (nextPt[0] - prevPt[0]);
        engPts.push([5.0, prevPt[1] + frac * (nextPt[1] - prevPt[1])]);
      }
    }
    engPts.push([5.001, 0]);
    const solidGrainMass = 920 * Math.PI * (0.043 ** 2 - 0.0225 ** 2) * 0.310; // 1.201 kg
    const totalPropMass = 4.2 + solidGrainMass; // 5.401 kg
    const motor = makeMotor(
      'halcyon-hybrid', 'Halcyon N2O/Paraffin Hybrid', 0.140, 1.30, 10.670, totalPropMass,
      engPts,
    );
    const measApogeeM = maxColumn(await readFile(join(rpRoot, 'rockets/astg/altimeter_halcyon.csv'), 'utf8'), 'filtered_altitude_AGL');
    const vehicle = {
      id: 'retro-halcyon',
      name: 'Halcyon (ASTG Hybrid)',
      version: '1.0',
      author: 'RocketPy/ASTG',
      launchSite: { altitudeM: 130 },
      nozzleExitDiameter: 0.0282,
      measuredMass: [{ name: 'rocket dry excl motor', massKg: 14.613, cgFromFrontM: 3.556 - 2.344, source: 'measured' }],
      components: [
        { id: 'h-nose', name: 'Von Karman Nose', type: 'nosecone', shape: 'vonkarman', length: 0.460, baseDiameter: 0.1524, wallThickness: 0.003, isHollow: true, materialId: 'fiberglass' },
        { id: 'h-body', name: 'Main Body', type: 'bodytube', length: 2.842, outerDiameter: 0.1524, innerDiameter: 0.146, materialId: 'fiberglass', isMotorMount: true, assignedMotorId: motor.id },
        // Fin LE at 0.263 m from tail = 3.293 m from nose -> axialOffset = 3.293 - 0.460 = 2.833 m (straddling aft end of body/boattail);
        // body-mounted root offset clamped to body length - rootChord = 2.595 m if engine forbids overhanging boattail, check exact placement below.
        { id: 'h-fins', name: 'Fins', type: 'trapezoidfinset', finCount: 4, rootChord: 0.247, tipChord: 0.045, span: 0.125, sweepLength: 0.101, thickness: 0.004, crossSection: 'rounded', axialOffset: 2.833, materialId: 'fiberglass' },
        { id: 'h-tail', name: 'Tailcone', type: 'transition', length: 0.254, foreDiameter: 0.1524, aftDiameter: 0.0992, wallThickness: 0.003, isHollow: true, materialId: 'fiberglass' },
        { id: 'h-chute', name: 'Main', type: 'parachute', diameter: 2.5, cd: 1.5, mass: 0.5, axialOffset: 0.5, materialId: 'cardboard', deployRole: 'main' },
      ],
    };
    const r = await runSim(vehicle, motor, {
      launchAltitudeASL: 130, railLength: 12, railElevationDeg: 85, railAzimuthDeg: 90, windSpeedSurface: 3.5, windAzimuthDeg: 270, mainDeployAltitudeAGL: 450,
    });
    results.push({
      id: 'Halcyon-Hybrid',
      category: 'hybrid-motor',
      mode: 'built-up-drag-hotfire-thrust-5s',
      measuredApogeeM: measApogeeM,
      predictedApogeeM: r.apogeeAltitude,
      errorPct: 100 * (r.apogeeAltitude / measApogeeM - 1),
      maxMach: r.maxMach,
      dragSource: r.runManifest?.axialDrag ?? 'unknown',
      note: 'N2O (4.2 kg) + paraffin (1.20 kg) lumped propellant with 4th hotfire thrust cropped to burn_time=5.0 s per notebook; rail 85 deg/90 deg; constant 3.5 m/s wind approximation vs notebook reanalysis.',
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Hedy (TU Stuttgart EuRoC 2025) — Liquid Motor (Ethanol/LOX) + Freeform Fins
  //    Notebook: D=0.1328m, L=3.707m, dry=17.2kg, CG=1.813m from tail -> 1.894m from nose,
  //    nose=0.561m LV-Haack, body=2.866m, tail=0.245m (0.1328->0.108m) + 0.035m aft ring,
  //    4x freeform fins, holddown=1.4s -> post-holddown burn_time=7.825s, propMass=8.14kg,
  //    rail=11m @ 84 deg / heading 184 deg, elev=107m.
  // ---------------------------------------------------------------------------
  {
    const rawThrustAll = parseTwoColCsv(await readFile(join(rpRoot, 'rockets/hedy/hedy_thrust_euroc_launch.csv'), 'utf8'), true);
    // Match RocketPy hedy_flight_sim.ipynb: burn_time = t_burn = 7.825 s (t_ethanol - 1.4 s holddown)
    // integrated over t in [0, 7.825] s with propellant mass = 1.04 * 7.825 = 8.138 kg.
    const tBurn = 7.825;
    const interpThrust = (tQuery) => {
      if (tQuery <= rawThrustAll[0][0]) return rawThrustAll[0][1];
      for (let i = 1; i < rawThrustAll.length; i++) {
        if (rawThrustAll[i][0] >= tQuery) {
          const [t0, f0] = rawThrustAll[i - 1];
          const [t1, f1] = rawThrustAll[i];
          return f0 + ((tQuery - t0) / (t1 - t0)) * (f1 - f0);
        }
      }
      return 0;
    };
    const croppedThrust = rawThrustAll.filter(([t]) => t < tBurn);
    croppedThrust.push([tBurn, interpThrust(tBurn)]);
    croppedThrust.push([tBurn + 0.001, 0]);
    const propMass = 1.04 * tBurn; // 8.138 kg (ethanol 0.45 + LOX 0.56 + N2 0.03 kg/s over 7.825 s)
    const motor = makeMotor('hedy-skuld', 'Skuld Ethanol/LOX Liquid', 0.115, 1.80, 0.001, propMass, croppedThrust);
    const measApogeeM = maxColumn(await readFile(join(rpRoot, 'rockets/hedy/cats_tust/filteredDataInfo.csv'), 'utf8'), 'filteredAltitudeAGL');
    const freeformPts = [
      { x: 0, y: 0 },
      { x: 0.195, y: 0.108 },
      { x: 0.250, y: 0.108 },
      { x: 0.250, y: 0 },
    ];
    const vehicle = {
      id: 'retro-hedy',
      name: 'Hedy (TU Stuttgart Liquid)',
      version: '1.0',
      author: 'RocketPy/TUST',
      launchSite: { altitudeM: 107 },
      nozzleExitDiameter: 0.075,
      // Notebook: tail_to_nose total_CG = 1.813 m, total_length = 3.707 m -> 1.894 m from nose.
      measuredMass: [{ name: 'weighed dry', massKg: 17.2, cgFromFrontM: 3.707 - 1.813, source: 'measured' }],
      components: [
        { id: 'he-nose', name: 'LV Haack Nose', type: 'nosecone', shape: 'lvhaack', length: 0.561, baseDiameter: 0.1328, wallThickness: 0.0014, isHollow: true, materialId: 'fiberglass' },
        { id: 'he-body', name: 'Main Body', type: 'bodytube', length: 2.866, outerDiameter: 0.1328, innerDiameter: 0.130, materialId: 'fiberglass', isMotorMount: true, assignedMotorId: motor.id },
        { id: 'he-fins', name: 'Biconvex Freeform Fins', type: 'freeformfinset', finCount: 4, points: freeformPts, thickness: 0.004, crossSection: 'double_wedge', axialOffset: 2.616, materialId: 'fiberglass' },
        { id: 'he-tail', name: 'Tailcone', type: 'transition', length: 0.245, foreDiameter: 0.1328, aftDiameter: 0.108, wallThickness: 0.002, isHollow: true, materialId: 'fiberglass' },
        { id: 'he-aft', name: 'Aft Ring', type: 'bodytube', length: 0.035, outerDiameter: 0.108, innerDiameter: 0.104, materialId: 'fiberglass' },
        { id: 'he-chute', name: 'Drogue', type: 'parachute', diameter: 0.85, cd: 0.94, mass: 0.3, axialOffset: 0.5, materialId: 'cardboard', deployRole: 'drogue' },
      ],
    };
    const r = await runSim(vehicle, motor, {
      launchAltitudeASL: 107, railLength: 11, railElevationDeg: 84, railAzimuthDeg: 184, windSpeedSurface: 3.0, windAzimuthDeg: 270, mainDeployAltitudeAGL: 450,
    });
    results.push({
      id: 'Hedy-Liquid-Freeform',
      category: 'liquid-motor-and-freeform',
      mode: 'built-up-freeform-drag',
      measuredApogeeM: measApogeeM,
      predictedApogeeM: r.apogeeAltitude,
      errorPct: 100 * (r.apogeeAltitude / measApogeeM - 1),
      maxMach: r.maxMach,
      dragSource: r.runManifest?.axialDrag ?? 'unknown',
      note: `Ethanol/LOX/N2 cropped to RocketPy notebook burn_time=7.825 s (after 1.4 s holddown deduction; ${propMass.toFixed(2)} kg), 0.561 m LV-Haack nose, CG 1.894 m from nose, 4x Track 3 freeform fins; constant 3.0 m/s wind approximation vs notebook reanalysis.`,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. NDRT 2020 (Notre Dame) — 203 mm Body + Aft Boattail (203 -> 155 mm, L=0.127 m)
  //    Per RocketPy tests/acceptance/test_ndrt_2020_rocket.py:
  //    nose 0.610m tangent ogive D=0.203m, single 203mm main body 1.9144m, aft boattail 0.127m
  //    (203 -> 155 mm, L/dD = 2.65), total L = 2.6514 m, 3 fins cr=0.152 ct=0.0762 span=0.165,
  //    liftoff mass = 23.321 kg (dry airframe + motor casing = 23.321 - motor.propMass),
  //    dry CG = 1.3297 m from nose, Cesaroni_4895L1395-P.eng, rail=3.353m @ 90 deg, elev=206m.
  // ---------------------------------------------------------------------------
  {
    const motor = parseRaspEng(await readFile(join(rpRoot, 'motors/cesaroni/Cesaroni_4895L1395-P.eng'), 'utf8'));
    const measApogeeM = maxColumn(await readFile(join(rpRoot, 'rockets/NDRT_2020/ndrt_2020_flight_data.csv'), 'utf8'), 'Altitude (Ft-AGL)', 0.3048);
    // Match exact RocketPy liftoff mass 23.321 kg (subtracting motor.totalMass from weighed airframe).
    const dryExclMotor = 23.321 - motor.totalMass;
    const vehicle = {
      id: 'retro-ndrt-2020',
      name: 'NDRT 2020 (Aft Boattail)',
      version: '1.0',
      author: 'RocketPy/NDRT',
      launchSite: { altitudeM: 206 },
      nozzleExitDiameter: 0.0495,
      measuredMass: [{ name: 'rocket dry excl motor', massKg: dryExclMotor, cgFromFrontM: 1.32971, source: 'measured' }],
      components: [
        { id: 'n-nose', name: 'Tangent Ogive Nose', type: 'nosecone', shape: 'ogive', length: 0.610, baseDiameter: 0.203, wallThickness: 0.003, isHollow: true, materialId: 'fiberglass' },
        { id: 'n-body', name: 'Main Body Tube', type: 'bodytube', length: 1.9144, outerDiameter: 0.203, innerDiameter: 0.197, materialId: 'fiberglass', isMotorMount: true, assignedMotorId: motor.id },
        { id: 'n-fins', name: 'Fins', type: 'trapezoidfinset', finCount: 3, rootChord: 0.152, tipChord: 0.0762, span: 0.165, sweepLength: 0.038, thickness: 0.004, crossSection: 'rounded', axialOffset: 1.769, materialId: 'fiberglass' },
        { id: 'n-tail', name: 'Aft Boattail', type: 'transition', length: 0.127, foreDiameter: 0.203, aftDiameter: 0.155, wallThickness: 0.003, isHollow: true, materialId: 'fiberglass' },
        { id: 'n-drogue', name: 'Drogue', type: 'parachute', diameter: 0.61, cd: 1.5, mass: 0.2, axialOffset: 0.5, materialId: 'cardboard', deployRole: 'drogue' },
        { id: 'n-main', name: 'Main', type: 'parachute', diameter: 3.05, cd: 2.2, mass: 0.9, axialOffset: 0.8, materialId: 'cardboard', deployRole: 'main' },
      ],
    };
    const r = await runSim(vehicle, motor, {
      launchAltitudeASL: 206, railLength: 3.353, railElevationDeg: 90, railAzimuthDeg: 181, windSpeedSurface: 1.0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 168,
    });
    results.push({
      id: 'NDRT-2020-Boattail',
      category: 'aft-boattail-hpr',
      mode: 'built-up-drag-aft-boattail',
      measuredApogeeM: measApogeeM,
      predictedApogeeM: r.apogeeAltitude,
      errorPct: 100 * (r.apogeeAltitude / measApogeeM - 1),
      maxMach: r.maxMach,
      dragSource: r.runManifest?.axialDrag ?? 'unknown',
      note: 'Faithful RocketPy acceptance geometry: 203 mm body (L=2.651 m), 3 fins ahead of 0.127 m aft boattail (203->155 mm, L/dD=2.65), liftoff 23.321 kg, Cesaroni L1395-P; constant 1.0 m/s wind approximation vs ERA5 reanalysis.',
    });
  }

  const payload = {
    engineSha256,
    disclosure: 'Retrospective/exposed RocketPy public datasets (already on disk); not blind. All four runs use constant surface-wind approximations instead of the notebooks\' ERA5/reanalysis upper-air profiles.',
    results,
  };
  if (out) await writeFile(out, JSON.stringify(payload, null, 2) + '\n');
  console.log(`=== Wave 3 Retrospective RocketPy Multi-Class Benchmark (WASM ${engineSha256.slice(0, 12)}) ===`);
  console.log('| Vehicle / Mode | Category | Measured m | Predicted m | Error % | Max Mach | Drag Source |');
  console.log('|---|---|---:|---:|---:|---:|---|');
  for (const r of results) {
    console.log(`| ${r.id} | ${r.category} | ${r.measuredApogeeM.toFixed(1)} | ${r.predictedApogeeM.toFixed(1)} | ${(r.errorPct >= 0 ? '+' : '')}${r.errorPct.toFixed(2)}% | ${r.maxMach.toFixed(2)} | ${r.dragSource} |`);
  }
} finally {
  await server.close();
}
