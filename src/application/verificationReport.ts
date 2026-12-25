/**
 * PDR / FRR verification summary: one self-contained document a team can
 * attach to a design review, generated from the committed run, the live
 * stability, the selected ruleset and (when present) the Monte Carlo bands.
 * It restates model limits and provenance next to every number. It is a
 * summary of predictions, never a flight approval.
 */
import type { Ruleset, RecoverySection } from './rulesets';
import type { QualifiedRuleCheck, VerdictCounts, VerdictStatus } from './verificationVerdict';
import { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidence/validationScope';

export interface ReportSection extends RecoverySection {
  stageLabel?: string;
}

export interface ReportStagingProvenance {
  stageCount: number;
  ignitionLockedOut?: boolean;
  ignitionTiltDeg?: number;
  lockoutReason?: string;
  boosterTerminated?: boolean;
  boosterLandingUnavailableReason?: string;
  boosterLandingSpeedMps?: number;
  boosterDriftM?: number;
  boosterHasRecovery?: boolean;
}

/**
 * A requirement check as the report shows it. Pass checks already qualified
 * by `qualifyRuleChecks`, so the report shows the status the Verify scorecard
 * shows (a pass from an invalid run is UNKNOWN; no run is NEEDS RUN).
 */
export type ReportCheck = QualifiedRuleCheck;

export interface ReportSafetyScreen {
  label: string;
  value: string;
  threshold: string;
  status: VerdictStatus;
  note?: string;
}

export interface ReportInputs {
  vehicleName: string;
  appVersion: string;
  generatedAt: string;
  motor: string;
  ruleset: Ruleset;
  checks: ReportCheck[];
  /** The overall verdict, computed by the same rule as the Verify scorecard. */
  verdict?: { title: string; detail: string; counts: VerdictCounts };
  /** Generic safety screens, qualified the same way as on Verify. */
  safetyScreens?: ReportSafetyScreen[];
  /** Why flight results are or are not included (outdated run, run in progress). */
  runNote?: string;
  /** Why dispersion is omitted. */
  dispersionNote?: string;
  sections: ReportSection[];
  vehicle: { lengthM?: number; diameterM?: number; liftoffMassKg?: number; cgM?: number; cpM?: number; marginCal?: number };
  flight?: {
    apogeeM?: number;
    apogeeTimeS?: number;
    maxSpeedMps?: number;
    maxMach?: number;
    railExitMps?: number;
    /** Total touchdown speed, drift included. */
    landingSpeedMps?: number;
    /** Descent rate at touchdown; absent on runs that never recorded it. */
    descentRateMps?: number;
    driftM?: number;
    flightTimeS?: number;
    validity?: string;
    landingNominal?: boolean;
    terminationReason?: 'touchdown' | 'timeout';
    landingUnavailableReason?: string;
  };
  dispersion?: { runs: number; seed?: number; sampler?: string; engine?: string; apogee?: { p10: number; p50: number; p90: number }; descentRate?: { p10: number; p50: number; p90: number }; landingSpeed?: { p10: number; p50: number; p90: number }; pad?: { p50: number; p90: number; p99: number }; waiverRadiusM?: number; insideFraction?: number; sigmas: Record<string, number> };
  windModel: string;
  uncertaintyLine?: string;
  provenance: {
    inputKey?: string;
    engine?: string;
    runAt?: string;
    transonicModel?: string;
    atmosphere?: string;
    empiricalScope?: string;
    aboveEmpiricalMach?: boolean;
    maxMach?: number;
    staging?: ReportStagingProvenance;
  };
}

const f = (v: number | undefined | null, d = 1) => (v === undefined || v === null || !Number.isFinite(v) ? '—' : v.toFixed(d));
const ft = (m: number | undefined) => (m === undefined || !Number.isFinite(m) ? '' : ` (${(m / 0.3048).toFixed(0)} ft)`);
const STATUS: Record<VerdictStatus, string> = { pass: 'PASS', fail: 'FAIL', caution: 'CAUTION', unknown: 'UNKNOWN', info: 'INFO', 'needs-run': 'NEEDS RUN', invalid: 'RUN INVALID', 'n/a': 'N/A' };
const STATUS_WORDS = Object.values(STATUS);
// The HTML renderer splits table rows on `|`, so a cell never carries one, and
// lone CR / CRLF / LF line endings are flattened so dynamic text cannot forge rows or headings.
const cell = (s: string) => s.replace(/\|/g, '/').replace(/\r\n|\r|\n/g, ' ');
const mdCell = (s: string) => cell(s).replace(/</g, '&lt;').replace(/>/g, '&gt;');
const codeSpan = (s: string) => s.replace(/`/g, "'");

function buildVerificationReportMarkdown(r: ReportInputs, fmt: (s: string) => string): string {
  const L: string[] = [];
  L.push(`# Verification summary — ${fmt(r.vehicleName)}`, '');
  L.push(`Generated ${fmt(r.generatedAt)} by Astraea ${fmt(r.appVersion)}. Ruleset: **${fmt(r.ruleset.label)}** (${fmt(r.ruleset.source)}).`, '');
  L.push('> Predictions from a simulation model, not a flight approval. Confirm every threshold against your own year\'s handbook; rules change.', '');
  if (r.verdict) {
    const c = r.verdict.counts;
    L.push('## Overall verdict', '');
    L.push(`**${fmt(r.verdict.title)}.** ${fmt(r.verdict.detail)}`, '');
    L.push(`Pass ${c.pass} · Fail ${c.fail} · Caution ${c.caution} · Unknown ${c.unknown} · Needs run ${c.needsRun}. Equivalent ruleset and safety-screen checks count once at the stricter result.`, '');
  }
  if (r.runNote) L.push(`> ${fmt(r.runNote)}`, '');
  L.push('## Vehicle', '');
  L.push('| Quantity | Value |', '|---|---|');
  L.push(`| Motor | ${fmt(r.motor)} |`);
  L.push(`| Length | ${f(r.vehicle.lengthM, 3)} m |`);
  L.push(`| Reference diameter | ${f((r.vehicle.diameterM ?? NaN) * 1000, 1)} mm |`);
  L.push(`| Liftoff mass | ${f(r.vehicle.liftoffMassKg, 3)} kg |`);
  L.push(`| CG / CP from nose | ${f(r.vehicle.cgM, 3)} m / ${f(r.vehicle.cpM, 3)} m |`);
  L.push(`| Static margin at liftoff | ${f(r.vehicle.marginCal, 2)} cal |`, '');
  if (r.flight) {
    const x = r.flight;
    const landingBlocked = x.validity === 'FAIL'
      || x.terminationReason === 'timeout'
      || x.landingNominal === false
      || x.landingUnavailableReason !== undefined;
    const flightHeading = x.validity === 'FAIL'
      ? '## Flight run (invalid)'
      : x.terminationReason === 'timeout'
        ? '## Flight run (timed out)'
        : x.landingNominal === false || x.landingUnavailableReason !== undefined
          ? '## Flight run (non-nominal)'
          : '## Nominal flight';
    const unavailableReason = fmt(x.landingUnavailableReason
      ?? (x.validity === 'FAIL'
        ? 'flight run failed validity checks'
        : x.terminationReason === 'timeout'
          ? 'run stopped on its time limit'
          : 'no nominal touchdown'));
    L.push(flightHeading, '');
    L.push('| Quantity | Value |', '|---|---|');
    L.push(`| Apogee | ${f(x.apogeeM, 0)} m AGL${ft(x.apogeeM)} at ${f(x.apogeeTimeS, 1)} s |`);
    L.push(`| Max speed / Mach | ${f(x.maxSpeedMps, 1)} m/s / ${f(x.maxMach, 2)} |`);
    L.push(`| Rail exit speed | ${f(x.railExitMps, 1)} m/s${x.railExitMps ? ` (${(x.railExitMps / 0.3048).toFixed(0)} ft/s)` : ''} |`);
    if (x.descentRateMps !== undefined && !landingBlocked) L.push(`| Descent rate at touchdown | ${f(x.descentRateMps, 2)} m/s |`);
    L.push(`| Total touchdown speed (with drift) | ${landingBlocked ? `unavailable (${unavailableReason})` : `${f(x.landingSpeedMps, 2)} m/s`} |`);
    L.push(`| Drift | ${landingBlocked ? `unavailable (${unavailableReason})` : `${f(x.driftM, 0)} m${ft(x.driftM)}`} |`);
    L.push(`| Flight time | ${f(x.flightTimeS, 1)} s |`);
    L.push(`| Run validity | ${fmt(x.validity ?? '—')} |`);
    L.push(`| Wind | ${fmt(r.windModel)} |`, '');
  }
  L.push('## Requirement checks', '');
  L.push('| Check | Value | Threshold | Status | Source |', '|---|---|---|---|---|');
  for (const c of r.checks) L.push(`| ${fmt(c.label)} | ${c.value === null ? '—' : `${c.value.toFixed(c.unit === 'cal' ? 2 : 1)} ${fmt(c.unit)}`} | ${fmt(c.threshold)} | ${STATUS[c.status]} | ${fmt([c.qualifier, c.citation].filter(Boolean).join(' '))} |`);
  L.push('');
  if (r.safetyScreens && r.safetyScreens.length > 0) {
    L.push('## Safety screens', '');
    L.push('| Screen | Value | Criterion | Status | Note |', '|---|---|---|---|---|');
    for (const g of r.safetyScreens) L.push(`| ${fmt(g.label)} | ${fmt(g.value)} | ${fmt(g.threshold)} | ${STATUS[g.status]} | ${fmt(g.note ?? '')} |`);
    L.push('');
  }
  if (r.sections.length > 0) {
    const hasStages = r.sections.some((s) => s.stageLabel !== undefined);
    L.push('## Recovery sections (landing kinetic energy)', '');
    if (hasStages) {
      L.push('| Stage | Section | Mass | Landing energy |', '|---|---|---|---|');
      for (const s of r.sections) L.push(`| ${fmt(s.stageLabel ?? '—')} | ${fmt(s.name)} | ${s.massKg.toFixed(3)} kg | ${s.energyJ === null ? '—' : `${s.energyJ.toFixed(1)} J (${(s.energyJ / 1.3558179483).toFixed(1)} ft-lbf)`} |`);
      L.push('', 'Each stage uses its own landing speed and burned-out motor case mass (booster uses jettisoned booster landing speed when staged).', '');
    } else {
      L.push('| Section | Mass | Landing energy |', '|---|---|---|');
      for (const s of r.sections) L.push(`| ${fmt(s.name)} | ${s.massKg.toFixed(3)} kg | ${s.energyJ === null ? '—' : `${s.energyJ.toFixed(1)} J (${(s.energyJ / 1.3558179483).toFixed(1)} ft-lbf)`} |`);
      L.push('', 'All sections share the main-parachute landing speed of the nominal run. The burned-out motor case is counted with its mount section.', '');
    }
  }
  if (r.dispersionNote) L.push(`> ${fmt(r.dispersionNote)}`, '');
  if (r.dispersion) {
    const d = r.dispersion;
    L.push('## Dispersion (Monte Carlo)', '');
    const settings = fmt(Object.entries(d.sigmas).map(([k, v]) => `${k} ${v}`).join(', '));
    L.push(`${d.runs} runs. Seed ${d.seed ?? 'unrecorded'}. Sampler ${fmt(d.sampler ?? 'unrecorded')}. Engine ${fmt(d.engine ?? 'unrecorded')}.`, '');
    L.push(`Sigmas: ${settings || (d.seed === undefined ? 'unrecorded' : 'none active')}.`, '');
    if (d.apogee) L.push(`- Apogee P10 / P50 / P90: ${f(d.apogee.p10, 0)} / ${f(d.apogee.p50, 0)} / ${f(d.apogee.p90, 0)} m`);
    if (d.descentRate) L.push(`- Descent rate at touchdown P10 / P50 / P90: ${f(d.descentRate.p10, 2)} / ${f(d.descentRate.p50, 2)} / ${f(d.descentRate.p90, 2)} m/s`);
    if (d.landingSpeed) L.push(`- Total touchdown speed (with drift) P10 / P50 / P90: ${f(d.landingSpeed.p10, 2)} / ${f(d.landingSpeed.p50, 2)} / ${f(d.landingSpeed.p90, 2)} m/s`);
    if (d.pad) L.push(`- Landing distance from pad P50 / P90 / P99: ${f(d.pad.p50, 0)} / ${f(d.pad.p90, 0)} / ${f(d.pad.p99, 0)} m`);
    if (d.waiverRadiusM !== undefined && d.insideFraction !== undefined) L.push(`- Inside the ${d.waiverRadiusM.toFixed(0)} m boundary: ${(d.insideFraction * 100).toFixed(1)} % of supported landings`);
    L.push('');
  }
  L.push('## Model limits', '');
  if (r.uncertaintyLine) L.push(`- Expected apogee error: ${fmt(r.uncertaintyLine)}`);
  const blindCeiling = BLIND_VALIDATED_MACH_MAX.toFixed(2);
  const devCeiling = DEV_EMPIRICAL_MACH_MAX.toFixed(2);
  if (r.provenance.aboveEmpiricalMach) {
    L.push(`- **Caution:** Peak Mach (${f(r.provenance.maxMach, 2)}) exceeds the M ≤ ${devCeiling} development empirical scope (blind flight validation ends at M ${blindCeiling}); supersonic drag and stability above Mach ${devCeiling} are extrapolated.`);
  }
  L.push('- Rail exit speed is numerically verified (frictionless 1D kinematics); static margin is Barrowman analytical with ARCAS wind-tunnel CP checked across M 0.60–3.96 (3.61 pp MAE; M 1.0–1.2 aft excursion understated); both quantities are not flight-validated.');
  L.push(`- Blind flight-validated apogee scope covers single-stage flights up to Mach ${blindCeiling}; development empirical scope covers Mach ≤ ${devCeiling} under US76 atmosphere (0–1000 km; above 100 km rarefied); flights above Mach ${devCeiling} and transonic fin/boattail interference carry larger, documented errors; see the accuracy record.`);
  L.push('- Dispersion percentiles describe the declared input spreads; they are not a landing-probability guarantee.', '');
  L.push('## Provenance', '');
  L.push(`- Transonic / boattail model: ${fmt(r.provenance.transonicModel ?? 'Astraea 1.1 RANS-calibrated')}`);
  L.push(`- Atmosphere: ${fmt(r.provenance.atmosphere ?? 'US76 atmosphere (0–1000 km; above 100 km rarefied)')}`);
  L.push(`- Empirical scope: ${fmt(r.provenance.empiricalScope ?? `blind M ≤ ${blindCeiling} · dev M ≤ ${devCeiling}`)}${r.provenance.aboveEmpiricalMach ? ` (caution: peak Mach ${f(r.provenance.maxMach, 2)} exceeds M ≤ ${devCeiling})` : ''}`);
  if (r.provenance.staging && r.provenance.staging.stageCount > 1) {
    const st = r.provenance.staging;
    const lockoutText = st.ignitionLockedOut === true
      ? `locked out${st.ignitionTiltDeg !== undefined ? ` at ${f(st.ignitionTiltDeg, 1)}° tilt` : ''}${st.lockoutReason ? ` (${fmt(st.lockoutReason)})` : ''}`
      : st.ignitionLockedOut === false
        ? `armed / ignited${st.ignitionTiltDeg !== undefined ? ` (${f(st.ignitionTiltDeg, 1)}° tilt)` : ''}`
        : 'not run';
    L.push(`- Two-stage ignition lockout: ${lockoutText}`);
    if (st.boosterTerminated === false) {
      L.push(`- Jettisoned booster landing: unavailable (${fmt(st.boosterLandingUnavailableReason ?? 'booster did not reach ground before time limit')})${st.boosterHasRecovery === false ? ' (ballistic)' : ''}`);
    } else if (st.boosterLandingSpeedMps !== undefined || st.boosterDriftM !== undefined) {
      L.push(`- Jettisoned booster landing: ${f(st.boosterLandingSpeedMps, 2)} m/s, drift ${f(st.boosterDriftM, 0)} m${ft(st.boosterDriftM)}${st.boosterHasRecovery === false ? ' (ballistic)' : ''}`);
    }
  }
  L.push(`- Run input key: \`${codeSpan(fmt(r.provenance.inputKey ?? '—'))}\``);
  L.push(`- Engine: ${fmt(r.provenance.engine ?? '—')}`);
  L.push(`- Run time: ${fmt(r.provenance.runAt ?? '—')}`);
  L.push('- Reproduce: open the saved .astraea.json project and use Load saved inputs on this run.', '');
  return L.join('\n');
}

export function verificationReportMarkdown(r: ReportInputs): string {
  return buildVerificationReportMarkdown(r, mdCell);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Minimal Markdown (headings, tables, lists, quotes, bold, code) to standalone printable HTML. */
export function verificationReportHtml(r: ReportInputs): string {
  const md = buildVerificationReportMarkdown(r, cell);
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>');
  const out: string[] = [];
  const lines = md.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('# ')) out.push(`<h1>${inline(line.slice(2))}</h1>`);
    else if (line.startsWith('## ')) out.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (line.startsWith('> ')) out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
    else if (line.startsWith('- ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith('- ')) items.push(`<li>${inline(lines[i++].slice(2))}</li>`);
      i--; out.push(`<ul>${items.join('')}</ul>`);
    } else if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i++].split('|').slice(1, -1).map((c) => c.trim())); }
      i--;
      const [head, , ...body] = rows;
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((row) => `<tr>${row.map((c) => `<td class="${STATUS_WORDS.includes(c) ? c.toLowerCase().replace(/[^a-z]+/g, '-') : ''}">${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    } else if (line.trim() !== '') out.push(`<p>${inline(line)}</p>`);
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Verification summary — ${esc(cell(r.vehicleName))}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#111;background:#fff}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f3f3f3}td.pass{color:#0a7a2f;font-weight:600}td.fail{color:#b00020;font-weight:600}td.caution{color:#a35c00;font-weight:600}td.unknown,td.needs-run{color:#8a6d00}td.run-invalid{color:#b00020;font-weight:600}blockquote{border-left:4px solid #e0a800;margin:8px 0;padding:4px 12px;background:#fff8e1}code{font-size:12px}@media print{body{margin:0}}</style></head><body>
${out.join('\n')}
</body></html>`;
}
