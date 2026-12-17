import { describe, expect, it } from 'vitest';
import {
  assertLocationConsent,
  blendPadAnemometer,
  buildNoaaHrrrArchiveDescriptor,
  enuToWind,
  evaluateForecastStaleness,
  fetchForecastEnsembleProfile,
  parseOpenMeteoEnsembleSpread,
  selectRegionalForecastModel,
  windToENU,
  type WindEnsembleLayer,
} from './weather';

describe('Wave 2 forecast-led upper-air, ensemble spread, pad blend & NOAA HRRR archive', () => {
  it('selects HRRR for CONUS, ICON-D2 for Central Europe, and ECMWF globally', () => {
    expect(selectRegionalForecastModel(32.99, -106.97).deterministic).toBe('ncep_hrrr_conus');
    expect(selectRegionalForecastModel(48.1, 11.5).deterministic).toBe('icon_d2');
    expect(selectRegionalForecastModel(-33.8, 151.2).deterministic).toBe('ecmwf_ifs025');
    expect(() => selectRegionalForecastModel(95, 0)).toThrow(RangeError);
  });

  it('enforces explicit location-sharing consent and BYO commercial API key', () => {
    expect(() =>
      assertLocationConsent({ provider: 'open-meteo-noncommercial', locationSharingConsent: false }),
    ).toThrow(/consent/);
    expect(() =>
      assertLocationConsent({ provider: 'open-meteo-commercial-byo', locationSharingConsent: true }),
    ).toThrow(/apiKey/);
    expect(() =>
      assertLocationConsent({
        provider: 'open-meteo-commercial-byo',
        apiKey: 'secret-key',
        locationSharingConsent: true,
      }),
    ).not.toThrow();
  });

  it('flags stale forecasts older than 6 h or > 24 h lead time', () => {
    const fresh = evaluateForecastStaleness('2026-06-15T09:00:00Z', '2026-06-15T12:00:00Z', '2026-06-15T10:30:00Z');
    expect(fresh.stale).toBe(false);
    expect(fresh.warning).toBeNull();

    const old = evaluateForecastStaleness('2026-06-15T00:00:00Z', '2026-06-15T12:00:00Z', '2026-06-15T09:00:00Z');
    expect(old.stale).toBe(true);
    expect(old.warning).toContain('9.0 h old');

    const farLead = evaluateForecastStaleness('2026-06-15T09:00:00Z', '2026-06-18T12:00:00Z', '2026-06-15T09:30:00Z');
    expect(farLead.stale).toBe(true);
    expect(farLead.warning).toContain('T-3 h');
  });

  it('parses Open-Meteo ensemble member wind spread into ENU (uSigma, vSigma)', () => {
    const json = {
      hourly: {
        time: ['2026-06-15T12:00'],
        wind_speed_850hPa_member01: [8.0],
        wind_direction_850hPa_member01: [270],
        wind_speed_850hPa_member02: [12.0],
        wind_direction_850hPa_member02: [270],
        wind_speed_850hPa_member03: [10.0],
        wind_direction_850hPa_member03: [250],
      },
    };
    const map = parseOpenMeteoEnsembleSpread(json, '2026-06-15T12:00:00Z');
    const l850 = map.get(850)!;
    expect(l850.memberCount).toBe(3);
    expect(l850.uMeanMps).toBeGreaterThan(9); // blowing east from ~270 deg
    expect(l850.uSigmaMps).toBeGreaterThan(1.5);
    expect(l850.vSigmaMps).toBeGreaterThan(1.0);
  });

  it('blends a pad handheld anemometer reading smoothly across 0–400 m AGL while preserving upper layers', () => {
    const mk = (alt: number, spd: number, dir: number): WindEnsembleLayer => {
      const enu = windToENU(spd, dir);
      return {
        altitudeM: alt,
        speedMs: spd,
        directionFromDeg: dir,
        tempC: 20,
        pressureHpa: 900,
        uMeanMps: enu.east,
        vMeanMps: enu.north,
        uEnsembleSigmaMps: 1.0,
        vEnsembleSigmaMps: 1.0,
        uSigmaMps: 1.5,
        vSigmaMps: 1.5,
        memberCount: 20,
      };
    };
    // Pad at 1000 m ASL; forecast blows from North (0 deg, 10 m/s), pad reads West (270 deg, 4 m/s)
    const layers = [mk(1050, 10, 0), mk(1200, 10, 0), mk(1500, 10, 0)];
    const blended = blendPadAnemometer(
      layers,
      { speedMs: 4.0, directionFromDeg: 270, padAltitudeAslM: 1000 },
      400,
    );
    // Prepended exact pad knot at 1000 m ASL
    expect(blended[0].altitudeM).toBe(1000);
    expect(blended[0].speedMs).toBeCloseTo(4.0, 6);
    expect(blended[0].directionFromDeg).toBeCloseTo(270, 6);
    // Mid-layer (200 m AGL) is exact 50/50 vector blend of (4, 0) and (0, -10) -> (2, -5)
    const mid = blended.find((l) => l.altitudeM === 1200)!;
    const expectedMid = enuToWind(2, -5);
    expect(mid.speedMs).toBeCloseTo(expectedMid.speedMs, 6);
    expect(mid.directionFromDeg).toBeCloseTo(expectedMid.directionFromDeg, 6);
    // Upper layer (500 m AGL > 400 m) is untouched
    const top = blended.find((l) => l.altitudeM === 1500)!;
    expect(top.speedMs).toBeCloseTo(10.0, 6);
    expect(top.directionFromDeg).toBeCloseTo(0, 6);
  });

  it('builds exact NOAA HRRR S3 archive descriptor flooring launch time for >= T-3 h lead', () => {
    const desc = buildNoaaHrrrArchiveDescriptor('2026-06-15T15:00:00Z', 3);
    expect(desc.cycleDateYmd).toBe('20260615');
    expect(desc.cycleHourUtc).toBe(12);
    expect(desc.forecastHour).toBe(3);
    expect(desc.s3BucketUrl).toBe(
      'https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.20260615/conus/hrrr.t12z.wrfprsf03.grib2',
    );
    // 12:45 UTC must floor to 12:00 - 3h = 09:00 UTC (3h45 lead, never rounding up to 10:00 UTC / 2h45!)
    const desc45 = buildNoaaHrrrArchiveDescriptor('2026-06-15T12:45:00Z', 3);
    expect(desc45.cycleHourUtc).toBe(9);
  });

  it('fails closed when noaa-hrrr-s3-archive is passed to live fetchForecastEnsembleProfile', async () => {
    await expect(
      fetchForecastEnsembleProfile(
        32.99,
        -106.97,
        '2026-06-15T15:00:00Z',
        { provider: 'noaa-hrrr-s3-archive', locationSharingConsent: true },
        1.2,
      ),
    ).rejects.toThrow(/zero hindsight leakage/i);
  });

  it('fetches combined deterministic + ensemble profile with gust floor applied', async () => {
    const fakeFetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ensemble-api')) {
        return new Response(
          JSON.stringify({
            hourly: {
              time: ['2026-06-15T15:00'],
              wind_speed_850hPa_member01: [6],
              wind_direction_850hPa_member01: [270],
              wind_speed_850hPa_member02: [10],
              wind_direction_850hPa_member02: [270],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          utc_offset_seconds: 0,
          hourly: {
            time: ['2026-06-15T15:00'],
            temperature_850hPa: [12],
            wind_speed_850hPa: [8],
            wind_direction_850hPa: [270],
          },
        }),
        { status: 200 },
      );
    };
    const prof = await fetchForecastEnsembleProfile(
      32.99,
      -106.97,
      '2026-06-15T15:00:00Z',
      { provider: 'open-meteo-noncommercial', locationSharingConsent: true },
      1.2,
      fakeFetch,
    );
    expect(prof.deterministicModel).toBe('ncep_hrrr_conus');
    expect(prof.layers).toHaveLength(1);
    // Member spread sqrt(8) = 2.828 m/s combined in quadrature with 1.2 m/s floor -> ~3.07 m/s
    expect(prof.layers[0].uSigmaMps).toBeCloseTo(Math.hypot(Math.sqrt(8), 1.2), 6);
    expect(prof.layers[0].vSigmaMps).toBeCloseTo(1.2, 6);
  });
});
