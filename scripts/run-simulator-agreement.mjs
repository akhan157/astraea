// Coverage-10pct criterion 3: Astraea side of SIMULATOR-CASES.md (S1–S7).
// Same .ork (with its overrides), same motor designation, sea level ISA, no
// wind, 1.83 m rail at 88°; geometric apogee. Compares with OpenRocket output.
// Usage: node scripts/run-simulator-agreement.mjs <SimModels dir> <motor-root> <openrocket-cases.txt>
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const [orkDir, motorRoot, orFile] = process.argv.slice(2).filter((a) => a !== '--');
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const CASES = [
  ['S1', 'MiniDX3MinDiamWAvionics.ork', 'G69N'], ['S2', 'StandardMiniDX3WAvionics.ork', 'H128W'],
  ['S3', 'Estes_Top_Shot_Avionics.ork', 'E12'], ['S4', 'ClassAdventurer.ork', 'J510W'],
  ['S5', 'Estes_Emerald_Streak.ork', 'C6'], ['S6', 'DDVulcanite.ork', 'J270W'], ['S7', 'StandardVulcaniteWAvionics.ork', 'H128W'],
];
try {
  const ork = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const man = await server.ssrLoadModule('/src/validation/programme/manifest.ts');
  const eng = await server.ssrLoadModule('/src/formats/engParser.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  man.MOTOR_FILES.J270W = { path: 'motors/AeroTech_J270_07e4.eng', sha256Prefix: '' };
  const orText = await readFile(orFile, 'utf8');
  const orApogee = Object.fromEntries(orText.split('\n').filter((l) => l.startsWith('RESULT')).map((l) => { const f = l.split('\t'); return [f[1], parseFloat(f[3].split('=')[1])]; }));
  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  console.log('| Case | ORK | Motor | OpenRocket m | Astraea m | Ratio − 1 | ≤10 % | Astraea aero path |');
  console.log('|---|---|---|---:|---:|---:|---|---|');
  for (const [id, file, motorKey] of CASES) {
    const motor = await prog.loadMotor(resolve(motorRoot), motorKey);
    const { vehicle } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(join(orkDir, file))));
    const tubes = vehicle.components.map((c) => c.type).lastIndexOf('bodytube');
    vehicle.components = vehicle.components.map((c, i) => (c.type === 'bodytube' ? { ...c, isMotorMount: i === tubes, assignedMotorId: i === tubes ? motor.id : undefined } : c));
    const engine = await core.instantiateEngine(bytes);
    idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
    let r;
    try {
      r = await bridge.simulateFlight({ ...vehicle, launchSite: { altitudeM: 0 } }, motor, { launchAltitudeASL: 0, railLength: 1.83, railElevationDeg: 88, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 });
    } finally { idx.setTestEngine(null); }
    const a = r.apogeeAltitude; const o = orApogee[file];
    const d = a / o - 1;
    const path = String(r.runManifest?.axialDrag ?? '').slice(0, 40);
    console.log(`| ${id} | ${file} | ${motor.id} | ${o.toFixed(1)} | ${a.toFixed(1)} | ${(100 * d).toFixed(1)} % | ${Math.abs(d) <= 0.1 ? 'PASS' : 'FAIL'} | ${path} |`);
  }
} finally { await server.close(); }
