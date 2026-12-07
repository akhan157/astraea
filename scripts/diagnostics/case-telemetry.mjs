// Diagnostic: run one development case through the production engine and print
// coast telemetry (speed, Mach, drag, mass, effective CD). Development data only.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const [dataRoot, caseId, ...rest] = process.argv.slice(2).filter((a) => a !== '--');
const root = resolve(new URL('../..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const b = await server.ssrLoadModule('/src/validation/development/benchmark.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const engIdx = await server.ssrLoadModule('/src/engine/index.ts');
  const sim = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const spec = b.DEVELOPMENT_CASES.find((c) => c.id === caseId);
  const motorSource = spec.motorSource ? await b.loadInputSource(dataRoot, spec.motorSource) : undefined;
  const data = await b.loadCaseData(dataRoot, spec);
  const input = b.modelInputs(spec, data, motorSource);
  const overrides = rest.length ? JSON.parse(rest[0]) : {};
  if (overrides.vehicle) Object.assign(input.vehicle, overrides.vehicle);
  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engine = await core.instantiateEngine(bytes);
  engIdx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
  const res = await sim.simulateFlight(input.vehicle, input.motor, input.options);
  engIdx.setTestEngine(null);
  const tel = res.telemetry;
  const ref = input.vehicle.referenceDiameter ?? input.vehicle.bodyDiameter ?? input.vehicle.diameter;
  console.log(JSON.stringify({ apogee: res.apogee ?? Math.max(...tel.map((t) => t.altitude)), keys: Object.keys(input.vehicle) }));
  let lastT = -1;
  for (const t of tel) {
    if (t.time - lastT < 0.5 && t.thrust === 0) continue;
    if (t.time - lastT < 0.1) continue;
    if (t.velocity.z < 0) break;
    lastT = t.time;
    console.log([t.time, t.altitude, t.speed, t.mach, t.drag, t.thrust, t.mass, t.dynamicPressure].map((x) => (+x).toFixed(3)).join('\t'));
  }
} finally { await server.close(); }
