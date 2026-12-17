import { describe, expect, it } from 'vitest';
import { evaluateLaunchWindow, LAUNCH_WINDOW_DISCLAIMER } from './launchWindow';
import { computeRailCenteringAssist, RAIL_ASSIST_DISCLAIMER } from './railAssist';
import {
  buildReadinessPacketHtml,
  buildReadinessPacketJson,
  buildReadinessPacketMarkdown,
  MANDATORY_EJECTION_WARNING,
  READINESS_PACKET_DISCLAIMER,
} from '../formats/readinessPacket';
import {
  downloadMotorSimfileWithOfflineFallback,
  OfflineThrustCurveCache,
  type MotorSummary,
  type OfflineMotorStorageAdapter,
} from '../propulsion/thrustcurveApi';
import { evaluateCustomAeroTable, parseCustomAeroCsv } from '../aero/customAeroCsv';

describe('Wave 3b — Advisory Launch Window & Rail Centering Assist', () => {
  it('scores hourly launch windows transparently with strictly advisory Engineering model tiers (no Go/No-Go)', () => {
    const summary = evaluateLaunchWindow(
      [
        {
          validTimeISO: '2026-06-15T14:00:00Z',
          leadTimeHours: 3,
          surfaceWindMps: 2.5,
          surfaceWindFromDeg: 270,
          modeledDriftM: 320,
          waiverContainmentFraction: 0.96,
        },
        {
          validTimeISO: '2026-06-15T17:00:00Z',
          leadTimeHours: 6,
          surfaceWindMps: 11.2,
          surfaceWindFromDeg: 270,
          modeledDriftM: 2800,
          waiverContainmentFraction: 0.62,
        },
      ],
      { railExitSpeedMps: 22.0, waiverRadiusM: 3000 },
    );

    expect(summary.provenanceTier).toBe('engineering-model');
    expect(summary.disclaimer).toBe(LAUNCH_WINDOW_DISCLAIMER);
    expect(summary.bestHourIndex).toBe(0);
    expect(summary.hours[0].advisoryTier).toBe('favorable');
    expect(summary.hours[1].advisoryTier).toBe('elevated-risk');
    expect(summary.hours[1].flags.length).toBeGreaterThanOrEqual(2);
    // Never emit operational Go/No-Go authorization strings as tiers
    expect(JSON.stringify(summary.hours)).not.toMatch(/"go"|"no-go"/i);
  });

  it('computes safe rail elevation/azimuth centering and respects prohibited safety azimuth sectors', () => {
    const rec = computeRailCenteringAssist({
      baselineLandingEnuM: { eastM: 400, northM: 0 }, // drifts 400 m East
      apogeeAglM: 1500,
      railExitSpeedMps: 24,
      surfaceWindMps: 5,
      surfaceWindFromDeg: 270,
      maxTiltFromVerticalDeg: 10,
    });
    expect(rec.provenanceTier).toBe('engineering-model');
    expect(rec.disclaimer).toBe(RAIL_ASSIST_DISCLAIMER);
    // Should recommend pointing West (~270°) to offset East drift
    expect(rec.recommendedAzimuthDeg).toBe(270);
    expect(rec.recommendedElevationDeg).toBeGreaterThanOrEqual(80);
    expect(rec.recommendedElevationDeg).toBeLessThan(90);
    expect(rec.estimatedPostAssistMissM).toBeLessThan(rec.baselineMissM);

    // Prohibited spectator sector covering 270° ± 30° must clamp azimuth to 240° or 300°
    const clamped = computeRailCenteringAssist({
      baselineLandingEnuM: { eastM: 400, northM: 0 },
      apogeeAglM: 1500,
      railExitSpeedMps: 14, // below 15.24 m/s -> triggers speed advisory too
      surfaceWindMps: 5,
      surfaceWindFromDeg: 270,
      prohibitedAzimuthSector: { centerDeg: 270, halfWidthDeg: 30 },
    });
    expect([240, 300]).toContain(clamped.recommendedAzimuthDeg);
    expect(clamped.advisories.some((a) => /prohibited safety sector/i.test(a))).toBe(true);
    expect(clamped.advisories.some((a) => /50 ft\/s/i.test(a))).toBe(true);
  });
});

describe('Wave 3b — Flight Readiness Summary Packet, Offline ThrustCurve Cache & Custom CSV Aero', () => {
  it('generates XSS-escaped HTML, Markdown & JSON readiness packets with WASM SHA, disclaimer & BP warning', () => {
    const input = {
      generatedAtISO: '2026-06-15T12:00:00Z',
      projectName: 'IREC <Team> & "Alpha"',
      vehicleName: 'Alpha-30K',
      motorDesignation: 'AeroTech M1850W',
      stageCount: 1,
      dryMassKg: 14.2,
      loadedMassKg: 21.8,
      staticMarginCalibers: 2.15,
      wasmSha256: 'eaf20ff92247e3a6bda8e38bea9952259e0d59de9fe02c790e7cdea37c147c93',
      flightProvenanceTier: 'engineering-model' as const,
      site: { name: 'Spaceport America', latDeg: 32.99, lonDeg: -106.97, elevationAslM: 1400, waiverRadiusM: 8000 },
      weather: {
        source: 'HRRR 3 km',
        forecastValidISO: '2026-06-15T15:00:00Z',
        forecastIssuedISO: '2026-06-15T12:00:00Z',
        leadTimeHours: 3.0,
        surfaceWindMps: 4.5,
        surfaceWindFromDeg: 245,
      },
      ascent: {
        apogeeAglM: 9144,
        maxMach: 1.65,
        maxDynamicPressurePa: 78_500,
        effectiveRailExitSpeedMps: 31.2,
        effectiveRailLengthM: 3.6,
        railExitAoaDeg: 8.2,
      },
      recovery: {
        landingSpeedMps: 5.4,
        driftM: 1420,
        sections: [{ sectionName: 'Booster', massKg: 7.5, descentSpeedMps: 5.4, kineticEnergyJ: 109.4, limitJ: 101.7 }],
        ejectionWarningRequired: true,
      },
      hazards: [
        { branch: 'nominal' as const, provenanceTier: 'engineering-model' as const, sampleCount: 120, kde90AreaKm2: 3.4, waiverContainmentPct: 98.3 },
      ],
    };

    const html = buildReadinessPacketHtml(input);
    expect(html).toContain(READINESS_PACKET_DISCLAIMER);
    expect(html).toContain(MANDATORY_EJECTION_WARNING);
    expect(html).toContain('eaf20ff92247e3a6bda8e38bea9952259e0d59de9fe02c790e7cdea37c147c93');
    expect(html).toContain('IREC &lt;Team&gt; &amp; &quot;Alpha&quot;');
    expect(html).not.toContain('<Team>');

    const md = buildReadinessPacketMarkdown(input);
    expect(md).toContain(READINESS_PACKET_DISCLAIMER);
    expect(md).toContain('AeroTech M1850W');

    const json = JSON.parse(buildReadinessPacketJson(input));
    expect(json.schema).toBe('astraea.readiness-packet.v1');
    expect(json.disclaimer).toBe(READINESS_PACKET_DISCLAIMER);
  });

  it('caches ThrustCurve simfiles locally and falls back cleanly offline with preserved attribution', async () => {
    const mem = new Map<string, string>();
    const storage: OfflineMotorStorageAdapter = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, v),
      removeItem: (k) => void mem.delete(k),
    };
    const cache = new OfflineThrustCurveCache(storage);
    const motor: MotorSummary = {
      id: 'at-k550w',
      designation: 'K550W',
      manufacturer: 'AeroTech',
      totalImpulseNs: 1858,
      avgThrustN: 550,
      burnTimeS: 3.4,
      diameterMm: 54,
      lengthMm: 410,
    };
    const engText = '; AeroTech K550W\nK550W 54 410 0 0.85 1.55 AT\n0.1 600\n3.4 0\n;\n';
    const b64 = btoa(engText);

    const onlineFetch = async () =>
      new Response(JSON.stringify({ results: [{ motorId: 'at-k550w', format: 'RASP', source: 'cert', data: b64 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    const live = await downloadMotorSimfileWithOfflineFallback(motor, onlineFetch, cache, {
      minRequestIntervalMs: 0,
      cacheTtlMs: 0,
    });
    expect(live.servedFromOfflineCache).toBe(false);
    expect(live.simfileText).toBe(engText);
    expect(live.profileUrl).toBe('https://www.thrustcurve.org/motors/at-k550w/');

    // Now simulate complete airplane-mode network outage -> serves cached simfile with explicit provenance!
    const offlineFetch = async () => {
      throw new Error('Network offline');
    };
    const fallback = await downloadMotorSimfileWithOfflineFallback(motor, offlineFetch, cache, {
      minRequestIntervalMs: 0,
      cacheTtlMs: 0,
    });
    expect(fallback.servedFromOfflineCache).toBe(true);
    expect(fallback.simfileText).toBe(engText);
    expect(fallback.profileUrl).toBe('https://www.thrustcurve.org/motors/at-k550w/');
    expect(cache.searchCached('K550')).toHaveLength(1);
  });

  it('parses and interpolates custom OpenVSP/CFD CSV aero tables and rejects malformed tables fail-closed', () => {
    const csv = [
      '\uFEFF# OpenVSP VSPAERO sweep',
      'Mach,Cd_off,Cd_on,CNa,CP',
      '0.0,0.42,0.38,14.5,1.25',
      '0.8,0.48,0.44,15.8,1.28',
      '1.2,0.78,0.70,17.0,1.38',
      '2.5,0.52,0.46,11.2,1.30',
    ].join('\n');

    const table = parseCustomAeroCsv(csv, 'vspaero-alpha.csv');
    expect(table.provenanceTier).toBe('engineering-model');
    expect(table.minMach).toBe(0);
    expect(table.maxMach).toBe(2.5);
    expect(table.hasPowerOnCd).toBe(true);

    const mid = evaluateCustomAeroTable(table, 1.0);
    expect(mid.extrapolated).toBe(false);
    expect(mid.cdPowerOff).toBeCloseTo(0.63, 4);
    expect(mid.cdPowerOn).toBeCloseTo(0.57, 4);
    expect(mid.cnAlphaPerRad).toBeCloseTo(16.4, 4);

    const clamped = evaluateCustomAeroTable(table, 4.0);
    expect(clamped.extrapolated).toBe(true);
    expect(clamped.machClamped).toBe(2.5);

    // Reject duplicate Mach & negative Cd fail-closed
    expect(() => parseCustomAeroCsv('Mach,Cd_off\n0.5,0.4\n0.5,0.5')).toThrow(/Duplicate Mach/);
    expect(() => parseCustomAeroCsv('Mach,Cd_off\n0.5,-0.1\n1.0,0.5')).toThrow(/invalid Cd_off/i);
  });
});
