// Astraea-only screen of a staged ORK (no reference tool run): peak Mach, peak AoA, apogee.
// Usage: node scripts/diagnostics/screen-staged.mjs <file.ork> <motor-root> <motor top> <motor bottom>
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const root = resolve(new URL('../..', import.meta.url).pathname);
const [file, motorRoot, ...names] = process.argv.slice(2);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const ork = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const staging = await server.ssrLoadModule('/src/application/staging.ts');
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const motors = await Promise.all(names.map((n) => prog.loadMotor(motorRoot, n)));
  const { vehicle, stages } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(file)));
  const flight = staging.stagedFromOrk({ ...vehicle, launchSite: { altitudeM: 0 } }, stages, motors);
  if (process.env.DUMP) { const { writeFile } = await import('node:fs/promises'); await writeFile(process.env.DUMP, JSON.stringify({ components: flight[flight.length - 1].vehicle.components })); }
  const engine = await core.instantiateEngine(bytes);
  idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
  const r = await bridge.simulateStagedFlight(flight, { launchAltitudeASL: 0, railLength: 1.83, railElevationDeg: 88, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 });
  const aoa = Math.max(...r.telemetry.filter((p) => p.time < r.apogeeTime && p.mach > 0.3).map((p) => Math.abs(p.angleOfAttackDeg ?? 0)));
  console.log(`apogee ${r.apogeeAltitude.toFixed(1)} m  maxMach ${r.maxMach.toFixed(3)}  peak AoA before apogee ${aoa}  ${r.terminationReason}`);
  console.log(r.events.map((e) => `${e.name}@${e.time.toFixed(2)}`).join(', '));
  if (process.env.SAMPLES) for (const t of [0, 0.328, 0.764, 1.487, 1.767, 1.948, 2.113, 2.324, 2.567, 2.655, 3.039, 3.393, 4.261, 6.358, 9.458, 14.108]) {
    const p = r.telemetry.reduce((a, b) => (Math.abs(b.time - t) < Math.abs(a.time - t) ? b : a));
    const A = Math.PI * 0.0205 ** 2; const cd = p.dynamicPressure > 1 ? p.drag / (p.dynamicPressure * A) : NaN;
    console.log(`t=${p.time.toFixed(3)} v=${p.speed.toFixed(1)} m=${p.mass.toFixed(4)} T=${p.thrust.toFixed(1)} M=${p.mach.toFixed(2)} CD41=${cd.toFixed(3)}`);
  }
} finally { await server.close(); }
