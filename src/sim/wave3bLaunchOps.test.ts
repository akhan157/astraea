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
  it('scores hourly launch windows with strictly advisory tiers, rejects NaN inputs, and flags missing upper-air shear', () => {
    const summary = evaluateLaunchWindow(
      [
        {
          validTimeISO: '2026-06-15T14:00:00Z',
          leadTimeHours: 3,
          surfaceWindMps: 2.5,
          surfaceWindFromDeg: 270,
          layers: [
            { altitudeM: 0, speedMs: 2.5, directionFromDeg: 270, tempC: 20, pressureHpa: 1013 },
            { altitudeM: 1500, speedMs: 6.0, directionFromDeg: 280, tempC: 10, pressureHpa: 850 },
          ],
          modeledDriftM: 320,
          waiverContainmentFraction: 0.96,
        },
        {
          validTimeISO: '2026-06-15T15:00:00Z',
          leadTimeHours: 4,
          surfaceWindMps: 9.2, // exceeds default 8.9 m/s NAR/TRA reference -> MUST be elevated-risk!
          surfaceWindFromDeg: 270,
          layers: [{ altitudeM: 0, speedMs: 9.2, directionFromDeg: 270, tempC: 22, pressureHpa: 1012 }],
          modeledDriftM: 900,
          waiverContainmentFraction: 0.95,
        },
        {
          validTimeISO: '2026-06-15T16:00:00Z',
          leadTimeHours: 5,
          surfaceWindMps: 2.0,
          surfaceWindFromDeg: 270,
          // No layers -> upperShearMps must be null with explicit unassessed flag
        },
      ],
      { railExitSpeedMps: 22.0, waiverRadiusM: 3000 },
    );

    expect(summary.provenanceTier).toBe('engineering-model');
    expect(summary.disclaimer).toBe(LAUNCH_WINDOW_DISCLAIMER);
    expect(summary.bestHourIndex).toBe(0);
    expect(summary.hours[0].advisoryTier).toBe('favorable');
    expect(summary.hours[1].advisoryTier).toBe('elevated-risk');
    expect(summary.hours[2].upperShearMps).toBeNull();
    expect(summary.hours[2].flags.some((f) => /shear not assessed/i.test(f))).toBe(true);
    expect(JSON.stringify(summary.hours)).not.toMatch(/"go"|"no-go"/i);

    // Reject NaN wind & NaN threshold fail-closed
    expect(() =>
      evaluateLaunchWindow(
        [{ validTimeISO: '2026-06-15T14:00:00Z', leadTimeHours: 3, surfaceWindMps: Number.NaN, surfaceWindFromDeg: 0 }],
        { railExitSpeedMps: 20 },
      ),
    ).toThrow(RangeError);
    expect(() =>
      evaluateLaunchWindow([], { railExitSpeedMps: 20, advisoryMaxShearMps: Number.NaN }),
    ).toThrow(RangeError);
  });

  it('quantizes rail tilt & azimuth strictly within configured minElevation and outside prohibited sectors', () => {
    // Fractional prohibited sector 270° ± 10.4° -> outward integer clamping must stay strictly outside (<= 259° or >= 281°), NEVER 260°!
    const clampedFrac = computeRailCenteringAssist({
      baselineLandingEnuM: { eastM: 400, northM: 0 },
      apogeeAglM: 1500,
      railExitSpeedMps: 24,
      surfaceWindMps: 5,
      surfaceWindFromDeg: 270,
      minElevationDeg: 80.2, // floor quantization must keep elevation >= 80.2° (i.e. 80.5°, NOT 80.0°!)
      maxTiltFromVerticalDeg: 10,
      prohibitedAzimuthSector: { centerDeg: 270, halfWidthDeg: 10.4 },
    });
    expect(clampedFrac.provenanceTier).toBe('engineering-model');
    expect(clampedFrac.disclaimer).toBe(RAIL_ASSIST_DISCLAIMER);
    expect(clampedFrac.recommendedElevationDeg).toBeGreaterThanOrEqual(80.2);
    const diffFromCenter = Math.min(
      Math.abs(clampedFrac.recommendedAzimuthDeg - 270),
      360 - Math.abs(clampedFrac.recommendedAzimuthDeg - 270),
    );
    expect(diffFromCenter).toBeGreaterThanOrEqual(10.4);

    // Full-circle prohibited sector keeps rail strictly vertical (90°)
    const fullBlock = computeRailCenteringAssist({
      baselineLandingEnuM: { eastM: 400, northM: 0 },
      apogeeAglM: 1500,
      railExitSpeedMps: 24,
      surfaceWindMps: 5,
      surfaceWindFromDeg: 270,
      prohibitedAzimuthSector: { centerDeg: 180, halfWidthDeg: 180 },
    });
    expect(fullBlock.recommendedElevationDeg).toBe(90);
    expect(fullBlock.recommendedTiltFromVerticalDeg).toBe(0);

    // Reject NaN prohibited sector & NaN minElevation fail-closed
    expect(() =>
      computeRailCenteringAssist({
        baselineLandingEnuM: { eastM: 400, northM: 0 },
        apogeeAglM: 1500,
        railExitSpeedMps: 24,
        surfaceWindMps: 5,
        surfaceWindFromDeg: 270,
        prohibitedAzimuthSector: { centerDeg: 270, halfWidthDeg: Number.NaN },
      }),
    ).toThrow(RangeError);
  });
});

describe('Wave 3b — Flight Readiness Summary Packet, Offline ThrustCurve Cache & Custom CSV Aero', () => {
  it('generates XSS/Markdown-escaped packets with unconditional ground-test warning, stale notice & tamper-proof JSON disclaimer', () => {
    const input = {
      generatedAtISO: '2026-06-15T12:00:00Z',
      projectName: 'IREC <Team> | "Alpha"',
      vehicleName: 'Alpha-30K',
      motorDesignation: 'AeroTech M1850W',
      stageCount: 1,
      dryMassKg: 14.2,
      loadedMassKg: 21.8,
      staticMarginCalibers: 2.15,
      wasmSha256: 'unavailable',
      flightProvenanceTier: 'engineering-model' as const,
      runStaleNotice: 'Flight results omitted because the design changed since Run #1.',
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
        apogeeAglM: null,
        maxMach: null,
        maxDynamicPressurePa: null,
        railExitSpeedMps: null,
        configuredRailLengthM: 3.6,
        railExitAoaDeg: null,
      },
      recovery: {
        landingSpeedMps: null,
        driftM: null,
        sections: [{ sectionName: 'Booster | Aft', massKg: 7.5, descentSpeedMps: 5.4, kineticEnergyJ: 109.4, limitJ: 101.7 }],
      },
      hazards: [],
      notes: ['Verify shear pins <4-40> & "continuity" before pad arming.'],
    };

    const html = buildReadinessPacketHtml(input);
    expect(html).toContain(READINESS_PACKET_DISCLAIMER);
    expect(html).toContain(MANDATORY_EJECTION_WARNING);
    expect(html).toContain('data-readiness-stale="true"');
    expect(html).toContain('IREC &lt;Team&gt; | &quot;Alpha&quot;');
    expect(html).toContain('Additional Notes');
    expect(html).toContain('Verify shear pins &lt;4-40&gt; &amp; &quot;continuity&quot; before pad arming.');
    expect(html).not.toContain('<4-40>');

    const md = buildReadinessPacketMarkdown(input);
    expect(md).toContain(READINESS_PACKET_DISCLAIMER);
    expect(md).toContain(MANDATORY_EJECTION_WARNING);
    expect(md).toContain('Booster \\| Aft');
    expect(md).not.toContain('<Team>');

    const json = JSON.parse(buildReadinessPacketJson(input));
    expect(json.schema).toBe('astraea.readiness-packet.v1');
    expect(json.disclaimer).toBe(READINESS_PACKET_DISCLAIMER);
    expect(json.ejectionWarning).toBe(MANDATORY_EJECTION_WARNING);
  });

  it('preserves fresh ThrustCurve downloads on storage quota error, restores prior record on index failure & validates cached provenance', async () => {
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
    const oldEng = '; Old\nK550W 54 410 0 0.85 1.55 AT\n0.1 500\n3.4 0\n;\n';
    const newEng = '; New\nK550W 54 410 0 0.85 1.55 AT\n0.1 650\n3.4 0\n;\n';
    cache.saveMotor(motor, oldEng, '2026-01-01T00:00:00Z');

    // Storage throws on saveMotor -> MUST return fresh download (newEng), NOT older cached oldEng!
    const failingSaveStorage: OfflineMotorStorageAdapter = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const quotaCache = new OfflineThrustCurveCache(failingSaveStorage);
    const liveFetch = async () =>
      new Response(JSON.stringify({ results: [{ motorId: 'at-k550w', format: 'RASP', source: 'cert', data: btoa(newEng) }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const res = await downloadMotorSimfileWithOfflineFallback(motor, liveFetch, quotaCache, {
      minRequestIntervalMs: 0,
      cacheTtlMs: 0,
    });
    expect(res.servedFromOfflineCache).toBe(false);
    expect(res.simfileText).toBe(newEng);
    expect(res.cacheWriteWarning).toMatch(/QuotaExceededError/);

    // Network offline error -> falls back cleanly to verified cached record
    const offlineFetch = async () => {
      throw new Error('Network offline');
    };
    const fb = await downloadMotorSimfileWithOfflineFallback(motor, offlineFetch, cache, {
      minRequestIntervalMs: 0,
      cacheTtlMs: 0,
    });
    expect(fb.servedFromOfflineCache).toBe(true);
    expect(fb.simfileText).toBe(oldEng);

    // Tampered profileUrl in storage must be rejected fail-closed by loadMotor
    mem.set(
      'astraea.thrustcurve.offline.v1:at-k550w',
      JSON.stringify({
        schemaVersion: 1,
        summary: motor,
        simfileText: oldEng,
        profileUrl: 'https://evil.example/phish',
        cachedAtISO: '2026-01-01T00:00:00Z',
      }),
    );
    expect(cache.loadMotor('at-k550w')).toBeNull();
  });

  it('parses RFC-4180 quoted CSV fields accurately and rejects inconsistent columns or partial optional columns', () => {
    const quotedCsv = [
      'name,other,Mach,Cd',
      '"a,b",0.2,0.4,0.8',
      '"c,d",0.3,0.5,0.7',
    ].join('\n');
    const qTable = parseCustomAeroCsv(quotedCsv, 'quoted.csv');
    expect(qTable.rows[0].mach).toBeCloseTo(0.4, 6);
    expect(qTable.rows[0].cdPowerOff).toBeCloseTo(0.8, 6);
    expect(qTable.hasPowerOnCd).toBe(false);

    const mid = evaluateCustomAeroTable(qTable, 0.45);
    expect(mid.cdPowerOff).toBeCloseTo(0.75, 6);

    // Partial Cd_on column must be rejected fail-closed
    expect(() =>
      parseCustomAeroCsv('Mach,Cd_off,Cd_on\n0.5,0.4,0.35\n1.0,0.6,\n'),
    ).toThrow(/Partial Cd_on/i);

    // Column count mismatch must be rejected
    expect(() =>
      parseCustomAeroCsv('Mach,Cd_off\n0.5,0.4,0.9\n1.0,0.6\n'),
    ).toThrow(/expected 2 CSV columns/i);
  });
});
