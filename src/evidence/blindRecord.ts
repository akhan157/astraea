/**
 * The audited B15–B27 blind record and every public statement derived from
 * it. The workstation (Model & evidence status), docs/accuracy.md, README.md
 * and the landing page all render their numbers from this module, so the
 * claim cannot drift from the record or from its own arithmetic.
 *
 * `src/evidence/publishedClaims.test.ts` checks the arithmetic, membership
 * and exclusions, and that each published surface carries the generated text.
 * Rewrite the published blocks with `pnpm evidence:sync`.
 */
import recordJson from './records/collegiate-b15-b27.v1.json';

export type EligibilityDecision = 'selected' | 'disputed' | 'excluded' | 'miss' | 'out-of-scope';

export interface BlindFlight {
  id: string;
  /** Short public name when a vehicle flew more than once, e.g. `B25 DM3`. */
  label?: string;
  vehicle: string;
  cohort: string;
  engine: string;
  motor: 'composite-hpr' | 'black-powder-lpr';
  peakMach: number;
  predictedM: number;
  interval90M: [number, number];
  original: { measuredM: number | null; errorPct: number | null; insideInterval90: boolean | null; note?: string };
  audited: { measuredM: [number, number]; errorPct: [number, number]; insideInterval90: boolean; measurement: string; alternates?: { measurement: string; errorPct: number }[] };
  postFix?: { engine: string; errorPct: number; blind: boolean; note: string };
  eligibility: { decision: EligibilityDecision; timing: string; reason: string };
}

export interface BlindVehicle { id: string; name: string; source: string; flights: string[] }
export interface BlindCohort { id: string; frozenCommit: string; unsealCommit?: string; engine: string; scoresFile: string; originalGate: 'PASS' | 'FAIL'; originalGateNote: string }
export interface BlindEngine { label: string; sha256: string; commit: string; note: string }

export interface BlindRecord {
  schema: string;
  id: string;
  recordVersion: string;
  updated: string;
  withinPct: number;
  transonicMachMin: number;
  engines: Record<string, BlindEngine>;
  cohorts: BlindCohort[];
  vehicles: BlindVehicle[];
  flights: BlindFlight[];
}

export const BLIND_RECORD = recordJson as unknown as BlindRecord;
export const BLIND_RECORD_PATH = 'src/evidence/records/collegiate-b15-b27.v1.json';

const lo = (r: readonly [number, number]) => Math.min(r[0], r[1]);
const hi = (r: readonly [number, number]) => Math.max(r[0], r[1]);
const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

export interface SubsetStats {
  ids: string[];
  n: number;
  /** Flights whose whole audited error range is within ±withinPct. */
  within: number;
  inside90: number;
  meanErrorPct: [number, number];
  maxAbsErrorPct: number;
  machRange: [number, number];
  sources: string[];
  /** Flights whose audited reading is a range, so the mean is a range too. */
  rangedIds: string[];
}

export function subsetStats(record: BlindRecord, flights: readonly BlindFlight[]): SubsetStats {
  const vehicles = new Map(record.vehicles.map((v) => [v.id, v]));
  return {
    ids: flights.map((f) => f.id),
    n: flights.length,
    within: flights.filter((f) => Math.max(Math.abs(lo(f.audited.errorPct)), Math.abs(hi(f.audited.errorPct))) <= record.withinPct).length,
    inside90: flights.filter((f) => f.audited.insideInterval90).length,
    meanErrorPct: [mean(flights.map((f) => lo(f.audited.errorPct))), mean(flights.map((f) => hi(f.audited.errorPct)))],
    maxAbsErrorPct: Math.max(...flights.map((f) => Math.max(Math.abs(f.audited.errorPct[0]), Math.abs(f.audited.errorPct[1])))),
    machRange: [Math.min(...flights.map((f) => f.peakMach)), Math.max(...flights.map((f) => f.peakMach))],
    sources: [...new Set(flights.map((f) => vehicles.get(f.vehicle)?.source ?? f.vehicle))],
    rangedIds: flights.filter((f) => f.audited.errorPct[0] !== f.audited.errorPct[1]).map((f) => f.vehicle),
  };
}

export interface BlindSummary {
  vehicles: number;
  flights: number;
  selected: SubsetStats;
  transonic: SubsetStats;
  /** Selected flights plus clean composite-motor misses retained in the denominator. */
  withMisses: SubsetStats;
  misses: BlindFlight[];
  disputed: BlindFlight[];
  excluded: BlindFlight[];
  outOfScope: BlindFlight[];
  failedCohorts: string[];
  passedCohorts: string[];
  engines: string[];
}

export function summarizeBlindRecord(record: BlindRecord = BLIND_RECORD): BlindSummary {
  const by = (d: EligibilityDecision) => record.flights.filter((f) => f.eligibility.decision === d);
  const selected = by('selected');
  const misses = by('miss');
  return {
    vehicles: record.vehicles.length,
    flights: record.flights.length,
    selected: subsetStats(record, selected),
    transonic: subsetStats(record, selected.filter((f) => f.peakMach >= record.transonicMachMin)),
    withMisses: subsetStats(record, [...selected, ...misses]),
    misses,
    disputed: by('disputed'),
    excluded: by('excluded'),
    outOfScope: by('out-of-scope'),
    failedCohorts: record.cohorts.filter((c) => c.originalGate === 'FAIL').map((c) => c.id),
    passedCohorts: record.cohorts.filter((c) => c.originalGate === 'PASS').map((c) => c.id),
    engines: [...new Set(selected.map((f) => f.engine))],
  };
}

/* ───────────── wording ───────────── */

const MINUS = '\u2212';
/** Signed percent with a typographic minus, e.g. `+2.41%`, `−6.51%`. */
export function signedPct(v: number, digits = 2): string {
  const s = Math.abs(v).toFixed(digits);
  return `${v < 0 && Number(s) !== 0 ? MINUS : '+'}${s}%`;
}
const machText = (v: number) => v.toFixed(2);
const absCeil1 = (v: number) => (Math.ceil(v * 10 - 1e-9) / 10).toFixed(1);
const cohortName = (id: string) => id.replace(/-/g, '–');
const flightLabel = (f: BlindFlight) => f.label ?? f.vehicle;
const listAnd = (xs: readonly string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n: number) => words[n] ?? String(n);

const DEVELOPMENT_BODY = 'apogee error averaged 5.6% across 20 published rockets (18 of 20 within 10%) with site temperature set and the nozzle exit set where the design has one, 5.9% (16 of 20) with them blank (development data).';
const SCOPE_TAIL = 'Shapes it cannot model use legacy drag, which lacks a clean blind comparison on those shapes. Engineering design tool — not flight approval.';

/** The blind-cohort sentences, shared by every surface. */
export function blindClaim(sum: BlindSummary = summarizeBlindRecord(), record: BlindRecord = BLIND_RECORD): string {
  const s = sum.selected;
  const t = sum.transonic;
  const m = sum.withMisses;
  const miss = sum.misses[0];
  const missText = miss === undefined ? '' : ` Counting the ${flightLabel(miss)} miss (${signedPct(miss.audited.errorPct[0], 1)} blind${miss.postFix ? `, ${signedPct(miss.postFix.errorPct, 1)} after the 1.0 fix` : ''}), ${m.within} of ${m.n} were within ±${record.withinPct}%.`;
  const disputed = listAnd(sum.disputed.map((f) => f.vehicle));
  const oos = sum.outOfScope.map((f) => `${f.vehicle} (low-power, ${signedPct(f.audited.errorPct[0], 1)})`).join(', ');
  return [
    `Blind cohorts B15–B27 (${sum.vehicles} vehicles, subset chosen after post-unseal audits): ${s.n} selected composite-motor collegiate/HPR vehicles were within ±${record.withinPct}% on audited readings`
      + ` (mean error ${signedPct(s.meanErrorPct[0])} to ${signedPct(s.meanErrorPct[1])} depending on the ${listAnd(s.rangedIds)} reading; ${s.inside90} of ${s.n} inside the 90% interval),`
      + ` including ${t.within} of ${t.n} at Mach ${machText(t.machRange[0])}–${machText(t.machRange[1])} within ±${absCeil1(t.maxAbsErrorPct)}%.${missText}`,
    `${disputed} have disputed comparability${oos ? ` and ${oos} is out of scope` : ''}.`,
    `The original frozen scorers failed ${listAnd(sum.failedCohorts.map(cohortName))} and passed ${listAnd(sum.passedCohorts.map(cohortName))}; predictions used ${word(sum.engines.length)} engine builds, none the 1.0.0 release binary.`,
    'Not a prospective pass rate.',
  ].join(' ');
}

/** The full customer-facing 1.0 accuracy and scope statement. */
export function accuracyClaim(sum: BlindSummary = summarizeBlindRecord()): string {
  return `Astraea 1.0 default model: ${DEVELOPMENT_BODY} ${blindClaim(sum)} ${SCOPE_TAIL}`;
}

/* ───────────── published blocks ───────────── */

function wrap(text: string, width: number, prefix = ''): string {
  const out: string[] = [];
  let line = '';
  // Keep a number and its percent sign (or slash) on one line.
  for (const w of text.replace(/ (%|\/)/g, '\u0000$1').split(/\s+/).map((t) => t.replace(/\u0000/g, ' '))) {
    if (line && (prefix + line + ' ' + w).length > width) { out.push(prefix + line); line = w; }
    else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(prefix + line);
  return out.join('\n');
}

const htmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ENGINE_SHORT: Record<string, string> = { 'v0.16.1-local': 'v0.16.1 (local)', 'v0.16.1-release': 'v0.16.1', '7e2bc1a-test': '7e2bc1a test' };
const DECISION_LABEL: Record<EligibilityDecision, string> = { selected: 'Selected', disputed: 'Disputed', excluded: 'Excluded', miss: 'Miss (retained)', 'out-of-scope': 'Out of scope' };
const fmtM = (v: number) => Math.round(v).toLocaleString('en-US');
const rangeM = (r: readonly [number, number]) => (r[0] === r[1] ? fmtM(r[0]) : `${fmtM(lo(r))}–${fmtM(hi(r))}`);
const rangePct = (r: readonly [number, number]) => (r[0] === r[1] ? signedPct(r[0]) : `${signedPct(lo(r))} to ${signedPct(hi(r))}`);

/** The generated text for each published block, by surface and block name. */
export function publishedBlocks(record: BlindRecord = BLIND_RECORD): Record<string, Record<string, string>> {
  const sum = summarizeBlindRecord(record);
  const s = sum.selected;
  const t = sum.transonic;
  const m = sum.withMisses;
  const claim = accuracyClaim(sum);
  const blind = blindClaim(sum, record);
  const vehicles = new Map(record.vehicles.map((v) => [v.id, v]));

  const table = [
    `Source of truth: [\`${BLIND_RECORD_PATH}\`](../${BLIND_RECORD_PATH}) (record ${record.recordVersion}). Original frozen-scorer outputs are preserved untouched in the cohort score files.`,
    '',
    '| Flight | Vehicle | Source | Peak Mach | Engine | Predicted | Audited measured | Audited error | Frozen scorer | Inside 90 % | Eligibility |',
    '|---|---|---|---:|---|---:|---:|---:|---:|---|---|',
    ...record.flights.map((f) => {
      const v = vehicles.get(f.vehicle)!;
      const orig = f.original.errorPct === null ? 'unscorable' : signedPct(f.original.errorPct);
      return `| \`${f.id}\` | ${v.name} | \`${v.source}\` | ${f.peakMach.toFixed(2)} | ${ENGINE_SHORT[f.engine] ?? f.engine} | ${fmtM(f.predictedM)} m | ${rangeM(f.audited.measuredM)} m | **${rangePct(f.audited.errorPct)}**${f.postFix ? ` (${signedPct(f.postFix.errorPct, 1)} after fix, not blind)` : ''} | ${orig} | ${f.audited.insideInterval90 ? 'Yes' : 'No'} | ${DECISION_LABEL[f.eligibility.decision]}: ${f.eligibility.reason} |`;
    }),
    '',
    `- **Selected subset (${s.n} of ${sum.flights} flights, ${s.sources.length} sources):** ${s.within} of ${s.n} within ±${record.withinPct} % on audited readings; mean error **${signedPct(s.meanErrorPct[0])} to ${signedPct(s.meanErrorPct[1])}** (the range comes from the ${listAnd(s.rangedIds)} readings; largest |error| ${s.maxAbsErrorPct.toFixed(2)} %); ${s.inside90} of ${s.n} inside the 90 % interval. Members: ${s.ids.map((id) => `\`${id.split('-')[0]}\``).join(', ')}.`,
    `- **Selected at Mach ≥ ${record.transonicMachMin.toFixed(1)} (${t.n} flights, Mach ${machText(t.machRange[0])}–${machText(t.machRange[1])}):** ${t.within} of ${t.n} within ±${absCeil1(t.maxAbsErrorPct)} %; mean error ${signedPct(t.meanErrorPct[0])}. Members: ${t.ids.map((id) => `\`${id.split('-')[0]}\``).join(', ')}.`,
    `- **Counting the retained miss (${sum.misses.map((f) => `\`${f.id}\``).join(', ')}):** ${m.within} of ${m.n} within ±${record.withinPct} %.`,
    `- **Not counted:** ${sum.disputed.map((f) => `\`${f.vehicle}\` disputed (${f.eligibility.reason.replace(/\.$/, '')})`).join('; ')}; ${sum.excluded.map((f) => `\`${f.id}\` excluded (${f.eligibility.reason.replace(/\.$/, '')})`).join('; ')}; ${sum.outOfScope.map((f) => `\`${f.vehicle}\` out of scope (${f.eligibility.reason.replace(/\.$/, '')})`).join('; ')}.`,
    `- **Original automated gates:** ${record.cohorts.map((c) => `\`${cohortName(c.id)}\` ${c.originalGate} (${c.originalGateNote.replace(/\.$/, '')})`).join('; ')}. The selected subset depends on corrections and eligibility decisions made after unsealing.`,
    `- **Engines:** ${[...new Set(record.flights.map((f) => f.engine))].map((e) => `${record.engines[e].label} \`${record.engines[e].sha256.slice(0, 16)}\` (cohort ${record.cohorts.filter((c) => c.engine === e).map((c) => cohortName(c.id)).join(', ')})`).join('; ')}. None is the 1.0.0 release binary; the 1.0.0 release WASM for each platform later replayed \`B27\` with identical numerical outputs.`,
    `- **Limits:** a retrospective selection, not a prospective pass rate for 1.0; do not infer population coverage from it. Custody was automated self-custody. The reference reading can change a result: ${record.flights.filter((f) => f.audited.alternates?.length).map((f) => `\`${f.vehicle}\` is ${signedPct(f.audited.errorPct[0])} on the chosen reference and ${f.audited.alternates!.map((a) => `${signedPct(a.errorPct)} on ${a.measurement}`).join(', ')}`).join('; ')}.`,
  ].join('\n');

  const speed = `- **Subsonic through Mach 1.79 (collegiate & HPR):** ${s.n} selected composite-motor flights from the \`B15–B27\` blind cohorts were within ±${record.withinPct} % on audited readings (mean error ${signedPct(s.meanErrorPct[0])} to ${signedPct(s.meanErrorPct[1])}), including ${t.n} of ${t.n} from Mach ${machText(t.machRange[0])} to ${machText(t.machRange[1])} within ±${absCeil1(t.maxAbsErrorPct)} %; ${m.within} of ${m.n} counting the ${listAnd(sum.misses.map((f) => `\`${flightLabel(f)}\``))} miss. The subset was chosen after post-unseal audits. Steep\n  subsonic boattails (\`L/ΔD < 3\`, e.g. \`B25\` 27.5°) include Barrowman/Niskanen\n  separated-flow pressure drag in \`v1.0.0\` (\`RansMatrixA\`), though aggressive\n  aft separation remains higher-uncertainty than gentle boattails.`;

  const readmeBullet = wrap(`- **Uncertainty & blind validation.** Each in-range run shows a calibrated 90 % apogee interval built from 61 measured flights (split-conformal −12.2 % / +15.0 %). ${blind} Above Mach 2.5 predictions run about 12 % low and are outside the validated range.`, 80).replace(/\n(?!- )/g, '\n  ');

  return {
    'docs/accuracy.md': {
      claim,
      table,
      speed,
    },
    'README.md': {
      claim: wrap(`**Astraea 1.0.** Default model: ${DEVELOPMENT_BODY} ${blind} ${SCOPE_TAIL} See the [accuracy record](docs/accuracy.md) for tested cases and known limits before using any number operationally.`, 80, '> '),
      'blind-summary': readmeBullet,
    },
    'index.html': {
      claim: `<strong>Astraea 1.0.</strong> Default model: ${htmlEscape(`${DEVELOPMENT_BODY} ${blind} ${SCOPE_TAIL}`)}`,
      card: [
        `<p class="ev-metric mono">${s.within} / ${s.n} <small>within ±${record.withinPct}%</small></p>`,
        `<p class="ev-body">Selected after audit from ${sum.vehicles} blind vehicles (${s.sources.length} sources): mean error ${signedPct(s.meanErrorPct[0])} to ${signedPct(s.meanErrorPct[1])}, ${s.inside90}/${s.n} inside the 90% interval; ${t.within}/${t.n} at M&nbsp;${machText(t.machRange[0])}–${machText(t.machRange[1])} within ±${absCeil1(t.maxAbsErrorPct)}%. ${m.within} of ${m.n} counting the ${listAnd(sum.misses.map(flightLabel))} miss. Original scorers failed ${sum.failedCohorts.length} of ${record.cohorts.length} cohorts; every miss and dispute is published.</p>`,
      ].join('\n                '),
    },
  };
}

const markerRe = (name: string, html: boolean) => html
  ? new RegExp(`(<!-- evidence:${name}:start[^>]*-->)([\\s\\S]*?)(<!-- evidence:${name}:end -->)`)
  : new RegExp(`(<!-- evidence:${name}:start[^>]*-->\\n)([\\s\\S]*?)(\\n<!-- evidence:${name}:end -->)`);

/** The text currently between a block's markers, or null if the markers are missing. */
export function readBlock(source: string, name: string, html = false): string | null {
  const m = markerRe(name, html).exec(source);
  return m === null ? null : html ? m[2].trim() : m[2];
}

/** Replace a block's contents, keeping everything outside the markers byte-for-byte. */
export function writeBlock(source: string, name: string, content: string, html = false): string {
  const re = markerRe(name, html);
  if (!re.test(source)) throw new Error(`missing evidence block markers: ${name}`);
  return source.replace(re, (_all, start: string, _body: string, end: string) => (html ? `${start}${content}${end}` : `${start}${content}${end}`));
}
