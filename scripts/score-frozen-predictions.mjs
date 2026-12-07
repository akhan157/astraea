// Open the untouched logs once, extract per METRICS §1, score against PREDICTIONS-FROZEN.json.
// Usage: node scripts/score-frozen-predictions.mjs <dofpro-mirror> <frozen.json> <out.json>
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
const [dataRoot, frozenPath, out] = process.argv.slice(2).filter((a) => a !== '--');
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const p = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const frozen = JSON.parse(await readFile(frozenPath, 'utf8'));
  const rows = [];
  for (const f of frozen.flights) {
    const m = await p.measure(resolve(dataRoot), f);
    let predicted = null; let elevation = null;
    if (m.padPressurePa !== null) {
      elevation = 44330.77 * (1 - (m.padPressurePa / 101325) ** 0.190263);
      const t = f.table; const e = Math.min(Math.max(elevation, t[0].padElevationM), t.at(-1).padElevationM);
      const k = Math.min(t.length - 2, Math.max(0, t.findIndex((x) => x.padElevationM > e) - 1));
      const a = t[k], b = t[k + 1];
      predicted = a.indicatedM + (b.indicatedM - a.indicatedM) * (e - a.padElevationM) / (b.padElevationM - a.padElevationM);
    }
    const errorPct = m.apogeeM !== null && predicted !== null ? 100 * (predicted / m.apogeeM - 1) : null;
    rows.push({ id: f.id, airframe: f.airframe, status: 'U', motor: f.motor, padElevationM: elevation, measuredM: m.apogeeM, predictedM: predicted, errorPct, eligible: m.eligible, reasons: m.reasons });
    console.log(`| ${f.id} | ${f.motor} | ${elevation?.toFixed(0) ?? '—'} | ${m.apogeeM?.toFixed(1) ?? '—'} | ${predicted?.toFixed(1) ?? '—'} | ${errorPct?.toFixed(1) ?? '—'} | ${m.eligible ? 'yes' : 'no'} | ${m.reasons.join('; ')} |`);
  }
  for (const s of p.summarise(rows)) console.log(`SUMMARY ${s.airframe} n=${s.n} MAPE ${s.mape.toFixed(1)} median ${s.medianSigned.toFixed(1)} floor ${s.scatterFloorPct.toFixed(1)} bar ${p.passBar(s.scatterFloorPct).toFixed(1)} ${s.mape <= p.passBar(s.scatterFloorPct) ? 'PASS' : 'FAIL'}`);
  await writeFile(out, JSON.stringify({ frozenCommitRule: frozen.rule, codeCommit: frozen.codeCommit, engineSha256: frozen.engineSha256, rows }, null, 1) + '\n');
} finally { await server.close(); }
