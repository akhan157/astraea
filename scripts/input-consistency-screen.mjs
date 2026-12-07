// Coverage-10pct Amendment 2(a): burn-phase log test of documented thrust and mass.
// For every programme flight with a Raven axial accelerometer, compares the measured
// specific force in t0+0.1..t0+0.6 s with T/(m g0) from the documented inputs.
// Usage: node scripts/input-consistency-screen.mjs <dofpro-mirror> <motor-root> [--out file.json]
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const [dataRoot, motorRoot] = argv;
const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : undefined;
const G0 = 9.80665;
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

function axialAccel(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(',');
  const ti = head.indexOf('Time@Axial Accel (Gs)');
  const vi = head.indexOf('Axial Accel (Gs)');
  if (ti < 0 || vi < 0) return null;
  const s = [];
  for (const l of lines.slice(1)) {
    const c = l.split(',');
    const t = Number(c[ti]); const v = Number(c[vi]);
    if (Number.isFinite(t) && Number.isFinite(v) && c[ti] !== '') s.push({ t, v });
  }
  return s.sort((a, b) => a.t - b.t);
}

// MS5-family logger (Trimmed.TXT): ICM (milli-g, +-16 g) and LIS (g, high range); +y is axial.
// The ICM y channel is used unless it saturates (>= 15.5 g) inside the window, then LIS y.
function ms5Axial(text) {
  const icm = []; const lis = [];
  for (const l of text.split(/\r?\n/)) {
    if (l.startsWith('ICM,')) { const c = l.split(',').map((x) => x.trim()); const t = Number(c[2]) * 1e-6; const v = Number(c[6]) / 1000; if (Number.isFinite(t) && Number.isFinite(v)) icm.push({ t, v }); }
    else if (l.startsWith('LIS,')) { const c = l.split(',').map((x) => x.trim()); const t = Number(c[2]) * 1e-6; const v = Number(c[6]); if (Number.isFinite(t) && Number.isFinite(v)) lis.push({ t, v }); }
  }
  return { icm, lis };
}

// Sustained onset: first index whose next 20 samples have median >= thr (single noisy samples ignored).
function onset(a, thr, off = 0) {
  for (let i = 0; i + 20 < a.length; i++) {
    if (a[i].v - off < thr) continue;
    const w = a.slice(i, i + 20).map((s) => s.v - off).sort((x, y) => x - y);
    if ((w[9] + w[10]) / 2 >= thr) return i;
  }
  return -1;
}

function thrustAt(curve, t) {
  if (t <= curve[0].time) return curve[0].time > 0 ? curve[0].thrust * (t / curve[0].time) : curve[0].thrust;
  for (let i = 1; i < curve.length; i++) {
    if (t <= curve[i].time) {
      const a = curve[i - 1]; const b = curve[i];
      return a.thrust + (b.thrust - a.thrust) * (t - a.time) / (b.time - a.time);
    }
  }
  return 0;
}

try {
  const man = await server.ssrLoadModule('/src/validation/programme/manifest.ts');
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const flights = [...man.FLIGHTS, ...(man.UNTOUCHED ?? [])];
  const rows = [];
  for (const f of flights) {
    const af = man.AIRFRAMES.find((a) => a.id === f.airframe);
    const motor = await prog.loadMotor(resolve(motorRoot), f.motor);
    const curve = motor.thrustCurve;
    const text = new TextDecoder('latin1').decode(await readFile(join(resolve(dataRoot), f.log)));
    let acc; let channel = 'Raven axial';
    if (f.format === 'raven-fip') acc = axialAccel(text);
    else {
      const { icm, lis } = ms5Axial(text);
      acc = icm; channel = 'ICM y';
      const k = onset(icm, 1.5);
      if (k >= 0 && icm.some((s) => s.t >= icm[k].t && s.t <= icm[k].t + 0.7 && s.v >= 15.5)) { acc = lis; channel = 'LIS y (ICM saturated)'; }
    }
    if (!acc || acc.length < 50) { rows.push({ id: f.id, airframe: f.airframe, status: f.status, note: 'no axial accelerometer' }); continue; }
    const i0 = onset(acc, 1.5); // provisional before bias
    const pre = acc.filter((s) => s.t < acc[Math.max(i0, 0)].t && s.t >= acc[Math.max(i0, 0)].t - 0.2);
    const bias = pre.length ? pre.reduce((a, s) => a + s.v, 0) / pre.length - 1 : 0;
    const j0 = onset(acc, 1.5, bias);
    const t0 = acc[j0].t;
    const tEnd = Math.min(t0 + 0.6, t0 + motor.burnTime - 0.05);
    const win = acc.filter((s) => s.t >= t0 + 0.1 && s.t <= tEnd);
    // Documented model: impulse-proportional propellant burn.
    const total = motor.totalImpulse;
    const impulseTo = (tau) => { let I = 0; const n = 400; for (let k = 0; k < n; k++) { const a = tau * k / n; const b = tau * (k + 1) / n; I += 0.5 * (thrustAt(curve, a) + thrustAt(curve, b)) * (b - a); } return I; };
    const m0 = af.massKg + motor.totalMass;
    const model = win.map((s) => { const tau = s.t - t0; const m = m0 - motor.propellantMass * Math.min(1, impulseTo(tau) / total); return thrustAt(curve, tau) / (m * G0); });
    const meas = win.map((s) => s.v - bias);
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const r = mean(meas) / mean(model);
    rows.push({ id: f.id, airframe: f.airframe, status: f.status, motor: f.motor, channel, liftoffMassKg: m0, padBiasG: bias, windowS: [t0 + 0.1 - t0, tEnd - t0], nSamples: win.length, measuredG: mean(meas), documentedG: mean(model), ratio: r, fires: Math.abs(r - 1) > 0.10 });
  }
  console.log('| Flight | Status | Motor | Channel | Liftoff kg | Measured g | Documented g | Ratio | Fires |');
  console.log('|---|---|---|---|---:|---:|---:|---:|---|');
  for (const r of rows) {
    if (r.note) { console.log(`| ${r.id} | ${r.status} | — | — | — | — | — | — | ${r.note} |`); continue; }
    console.log(`| ${r.id} | ${r.status} | ${r.motor} | ${r.channel} | ${r.liftoffMassKg.toFixed(3)} | ${r.measuredG.toFixed(2)} | ${r.documentedG.toFixed(2)} | ${r.ratio.toFixed(3)} | ${r.fires ? 'yes' : 'no'} |`);
  }
  if (out) await writeFile(out, JSON.stringify(rows, null, 2) + '\n');
} finally { await server.close(); }
