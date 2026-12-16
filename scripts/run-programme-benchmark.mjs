// Coverage-10pct criterion-2 benchmark. Raw inputs stay outside git.
// Usage: node scripts/run-programme-benchmark.mjs <dofpro-mirror> <motor-root> [--std-day] [--out file.json] [filter...]
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const argv = process.argv.slice(2).filter((a) => a !== '--');
const [dataRoot, motorRoot, ...rest] = argv;
let out; let stdDay = false; const only = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--out') out = rest[++i];
  else if (rest[i] === '--std-day') stdDay = true;
  else only.push(rest[i]);
}
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const p = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const m = await server.ssrLoadModule('/src/validation/programme/manifest.ts');
  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha = createHash('sha256').update(bytes).digest('hex');
  let rows;
  if (stdDay) {
    const selected = only.length ? m.FLIGHTS.filter((f) => only.some((tok) => f.id.includes(tok) || f.airframe.includes(tok))) : m.FLIGHTS;
    rows = [];
    for (const f of selected) rows.push(await p.runFlight(resolve(dataRoot), resolve(motorRoot), bytes, { ...f, tempC: undefined }));
  } else {
    rows = await p.runAll(resolve(dataRoot), resolve(motorRoot), bytes, only);
  }
  const fmt = (x, d = 1) => (x === null || x === undefined ? '—' : x.toFixed(d));
  console.log(`engine ${engineSha.slice(0, 16)}`);
  console.log('| Flight | Status | Measured m | Predicted m | Error % | Mach | Eligible | Notes |');
  console.log('|---|---|---:|---:|---:|---:|---|---|');
  for (const r of rows) console.log(`| ${r.id} | ${r.status} | ${fmt(r.measuredM)} | ${fmt(r.predictedM)} | ${fmt(r.errorPct)} | ${fmt(r.maxMach, 2)} | ${r.eligible ? 'yes' : 'no'} | ${r.reasons.join('; ')}${r.aeroPath.startsWith('legacy') ? ' legacy drag' : ''} |`);
  console.log('\n| Airframe | n | Status | MAPE % | Median signed % | Within ±10 % | Scatter floor % | Bar % | Pass |');
  console.log('|---|---:|---|---:|---:|---:|---:|---:|---|');
  const sum = p.summarise(rows);
  for (const s of sum) console.log(`| ${s.airframe} | ${s.n} | ${s.statuses} | ${fmt(s.mape)} | ${fmt(s.medianSigned)} | ${s.within10}/${s.n} | ${fmt(s.scatterFloorPct)} | ${fmt(p.passBar(s.scatterFloorPct))} | ${s.mape <= p.passBar(s.scatterFloorPct) ? 'PASS' : 'FAIL'} |`);
  if (out) await writeFile(out, JSON.stringify({ engineSha256: engineSha, temperatureMode: stdDay ? 'standard-day' : 'documented', rows, summary: sum }, null, 2) + '\n');
} finally { await server.close(); }
