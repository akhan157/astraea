import { describe, expect, it } from 'vitest';
import { verificationReportHtml, verificationReportMarkdown, type ReportInputs } from './verificationReport';
import { buildReadinessPacketHtml } from '../formats/readinessPacket';
import { RULESETS } from './rulesets';

const HOSTILE_INPUTS: ReportInputs = {
  vehicleName: 'Evil <img src=x onerror=alert(1)>\r## Injected | Heading',
  appVersion: '2.3.0',
  generatedAt: '2026-12-19T00:00:00Z',
  motor: 'M1800 | <script>alert(2)</script>\nFakeRow',
  ruleset: Object.values(RULESETS)[0],
  checks: [],
  sections: [
    { ids: ['s1'], name: 'Upper | Bay\n## ForgedSection <script>x</script>', stageLabel: 'Sustainer | <b>1</b>\rRow', massKg: 2.5, energyJ: 35.0 },
  ],
  vehicle: { lengthM: 2.0, diameterM: 0.1, liftoffMassKg: 5.0, cgM: 1.2, cpM: 1.5, marginCal: 3.0 },
  flight: {
    apogeeM: 1200,
    apogeeTimeS: 14.2,
    maxSpeedMps: 180,
    maxMach: 0.55,
    railExitMps: 22,
    landingUnavailableReason: 'bad | reason\r\n## ForgedFlight',
    validity: 'FAIL',
  },
  windModel: 'Calm | <svg onload=1>\n## ForgedWind',
  dispersionNote: 'Skipped | <img src=x>\r## ForgedDisp',
  provenance: {
    inputKey: 'key`injected',
    engine: 'wasm <svg onload=alert(3)>',
    runAt: '2026-12-19T00:00:00Z',
  },
};

describe('verificationReport & readinessPacket hostile-input escaping and CSP', () => {
  it('neutralizes HTML/script tags, pipe table breaks, and CR/LF heading injection in Markdown and HTML without double-escaping', () => {
    const md = verificationReportMarkdown(HOSTILE_INPUTS);
    expect(md).not.toContain('\n## Injected');
    expect(md).not.toContain('\nFakeRow');
    expect(md).not.toContain('\n## ForgedSection');
    expect(md).not.toContain('\n## ForgedFlight');
    expect(md).not.toContain('\n## ForgedWind');
    expect(md).not.toContain('\r');
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('<img src=x');
    expect(md).not.toContain('<svg onload=');
    expect(md).toContain('| Motor | M1800 / &lt;script&gt;alert(2)&lt;/script&gt; FakeRow |');
    expect(md).toContain('| Sustainer / &lt;b&gt;1&lt;/b&gt; Row | Upper / Bay ## ForgedSection &lt;script&gt;x&lt;/script&gt; | 2.500 kg |');

    const html = verificationReportHtml(HOSTILE_INPUTS);
    expect(html).toContain('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<svg onload=');
    expect(html).not.toContain('&amp;lt;');
    expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;b&gt;1&lt;/b&gt;');
  });

  it('includes strict CSP meta tag and escapes hostile fields in Flight Readiness Packet HTML', () => {
    const html = buildReadinessPacketHtml({
      projectName: 'Proj <script>alert(1)</script>',
      vehicleName: 'Veh <img src=x onerror=alert(2)>',
      motorDesignation: 'K550W',
      stageCount: 1,
      generatedAtISO: '2026-12-19T00:00:00Z',
      wasmSha256: 'a'.repeat(64),
      flightProvenanceTier: 'benchmarked',
      dryMassKg: 4.0,
      loadedMassKg: 5.5,
      staticMarginCalibers: 2.0,
      site: { name: 'Pad <b>1</b>', latDeg: 34.7, lonDeg: -86.6, elevationAslM: 200 },
      weather: { source: 'Manual', forecastValidISO: null, forecastIssuedISO: null, leadTimeHours: null, surfaceWindMps: 3, surfaceWindFromDeg: 180 },
      ascent: {
        apogeeAglM: 1200,
        maxMach: 0.7,
        maxDynamicPressurePa: 22000,
        railExitSpeedMps: 24,
        configuredRailLengthM: 3.0,
        railExitAoaDeg: 1.5,
      },
      recovery: { landingSpeedMps: 6.0, driftM: 150, sections: [] },
      hazards: [],
    });
    expect(html).toContain('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'" />');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
