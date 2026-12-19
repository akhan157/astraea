/**
 * Weather: live atmospheric soundings from Open-Meteo and manual wind-shear
 * profiles for trajectory simulation.
 *
 * Conventions (must stay consistent with getWindVectorAt in
 * src/dynamics/loads.ts):
 *  - Wind direction is METEOROLOGICAL: directionFromDeg is the compass
 *    bearing the wind comes FROM, clockwise from north (0 = north,
 *    90 = east).
 *  - ENU frame: East = +x, North = +y (Up = +z is unused here). A wind FROM
 *    direction d blows TOWARD d + 180 deg, so its ENU velocity is
 *    east = -v sin(d), north = -v cos(d).
 *  - Open-Meteo pressure-level soundings carry no altitude; altitudeM is
 *    derived from pressure with the ISA barometric formula.
 */

export interface WindLayer {
  /** Altitude (m, MSL), ISA-derived from the pressure level. */
  altitudeM: number;
  /** Horizontal wind speed (m/s). */
  speedMs: number;
  /** Direction the wind comes FROM, degrees from north, clockwise. */
  directionFromDeg: number;
  /** Air temperature at the level (deg C). */
  tempC: number;
  /** Atmospheric pressure at the level (hPa). */
  pressureHpa: number;
}

/** Manual (user-authored) wind shear table, e.g. for launch-site override. */
export interface ManualWindTable {
  layers: WindLayer[];
}

/** Pressure levels supported by the Open-Meteo forecast API (hPa). */
const PRESSURE_LEVELS_HPA = [
  1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 725, 700, 650, 600,
  550, 500, 450, 400, 350, 300, 250, 200, 150, 100,
] as const;

const OPEN_METEO_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const FETCH_TIMEOUT_MS = 10_000;
const HOUR_MS = 3_600_000;

const LEVEL_RE = /^(temperature|wind_speed|wind_direction)_(\d{3,4})hPa$/;

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Standard-atmosphere pressure-to-altitude conversion (m, MSL). */
function pressureToAltitudeM(pressureHpa: number): number {
  return 44330.77 * (1 - Math.pow(pressureHpa / 1013.25, 0.1902632));
}

/** Nearest forecast hour, with an explicit UTC/offset launch-time reference. */
export function forecastHourUTC(launchTimeISO: string): string {
  const launchMs = Date.parse(launchTimeISO);
  if (!Number.isFinite(launchMs) || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(launchTimeISO)) {
    throw new TypeError('forecastHourUTC: launch time must include a UTC or numeric offset reference');
  }
  return new Date(Math.round(launchMs / HOUR_MS) * HOUR_MS).toISOString();
}

/**
 * Parses an Open-Meteo pressure-level forecast response into a WindLayer[]
 * sounding. Each declared pressure level must carry temperature_<p>hPa,
 * wind_speed_<p>hPa and wind_direction_<p>hPa arrays of equal, non-zero
 * length of finite numbers aligned with hourly.time. The selected hour is the
 * nearest UTC hour to launch, never a fallback to the response's first row.
 * Layers are returned ascending by altitude. Throws TypeError on a missing or
 * ambiguous time reference or any shape violation.
 */
export function parseOpenMeteoSounding(json: unknown, launchTimeISO: string): WindLayer[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new TypeError('parseOpenMeteoSounding: response must be a JSON object');
  }
  const root = json as Record<string, unknown>;
  const hourly = root.hourly;
  if (typeof hourly !== 'object' || hourly === null || Array.isArray(hourly)) {
    throw new TypeError('parseOpenMeteoSounding: response.hourly must be an object');
  }
  const times = (hourly as Record<string, unknown>).time;
  if (root.utc_offset_seconds !== 0 || !Array.isArray(times) || times.length === 0 || !times.every((time: unknown) => typeof time === 'string')) {
    throw new TypeError('parseOpenMeteoSounding: a non-empty UTC hourly time grid is required');
  }
  const hours = times as string[];
  const hour = forecastHourUTC(launchTimeISO).slice(0, 16);
  const index = hours.indexOf(hour);
  if (index < 0 || index !== hours.lastIndexOf(hour)) {
    throw new TypeError(`parseOpenMeteoSounding: forecast hour ${hour} UTC is absent or ambiguous`);
  }

  // Collect each declared pressure level across the three variable families.
  const levelFields = new Map<
    number,
    { temp?: unknown; speed?: unknown; dir?: unknown }
  >();
  for (const [key, value] of Object.entries(hourly)) {
    const match = LEVEL_RE.exec(key);
    if (!match) continue;
    const family = match[1] as 'temperature' | 'wind_speed' | 'wind_direction';
    const level = Number(match[2]);
    const entry = levelFields.get(level) ?? { temp: undefined, speed: undefined, dir: undefined };
    if (family === 'temperature') entry.temp = value;
    else if (family === 'wind_speed') entry.speed = value;
    else entry.dir = value;
    levelFields.set(level, entry);
  }
  if (levelFields.size === 0) {
    throw new TypeError('parseOpenMeteoSounding: no pressure-level variables found');
  }

  const layers: WindLayer[] = [];
  for (const [level, fields] of levelFields) {
    const { temp, speed, dir } = fields;
    if (temp === undefined || speed === undefined || dir === undefined) {
      throw new TypeError(
        `parseOpenMeteoSounding: level ${level} is missing one of temperature/wind_speed/wind_direction`
      );
    }
    for (const [family, value] of [
      ['temperature', temp],
      ['wind_speed', speed],
      ['wind_direction', dir],
    ] as const) {
      if (!Array.isArray(value) || value.length === 0 || !value.every(isFiniteNumber)) {
        throw new TypeError(
          `parseOpenMeteoSounding: hourly.${family}_${level}hPa must be a non-empty array of finite numbers`
        );
      }
    }
    const tempArr = temp as number[];
    const speedArr = speed as number[];
    const dirArr = dir as number[];
    if (tempArr.length !== hours.length || tempArr.length !== speedArr.length || tempArr.length !== dirArr.length) {
      throw new TypeError(`parseOpenMeteoSounding: level ${level} arrays have mismatched lengths`);
    }
    layers.push({
      altitudeM: pressureToAltitudeM(level),
      speedMs: speedArr[index],
      directionFromDeg: dirArr[index],
      tempC: tempArr[index],
      pressureHpa: level,
    });
  }

  layers.sort((a, b) => a.altitudeM - b.altitudeM);
  return layers;
}

/**
 * Fetches the nearest launch-hour sounding for a coordinate from Open-Meteo.
 * Requests only that UTC hour of the pressure-level grid, with wind speed in
 * m/s, and aborts after 10 s. Throws on non-2xx responses, transport failure, and invalid
 * response shapes (see parseOpenMeteoSounding).
 */
export async function fetchSounding(
  lat: number,
  lon: number,
  launchTimeISO: string,
  fetchImpl: FetchLike = fetch
): Promise<WindLayer[]> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new TypeError(`fetchSounding: latitude/longitude must be finite numbers (got lat=${lat}, lon=${lon})`);
  }
  const url = new URL(OPEN_METEO_ENDPOINT);
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('wind_speed_unit', 'ms');
  const hour = forecastHourUTC(launchTimeISO).slice(0, 16);
  url.searchParams.set('timezone', 'UTC');
  url.searchParams.set('start_hour', hour);
  url.searchParams.set('end_hour', hour);
  const hourly = PRESSURE_LEVELS_HPA.flatMap((p) => [
    `temperature_${p}hPa`,
    `wind_speed_${p}hPa`,
    `wind_direction_${p}hPa`,
  ]);
  url.searchParams.set('hourly', hourly.join(','));

  const res = await fetchImpl(url.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) {
    throw new Error(`fetchSounding: Open-Meteo responded with HTTP ${res.status}`);
  }
  return parseOpenMeteoSounding(await res.json(), launchTimeISO);
}

const MS_PER_DAY = 86_400_000;

/**
 * Open-Meteo's forecast range: the free API serves `OPEN_METEO_FORECAST_HORIZON_DAYS`
 * days of hourly pressure-level data (the 16-day range requires a paid key).
 * resolveForecastWinds fails closed on launch times at or beyond this horizon.
 */
export const OPEN_METEO_FORECAST_HORIZON_DAYS = 7;

/**
 * Forecast-wind hook for an upcoming launch: validates the launch time
 * against Open-Meteo's forecast range, then delegates to fetchSounding for
 * the pressure-level profile.
 *
 * Horizon limits: the free Open-Meteo forecast API covers roughly
 * [now, now + 7 days] (`OPEN_METEO_FORECAST_HORIZON_DAYS`). A launch time in
 * the past or beyond that horizon is rejected with a RangeError rather than
 * silently served a profile for the wrong day. The request and parser both
 * select the nearest UTC forecast hour to launch. Multi-day-out forecasts
 * should still be re-checked on launch day. Non-finite coordinates and
 * unparsable ISO-8601 timestamps throw TypeError; transport and response
 * failures propagate from fetchSounding.
 */
export async function resolveForecastWinds(
  lat: number,
  lon: number,
  launchTimeISO: string,
  fetchImpl: FetchLike = fetch
): Promise<WindLayer[]> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new TypeError(
      `resolveForecastWinds: latitude/longitude must be finite numbers (got lat=${lat}, lon=${lon})`
    );
  }
  const launchMs = new Date(launchTimeISO).getTime();
  if (!Number.isFinite(launchMs)) {
    throw new TypeError(
      `resolveForecastWinds: launchTimeISO must be a valid ISO-8601 timestamp (got "${launchTimeISO}")`
    );
  }
  const nowMs = Date.now();
  if (launchMs < nowMs) {
    throw new RangeError(
      'resolveForecastWinds: launch time is in the past; Open-Meteo only forecasts future hours'
    );
  }
  if (launchMs - nowMs > OPEN_METEO_FORECAST_HORIZON_DAYS * MS_PER_DAY) {
    throw new RangeError(
      `resolveForecastWinds: launch time exceeds the Open-Meteo forecast horizon of ` +
        `${OPEN_METEO_FORECAST_HORIZON_DAYS} days; re-check weather on launch day`
    );
  }
  return fetchSounding(lat, lon, launchTimeISO, fetchImpl);
}

/**
 * Returns the wind (speed, from-direction) at altitude hM by linear
 * interpolation over the layer table. The caller's array is never mutated:
 * a sorted copy is made first, so layers may arrive in any order. Altitudes
 * below the lowest layer clamp to the lowest layer, above the highest layer
 * clamp to the highest. Wind direction is circular: it interpolates along
 * the shortest arc (350 -> 10 deg passes through 0, not 180).
 *
 * Throws RangeError on an empty table, on duplicate altitudes, and on
 * non-finite altitude/speed/direction values in any layer.
 */
export function windAtAltitude(
  layers: readonly WindLayer[],
  hM: number
): { speedMs: number; directionFromDeg: number } {
  if (hM === undefined || !Number.isFinite(hM)) {
    throw new RangeError(`windAtAltitude: hM must be a finite number (got ${hM})`);
  }
  if (layers.length === 0) {
    throw new RangeError('windAtAltitude: no wind layers provided');
  }
  // Validate every layer first: non-finite layer values would otherwise
  // produce silent NaNs in the interpolation/clamp paths.
  for (const layer of layers) {
    if (
      !Number.isFinite(layer.altitudeM) ||
      !Number.isFinite(layer.speedMs) ||
      !Number.isFinite(layer.directionFromDeg)
    ) {
      throw new RangeError(
        `windAtAltitude: layer values must be finite numbers (got altitudeM=${layer.altitudeM}, speedMs=${layer.speedMs}, directionFromDeg=${layer.directionFromDeg})`
      );
    }
  }
  // Work on an ascending-altitude copy; never mutate the caller's table.
  const sorted = [...layers].sort((a, b) => a.altitudeM - b.altitudeM);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].altitudeM === sorted[i - 1].altitudeM) {
      throw new RangeError(
        `windAtAltitude: duplicate altitude ${sorted[i].altitudeM} m in wind layers`
      );
    }
  }
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (sorted.length === 1 || hM <= first.altitudeM) {
    return { speedMs: first.speedMs, directionFromDeg: first.directionFromDeg };
  }
  if (hM >= last.altitudeM) {
    return { speedMs: last.speedMs, directionFromDeg: last.directionFromDeg };
  }

  let i = 0;
  while (i + 1 < sorted.length && sorted[i + 1].altitudeM < hM) i++;
  const a = sorted[i];
  const b = sorted[i + 1];
  const t = (hM - a.altitudeM) / (b.altitudeM - a.altitudeM);

  const speedMs = a.speedMs + t * (b.speedMs - a.speedMs);

  // Shortest-arc delta in [-180, 180); direction stays a bearing in [0, 360).
  const delta = ((b.directionFromDeg - a.directionFromDeg + 540) % 360) - 180;
  const directionFromDeg = ((a.directionFromDeg + t * delta) % 360 + 360) % 360;

  return { speedMs, directionFromDeg };
}

/**
 * Converts a meteorological from-direction to ENU horizontal components
 * (east = +x, north = +y). A wind FROM direction d blows toward d + 180 deg,
 * so east = -v sin(d), north = -v cos(d). Throws RangeError on non-finite or
 * negative speed, and on a non-finite direction.
 */
export function windToENU(
  speedMs: number,
  dirFromDeg: number
): { east: number; north: number } {
  if (!Number.isFinite(speedMs) || speedMs < 0) {
    throw new RangeError(`windToENU: speedMs must be a finite nonnegative number (got ${speedMs})`);
  }
  if (!Number.isFinite(dirFromDeg)) {
    throw new RangeError(`windToENU: dirFromDeg must be a finite number (got ${dirFromDeg})`);
  }
  const fromRad = (dirFromDeg * Math.PI) / 180;
  const toward = fromRad + Math.PI;
  return {
    east: speedMs * Math.sin(toward),
    north: speedMs * Math.cos(toward),
  };
}

// ---------------------------------------------------------------------------
// Astraea 2.2 Wave 2: Pluggable Forecast-Led Upper-Air, Live Ensemble Spread,
// Pad Anemometer Blend, Stale-Forecast Guards & NOAA HRRR Archive Descriptor
// ---------------------------------------------------------------------------

export type WeatherProviderId =
  | 'open-meteo-noncommercial'
  | 'open-meteo-commercial-byo'
  | 'noaa-hrrr-s3-archive';

export type ForecastModelId =
  | 'ncep_hrrr_conus'
  | 'icon_d2'
  | 'ecmwf_ifs025'
  | 'gfs_seamless';

export type EnsembleModelId = 'gfs_seamless' | 'ecmwf_ifs025';

export interface WeatherProviderConfig {
  provider: WeatherProviderId;
  /** Optional customer commercial API key (only for `open-meteo-commercial-byo`). */
  apiKey?: string;
  /** Explicit user location-sharing consent required before issuing remote HTTP requests. */
  locationSharingConsent: boolean;
}

export interface WindEnsembleLayer extends WindLayer {
  /** Mean horizontal air velocity components (TOWARD East +x, North +y), m/s. */
  uMeanMps: number;
  vMeanMps: number;
  /** Raw 1-sigma ensemble member spread in ENU components (m/s), BEFORE adding gust floor. */
  uEnsembleSigmaMps: number;
  vEnsembleSigmaMps: number;
  /** Combined 1-sigma spread in ENU components (m/s), quadrature of ensemble spread + gust floor. */
  uSigmaMps: number;
  vSigmaMps: number;
  /** Number of ensemble members contributing to this layer's spread (0 if interpolated/floor-only). */
  memberCount: number;
}

export interface PadAnemometerReading {
  /** Measured pad surface wind speed (m/s). */
  speedMs: number;
  /** Meteorological direction wind is coming FROM (deg clockwise from North). */
  directionFromDeg: number;
  /** Launch pad elevation ASL (m). */
  padAltitudeAslM: number;
  /** Optional measurement height AGL (m, default 2.0 m). */
  sensorHeightAglM?: number;
}

export interface ForecastStalenessStatus {
  stale: boolean;
  leadHours: number;
  forecastAgeHours: number;
  warning: string | null;
}

export interface ForecastEnsembleProfile {
  provider: WeatherProviderId;
  deterministicModel: ForecastModelId;
  ensembleModel: EnsembleModelId;
  launchTimeUTC: string;
  /** Upstream model issuance time when supplied/available; null when upstream API omits cycle time. */
  issuedAtUTC: string | null;
  fetchedAtUTC: string;
  staleness: ForecastStalenessStatus;
  /** Non-null warning whenever live ensemble spread failed or returned zero members (never silently hidden). */
  ensembleFallbackWarning: string | null;
  layers: WindEnsembleLayer[];
}

const OPEN_METEO_ENSEMBLE_ENDPOINT = 'https://ensemble-api.open-meteo.com/v1/ensemble';
const OPEN_METEO_CUSTOMER_FORECAST_ENDPOINT = 'https://customer-api.open-meteo.com/v1/forecast';
const OPEN_METEO_CUSTOMER_ENSEMBLE_ENDPOINT = 'https://customer-ensemble-api.open-meteo.com/v1/ensemble';

/** Select the highest-resolution supported open NWP model for `(lat, lon)`. */
export function selectRegionalForecastModel(lat: number, lon: number): {
  deterministic: ForecastModelId;
  ensemble: EnsembleModelId;
  surfaceHeightsM: readonly number[];
} {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new RangeError(`selectRegionalForecastModel: invalid coordinates (${lat}, ${lon})`);
  }
  // CONUS HRRR 3 km domain
  if (lat >= 21 && lat <= 53 && lon >= -134 && lon <= -60) {
    return {
      deterministic: 'ncep_hrrr_conus',
      ensemble: 'gfs_seamless',
      surfaceHeightsM: [10, 80],
    };
  }
  // Central Europe ICON-D2 2.2 km domain
  if (lat >= 43 && lat <= 58 && lon >= -4 && lon <= 20) {
    return {
      deterministic: 'icon_d2',
      ensemble: 'ecmwf_ifs025',
      surfaceHeightsM: [10, 80, 120],
    };
  }
  return {
    deterministic: 'ecmwf_ifs025',
    ensemble: 'ecmwf_ifs025',
    surfaceHeightsM: [10, 80, 120],
  };
}

/** Fail-closed consent guard before transmitting launch coordinates to an external weather host. */
export function assertLocationConsent(config: WeatherProviderConfig): void {
  if (!config.locationSharingConsent) {
    throw new Error(
      'Weather fetch blocked: explicit location-sharing consent is required before sending pad coordinates to an external weather API.',
    );
  }
  if (config.provider === 'open-meteo-commercial-byo' && (!config.apiKey || config.apiKey.trim().length === 0)) {
    throw new Error('Weather fetch blocked: open-meteo-commercial-byo requires a non-empty apiKey');
  }
}

/**
 * Evaluate forecast staleness and lead time. Flags forecasts older than 6 hours
 * or launch times > 6 hours out so field crews re-fetch on launch morning.
 */
export function evaluateForecastStaleness(
  issuedAtISO: string,
  launchTimeISO: string,
  nowISO: string = new Date().toISOString(),
  maxAgeHours = 6.0,
): ForecastStalenessStatus {
  const issuedMs = Date.parse(issuedAtISO);
  const launchMs = Date.parse(launchTimeISO);
  const nowMs = Date.parse(nowISO);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(launchMs) || !Number.isFinite(nowMs)) {
    throw new TypeError('evaluateForecastStaleness: timestamps must be valid ISO-8601 strings');
  }
  const forecastAgeHours = (nowMs - issuedMs) / HOUR_MS;
  const leadHours = (launchMs - issuedMs) / HOUR_MS;
  if (forecastAgeHours > maxAgeHours) {
    return {
      stale: true,
      leadHours,
      forecastAgeHours,
      warning: `Forecast is ${forecastAgeHours.toFixed(1)} h old (> ${maxAgeHours} h); refresh weather before launch.`,
    };
  }
  if (leadHours > 24) {
    return {
      stale: true,
      leadHours,
      forecastAgeHours,
      warning: `Launch is ${leadHours.toFixed(1)} h after forecast issuance; re-fetch within T-3 h of launch.`,
    };
  }
  return { stale: false, leadHours, forecastAgeHours, warning: null };
}

/** Convert ENU air-velocity vector `(u East, v North)` back to meteorological `(speedMs, directionFromDeg)`. */
export function enuToWind(east: number, north: number): { speedMs: number; directionFromDeg: number } {
  const speedMs = Math.hypot(east, north);
  if (!(speedMs > 1e-9)) return { speedMs: 0, directionFromDeg: 0 };
  const directionFromDeg = (((Math.atan2(-east, -north) * 180) / Math.PI) + 360) % 360;
  return { speedMs, directionFromDeg };
}

/**
 * Build altitude-varying per-layer `(u, v)` wind uncertainty spreads
 * (`[[altAslM, uSigmaMps, vSigmaMps], ...]`) that taper smoothly across the
 * atmospheric boundary layer from `surfaceSigmaMps` at the launch pad to
 * `upperAirSigmaMps` aloft.
 *
 * Prevents unattenuated upper-air spread (`~4 m/s`) from injecting unphysical
 * rail-exit crosswind spikes (`> 15°` AoA extrapolated-incidence excursions)
 * into subsonic Monte Carlo runs while preserving full upper-air drift spread.
 */
export function buildBoundaryLayerWindSpreads(
  windTable: ReadonlyArray<readonly [number, number, number]>,
  padAltitudeAslM: number,
  upperAirSigmaMps: number,
  surfaceSigmaMps = 1.5,
  transitionAglM = 300,
): Array<[number, number, number]> {
  if (!Number.isFinite(padAltitudeAslM)) {
    throw new RangeError(`buildBoundaryLayerWindSpreads: padAltitudeAslM must be finite (got ${padAltitudeAslM})`);
  }
  if (!Number.isFinite(upperAirSigmaMps) || upperAirSigmaMps < 0) {
    throw new RangeError(`buildBoundaryLayerWindSpreads: upperAirSigmaMps must be nonnegative finite (got ${upperAirSigmaMps})`);
  }
  if (!Number.isFinite(surfaceSigmaMps) || surfaceSigmaMps < 0) {
    throw new RangeError(`buildBoundaryLayerWindSpreads: surfaceSigmaMps must be nonnegative finite (got ${surfaceSigmaMps})`);
  }
  if (!Number.isFinite(transitionAglM) || transitionAglM <= 0) {
    throw new RangeError(`buildBoundaryLayerWindSpreads: transitionAglM must be positive finite (got ${transitionAglM})`);
  }
  const altitudes = windTable.length > 0
    ? [...new Set([padAltitudeAslM, ...windTable.map((row) => row[0])])].sort((a, b) => a - b)
    : [padAltitudeAslM, padAltitudeAslM + 100, padAltitudeAslM + 500, padAltitudeAslM + 2000];
  return altitudes.map((altAslM) => {
    const zAglM = Math.max(0, altAslM - padAltitudeAslM);
    const blend = 1 - Math.exp(-zAglM / transitionAglM);
    const sigma = surfaceSigmaMps + blend * (upperAirSigmaMps - surfaceSigmaMps);
    return [altAslM, sigma, sigma];
  });
}

/**
 * Parse Open-Meteo ensemble member wind speed & direction arrays (`wind_speed_<p>hPa_member01`, ...)
 * into per-pressure-level `(uSigmaMps, vSigmaMps)` 1-sigma ENU vector spreads.
 */
export function parseOpenMeteoEnsembleSpread(
  json: unknown,
  launchTimeISO: string,
): Map<number, { uMeanMps: number; vMeanMps: number; uSigmaMps: number; vSigmaMps: number; memberCount: number }> {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new TypeError('parseOpenMeteoEnsembleSpread: response must be a JSON object');
  }
  const root = json as Record<string, unknown>;
  const hourly = root.hourly;
  if (typeof hourly !== 'object' || hourly === null || Array.isArray(hourly)) {
    throw new TypeError('parseOpenMeteoEnsembleSpread: response.hourly must be an object');
  }
  const times = (hourly as Record<string, unknown>).time;
  if (!Array.isArray(times) || times.length === 0 || !times.every((t) => typeof t === 'string')) {
    throw new TypeError('parseOpenMeteoEnsembleSpread: hourly.time must be a non-empty string array');
  }
  const hour = forecastHourUTC(launchTimeISO).slice(0, 16);
  const index = (times as string[]).indexOf(hour);
  if (index < 0) {
    throw new TypeError(`parseOpenMeteoEnsembleSpread: forecast hour ${hour} UTC not found`);
  }

  const memberRe = /^(wind_speed|wind_direction)_(\d{3,4})hPa(?:_member(\d+))?$/;
  const byLevel = new Map<number, Map<string, { speed?: number; dir?: number }>>();
  for (const [key, val] of Object.entries(hourly)) {
    const m = memberRe.exec(key);
    if (!m || !Array.isArray(val)) continue;
    const family = m[1];
    const level = Number(m[2]);
    const member = m[3] ?? 'control';
    const v = val[index];
    if (!isFiniteNumber(v)) continue;
    if (!byLevel.has(level)) byLevel.set(level, new Map());
    const members = byLevel.get(level)!;
    const rec = members.get(member) ?? {};
    if (family === 'wind_speed') rec.speed = v;
    else rec.dir = v;
    members.set(member, rec);
  }

  const out = new Map<number, { uMeanMps: number; vMeanMps: number; uSigmaMps: number; vSigmaMps: number; memberCount: number }>();
  for (const [level, members] of byLevel) {
    const us: number[] = [];
    const vs: number[] = [];
    for (const rec of members.values()) {
      if (rec.speed !== undefined && rec.dir !== undefined) {
        const enu = windToENU(rec.speed, rec.dir);
        us.push(enu.east);
        vs.push(enu.north);
      }
    }
    if (us.length < 2) continue;
    const n = us.length;
    const uMean = us.reduce((a, b) => a + b, 0) / n;
    const vMean = vs.reduce((a, b) => a + b, 0) / n;
    const uVar = us.reduce((a, b) => a + (b - uMean) ** 2, 0) / (n - 1);
    const vVar = vs.reduce((a, b) => a + (b - vMean) ** 2, 0) / (n - 1);
    out.set(level, {
      uMeanMps: uMean,
      vMeanMps: vMean,
      uSigmaMps: Math.sqrt(uVar),
      vSigmaMps: Math.sqrt(vVar),
      memberCount: n,
    });
  }
  return out;
}

/**
 * Blend a pad handheld anemometer reading into an upper-air wind profile across
 * `[padAltitudeAslM, padAltitudeAslM + blendTopAglM]` (default `400 m` AGL)
 * using a C¹ smoothstep weight in ENU vector space so boundary-layer shear
 * transitions smoothly into the upper-air forecast.
 */
export function blendPadAnemometer<T extends WindLayer>(
  layers: readonly T[],
  padReading: PadAnemometerReading,
  blendTopAglM = 400,
): T[] {
  if (layers.length === 0) {
    throw new RangeError('blendPadAnemometer: layers must be non-empty');
  }
  if (!Number.isFinite(blendTopAglM) || blendTopAglM <= 0) {
    throw new RangeError(`blendPadAnemometer: blendTopAglM must be positive finite (got ${blendTopAglM})`);
  }
  const padVec = windToENU(padReading.speedMs, padReading.directionFromDeg);
  const padAlt = padReading.padAltitudeAslM;
  if (!Number.isFinite(padAlt)) {
    throw new RangeError(`blendPadAnemometer: padAltitudeAslM must be finite (got ${padAlt})`);
  }
  const sorted = [...layers].sort((a, b) => a.altitudeM - b.altitudeM);
  const blendTopAsl = padAlt + blendTopAglM;

  // Insert an explicit knot at `padAlt + blendTopAglM` interpolated from the forecast
  // when sparse upper-air knots would otherwise extend the pad override above blendTopAglM.
  const hasTopKnot = sorted.some((l) => Math.abs(l.altitudeM - blendTopAsl) < 1.0);
  if (!hasTopKnot && sorted.length >= 2 && sorted[0].altitudeM < blendTopAsl && sorted[sorted.length - 1].altitudeM > blendTopAsl) {
    const fcTop = windAtAltitude(sorted, blendTopAsl);
    const fcTopVec = windToENU(fcTop.speedMs, fcTop.directionFromDeg);
    let hiIdx = sorted.findIndex((l) => l.altitudeM > blendTopAsl);
    const loL = sorted[Math.max(0, hiIdx - 1)];
    const hiL = sorted[hiIdx];
    const frac = (blendTopAsl - loL.altitudeM) / (hiL.altitudeM - loL.altitudeM);
    const topKnot: T = {
      ...loL,
      altitudeM: blendTopAsl,
      speedMs: fcTop.speedMs,
      directionFromDeg: fcTop.directionFromDeg,
      tempC: loL.tempC + frac * (hiL.tempC - loL.tempC),
      pressureHpa: loL.pressureHpa + frac * (hiL.pressureHpa - loL.pressureHpa),
    };
    if ('uMeanMps' in topKnot && 'vMeanMps' in topKnot) {
      (topKnot as unknown as WindEnsembleLayer).uMeanMps = fcTopVec.east;
      (topKnot as unknown as WindEnsembleLayer).vMeanMps = fcTopVec.north;
    }
    sorted.splice(hiIdx, 0, topKnot);
  }

  const blended: T[] = sorted.map((layer) => {
    const agl = layer.altitudeM - padAlt;
    if (agl >= blendTopAglM) return { ...layer };
    const t = Math.max(0, Math.min(1, agl / blendTopAglM));
    // Smoothstep: wPad = 1 at pad (agl <= 0), 0 at agl >= blendTopAglM
    const wForecast = t * t * (3 - 2 * t);
    const wPad = 1 - wForecast;
    const fcVec = windToENU(layer.speedMs, layer.directionFromDeg);
    const u = wPad * padVec.east + wForecast * fcVec.east;
    const v = wPad * padVec.north + wForecast * fcVec.north;
    const { speedMs, directionFromDeg } = enuToWind(u, v);
    const out: T = { ...layer, speedMs, directionFromDeg };
    if ('uMeanMps' in out && 'vMeanMps' in out) {
      (out as unknown as WindEnsembleLayer).uMeanMps = u;
      (out as unknown as WindEnsembleLayer).vMeanMps = v;
    }
    return out;
  });

  // Ensure a ground-level knot exists right at padAltitudeAslM if lowest layer was above pad
  if (blended[0].altitudeM > padAlt + 1) {
    const base = blended[0];
    const padKnot: T = {
      ...base,
      altitudeM: padAlt,
      speedMs: padReading.speedMs,
      directionFromDeg: padReading.directionFromDeg,
    };
    if ('uMeanMps' in padKnot && 'vMeanMps' in padKnot) {
      (padKnot as unknown as WindEnsembleLayer).uMeanMps = padVec.east;
      (padKnot as unknown as WindEnsembleLayer).vMeanMps = padVec.north;
    }
    blended.unshift(padKnot);
  }
  return blended;
}

/**
 * Build a NOAA AWS Open Data HRRR S3 archive descriptor for a forecast-lead
 * run issued `leadHours` (typically 3 or 6 h) before launch — guaranteeing zero
 * hindsight analysis leakage for prospective Gate 0 validation.
 */
export function buildNoaaHrrrArchiveDescriptor(
  launchTimeISO: string,
  leadHours: 3 | 6 = 3,
): {
  cycleDateYmd: string;
  cycleHourUtc: number;
  forecastHour: number;
  s3BucketUrl: string;
  gribKey: string;
  issuedAtUTC: string;
} {
  // Always floor launch time to the hour AT OR BEFORE launch so a T-3h forecast
  // is guaranteed to have been issued >= 3 hours before launch (zero hindsight leakage).
  const launchMs = Date.parse(launchTimeISO);
  if (!Number.isFinite(launchMs) || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(launchTimeISO)) {
    throw new TypeError('buildNoaaHrrrArchiveDescriptor: launch time must include a UTC or numeric offset reference');
  }
  const flooredLaunchMs = Math.floor(launchMs / HOUR_MS) * HOUR_MS;
  const issuedMs = flooredLaunchMs - leadHours * HOUR_MS;
  const d = new Date(issuedMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const cycleHourUtc = d.getUTCHours();
  const hh = String(cycleHourUtc).padStart(2, '0');
  const ff = String(leadHours).padStart(2, '0');
  const cycleDateYmd = `${y}${m}${day}`;
  const gribKey = `hrrr.${cycleDateYmd}/conus/hrrr.t${hh}z.wrfprsf${ff}.grib2`;
  return {
    cycleDateYmd,
    cycleHourUtc,
    forecastHour: leadHours,
    s3BucketUrl: `https://noaa-hrrr-bdp-pds.s3.amazonaws.com/${gribKey}`,
    gribKey,
    issuedAtUTC: d.toISOString(),
  };
}

/**
 * Fetch a deterministic upper-air profile + live ensemble spread from the
 * configured weather provider, enforcing location-sharing consent and applying
 * an irreducible local gust floor (`gustFloorMps`, default `1.2 m/s`).
 */
export async function fetchForecastEnsembleProfile(
  lat: number,
  lon: number,
  launchTimeISO: string,
  config: WeatherProviderConfig,
  gustFloorMps = 1.2,
  fetchImpl: FetchLike = fetch,
  knownIssuedAtUTC: string | null = null,
): Promise<ForecastEnsembleProfile> {
  assertLocationConsent(config);
  if (config.provider === 'noaa-hrrr-s3-archive') {
    const desc = buildNoaaHrrrArchiveDescriptor(launchTimeISO, 3);
    throw new Error(
      `fetchForecastEnsembleProfile: provider 'noaa-hrrr-s3-archive' cannot fetch live Open-Meteo data (zero hindsight leakage). Download GRIB2 cycle ${desc.gribKey} via buildNoaaHrrrArchiveDescriptor() and load externally.`,
    );
  }
  if (!Number.isFinite(gustFloorMps) || gustFloorMps < 0) {
    throw new RangeError(`fetchForecastEnsembleProfile: gustFloorMps must be finite nonnegative (got ${gustFloorMps})`);
  }
  const region = selectRegionalForecastModel(lat, lon);
  const hourUTC = forecastHourUTC(launchTimeISO);
  const hourParam = hourUTC.slice(0, 16);

  const detEndpoint =
    config.provider === 'open-meteo-commercial-byo'
      ? OPEN_METEO_CUSTOMER_FORECAST_ENDPOINT
      : OPEN_METEO_ENDPOINT;
  const ensEndpoint =
    config.provider === 'open-meteo-commercial-byo'
      ? OPEN_METEO_CUSTOMER_ENSEMBLE_ENDPOINT
      : OPEN_METEO_ENSEMBLE_ENDPOINT;

  const detUrl = new URL(detEndpoint);
  detUrl.searchParams.set('latitude', String(lat));
  detUrl.searchParams.set('longitude', String(lon));
  detUrl.searchParams.set('wind_speed_unit', 'ms');
  detUrl.searchParams.set('timezone', 'UTC');
  detUrl.searchParams.set('start_hour', hourParam);
  detUrl.searchParams.set('end_hour', hourParam);
  detUrl.searchParams.set('models', region.deterministic);
  detUrl.searchParams.set(
    'hourly',
    PRESSURE_LEVELS_HPA.flatMap((p) => [`temperature_${p}hPa`, `wind_speed_${p}hPa`, `wind_direction_${p}hPa`]).join(','),
  );
  if (config.apiKey) detUrl.searchParams.set('apikey', config.apiKey);

  const ensUrl = new URL(ensEndpoint);
  ensUrl.searchParams.set('latitude', String(lat));
  ensUrl.searchParams.set('longitude', String(lon));
  ensUrl.searchParams.set('wind_speed_unit', 'ms');
  ensUrl.searchParams.set('timezone', 'UTC');
  ensUrl.searchParams.set('start_hour', hourParam);
  ensUrl.searchParams.set('end_hour', hourParam);
  ensUrl.searchParams.set('models', region.ensemble);
  const ensLevels = [1000, 925, 850, 700, 500, 300, 200] as const;
  ensUrl.searchParams.set(
    'hourly',
    ensLevels.flatMap((p) => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`]).join(','),
  );
  if (config.apiKey) ensUrl.searchParams.set('apikey', config.apiKey);

  const [detRes, ensRes] = await Promise.all([
    fetchImpl(detUrl.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
    fetchImpl(ensUrl.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
  ]);
  if (!detRes.ok) {
    throw new Error(`fetchForecastEnsembleProfile: deterministic forecast HTTP ${detRes.status}`);
  }
  const detLayers = parseOpenMeteoSounding(await detRes.json(), launchTimeISO);

  let ensembleFallbackWarning: string | null = null;
  let spreadMap = new Map<number, { uMeanMps: number; vMeanMps: number; uSigmaMps: number; vSigmaMps: number; memberCount: number }>();
  if (!ensRes.ok) {
    ensembleFallbackWarning = `Ensemble API returned HTTP ${ensRes.status}; falling back to irreducible gust floor (${gustFloorMps} m/s) only.`;
  } else {
    try {
      spreadMap = parseOpenMeteoEnsembleSpread(await ensRes.json(), launchTimeISO);
      if (spreadMap.size === 0) {
        ensembleFallbackWarning = `Ensemble API returned 0 valid member levels for ${region.ensemble}; falling back to irreducible gust floor (${gustFloorMps} m/s) only.`;
      }
    } catch (err) {
      ensembleFallbackWarning = `Ensemble spread parse failed (${err instanceof Error ? err.message : String(err)}); falling back to gust floor (${gustFloorMps} m/s) only.`;
    }
  }

  // Interpolate ensemble spread smoothly by altitude across all deterministic pressure levels
  // so intermediate pressure levels never drop abruptly to gust-floor-only spread.
  const ensKnots = [...spreadMap.entries()]
    .map(([pHpa, sp]) => ({ altitudeM: pressureToAltitudeM(pHpa), pressureHpa: pHpa, ...sp }))
    .sort((a, b) => a.altitudeM - b.altitudeM);

  const interpEnsembleSpread = (altM: number): { uEns: number; vEns: number; memberCount: number } => {
    if (ensKnots.length === 0) return { uEns: 0, vEns: 0, memberCount: 0 };
    if (ensKnots.length === 1 || altM <= ensKnots[0].altitudeM) {
      return { uEns: ensKnots[0].uSigmaMps, vEns: ensKnots[0].vSigmaMps, memberCount: ensKnots[0].memberCount };
    }
    if (altM >= ensKnots[ensKnots.length - 1].altitudeM) {
      const last = ensKnots[ensKnots.length - 1];
      return { uEns: last.uSigmaMps, vEns: last.vSigmaMps, memberCount: last.memberCount };
    }
    let i = 0;
    while (i + 1 < ensKnots.length && ensKnots[i + 1].altitudeM < altM) i++;
    const a = ensKnots[i];
    const b = ensKnots[i + 1];
    const f = (altM - a.altitudeM) / (b.altitudeM - a.altitudeM);
    return {
      uEns: a.uSigmaMps + f * (b.uSigmaMps - a.uSigmaMps),
      vEns: a.vSigmaMps + f * (b.vSigmaMps - a.vSigmaMps),
      memberCount: Math.min(a.memberCount, b.memberCount),
    };
  };

  const layers: WindEnsembleLayer[] = detLayers.map((layer) => {
    const enu = windToENU(layer.speedMs, layer.directionFromDeg);
    const exact = spreadMap.get(layer.pressureHpa);
    const interp = exact
      ? { uEns: exact.uSigmaMps, vEns: exact.vSigmaMps, memberCount: exact.memberCount }
      : interpEnsembleSpread(layer.altitudeM);
    const uSigmaMps = Math.hypot(interp.uEns, gustFloorMps);
    const vSigmaMps = Math.hypot(interp.vEns, gustFloorMps);
    return {
      ...layer,
      uMeanMps: enu.east,
      vMeanMps: enu.north,
      uEnsembleSigmaMps: interp.uEns,
      vEnsembleSigmaMps: interp.vEns,
      uSigmaMps,
      vSigmaMps,
      memberCount: interp.memberCount,
    };
  });

  const fetchedAtUTC = new Date().toISOString();
  const staleness: ForecastStalenessStatus =
    knownIssuedAtUTC !== null
      ? evaluateForecastStaleness(knownIssuedAtUTC, hourUTC, fetchedAtUTC)
      : {
          stale: true,
          leadHours: (Date.parse(hourUTC) - Date.parse(fetchedAtUTC)) / HOUR_MS,
          forecastAgeHours: Number.NaN,
          warning: 'Upstream forecast model issuance time not supplied; verify forecast freshness before launch.',
        };
  return {
    provider: config.provider,
    deterministicModel: region.deterministic,
    ensembleModel: region.ensemble,
    launchTimeUTC: hourUTC,
    issuedAtUTC: knownIssuedAtUTC,
    fetchedAtUTC,
    staleness,
    ensembleFallbackWarning,
    layers,
  };
}
