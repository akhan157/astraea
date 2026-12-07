// Diagnostic: calibrated-method base-free CA for ARCAS-short with and without fins
// (tripped, tunnel Reynolds number), to split body and fin contributions.
// Usage: node scripts/diagnostics/arcas-split.mjs
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'vite';
const root = resolve(new URL('../..', import.meta.url).pathname);
const s = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const av = await s.ssrLoadModule('/src/validation/arcas/arcas-vehicle.ts');
  const cond = await s.ssrLoadModule('/src/validation/arcas/arcas-test-conditions.ts');
  const rePerFt = cond.ARCAS_TUNNEL_REYNOLDS_PER_METER * 0.3048;
  const bin = join(root, 'crates/astraea-core/target/debug/examples/arcas_aero');
  const machs = [0.6, 0.8, 0.9, 0.95, 1.0, 1.05, 1.1, 1.2, 1.5];
  for (const [body, v] of [['short', av.ARCAS_SHORT], ['long', av.ARCAS_LONG]]) for (const [tag0, comps] of [['fins on', v.components], ['fins off', v.components.filter((c) => c.type !== 'trapezoidfinset')]]) {
    const tag = `${body} ${tag0}`;
    const f = join(tmpdir(), `arcas-${tag.replaceAll(' ', '')}.json`);
    await writeFile(f, JSON.stringify({ components: comps, forceTurbulentFlow: true }));
    const res = JSON.parse(execFileSync(bin, ['--calibrated', String(rePerFt), machs.join(','), f]).toString()).calibrated;
    console.log(tag.padEnd(15), res.map((r) => `M${r.mach}:${r.ca_no_base.toFixed(3)}(b${r.base.toFixed(3)})`).join(' '));
  }
} finally { await s.close(); }
