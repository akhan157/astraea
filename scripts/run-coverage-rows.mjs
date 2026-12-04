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
} finally { await server.close(); }
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
