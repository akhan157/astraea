// Coverage-10pct criterion 3: the calibrated method (the flight drag model) against
// NASA TN D-4013/4014 ARCAS, at the tunnel Reynolds number (9.8e6 per m), base-free CA
// and CP in % body length, per METRICS §2 bands. Needs the arcas_aero example built.
// Usage: node scripts/score-arcas-calibrated.mjs
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'vite';
// The tunnel models were tripped (TN D-4013: No. 120 grit near the nose and each fin
// leading edge), so friction is fully turbulent; --smooth reproduces the first record.
const TRIPPED = !process.argv.includes('--smooth');
const root = resolve(new URL('..', import.meta.url).pathname);
const s = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const av = await s.ssrLoadModule('/src/validation/arcas/arcas-vehicle.ts');
  const meas = await s.ssrLoadModule('/src/validation/arcas/measured-arcas.ts');
  const cond = await s.ssrLoadModule('/src/validation/arcas/arcas-test-conditions.ts');
  const rows = meas.MEASURED_ARCAS_CSV.trim().split('\n').slice(1).map((l) => l.split(','));
  const rePerFt = cond.ARCAS_TUNNEL_REYNOLDS_PER_METER * 0.3048;
  const bin = join(root, 'crates/astraea-core/target/debug/examples/arcas_aero');
  const band = (m) => (m < 0.9 ? 'subsonic' : m < 1.5 ? 'transonic' : 'supersonic');
  const TOL = { CA: { subsonic: 10, transonic: 15, supersonic: 15 }, CP: 5 };
  const out = {};
  for (const [name, v, lenIn] of [['ARCAS-short', av.ARCAS_SHORT, av.ARCAS_TOTAL_LENGTH_SHORT_IN], ['ARCAS-long', av.ARCAS_LONG, av.ARCAS_TOTAL_LENGTH_LONG_IN]]) {
    const mine = rows.filter((r) => r[0] === name);
    const machs = [...new Set(mine.map((r) => +r[2]))].filter((m) => m <= 4.0).sort((a, b) => a - b);
    const f = join(tmpdir(), `${name}.json`);
    await writeFile(f, JSON.stringify({ components: v.components, ...(TRIPPED ? { forceTurbulentFlow: true } : {}) }));
    const res = JSON.parse(execFileSync(bin, ['--calibrated', String(rePerFt), machs.join(','), f]).toString()).calibrated;
    const at = (m) => res.find((r) => Math.abs(r.mach - m) < 1e-9);
    const acc = {};
    for (const [, q, mach, val] of mine) {
      const m = +mach; const p = at(m); if (!p || (q !== 'CAcorr' && q !== 'CP')) continue;
      const key = `${q === 'CAcorr' ? 'CA' : 'CP'} ${band(m)}`;
      const err = q === 'CAcorr' ? 100 * Math.abs(p.ca_no_base / +val - 1) : Math.abs(100 * p.cp_in / lenIn - +val);
      (acc[key] ??= []).push({ m, meas: +val, model: q === 'CAcorr' ? p.ca_no_base : 100 * p.cp_in / lenIn, err });
    }
    out[name] = acc;
    for (const [key, list] of Object.entries(acc)) {
      const mae = list.reduce((a, x) => a + x.err, 0) / list.length;
      const [q, b] = key.split(' ');
      const tol = q === 'CA' ? TOL.CA[b] : TOL.CP;
      console.log(`${name.padEnd(12)} ${key.padEnd(15)} n=${list.length} MAE ${mae.toFixed(1)}${q === 'CA' ? ' %' : ' pp'} (bar ${tol}) ${mae <= tol ? 'PASS' : 'FAIL'}   ${list.map((x) => `M${x.m}:${x.model.toFixed(3)}/${x.meas}`).join(' ')}`);
    }
  }
  await writeFile(join(root, '.arcas-calibrated.json'), JSON.stringify(out, null, 1));
} finally { await s.close(); }
