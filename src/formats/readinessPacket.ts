/**
 * Wave 3b — 1-Click Flight Readiness Summary Packet (HTML / Markdown / JSON).
 *
 * Non-negotiable safety invariants:
 * - Always carries the prominent mandatory disclaimer:
 *   "Engineering simulation summary — cannot approve a flight or replace LCO/RSO/FAA waiver review."
 * - Always carries the mandatory black-powder ground-test warning unconditionally.
 * - Never prints stale flight results as current; callers supply fresh verified values only
 *   and disclose staleness explicitly via `runStaleNotice`.
 */

export interface ReadinessSectionEnergy {
  sectionName: string;
  massKg: number;
  descentSpeedMps: number;
  kineticEnergyJ: number;
  limitJ?: number;
}

export interface ReadinessHazardSummary {
  branch: 'nominal' | 'drogue-only' | 'ballistic' | 'stage2-no-light';
  provenanceTier: 'engineering-model';
  sampleCount: number;
  kde90AreaKm2: number | null;
  waiverContainmentPct: number | null;
}

export interface FlightReadinessPacketInput {
  generatedAtISO: string;
  projectName: string;
  vehicleName: string;
  motorDesignation: string;
  stageCount: number;
  dryMassKg: number | null;
  loadedMassKg: number | null;
  staticMarginCalibers: number | null;
  /** Exact WASM SHA-256 from fresh `run.engineIdentity.sha256` (or 'unavailable'). */
  wasmSha256: string;
  /** Flight provenance tier matching `Flight.tsx` (`benchmarked` or `engineering-model`). */
  flightProvenanceTier: 'benchmarked' | 'engineering-model';
  /** Explicit notice when flight results were omitted because the design changed since the last run. */
  runStaleNotice?: string | null;
  site: {
    name?: string | null;
    latDeg: number;
    lonDeg: number;
    elevationAslM: number;
    waiverRadiusM?: number;
  };
  weather: {
    source: string;
    forecastValidISO: string | null;
    forecastIssuedISO: string | null;
    leadTimeHours: number | null;
    surfaceWindMps: number;
    surfaceWindFromDeg: number;
  };
  ascent: {
    apogeeAglM: number | null;
    maxMach: number | null;
    maxDynamicPressurePa: number | null;
    railExitSpeedMps: number | null;
    configuredRailLengthM: number | null;
    railExitAoaDeg: number | null;
  };
  recovery: {
    /** Total touchdown speed, drift included. */
    landingSpeedMps: number | null;
    /** Descent rate at touchdown, when the run recorded it. */
    descentRateMps?: number | null;
    driftM: number | null;
    sections: ReadinessSectionEnergy[];
  };
  hazards: ReadinessHazardSummary[];
  notes?: string[];
}

export const READINESS_PACKET_DISCLAIMER =
  'Engineering simulation summary — cannot approve a flight or replace LCO/RSO/FAA waiver review.';

export const MANDATORY_EJECTION_WARNING =
  'Ground-test every ejection charge before flight; black-powder sizing formulas are starting estimates only.';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMdInline(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '\\|');
}

function fmtOpt(val: number | null | undefined, digits: number, unit: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Unavailable';
  return `${val.toFixed(digits)}${unit ? ` ${unit}` : ''}`;
}

/** Build structured JSON readiness packet with tamper-resistant disclaimer & mandatory ground-test warning. */
export function buildReadinessPacketJson(input: FlightReadinessPacketInput): string {
  // Spread input FIRST so protected schema, disclaimer & ejectionWarning fields can never be overridden.
  return (
    JSON.stringify(
      {
        ...input,
        schema: 'astraea.readiness-packet.v1',
        disclaimer: READINESS_PACKET_DISCLAIMER,
        ejectionWarning: MANDATORY_EJECTION_WARNING,
      },
      null,
      2,
    ) + '\n'
  );
}

/** Build printable Markdown Flight Readiness Summary Packet (HTML/table escaped). */
export function buildReadinessPacketMarkdown(input: FlightReadinessPacketInput): string {
  const lines: string[] = [
    `# Flight Readiness Summary Packet — ${escapeMdInline(input.projectName)}`,
    '',
    `> **IMPORTANT:** ${READINESS_PACKET_DISCLAIMER}`,
    '',
  ];
  if (input.runStaleNotice) {
    lines.push(`> **Run status:** ${escapeMdInline(input.runStaleNotice)}`, '');
  }
  lines.push(
    `- **Generated:** ${escapeMdInline(input.generatedAtISO)}`,
    `- **Vehicle / Motor:** ${escapeMdInline(input.vehicleName)} (${Number.isFinite(input.stageCount) ? input.stageCount : 1}-stage) · ${escapeMdInline(input.motorDesignation)}`,
    `- **Mass / Stability:** Dry ${fmtOpt(input.dryMassKg, 3, 'kg')} · Loaded ${fmtOpt(input.loadedMassKg, 3, 'kg')} · Liftoff margin ${fmtOpt(input.staticMarginCalibers, 2, 'cal')}`,
    `- **Engine Binary (WASM SHA-256):** \`${escapeMdInline(input.wasmSha256)}\``,
    `- **Flight Provenance Tier:** \`${input.flightProvenanceTier}\` (recovery & dispersion remain \`engineering-model\`)`,
    '',
    '## Launch Site & Weather Provenance',
    `- **Pad:** ${escapeMdInline(input.site.name || 'Unnamed launch pad')} (${fmtOpt(input.site.latDeg, 5, '°')}, ${fmtOpt(input.site.lonDeg, 5, '°')}, ${fmtOpt(input.site.elevationAslM, 0, 'm ASL')})${input.site.waiverRadiusM && Number.isFinite(input.site.waiverRadiusM) ? ` · Waiver radius ${Math.round(input.site.waiverRadiusM)} m` : ''}`,
    `- **Weather Source:** ${escapeMdInline(input.weather.source)}`,
    `- **Forecast Valid / Issued / Lead:** ${escapeMdInline(input.weather.forecastValidISO ?? 'Unavailable')} / ${escapeMdInline(input.weather.forecastIssuedISO ?? 'Unavailable')} / ${input.weather.leadTimeHours !== null && Number.isFinite(input.weather.leadTimeHours) ? `${input.weather.leadTimeHours.toFixed(1)} h` : 'Unavailable'}`,
    `- **Pad Surface Wind:** ${fmtOpt(input.weather.surfaceWindMps, 1, 'm/s')} from ${fmtOpt(input.weather.surfaceWindFromDeg, 0, '°')}`,
    '',
    '## Ascent & Rail Departure',
    '| Metric | Modeled Value |',
    '| --- | ---: |',
    `| Apogee AGL | ${fmtOpt(input.ascent.apogeeAglM, 0, 'm')} |`,
    `| Max Mach | ${fmtOpt(input.ascent.maxMach, 2, '')} |`,
    `| Sampled Max-Q | ${fmtOpt(input.ascent.maxDynamicPressurePa !== null ? input.ascent.maxDynamicPressurePa / 1000 : null, 2, 'kPa')} |`,
    `| Modeled Rail Exit Speed | ${fmtOpt(input.ascent.railExitSpeedMps, 1, 'm/s')} |`,
    `| Configured Rail Length | ${fmtOpt(input.ascent.configuredRailLengthM, 2, 'm')} |`,
    `| Rail-Exit Incidence (AoA) | ${fmtOpt(input.ascent.railExitAoaDeg, 1, '°')} |`,
    '',
    '## Recovery & Per-Section Landing Kinetic Energy (`engineering-model`)',
    `- ${input.recovery.descentRateMps == null ? '' : `**Descent rate at touchdown:** ${fmtOpt(input.recovery.descentRateMps, 2, 'm/s')} · `}**Total Touchdown Speed (with drift):** ${fmtOpt(input.recovery.landingSpeedMps, 2, 'm/s')} · **Modeled Drift:** ${fmtOpt(input.recovery.driftM, 0, 'm')}`,
  );

  if (input.recovery.sections.length > 0) {
    lines.push('', '| Section | Mass (kg) | Speed (m/s) | Kinetic Energy (J) | Limit (J) |', '| --- | ---: | ---: | ---: | ---: |');
    for (const sec of input.recovery.sections) {
      lines.push(
        `| ${escapeMdInline(sec.sectionName)} | ${fmtOpt(sec.massKg, 3, '')} | ${fmtOpt(sec.descentSpeedMps, 2, '')} | ${fmtOpt(sec.kineticEnergyJ, 1, '')} | ${sec.limitJ !== undefined && Number.isFinite(sec.limitJ) ? sec.limitJ.toFixed(0) : '—'} |`,
      );
    }
  }

  lines.push('', `> **Hardware test warning:** ${MANDATORY_EJECTION_WARNING}`);

  if (input.hazards.length > 0) {
    lines.push('', '## Dispersion & Conditional Hazard Branches (`engineering-model`)');
    lines.push('| Branch | Provenance | Samples | KDE 90% Area (km²) | Conditional Waiver Capture |', '| --- | --- | ---: | ---: | ---: |');
    for (const h of input.hazards) {
      lines.push(
        `| ${escapeMdInline(h.branch)} | ${h.provenanceTier} | ${h.sampleCount} | ${fmtOpt(h.kde90AreaKm2, 2, '')} | ${fmtOpt(h.waiverContainmentPct, 1, '%')} |`,
      );
    }
  }

  if (input.notes && input.notes.length > 0) {
    lines.push('', '## Additional Notes');
    for (const note of input.notes) {
      lines.push(`- ${escapeMdInline(note)}`);
    }
  }

  return lines.join('\n') + '\n';
}

/** Build self-contained printable HTML Flight Readiness Summary Packet (XSS-escaped). */
export function buildReadinessPacketHtml(input: FlightReadinessPacketInput): string {
  const sectionsRows = input.recovery.sections
    .map(
      (sec) =>
        `<tr><td>${escapeHtml(sec.sectionName)}</td><td>${escapeHtml(fmtOpt(sec.massKg, 3, ''))}</td><td>${escapeHtml(fmtOpt(sec.descentSpeedMps, 2, ''))}</td><td>${escapeHtml(fmtOpt(sec.kineticEnergyJ, 1, ''))}</td><td>${sec.limitJ !== undefined && Number.isFinite(sec.limitJ) ? sec.limitJ.toFixed(0) : '—'}</td></tr>`,
    )
    .join('\n');

  const hazardRows = input.hazards
    .map(
      (h) =>
        `<tr><td>${escapeHtml(h.branch)}</td><td>${escapeHtml(h.provenanceTier)}</td><td>${Number.isFinite(h.sampleCount) ? h.sampleCount : 0}</td><td>${escapeHtml(fmtOpt(h.kde90AreaKm2, 2, 'km²'))}</td><td>${escapeHtml(fmtOpt(h.waiverContainmentPct, 1, '%'))}</td></tr>`,
    )
    .join('\n');

  const notesList =
    input.notes && input.notes.length > 0
      ? `<h2>Additional Notes</h2><ul>${input.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
<title>Flight Readiness Summary — ${escapeHtml(input.projectName)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #111827; max-width: 900px; margin: 24px auto; padding: 0 16px; line-height: 1.45; }
  .banner { background: #fef3c7; border: 2px solid #d97706; padding: 12px 14px; border-radius: 6px; font-weight: 600; margin-bottom: 16px; }
  .stale { background: #fee2e2; border: 1px solid #dc2626; padding: 10px 12px; border-radius: 6px; margin-bottom: 14px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #e0f2fe; color: #0369a1; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 18px; font-size: 13px; }
  th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: left; }
  th { background: #f3f4f6; }
  code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }
</style>
</head>
<body>
  <div class="banner" data-readiness-disclaimer="true">${escapeHtml(READINESS_PACKET_DISCLAIMER)}</div>
  ${input.runStaleNotice ? `<div class="stale" data-readiness-stale="true"><strong>Flight run status:</strong> ${escapeHtml(input.runStaleNotice)}</div>` : ''}
  <h1>Flight Readiness Summary — ${escapeHtml(input.projectName)}</h1>
  <p>
    <span class="pill">Flight: ${escapeHtml(input.flightProvenanceTier)}</span>
    <span class="pill">Recovery &amp; Dispersion: engineering-model</span>
    <br />
    <strong>Vehicle:</strong> ${escapeHtml(input.vehicleName)} (${Number.isFinite(input.stageCount) ? input.stageCount : 1}-stage) ·
    <strong>Motor:</strong> ${escapeHtml(input.motorDesignation)} ·
    <strong>Generated:</strong> ${escapeHtml(input.generatedAtISO)}<br />
    <strong>WASM SHA-256:</strong> <code>${escapeHtml(input.wasmSha256)}</code>
  </p>
  <h2>Site &amp; Weather</h2>
  <p>
    <strong>Pad:</strong> ${escapeHtml(input.site.name || 'Unnamed launch pad')} (${escapeHtml(fmtOpt(input.site.latDeg, 5, '°'))}, ${escapeHtml(fmtOpt(input.site.lonDeg, 5, '°'))}, ${escapeHtml(fmtOpt(input.site.elevationAslM, 0, 'm ASL'))})<br />
    <strong>Source:</strong> ${escapeHtml(input.weather.source)} ·
    <strong>Valid:</strong> ${escapeHtml(input.weather.forecastValidISO ?? 'Unavailable')} ·
    <strong>Issued:</strong> ${escapeHtml(input.weather.forecastIssuedISO ?? 'Unavailable')} ·
    <strong>Lead:</strong> ${input.weather.leadTimeHours !== null && Number.isFinite(input.weather.leadTimeHours) ? `${input.weather.leadTimeHours.toFixed(1)} h` : 'Unavailable'}<br />
    <strong>Pad Wind:</strong> ${escapeHtml(fmtOpt(input.weather.surfaceWindMps, 1, 'm/s'))} from ${escapeHtml(fmtOpt(input.weather.surfaceWindFromDeg, 0, '°'))}
  </p>
  <h2>Ascent &amp; Rail Departure</h2>
  <table>
    <thead><tr><th>Metric</th><th>Modeled Value</th></tr></thead>
    <tbody>
      <tr><td>Dry / Loaded Mass</td><td>${escapeHtml(fmtOpt(input.dryMassKg, 3, 'kg'))} / ${escapeHtml(fmtOpt(input.loadedMassKg, 3, 'kg'))}</td></tr>
      <tr><td>Liftoff Static Margin</td><td>${escapeHtml(fmtOpt(input.staticMarginCalibers, 2, 'cal'))}</td></tr>
      <tr><td>Apogee AGL</td><td>${escapeHtml(fmtOpt(input.ascent.apogeeAglM, 0, 'm'))}</td></tr>
      <tr><td>Max Mach</td><td>${escapeHtml(fmtOpt(input.ascent.maxMach, 2, ''))}</td></tr>
      <tr><td>Sampled Max-Q</td><td>${escapeHtml(fmtOpt(input.ascent.maxDynamicPressurePa !== null ? input.ascent.maxDynamicPressurePa / 1000 : null, 2, 'kPa'))}</td></tr>
      <tr><td>Modeled Rail Exit Speed</td><td>${escapeHtml(fmtOpt(input.ascent.railExitSpeedMps, 1, 'm/s'))}</td></tr>
      <tr><td>Configured Rail Length</td><td>${escapeHtml(fmtOpt(input.ascent.configuredRailLengthM, 2, 'm'))}</td></tr>
      <tr><td>Rail-Exit Incidence (AoA)</td><td>${escapeHtml(fmtOpt(input.ascent.railExitAoaDeg, 1, '°'))}</td></tr>
    </tbody>
  </table>
  <h2>Recovery &amp; Per-Section Landing Energy</h2>
  <p>${input.recovery.descentRateMps == null ? '' : `<strong>Descent rate at touchdown:</strong> ${escapeHtml(fmtOpt(input.recovery.descentRateMps, 2, 'm/s'))} · `}<strong>Total Touchdown Speed (with drift):</strong> ${escapeHtml(fmtOpt(input.recovery.landingSpeedMps, 2, 'm/s'))} · <strong>Modeled Drift:</strong> ${escapeHtml(fmtOpt(input.recovery.driftM, 0, 'm'))}</p>
  ${sectionsRows ? `<table><thead><tr><th>Section</th><th>Mass (kg)</th><th>Speed (m/s)</th><th>KE (J)</th><th>Limit (J)</th></tr></thead><tbody>${sectionsRows}</tbody></table>` : ''}
  <p data-readiness-ejection-warning="true"><strong>Hardware test warning:</strong> ${escapeHtml(MANDATORY_EJECTION_WARNING)}</p>
  ${hazardRows ? `<h2>Dispersion &amp; Conditional Hazard Branches</h2><table><thead><tr><th>Branch</th><th>Provenance</th><th>Samples</th><th>KDE 90% Area</th><th>Conditional Waiver Capture</th></tr></thead><tbody>${hazardRows}</tbody></table>` : ''}
  ${notesList}
</body>
</html>
`;
}
