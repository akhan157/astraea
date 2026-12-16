// Coverage-10pct criterion 4 + Wave 1 unified 2.1 binary corpus:
// The Flight panel's expected-error band from every reproducible measured flight
// (R40 rebuild + DOFPro programme + scored blind DOFPro flights), for both
// documented site temperature and standard-day (blank site temperature) runs,
// plus a leave-one-airframe-out check of the band's coverage and width.
//
// Usage:
//   node scripts/generate-error-band.mjs <cohort.json> <programme.json> <untouched.json> <predictions-frozen.json> \
//     [--std-day <std-cohort.json> <std-programme.json> <std-untouched.json>]
import { readFile, writeFile } from 'node:fs/promises';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const stdIdx = argv.indexOf('--std-day');
const mainArgs = stdIdx >= 0 ? argv.slice(0, stdIdx) : argv;
const stdArgs = stdIdx >= 0 ? argv.slice(stdIdx + 1) : [];
if (mainArgs.length !== 4 || stdArgs.length !== 3) {
  throw new Error('Usage: node scripts/generate-error-band.mjs <cohort.json> <programme.json> <untouched.json> <predictions-frozen.json> --std-day <std-cohort.json> <std-programme.json> <std-untouched.json>');
}
const [cohortPath, progPath, untouchedPath, frozenPath] = mainArgs;

const read = async (p) => JSON.parse(await readFile(p, 'utf8'));
const SHA_RE = /^[0-9a-f]{64}$/;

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

function computeBand(cohortDoc, progDoc, untDoc, frozenFlights) {
  const cohort = cohortDoc.rows.filter((r) => r.errorPct !== null);
  const prog = progDoc.rows.filter((r) => r.eligible && r.errorPct !== null);
  const unt = untDoc.rows.filter((r) => r.eligible && r.errorPct !== null).map((r) => {
    if (typeof r.maxMach === 'number' && Number.isFinite(r.maxMach)) return r;
    const t = frozenFlights.find((f) => f.id === r.id).table;
    const near = t.reduce((b, x) => (Math.abs(x.padElevationM - r.padElevationM) < Math.abs(b.padElevationM - r.padElevationM) ? x : b));
    return { ...r, maxMach: near.maxMach };
  });
  const flights = [
    ...cohort.map((r) => ({ id: `r40:${r.id}`, src: 'r40', airframe: `r40:${r.airframe}`, err: r.errorPct, mach: r.maxMach, apogee: r.predictedM })),
    ...prog.map((r) => ({ id: `dofpro:${r.id}`, src: 'dofpro', airframe: `dofpro:${r.airframe}`, err: r.errorPct, mach: r.maxMach, apogee: r.predictedGeometricM ?? r.predictedM })),
    ...unt.map((r) => ({ id: `blind:${r.id}`, src: 'blind', airframe: `dofpro:${r.airframe}`, err: r.errorPct, mach: r.maxMach, apogee: r.predictedM })),
  ];
  const regime = (m) => (m < 0.8 ? 'subsonic' : m < 1.5 ? 'transonic' : 'supersonic');
  const perAirframe = (list) => {
    const g = new Map();
    for (const f of list) { const k = `${f.airframe}|${regime(f.mach)}`; g.set(k, [...(g.get(k) ?? []), f]); }
    return [...g.entries()].map(([k, fs]) => ({
      airframe: k.split('|')[0],
      regime: k.split('|')[1],
      n: fs.length,
      mae: fs.reduce((a, f) => a + Math.abs(f.err), 0) / fs.length,
    }));
  };
  const groups = perAirframe(flights);
  const band = {};
  for (const r of ['subsonic', 'transonic', 'supersonic']) {
    const g = groups.filter((x) => x.regime === r);
    band[r] = {
      airframes: g.length,
      flights: g.reduce((a, x) => a + x.n, 0),
      mae: g.reduce((a, x) => a + x.mae, 0) / g.length,
      maximum: Math.max(...g.map((x) => x.mae)),
    };
  }
  let inside = 0; const widths = [];
  const loo = { subsonic: [0, 0], transonic: [0, 0], supersonic: [0, 0] };
  for (const f of flights) {
    const r = regime(f.mach);
    const g = groups.filter((x) => x.regime === r && x.airframe !== f.airframe);
    const b = g.reduce((a, x) => a + x.mae, 0) / g.length;
    const ok = Math.abs(f.err) <= b;
    inside += ok ? 1 : 0; widths.push(2 * b); loo[r][0] += ok ? 1 : 0; loo[r][1] += 1;
  }
  const maxMach = Math.max(...flights.map((f) => f.mach));
  const maxApogee = Math.max(...flights.map((f) => f.apogee));
  return { band: { ...band, maxMach, maxApogee }, flightIds: flights.map((f) => f.id).sort(), flightsCount: flights.length, inside, widths, loo };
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
const main = computeBand(cohortDoc, progDoc, untDoc, frozenDoc.flights);
const std = computeBand(stdCohortDoc, stdProgDoc, stdUntDoc, frozenDoc.flights);
if (JSON.stringify(main.flightIds) !== JSON.stringify(std.flightIds)) {
  throw new Error(`Flight identity mismatch between documented (${main.flightsCount}) and standard-day (${std.flightsCount}) inputs`);
}
console.log(`standard-day: flights ${std.flightsCount}; LOO coverage ${std.inside}/${std.flightsCount} (${(100 * std.inside / std.flightsCount).toFixed(0)} %)`);

const payload = {
  engineSha256,
  ...main.band,
  standardDay: std.band,
};

const ts = `// Generated by scripts/generate-error-band.mjs (coverage-10pct criterion 4 / Wave 1 unified 2.1 binary); do not edit values.
// Every reproducible measured flight: R40 rebuild (RASAero published cohort), DOFPro
// programme flights and the scored blind DOFPro flights; per-airframe mean |apogee
// error| by the flight's own peak-Mach regime, then averaged across airframes.
// Includes both documented site-temperature runs and standard-day (blank temperature) runs.
export const cohortError = ${JSON.stringify(payload, null, 2)} as const;

// Switch here for owner review.
export const cohortErrorOption: 'mae' | 'maximum' = 'mae';
`;
await writeFile('src/console/data/cohortError.generated.ts', ts);
console.log(JSON.stringify(main.band));
console.log(`flights ${main.flightsCount}; leave-one-airframe-out coverage ${main.inside}/${main.flightsCount} (${(100 * main.inside / main.flightsCount).toFixed(0)} %); mean width ±${(main.widths.reduce((a, w) => a + w, 0) / main.widths.length / 2).toFixed(1)} %`);
for (const [r, [i, n]] of Object.entries(main.loo)) console.log(`  ${r}: ${i}/${n}`);
