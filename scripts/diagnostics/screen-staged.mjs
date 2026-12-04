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
  const engine = await core.instantiateEngine(bytes);
  idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
  const r = await bridge.simulateStagedFlight(flight, { launchAltitudeASL: 0, railLength: 1.83, railElevationDeg: 88, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 });
  const aoa = Math.max(...r.telemetry.filter((p) => p.time < r.apogeeTime && p.mach > 0.3).map((p) => Math.abs(p.angleOfAttackDeg ?? 0)));
  console.log(`apogee ${r.apogeeAltitude.toFixed(1)} m  maxMach ${r.maxMach.toFixed(3)}  peak AoA before apogee ${aoa}  ${r.terminationReason}`);
  console.log(r.events.map((e) => `${e.name}@${e.time.toFixed(2)}`).join(', '));
  console.log('telemetry keys', Object.keys(r.telemetry[0]).join(','));
} finally { await server.close(); }
