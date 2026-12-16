// Collegiate 1.0 Track 2 + Wave 1 unified 2.1 binary corpus:
// Calibrated apogee prediction interval (both documented site temperature and
// standard-day / blank site temperature).
//
// Method (declared before the coverage below was computed): split-conformal
// prediction with leave-one-airframe-out (LOAO) calibration on the SIGNED
// apogee errors of every reproducible measured flight (the same 61 flights as
// generate-error-band.mjs). Each airframe gets equal total weight (1/n per
// flight), so an airframe with many flights does not dominate. The interval is
// the weighted 5th..95th percentile of the residuals e = 100*(pred/meas - 1),
// inverted onto the nominal prediction: [pred/(1+q95/100), pred/(1+q05/100)].
//
// Usage:
//   node scripts/generate-prediction-interval.mjs <r40.json> <programme.json> <untouched.json> <PREDICTIONS-FROZEN.json> \
//     [--std-day <std-r40.json> <std-programme.json> <std-untouched.json>]
import { readFile, writeFile } from 'node:fs/promises';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const stdIdx = argv.indexOf('--std-day');
const mainArgs = stdIdx >= 0 ? argv.slice(0, stdIdx) : argv;
const stdArgs = stdIdx >= 0 ? argv.slice(stdIdx + 1) : [];
if (mainArgs.length !== 4 || stdArgs.length !== 3) {
  throw new Error('Usage: node scripts/generate-prediction-interval.mjs <r40.json> <programme.json> <untouched.json> <PREDICTIONS-FROZEN.json> --std-day <std-r40.json> <std-programme.json> <std-untouched.json>');
}
const [cohortPath, progPath, untouchedPath, frozenPath] = mainArgs;

const read = async (p) => JSON.parse(await readFile(p, 'utf8'));
const SHA_RE = /^[0-9a-f]{64}$/;
const LO = 5, HI = 95;

function assertUnifiedProvenance(docs, labels) {
  const shas = docs.map((d, i) => {
    if (typeof d.engineSha256 !== 'string' || !SHA_RE.test(d.engineSha256)) {
      throw new Error(`${labels[i]} is missing a valid 64-hex engineSha256`);
    }
    return d.engineSha256;
  });
  const first = shas[0];
  for (let i = 1; i < shas.length; i++) {
    if (shas[i] !== first) {
      throw new Error(`Mixed engineSha256 across inputs: ${labels[0]}=${first.slice(0, 12)} vs ${labels[i]}=${shas[i].slice(0, 12)}`);
    }
  }
  return first;
}

function weighted(list) {
  const n = new Map();
  for (const f of list) n.set(f.airframe, (n.get(f.airframe) ?? 0) + 1);
  return list.map((f) => ({ v: f.err, w: 1 / n.get(f.airframe) })).sort((a, b) => a.v - b.v);
}

function quantile(ws, p) {
  const total = ws.reduce((a, x) => a + x.w, 0);
  let acc = 0;
  for (const x of ws) { acc += x.w; if (acc / total >= p / 100 - 1e-12) return x.v; }
  return ws[ws.length - 1].v;
}

function computeInterval(cohortDoc, progDoc, untDoc, frozenFlights) {
  const cohort = cohortDoc.rows.filter((r) => r.errorPct !== null);
  const prog = progDoc.rows.filter((r) => r.eligible && r.errorPct !== null);
  const unt = untDoc.rows.filter((r) => r.eligible && r.errorPct !== null).map((r) => {
    if (typeof r.maxMach === 'number' && Number.isFinite(r.maxMach)) return r;
    const t = frozenFlights.find((f) => f.id === r.id).table;
    const near = t.reduce((b, x) => (Math.abs(x.padElevationM - r.padElevationM) < Math.abs(b.padElevationM - r.padElevationM) ? x : b));
    return { ...r, maxMach: near.maxMach };
  });
  const flights = [
    ...cohort.map((r) => ({ id: `r40:${r.id}`, airframe: `r40:${r.airframe}`, err: r.errorPct, mach: r.maxMach })),
    ...prog.map((r) => ({ id: `dofpro:${r.id}`, airframe: `dofpro:${r.airframe}`, err: r.errorPct, mach: r.maxMach })),
    ...unt.map((r) => ({ id: `blind:${r.id}`, airframe: `dofpro:${r.airframe}`, err: r.errorPct, mach: r.maxMach })),
  ];
  const full = weighted(flights);
  const q = { lo: quantile(full, LO), hi: quantile(full, HI), median: quantile(full, 50) };
  let inside = 0; const widths = []; const byRegime = {};
  const regime = (m) => (m < 0.8 ? 'subsonic' : m < 1.5 ? 'transonic' : 'supersonic');
  const airframesInside = new Map();
  for (const f of flights) {
    const ws = weighted(flights.filter((g) => g.airframe !== f.airframe));
    const lo = quantile(ws, LO), hi = quantile(ws, HI);
    const ok = f.err >= lo && f.err <= hi;
    inside += ok ? 1 : 0; widths.push(hi - lo);
    const r = regime(f.mach); byRegime[r] ??= [0, 0]; byRegime[r][0] += ok ? 1 : 0; byRegime[r][1] += 1;
    const a = airframesInside.get(f.airframe) ?? [0, 0]; a[0] += ok ? 1 : 0; a[1] += 1; airframesInside.set(f.airframe, a);
  }
  const afCov = [...airframesInside.values()].reduce((s, [i, n]) => s + i / n, 0) / airframesInside.size;
  return {
    flightIds: flights.map((f) => f.id).sort(),
    interval: {
      method: 'split-conformal, leave-one-airframe-out, airframe-weighted signed residuals, 5-95 %',
      flights: flights.length,
      airframes: airframesInside.size,
      q05Pct: q.lo,
      q50Pct: q.median,
      q95Pct: q.hi,
      looCoverageFlights: inside / flights.length,
      looCoverageAirframeWeighted: afCov,
      meanLooWidthPct: widths.reduce((a, w) => a + w, 0) / widths.length,
      byRegime: Object.fromEntries(Object.entries(byRegime).map(([k, [i, n]]) => [k, { inside: i, flights: n }])),
    },
  };
}

const cohortDoc = await read(cohortPath);
const progDoc = await read(progPath);
const untDoc = await read(untouchedPath);
const frozenDoc = await read(frozenPath);
const [stdCohortDoc, stdProgDoc, stdUntDoc] = await Promise.all(stdArgs.map(read));

const engineSha256 = assertUnifiedProvenance(
  [cohortDoc, progDoc, untDoc, stdCohortDoc, stdProgDoc, stdUntDoc],
  ['cohort', 'programme', 'untouched', 'std-cohort', 'std-programme', 'std-untouched'],
);
const main = computeInterval(cohortDoc, progDoc, untDoc, frozenDoc.flights);
const std = computeInterval(stdCohortDoc, stdProgDoc, stdUntDoc, frozenDoc.flights);
if (JSON.stringify(main.flightIds) !== JSON.stringify(std.flightIds)) {
  throw new Error(`Flight identity mismatch between documented (${main.interval.flights}) and standard-day (${std.interval.flights}) inputs`);
}

const result = {
  engineSha256,
  ...main.interval,
  standardDay: std.interval,
};

const ts = `// Generated by scripts/generate-prediction-interval.mjs (collegiate 1.0 Track 2 / Wave 1 unified 2.1 binary); do not edit values.
// Calibrated apogee prediction interval: split-conformal, leave-one-airframe-out,
// airframe-weighted signed residuals of ${result.flights} measured flights (${result.airframes} airframes).
// Includes both documented site-temperature runs and standard-day (blank temperature) runs.
// Development data (the model was chosen on these flights); not a blind result.
export const predictionInterval = ${JSON.stringify(result, null, 2)} as const;
`;
await writeFile('src/console/data/predictionInterval.generated.ts', ts);
console.log(JSON.stringify(result, null, 2));
