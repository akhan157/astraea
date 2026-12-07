// Diagnostic: import an .ork through the app parser and print the mass rollup.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const files = process.argv.slice(2).filter((a) => a !== '--');
const root = resolve(new URL('../..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const ork = await server.ssrLoadModule('/src/formats/orkParser.ts');
  const mass = await server.ssrLoadModule('/src/core/mass.ts');
  const losses = await server.ssrLoadModule('/src/formats/importLosses.ts');
  for (const f of files) {
    try {
      const { vehicle, losses: l } = await ork.parseOrkFileWithReport(new Uint8Array(await readFile(f)));
      const r = mass.aggregateVehicleMass(vehicle);
      console.log(`${f.split('/').at(-1)}: ${vehicle.components.length} parts, mass ${(r.totalMass * 1000).toFixed(2)} g, CG ${r.cg.toFixed(5)} m`);
      for (const line of losses.describeImportLosses(l)) console.log(`  - ${line}`);
    } catch (e) { console.log(`${f.split('/').at(-1)}: REFUSED ${e.message}`); }
  }
} finally { await server.close(); }
