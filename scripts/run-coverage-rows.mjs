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
  const fly = async (vehicle, motor) => {
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    try {
      return await bridge.simulateFlight({ ...vehicle, launchSite: { altitudeM: 0 } }, motor, { launchAltitudeASL: 0, railLength: 1.83, railElevationDeg: 88, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 });
    } finally { idx.setTestEngine(null); }
  };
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
  const d = Math.abs(a.apogeeAltitude / b.apogeeAltitude - 1);
  check('R9', 'symmetric cluster = single motor with N× thrust and mass (≤0.5 %)', d <= 0.005, `${a.apogeeAltitude.toFixed(2)} m vs ${b.apogeeAltitude.toFixed(2)} m (${(100 * d).toFixed(4)} %)`);
  const single = await fly(await load('StandardMiniDX3WAvionics.ork', c6), c6);
  check('R9', 'cluster changes the flight (sanity)', a.apogeeAltitude > single.apogeeAltitude, `2×C6 ${a.apogeeAltitude.toFixed(1)} m > 1×C6 ${single.apogeeAltitude.toFixed(1)} m`);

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
    const withB = await flyAt({ ...base, airbrakes: { refAreaM2: area, levels, machs, cd, schedule, overrideAirframeDrag: true } });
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
} finally { await server.close(); }
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
