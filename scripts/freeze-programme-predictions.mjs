// Freeze predictions for the UNTOUCHED manifest flights without opening their logs.
// Usage: node scripts/freeze-programme-predictions.mjs <dofpro-mirror> <motor-root> [--std-day] <out.json>
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { createServer } from 'vite';
const rawArgs = process.argv.slice(2).filter((a) => a !== '--');
const stdDay = rawArgs.includes('--std-day');
const [dataRoot, motorRoot, out] = rawArgs.filter((a) => a !== '--std-day');
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const p = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const m = await server.ssrLoadModule('/src/validation/programme/manifest.ts');
  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const ELEV = [0, 250, 500, 750, 1000, 1250, 1500];
  const flights = [];
  for (const f of m.UNTOUCHED) {
    const entry = stdDay ? { ...f, tempC: undefined } : f;
    const table = [];
    for (const e of ELEV) table.push({ padElevationM: e, ...(await p.predictAt(resolve(dataRoot), resolve(motorRoot), bytes, entry, e)) });
    flights.push({ ...entry, table });
    console.log(f.id, table.map((t) => `${t.padElevationM} m: ${t.indicatedM.toFixed(1)}`).join(' | '));
  }
  const doc = {
    schema: 'coverage-10pct-frozen-predictions-v1', frozenAt: new Date().toISOString(),
    codeCommit: execSync('git rev-parse HEAD', { cwd: root }).toString().trim(),
    engineSha256: createHash('sha256').update(bytes).digest('hex'),
    temperatureMode: stdDay ? 'standard-day' : 'documented',
    rule: 'Prediction = linear interpolation of indicatedM in padElevationM at the pressure altitude of the logged pad pressure; logs opened only after this file is committed.',
    flights,
  };
  await writeFile(out, JSON.stringify(doc, null, 1) + '\n');
} finally { await server.close(); }
