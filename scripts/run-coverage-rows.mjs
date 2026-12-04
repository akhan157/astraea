// Coverage-10pct full-run row checks (COVERAGE-MATRIX.md). Production engine.
// Usage: node scripts/run-coverage-rows.mjs <SimModels dir>
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const [orkDir] = process.argv.slice(2).filter((a) => a !== '--');
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const results = [];
const check = (row, name, ok, detail) => { results.push({ row, name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${row} ${name}: ${detail}`); };
try {
  const ork = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const db = await server.ssrLoadModule('/src/propulsion/motorDatabase.ts');
  const cl = await server.ssrLoadModule('/src/propulsion/cluster.ts');
  const res = await server.ssrLoadModule('/src/application/caseResolver.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const flyWith = async (vehicle, motor, options) => {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try { return await bridge.simulateFlight(vehicle, motor, options); } finally { idx.setTestEngine(null); }
  };
  /**
   * F0 (COVERAGE-MATRIX): touchdown; ascent energy bookkeeping from telemetry
   * |Σ m·v·Δv + m·g·Δh − W_thrust − W_drag| ≤ 1 % of W_thrust (variable-mass power
   * balance, trapezoidal on the recorded samples); the manifest names the drag model;
   * a JSON round trip of the inputs reproduces the apogee bit for bit.
   */
  const f0 = async (row, label, vehicle, motor, options, result, custom) => {
    const fly1 = custom?.fly ?? (() => flyWith(vehicle, motor, options));
    const thrustOf = custom?.thrust ?? ((t) => thrustAt(motor, t));
    const r = result ?? await fly1();
    const t = r.telemetry.filter((p) => p.time <= r.apogeeTime);
    let lhs = 0, wT = 0, wD = 0;
    for (let i = 1; i < t.length; i++) {
      const a = t[i - 1], b = t[i], dt = b.time - a.time;
      const va = Math.hypot(a.velocity.x, a.velocity.y, a.velocity.z), vb = Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z);
      const m = (a.mass + b.mass) / 2;
      lhs += m * (vb * vb - va * va) / 2 + m * 9.80665 * (b.altitude - a.altitude);
      // Thrust work from the motor curve itself on 1 ms substeps (the display
      // telemetry is sparse during a short burn); speed, incidence and drag
      // power are interpolated linearly between the recorded samples.
      const n = Math.max(1, Math.ceil(dt / 0.001));
      for (let k = 0; k < n; k++) {
        const u0 = k / n, u1 = (k + 1) / n;
        const tc = a.time + (u0 + u1) / 2 * dt, um = (u0 + u1) / 2;
        const v = va + (vb - va) * um;
        const ca = Math.cos((a.angleOfAttackDeg + (b.angleOfAttackDeg - a.angleOfAttackDeg) * um) * Math.PI / 180);
        wT += (dt / n) * thrustOf(tc) * v * ca;
        // Drag power ½ρ·u³·CD·A from linearly interpolated airspeed, density and CD·A
        // (drag power grows ~u³, so interpolating it directly is biased in a fast burn).
        const cda = (p) => (p.dynamicPressure > 0 ? p.drag / p.dynamicPressure : 0);
        const rho = (p) => (p.speed > 0 ? 2 * p.dynamicPressure / (p.speed * p.speed) : 0);
        const uAir = a.speed + (b.speed - a.speed) * um;
        const rh = rho(a) + (rho(b) - rho(a)) * um;
        const cdaI = cda(a) + (cda(b) - cda(a)) * um;
        wD -= (dt / n) * 0.5 * rh * uAir ** 3 * cdaI;
      }
    }
    const resid = Math.abs(lhs - wT - wD) / wT;
    const again = custom?.fly ? await custom.fly(true) : await flyWith(JSON.parse(JSON.stringify(vehicle)), JSON.parse(JSON.stringify(motor)), JSON.parse(JSON.stringify(options)));
    const named = typeof r.runManifest?.axialDrag === 'string' && r.runManifest.axialDrag.length > 0;
    const ok = r.terminationReason === 'touchdown' && resid <= 0.01 && named && again.apogeeAltitude === r.apogeeAltitude;
    check(row, `F0 ${label}`, ok, `touchdown ${r.terminationReason === 'touchdown'}${r.terminationReason === 'touchdown' ? '' : ` (${r.terminationReason}, t ${r.flightTime?.toFixed?.(1)} s, last alt ${r.telemetry.at(-1).altitude.toFixed(0)} m)`}; energy residual ${(100 * resid).toFixed(2)} % of thrust work; model named ${named}; reproduced ${again.apogeeAltitude === r.apogeeAltitude}`);
    return r;
  };
  const thrustAt = (motor, t) => {
    const c = motor.thrustCurve;
    if (!(t > 0) || t >= c[c.length - 1].time) return 0;
    let i = 1; while (c[i].time < t) i++;
    const p = c[i - 1], q = c[i];
    return p.thrust + (q.thrust - p.thrust) * (t - p.time) / (q.time - p.time);
  };
  const OPTS0 = { launchAltitudeASL: 0, railLength: 1.83, railElevationDeg: 88, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 };
  const fly = async (vehicle, motor) => flyWith({ ...vehicle, launchSite: { altitudeM: 0 } }, motor, OPTS0);
  const load = async (file, motor) => {
    const { vehicle } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(join(orkDir, file))));
    const last = vehicle.components.map((c) => c.type).lastIndexOf('bodytube');
    vehicle.components = vehicle.components.map((c, i) => (c.type === 'bodytube' ? { ...c, isMotorMount: i === last, assignedMotorId: i === last ? motor.id : undefined } : c));
    return vehicle;
  };

  // R9 — symmetric cluster.
  const c6 = db.CERTIFIED_MOTORS.estes_c6;
  const cluster = cl.clusterMotor(c6, { ring: 2, centre: false });
  const hand = { ...c6, id: 'hand_2x_c6', designation: 'hand 2x C6', totalImpulse: 2 * c6.totalImpulse, avgThrust: 2 * c6.avgThrust, maxThrust: 2 * c6.maxThrust,
    propellantMass: 2 * c6.propellantMass, totalMass: 2 * c6.totalMass, dryMass: 2 * c6.dryMass, diameter: cluster.diameter,
    thrustCurve: c6.thrustCurve.map((p) => ({ time: p.time, thrust: 2 * p.thrust })) };
  const v1 = await load('StandardMiniDX3WAvionics.ork', cluster);
  const fit = res.assessMounts(v1);
  check('R9', 'cluster pattern clears the mount bore', cluster.diameter <= fit.boreM, `pattern ${(cluster.diameter * 1000).toFixed(1)} mm, bore ${(fit.boreM * 1000).toFixed(1)} mm`);
  const a = await fly(v1, cluster);
  const b = await fly(await load('StandardMiniDX3WAvionics.ork', hand), hand);
  check('R9', 'cluster run reaches touchdown', a.terminationReason === 'touchdown', a.terminationReason);
  await f0('R9', '2× C6 cluster, Standard Mini DX3', { ...v1, launchSite: { altitudeM: 0 } }, cluster, OPTS0, a);
  const d = Math.abs(a.apogeeAltitude / b.apogeeAltitude - 1);
  check('R9', 'symmetric cluster = single motor with N× thrust and mass (≤0.5 %)', d <= 0.005, `${a.apogeeAltitude.toFixed(2)} m vs ${b.apogeeAltitude.toFixed(2)} m (${(100 * d).toFixed(4)} %)`);
  const single = await fly(await load('StandardMiniDX3WAvionics.ork', c6), c6);
  check('R9', 'cluster changes the flight (sanity)', a.apogeeAltitude > single.apogeeAltitude, `2×C6 ${a.apogeeAltitude.toFixed(1)} m > 1×C6 ${single.apogeeAltitude.toFixed(1)} m`);

  // F0 on the airframe rows (R1, R2, R3, R5, R6) through the normal ORK import.
  {
    const mdx = await server.ssrLoadModule('/src/validation/miniDx3/motors.ts');
    const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
    const motorRoot = process.env.MOTOR_ROOT;
    const g77 = mdx.G77RL;
    await f0('R1', 'Standard Mini DX3 G77R (trapezoid fins)', { ...(await load('StandardMiniDX3WAvionics.ork', g77)), launchSite: { altitudeM: 0 } }, g77, OPTS0);
    const ell = await load('StandardMiniDX3WAvionics.ork', g77);
    ell.components = ell.components.map((c) => (c.type === 'trapezoidfinset' ? { id: c.id, name: 'Elliptical fins', type: 'ellipticalfinset', materialId: c.materialId, finCount: c.finCount, rootChord: c.rootChord, span: c.span, thickness: c.thickness, axialOffset: c.axialOffset } : c));
    const re = await f0('R3', 'Mini DX3 with elliptical fins', { ...ell, launchSite: { altitudeM: 0 } }, g77, OPTS0);
    check('R3', 'elliptical fins fly the calibrated method and name the conversion', /\(elliptical\) modelled as its equivalent trapezoid/.test(re.runManifest.axialDrag), re.runManifest.axialDrag.slice(0, 60));
    if (motorRoot) {
      const e12 = await prog.loadMotor(motorRoot, 'E12');
      const rt = await f0('R2', 'Top Shot E12 (freeform fins)', { ...(await load('Estes_Top_Shot_Avionics.ork', e12)), launchSite: { altitudeM: 0 } }, e12, OPTS0);
      check('R2', 'freeform fins fly the calibrated method and name the conversion', /\(freeform\) modelled as its equivalent trapezoid/.test(rt.runManifest.axialDrag), rt.runManifest.axialDrag.slice(0, 60));
      const c6 = db.CERTIFIED_MOTORS.estes_c6;
      await f0('R5', 'Emerald Streak C6 (ORK stage override imported)', { ...(await load('Estes_Emerald_Streak.ork', c6)), launchSite: { altitudeM: 0 } }, c6, OPTS0);
      const j510 = await prog.loadMotor(motorRoot, 'J510W');
      const ra = await f0('R6', 'Adventurer J510W (transonic, freeform fins = R16)', { ...(await load('ClassAdventurer.ork', j510)), launchSite: { altitudeM: 0 } }, j510, OPTS0);
      check('R6', 'Adventurer flight is transonic (0.8 ≤ M < 1.5)', ra.maxMach >= 0.8 && ra.maxMach < 1.5, `max Mach ${ra.maxMach.toFixed(2)}`);
    }
  }

  // R7 — supersonic simulator agreement on a frozen equal-inputs case: the Standard
  // Mini DX3 with 0.45 kg nose ballast, exported with Astraea's ORK exporter, flown by
  // OpenRocket 24.12 (`OrRun.java <ork> --set AeroTech J570W 0.038 0.479`) and by
  // Astraea from the same file. OPENROCKET_R7 = that run's RESULT line.
  if (process.env.R7_ORK && process.env.OPENROCKET_R7 && process.env.MOTOR_ROOT) {
    const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
    const j570 = await prog.loadMotor(process.env.MOTOR_ROOT, 'J570W');
    const { vehicle } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(process.env.R7_ORK)));
    const r = await f0('R7', 'ballasted Mini DX3 J570W (supersonic)', { ...vehicle, launchSite: { altitudeM: 0 } }, j570, OPTS0);
    const orAp = parseFloat(process.env.OPENROCKET_R7.split('\t').find((f) => f.startsWith('apogee=')).slice(7));
    const orM = parseFloat(process.env.OPENROCKET_R7.split('\t').find((f) => f.startsWith('maxMach=')).slice(8));
    check('R7', 'flight is supersonic (M ≥ 1.5) on both tools', r.maxMach >= 1.5 && orM >= 1.5, `Astraea M ${r.maxMach.toFixed(2)}, OpenRocket M ${orM.toFixed(2)}`);
    const e = r.apogeeAltitude / orAp - 1;
    check('R7', 'apogee within 10 % of OpenRocket on equal inputs', Math.abs(e) <= 0.1, `${r.apogeeAltitude.toFixed(1)} m vs ${orAp.toFixed(1)} m (${(100 * e).toFixed(1)} %)`);
  }

  // R4 — boattail behind the fin tube (case S9, recorded before its first run).
  if (process.env.R4_ORK && process.env.OPENROCKET_R4) {
    const h128 = (await server.ssrLoadModule('/src/validation/miniDx3/motors.ts')).H128W;
    const { vehicle } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(process.env.R4_ORK)));
    const r = await f0('R4', 'Mini DX3 with boattail, H128W', { ...vehicle, launchSite: { altitudeM: 0 } }, h128, OPTS0);
    check('R4', 'boattail flies the calibrated method', /^calibrated build-up/.test(r.runManifest.axialDrag), r.runManifest.axialDrag.slice(0, 40));
    const orAp = parseFloat(process.env.OPENROCKET_R4.split('\t').find((f) => f.startsWith('apogee=')).slice(7));
    const e = r.apogeeAltitude / orAp - 1;
    check('R4', 'apogee within 10 % of OpenRocket on equal inputs', Math.abs(e) <= 0.1, `${r.apogeeAltitude.toFixed(1)} m vs ${orAp.toFixed(1)} m (${(100 * e).toFixed(1)} %)`);
  }

  // R8 — serial two-stage (case S10, recorded before its first run): staged import
  // (`stagedFromOrk`) and the production engine's staged flight.
  if (process.env.R8_ORK && process.env.OPENROCKET_R8 && process.env.MOTOR_ROOT) {
    const staging = await server.ssrLoadModule('/src/application/staging.ts');
    const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
    const h128 = (await server.ssrLoadModule('/src/validation/miniDx3/motors.ts')).H128W;
    const g138 = await prog.loadMotor(process.env.MOTOR_ROOT, 'G138T');
    const { vehicle, stages } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(process.env.R8_ORK)));
    const flight = staging.stagedFromOrk({ ...vehicle, launchSite: { altitudeM: 0 } }, stages, [g138, h128]);
    const flyStaged = async (clone) => {
      const engine = await core.instantiateEngine(bytes);
      idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
      try { return await bridge.simulateStagedFlight(clone ? JSON.parse(JSON.stringify(flight)) : flight, OPTS0); } finally { idx.setTestEngine(null); }
    };
    // Timeline thrust: booster on [0, burnout), sustainer from the same instant (delays 0 in S10).
    const tb = h128.burnTime;
    const r = await f0('R8', 'two-stage H128W → G138T', null, null, null, undefined, { fly: flyStaged, thrust: (t) => (t < tb ? thrustAt(h128, t) : thrustAt(g138, t - tb)) });
    const sep = r.events.find((e) => /separation/i.test(e.name)); const ign = r.events.find((e) => /Stage 2 ignition/i.test(e.name));
    check('R8', 'staged run reaches touchdown', r.terminationReason === 'touchdown', r.terminationReason);
    check('R8', 'separation and sustainer ignition at the booster burnout', !!sep && !!ign && Math.abs(sep.time - h128.burnTime) < 1e-9 && Math.abs(ign.time - h128.burnTime) < 1e-9,
      sep && ign ? `separation ${sep.time.toFixed(3)} s, ignition ${ign.time.toFixed(3)} s, booster burnout ${h128.burnTime.toFixed(3)} s` : r.events.map((e) => e.name).join(', '));
    const m0 = r.telemetry[0].mass; const expect = 0.9 + 0.35 + h128.totalMass + g138.totalMass;
    check('R8', 'launch mass = both stages + both loaded motors', Math.abs(m0 - expect) < 2e-3, `${m0.toFixed(4)} kg vs ${expect.toFixed(4)} kg`);
    check('R8', 'manifest names staging and each stage\'s drag', typeof r.runManifest.staging === 'string' && /stage 2:/.test(r.runManifest.axialDrag), (r.runManifest.staging ?? '').slice(0, 60));
    const orAp = parseFloat(process.env.OPENROCKET_R8.split('\t').find((f) => f.startsWith('apogee=')).slice(7));
    const e = r.apogeeAltitude / orAp - 1;
    check('R8', 'apogee within 10 % of OpenRocket on equal inputs', Math.abs(e) <= 0.1, `${r.apogeeAltitude.toFixed(1)} m vs ${orAp.toFixed(1)} m (${(100 * e).toFixed(1)} %), max Mach ${r.maxMach.toFixed(2)}`);
  }

  // R13 — recovery: steady descent under the main canopy vs the analytic terminal
  // velocity √(2mg/(ρ·CD·A)) at the same altitude (≤2 %); main deploys at its altitude.
  {
    const h128 = (await server.ssrLoadModule('/src/validation/miniDx3/motors.ts')).H128W;
    const v = await load('StandardMiniDX3WAvionics.ork', h128);
    const chute = v.components.find((c) => c.type === 'parachute');
    const r = await f0('R13', 'Standard Mini DX3 H128W with main canopy', { ...v, launchSite: { altitudeM: 0 } }, h128, OPTS0);
    const mainAlt = 150;
    const evMain = r.events.find((e) => /main/i.test(e.name));
    check('R13', 'main canopy deploys at its declared altitude (±5 m)', evMain !== undefined && Math.abs(evMain.altitude - mainAlt) <= 5, evMain ? `${evMain.name} at ${evMain.altitude.toFixed(1)} m` : `events: ${r.events.map((e) => e.name).join(', ')}`);
    const A = Math.PI / 4 * chute.diameter ** 2;
    const isaRho = (h) => { const T = 288.15 - 0.0065 * h; return 101325 * (T / 288.15) ** 5.25588 / (287.05287 * T); };
    const steady = r.telemetry.filter((p) => p.altitude < mainAlt - 40 && p.altitude > 20 && p.velocity.z < 0);
    let worst = 0;
    for (const p of steady) {
      const vt = Math.sqrt(2 * p.mass * 9.80665 / (isaRho(p.altitude) * chute.cd * A));
      worst = Math.max(worst, Math.abs(-p.velocity.z / vt - 1));
    }
    check('R13', 'steady descent = analytic terminal velocity (≤2 %)', steady.length > 3 && worst <= 0.02, `${steady.length} samples below ${mainAlt - 40} m, worst ${(100 * worst).toFixed(2)} %`);
  }

  // R10 — air brakes, Camoes (RocketPy 1.13.0 notebook inputs; reference run in camoes_ref.json).
  const camoesRef = process.env.CAMOES_REF ? JSON.parse(await readFile(process.env.CAMOES_REF, 'utf8')) : null;
  if (camoesRef) {
    const r2v = await server.ssrLoadModule('/src/validation/round2/vehicles.ts');
    const r2m = await server.ssrLoadModule('/src/validation/round2/motors.ts');
    const csv = (await readFile(process.env.CAMOES_THRUST, 'utf8')).trim().split(/\r?\n/).map((l) => l.split(',').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
    const nm = { designation: 'Mariachi (Camoes team motor)', manufacturer: 'team', impulseClass: 'M', raw: csv, processing: { burnTime: 3.72 },
      propellantMass: r2m.grainMass(6, 0.045, 0.015, 0.15, 1637), dryMass: 0, diameter: 0.09, commercial: false };
    r2m.MOTORS.camoes = nm;
    const motor = r2m.motorSpec('camoes_mariachi', nm, 0.6 * 1.3346);
    const v = { id: 'camoes', name: 'Camoes', notebook: 'camoes_flight_sim.ipynb', radius: 0.0715, dryMass: 22.8, cgCoord: 0,
      nose: { kind: 'vonkarman', length: 0.455, tip: 1.1884 }, tail: { top: -1.2866, length: 0.048, rTop: 0.0715, rBottom: 0.037 },
      fins: { n: 4, root: 0.185, tip: 0.15, span: 0.155, sweepLength: 0.185 - 0.15, le: -1.0866 },
      motor: 'camoes', motorPosition: 0, nozzle: -1.3346, propellantCg: -0.7566, dryCg: 0,
      launch: { railLength: 12, inclinationDeg: 84, headingDeg: 133 }, atmosphere: { padHPa: 1000, tempC: 15, tempTolC: 0, padTolHPa: 0, wind10: 0, windFromDeg: 0, windTol: 0, windDirTolDeg: 0, source: 'ISA' } };
    const base = r2v.buildVehicle(v, r2v.NOMINAL, motor.id);
    const tbl = camoesRef.table;
    const levels = [...new Set(tbl.map((r) => r[0]))].sort((a, b) => a - b);
    const machs = [...new Set(tbl.map((r) => r[1]))].sort((a, b) => a - b);
    const cd = levels.map((l) => machs.map((m) => tbl.find((r) => r[0] === l && r[1] === m)[2]));
    const ctl = (t) => { let l = t <= 11.4 ? 1 : -0.002906 * t ** 3 + 0.1497 * t ** 2 - 2.563 * t + 14.96; if (t > 19.6 || t < 3.8) l = 0; return Math.min(1, Math.max(0, l)); };
    const schedule = [];
    for (let k = 38; k <= 196; k++) { const t = k / 10; schedule.push([t, ctl(t)], [t + 0.1 - 1e-6, ctl(t)]); }
    const area = Math.PI * 0.0715 ** 2;
    const flyAt = async (vehicle) => {
      const engine = await core.instantiateEngine(bytes);
      idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
      try { return await bridge.simulateFlight({ ...vehicle, launchSite: { altitudeM: 107 } }, motor, { launchAltitudeASL: 107, railLength: 12, railElevationDeg: 84, railAzimuthDeg: 133, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 300 }); }
      finally { idx.setTestEngine(null); }
    };
    const without = await flyAt(base);
    const braked = { ...base, airbrakes: { refAreaM2: area, levels, machs, cd, schedule, overrideAirframeDrag: true }, launchSite: { altitudeM: 107 } };
    const camoesOpts = { launchAltitudeASL: 107, railLength: 12, railElevationDeg: 84, railAzimuthDeg: 133, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 300 };
    const withB = await f0('R10', 'Camoes with scheduled air brakes', braked, motor, camoesOpts);
    check('R10', 'air-brake run reaches touchdown', withB.terminationReason === 'touchdown', withB.terminationReason);
    const dA = withB.apogeeAltitude - without.apogeeAltitude; const dR = camoesRef.with.apogeeAGL - camoesRef.without.apogeeAGL;
    check('R10', 'brakes lower apogee (sanity)', dA < 0, `Δ ${dA.toFixed(1)} m`);
    const full = withB.apogeeAltitude / camoesRef.with.apogeeAGL - 1;
    check('R10', 'Camoes with brakes within 10 % of RocketPy', Math.abs(full) <= 0.1, `${withB.apogeeAltitude.toFixed(1)} m vs RocketPy ${camoesRef.with.apogeeAGL.toFixed(1)} m (${(100 * full).toFixed(1)} %)`);
    console.log(`INFO R10 brake effect: Astraea ${dA.toFixed(1)} m vs RocketPy ${dR.toFixed(1)} m; no-brake apogee ${without.apogeeAltitude.toFixed(1)} vs ${camoesRef.without.apogeeAGL.toFixed(1)} m`);
    // A controller can only reach targets between the full-open and closed apogees.
    const fullOpen = await flyAt({ ...base, airbrakes: { refAreaM2: area, levels, machs, cd, schedule: [[3.8, 1], [60, 1]], overrideAirframeDrag: true } });
    const lo = fullOpen.apogeeAltitude; const hi = without.apogeeAltitude;
    console.log(`INFO R10 reachable apogee range ${lo.toFixed(1)}–${hi.toFixed(1)} m`);
    for (const target of [0.25, 0.5, 0.75].map((f) => Math.round(lo + f * (hi - lo)))) {
      const tgt = await flyAt({ ...base, airbrakes: { refAreaM2: area, levels, machs, cd, targetApogeeM: target, bandM: 50, overrideAirframeDrag: true } });
      const e = tgt.apogeeAltitude / target - 1;
      check('R10', `target-apogee controller reaches ${target} m within 2 %`, Math.abs(e) <= 0.02, `${tgt.apogeeAltitude.toFixed(1)} m (${(100 * e).toFixed(2)} %)`);
    }
  }

  // R11 (hybrid, Defiance) and R12 (liquid, Berkeley SEB): RocketPy 1.13.0 notebook rockets, the motor
  // sampled from RocketPy's own motor object (thrust, total mass, CG from the nozzle), standard
  // atmosphere, no wind. Reference: tank_ref.json (private).
  const tankRef = process.env.TANK_REF ? JSON.parse(await readFile(process.env.TANK_REF, 'utf8')) : null;
  if (tankRef) {
    const recon = await server.ssrLoadModule('/src/validation/development/dofproVehicles.ts');
    // Stations from the nose tip, m. Fins: leading edge station; sweep = root − tip (RocketPy default).
    const CASES = {
      defiance: { row: 'R11', r: 0.07, nose: { kind: 'vonkarman', length: 0.563 }, length: 4.947 - 0.0403, tail: { top: 4.947 - 0.1, length: 0.0597, rBottom: 0.064 },
        fins: { n: 3, root: 0.4, tip: 0.2, span: 0.115, le: 4.947 - 0.175 }, dryMass: 37.211, dryCg: 4.947 - 3.29 },
      seb: { row: 'R12', r: 0.098, nose: { kind: 'vonkarman', length: 0.7 }, length: 5.69, tail: { top: 5.69 - 0.198, length: 0.198, rBottom: 0.058 },
        fins: { n: 4, root: 0.355, tip: 0.0803, span: 0.156, le: 5.25 }, dryMass: 63.4, dryCg: 3.23 },
    };
    for (const [key, c] of Object.entries(CASES)) {
      const ref = tankRef[key]; if (!ref) continue;
      const d = 2 * c.r;
      const bodyStart = c.nose.length; const bodyLen = c.tail.top - bodyStart;
      const comps = [
        { id: `${key}-nose`, name: 'Nose', type: 'nosecone', materialId: 'cardboard', shape: c.nose.kind, length: c.nose.length, baseDiameter: d, wallThickness: 0.002, isHollow: false, massOverride: 1e-6 },
        { id: `${key}-body`, name: 'Body', type: 'bodytube', materialId: 'cardboard', length: bodyLen, outerDiameter: d, innerDiameter: d - 0.004, massOverride: 1e-6 },
        { id: `${key}-fins`, name: 'Fins', type: 'trapezoidfinset', materialId: 'cardboard', finCount: c.fins.n, rootChord: c.fins.root, tipChord: c.fins.tip, span: c.fins.span, sweepLength: c.fins.root - c.fins.tip, thickness: 0.005, crossSection: 'rounded', axialOffset: c.fins.le - bodyStart, massOverride: 1e-6 },
        { id: `${key}-tail`, name: 'Tail', type: 'transition', materialId: 'cardboard', length: c.tail.length, foreDiameter: d, aftDiameter: 2 * c.tail.rBottom, wallThickness: 0.002, isHollow: false, massOverride: 1e-6 },
      ];
      const shell = { id: key, name: key, version: '1', author: 'rocketpy-notebook', components: comps };
      const vehicle = recon.reconcileStageAggregate(shell, { massKg: c.dryMass, cgM: c.dryCg }).vehicle;
      const m = ref.motor;
      const burnEnd = m.findLastIndex((p) => p.thrust > 0);
      const curve = [{ time: 0, thrust: 0 }, ...m.slice(1, burnEnd + 1).map((p) => ({ time: p.t, thrust: p.thrust })), { time: m[burnEnd].t + 1e-3, thrust: 0 }];
      const massTable = m.map((p) => ({ time: p.t, massKg: p.mass, cgFromAftM: Math.min(Math.max(p.cgFromNozzle, 0), ref.motorLength) }));
      const total = massTable[0].massKg; const dry = massTable.at(-1).massKg;
      let impulse = 0; for (let i = 1; i < curve.length; i++) impulse += (curve[i].time - curve[i - 1].time) * (curve[i].thrust + curve[i - 1].thrust) / 2;
      const motor = { id: `${key}_tank_motor`, designation: `${key} (RocketPy-sampled)`, manufacturer: 'team', impulseClass: 'X', diameter: Math.min(d - 0.01, 0.15), length: ref.motorLength,
        totalImpulse: impulse, avgThrust: impulse / curve.at(-1).time, maxThrust: Math.max(...curve.map((p) => p.thrust)), burnTime: curve.at(-1).time,
        propellantMass: total - dry, totalMass: total, dryMass: dry, thrustCurve: curve, massTable };
      const flown = await f0(c.row, `${key} tank motor`, { ...vehicle, launchSite: { altitudeM: ref.elevation } }, motor,
        { launchAltitudeASL: ref.elevation, railLength: ref.railLength, railElevationDeg: ref.inclination, railAzimuthDeg: ref.heading, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 300 });
      // The engine's own vehicle mass: at liftoff = dry airframe + loaded motor; after burnout = dry airframe + motor dry.
      const tel = flown.telemetry;
      const m0 = tel[0].mass; const mEnd = tel.find((p) => p.time > curve.at(-1).time + 0.5)?.mass;
      const burned = m0 - mEnd; const expected = total - dry;
      const massErr = Math.abs(burned - expected) / expected;
      check(c.row, `${key}: engine mass loss over the burn equals the loaded propellant (≤0.5 %)`, massErr <= 0.005, `${burned.toFixed(3)} kg vs ${expected.toFixed(3)} kg (${(100 * massErr).toFixed(2)} %)`);
      const cgTravel = Math.max(...massTable.map((p) => p.cgFromAftM)) - Math.min(...massTable.map((p) => p.cgFromAftM));
      check(c.row, `${key}: motor CG migrates (tank drain)`, cgTravel > 0.05, `${cgTravel.toFixed(3)} m of CG travel`);
      check(c.row, `${key}: run reaches touchdown`, flown.terminationReason === 'touchdown', flown.terminationReason);
      const e = flown.apogeeAltitude / ref.apogeeAGL - 1;
      if (key === 'defiance' && camoesRef) {
        // R15 — hybrid + air brakes: the Camoes brake table as a pure increment
        // (level-0 row subtracted), apogee controller, on the Defiance hybrid.
        const tbl = camoesRef.table;
        const lv = [...new Set(tbl.map((r) => r[0]))].sort((a, b) => a - b);
        const mc = [...new Set(tbl.map((r) => r[1]))].sort((a, b) => a - b);
        const at = (l, m) => tbl.find((r) => r[0] === l && r[1] === m)[2];
        const inc = lv.map((l) => mc.map((m) => Math.max(0, at(l, m) - at(0, m))));
        const brakeArea = Math.PI * 0.0715 ** 2;
        const opts = { launchAltitudeASL: ref.elevation, railLength: ref.railLength, railElevationDeg: ref.inclination, railAzimuthDeg: ref.heading, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 300 };
        const site = { ...vehicle, launchSite: { altitudeM: ref.elevation } };
        const full = await flyWith({ ...site, airbrakes: { refAreaM2: brakeArea, levels: lv, machs: mc, cd: inc, schedule: [[curve.at(-1).time, 1], [600, 1]] } }, motor, opts);
        const lo = full.apogeeAltitude; const hi = flown.apogeeAltitude;
        console.log(`INFO R15 reachable apogee range ${lo.toFixed(1)}–${hi.toFixed(1)} m`);
        const target = Math.round(lo + 0.5 * (hi - lo));
        const ab = { refAreaM2: brakeArea, levels: lv, machs: mc, cd: inc, targetApogeeM: target, bandM: 100 };
        const rb = await f0('R15', 'Defiance hybrid with apogee-controlled air brakes', { ...site, airbrakes: ab }, motor, opts);
        const eb = rb.apogeeAltitude / target - 1;
        check('R15', `controller on the hybrid reaches ${target} m within 2 %`, Math.abs(eb) <= 0.02, `${rb.apogeeAltitude.toFixed(1)} m (${(100 * eb).toFixed(2)} %)`);
        const burned15 = rb.telemetry[0].mass - rb.telemetry.find((p) => p.time > curve.at(-1).time + 0.5).mass;
        check('R15', 'hybrid mass loss still equals the loaded propellant with brakes (≤0.5 %)', Math.abs(burned15 / (total - dry) - 1) <= 0.005, `${burned15.toFixed(3)} kg`);
        check('R15', 'manifest names both the air brakes and the drag model', typeof rb.runManifest.airbrakes === 'string' && rb.runManifest.airbrakes.includes('apogee controller'), (rb.runManifest.airbrakes ?? '').slice(0, 50));
      }
      check(c.row, `${key}: apogee within 10 % of RocketPy on equal inputs`, Math.abs(e) <= 0.1, `${flown.apogeeAltitude.toFixed(1)} m vs ${ref.apogeeAGL.toFixed(1)} m (${(100 * e).toFixed(1)} %), Mach ${(flown.maxMach ?? 0).toFixed(2)} vs ${ref.maxMach.toFixed(2)}`);
    }
  }
} finally { await server.close(); }
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
