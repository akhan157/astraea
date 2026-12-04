// Build the coverage-10pct R7 supersonic equal-inputs case: Standard Mini DX3 + nose ballast,
// exported with Astraea's own ORK exporter so OpenRocket and Astraea fly the same file.
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const [src, out, ballastKg, motorRoot] = process.argv.slice(2).filter((a) => a !== '--');
const root = resolve(new URL('../..', import.meta.url).pathname);
const s = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const ork = await s.ssrLoadModule('/src/formats/orkParser.ts');
  const stab = await s.ssrLoadModule('/src/aero/barrowman.ts');
  const prog = await s.ssrLoadModule('/src/validation/programme/programme.ts');
  const { vehicle } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(src)));
  const firstTube = vehicle.components.findIndex((c) => c.type === 'bodytube');
  vehicle.components.splice(firstTube + 1, 0, { id: 'ballast', name: 'Nose ballast', type: 'masscomponent', mass: Number(ballastKg), length: 0.03, axialOffset: 0.0, materialId: 'cardboard' });
  const motor = await prog.loadMotor(motorRoot, 'J570W');
  const last = vehicle.components.map((c) => c.type).lastIndexOf('bodytube');
  vehicle.components = vehicle.components.map((c, i) => (c.type === 'bodytube' ? { ...c, isMotorMount: i === last, assignedMotorId: i === last ? motor.id : undefined } : c));
  const st = stab.computeRocketStability(vehicle, motor);
  console.log('stability', JSON.stringify({ margin: st.margin ?? st.stabilityMargin, cp: st.cp, cg: st.cg }));
  await writeFile(out, await ork.exportToOrk(vehicle));
  console.log('wrote', out);
} finally { await s.close(); }
