// Coverage-10pct: fly a private cohort manifest (e.g. the R40 rebuild) through
// the production engine. The manifest and its sources stay outside git.
// Each entry: { id, airframe, status, vehicle, motorEng, dryMassKg, dryCgM,
//   site:{altitudeM,temperatureC}, rail:{lengthM,elevationDeg}, windMs,
//   measuredApogeeM, rasaeroPredictedM }. Optional atmosphereTable: [[z m ASL, p Pa, T K], ...]
//   (a measured sounding column) replaces the flight air for that entry.
// Usage: node scripts/run-cohort-benchmark.mjs <cohort.json> [--out results.json]
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'vite';
const argv = process.argv.slice(2).filter((a) => a !== '--');
const manifestPath = argv[0]; const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : undefined;
const stdDay = argv.includes('--std-day');
// Diagnostic: --dump <dir> writes each flight's telemetry and run manifest to <dir>/<id>.json.
const dumpDir = argv.includes('--dump') ? argv[argv.indexOf('--dump') + 1] : undefined;
const root = resolve(new URL('..', import.meta.url).pathname);
const server = await createServer({ configFile: join(root, 'vite.config.ts'), root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const eng = await server.ssrLoadModule('/src/formats/engParser.ts');
  const recon = await server.ssrLoadModule('/src/validation/development/dofproVehicles.ts');
  const prog = await server.ssrLoadModule('/src/validation/programme/programme.ts');
  const core = await server.ssrLoadModule('/src/engine/core.ts');
  const idx = await server.ssrLoadModule('/src/engine/index.ts');
  const bridge = await server.ssrLoadModule('/src/tauri/bridge.ts');
  const bytes = new Uint8Array(await readFile(join(root, 'src/engine/astraea_engine.wasm')));
  const engineSha = createHash('sha256').update(bytes).digest('hex');
  const cohort = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
  const rows = [];
  for (const e of cohort) {
    const row = { id: e.id, airframe: e.airframe, status: e.status, motor: e.motorDesignation, measuredM: e.measuredApogeeM, rasaeroM: e.rasaeroPredictedM, predictedM: null, errorPct: null, rasaeroErrorPct: 100 * (e.rasaeroPredictedM / e.measuredApogeeM - 1), maxMach: null, eligible: true, reasons: [], aeroPath: '' };
    try {
      // RASP implies a (0, 0) start; a nonzero thrust written at t = 0 is an
      // instant step, so it is moved to t = 1 ms (impulse change < 0.1 %).
      const lines = e.motorEng.trim().split(/\r?\n/);
      const first = lines[1]?.trim().split(/\s+/).map(Number);
      if (first && first[0] === 0 && first[1] > 0) { lines[1] = `0.001 ${first[1]}`; row.reasons.push('first curve point moved from t = 0 to 1 ms'); }
      const motor = eng.parseRaspEng(lines.join('\n') + '\n');
      // Mass comes from the documented aggregate, so shells are massless; a zero
      // wall becomes a nominal 0.05 mm wall (aero uses only outer geometry).
      const comps = e.vehicle.components.map(({ noseStationM, ...c }) => ({ ...c, materialId: 'cardboard', massOverride: 1e-6, ...(c.type === 'nosecone' || c.type === 'transition' ? { isHollow: false, wallThickness: 0.00005 } : {}), ...(c.type === 'bodytube' && !(c.innerDiameter < c.outerDiameter) ? { innerDiameter: c.outerDiameter - 0.0001 } : {}) }));
      const last = comps.map((c) => c.type).lastIndexOf('bodytube');
      const shell = { ...e.vehicle, id: e.id, components: comps.map((c, i) => (c.type === 'bodytube' ? { ...c, isMotorMount: i === last, assignedMotorId: i === last ? motor.id : undefined } : c)) };
      const vehicle = recon.reconcileStageAggregate(shell, { massKg: e.dryMassKg, cgM: e.dryCgM }).vehicle;
      const engine = await core.instantiateEngine(bytes);
      idx.setTestEngine(async (cmd, args) => engine.call(cmd, args));
      let r;
      try {
        r = await bridge.simulateFlight({ ...vehicle, launchSite: { altitudeM: e.site.altitudeM, ...(!stdDay && e.site.temperatureC !== undefined ? { temperatureC: e.site.temperatureC } : {}) } }, motor, {
          launchAltitudeASL: e.site.altitudeM, railLength: e.rail.lengthM, railElevationDeg: e.rail.elevationDeg, railAzimuthDeg: 0,
          windSpeedSurface: e.windMs, windAzimuthDeg: 0, mainDeployAltitudeAGL: 300,
          ...(e.atmosphereTable ? { atmosphereTable: e.atmosphereTable } : {}),
        });
      } finally { idx.setTestEngine(null); }
      if (dumpDir) await writeFile(join(resolve(dumpDir), `${e.id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`), JSON.stringify({ runManifest: r.runManifest, telemetry: r.telemetry.map((p) => ({ t: p.time, mach: p.mach, alt: p.altitude, thrust: p.thrust, drag: p.drag, mass: p.mass, q: p.dynamicPressure, speed: p.speed })) }));
      row.predictedM = r.apogeeAltitude; row.maxMach = r.maxMach ?? null;
      row.errorPct = 100 * (r.apogeeAltitude / e.measuredApogeeM - 1);
      row.aeroPath = String(r.runManifest?.axialDrag ?? '');
    } catch (err) { row.eligible = false; row.reasons.push(`run failed: ${err.message}`); }
    rows.push(row);
  }
  const fmt = (x, d = 1) => (x === null || x === undefined ? '—' : x.toFixed(d));
  console.log(`engine ${engineSha.slice(0, 16)}`);
  console.log('| Flight | Airframe | Motor | Measured m | Astraea m | Error % | RASAero error % | Mach | Drag | Notes |');
  console.log('|---|---|---|---:|---:|---:|---:|---:|---|---|');
  for (const r of rows) console.log(`| ${r.id} | ${r.airframe} | ${r.motor} | ${fmt(r.measuredM, 0)} | ${fmt(r.predictedM, 0)} | ${fmt(r.errorPct)} | ${fmt(r.rasaeroErrorPct)} | ${fmt(r.maxMach, 2)} | ${r.aeroPath.startsWith('calibrated') ? 'calibrated' : r.aeroPath.startsWith('legacy') ? 'legacy' : '—'} | ${r.reasons.join('; ')} |`);
  const sum = prog.summarise(rows);
  console.log('\n| Airframe | n | MAPE % | Median signed % | Scatter floor % | Bar % | Pass |');
  console.log('|---|---:|---:|---:|---:|---:|---|');
  for (const s of sum) console.log(`| ${s.airframe} | ${s.n} | ${fmt(s.mape)} | ${fmt(s.medianSigned)} | ${fmt(s.scatterFloorPct)} | ${fmt(prog.passBar(s.scatterFloorPct))} | ${s.mape <= prog.passBar(s.scatterFloorPct) ? 'PASS' : 'FAIL'} |`);
  const ok = rows.filter((r) => r.errorPct !== null);
  const mae = ok.reduce((a, r) => a + Math.abs(r.errorPct), 0) / ok.length;
  const rmae = ok.reduce((a, r) => a + Math.abs(r.rasaeroErrorPct), 0) / ok.length;
  console.log(`\nFlights ${ok.length}/${rows.length}; Astraea mean |error| ${fmt(mae)} % (${ok.filter((r) => Math.abs(r.errorPct) <= 10).length} within 10 %); RASAero II on the same flights ${fmt(rmae)} %.`);
  if (out) await writeFile(out, JSON.stringify({ engineSha256: engineSha, temperatureMode: stdDay ? 'standard-day' : 'documented', rows, summary: sum }, null, 2) + '\n');
} finally { await server.close(); }
