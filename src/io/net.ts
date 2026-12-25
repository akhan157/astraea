/**
 * Versioned network adapters for weather and motor search.
 *
 * This module owns no fetch calls of its own: every adapter delegates to the
 * existing injectable engines (resolveForecastWinds, searchMotors,
 * downloadMotorSimfile) with an injected fetch implementation. Typed errors
 * carry retry guidance; nothing here renders or touches the DOM.
 */

import {
  forecastHourUTC,
  resolveForecastWinds,
  type FetchLike as WeatherFetch,
  type WindLayer,
} from '../sim/weather';
import {
  downloadMotorSimfile,
  searchMotors,
  searchMotorsByText,
  ThrustCurveApiError,
  type FetchImpl as ThrustFetch,
  type MotorSummary,
  type TextSearchOutcome,
  type ThrustCurveApiOptions,
  type ThrustCurveSearchQuery,
} from '../propulsion/thrustcurveApi';

/** Open-Meteo adapter version pinned in the returned source tag. */
export const OPEN_METEO_SOURCE = 'open-meteo v2' as const;

export interface WeatherLayersResult {
  layers: WindLayer[];
  fetchedAt: string;
  forecastHourISO: string;
  source: typeof OPEN_METEO_SOURCE;
}

const RETRY_SUFFIX = 'Check the connection and retry; use the manual wind table when offline.';

function weatherError(message: string, cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new Error(`${message}: ${detail}. ${RETRY_SUFFIX}`);
}

/**
 * Open-Meteo adapter v1: validates finite coordinates and an ISO launch
 * time, then delegates to resolveForecastWinds. The fetch seam defaults to
 * the global fetch and is injectable for tests.
 */
export async function fetchWeatherLayers(
  lat: number,
  lon: number,
  launchTimeISO: string,
  fetchImpl: WeatherFetch = fetch,
): Promise<WeatherLayersResult> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new TypeError(
      `fetchWeatherLayers: latitude/longitude must be finite numbers (got lat=${lat}, lon=${lon}). ${RETRY_SUFFIX}`,
    );
  }
  if (typeof launchTimeISO !== 'string' || !Number.isFinite(new Date(launchTimeISO).getTime())) {
    throw new TypeError(
      `fetchWeatherLayers: launchTimeISO must be a valid ISO-8601 timestamp (got "${launchTimeISO}"). ${RETRY_SUFFIX}`,
    );
  }
  let layers: WindLayer[];
  try {
    layers = await resolveForecastWinds(lat, lon, launchTimeISO, fetchImpl);
  } catch (err) {
    throw weatherError('fetchWeatherLayers: Open-Meteo forecast is unavailable', err);
  }
  return { layers, fetchedAt: new Date().toISOString(), forecastHourISO: forecastHourUTC(launchTimeISO), source: OPEN_METEO_SOURCE };
}

export interface PlaceMatch {
  /** "Huntsville, Alabama, United States". */
  label: string;
  latDeg: number;
  lonDeg: number;
  /** Ground elevation, m; absent when the service has none. */
  elevationM?: number;
}

/** Finds towns and places by name with Open-Meteo's geocoder. Only the typed name is sent. */
export async function searchPlaces(name: string, fetchImpl: typeof fetch = fetch): Promise<PlaceMatch[]> {
  const query = name.trim();
  if (query.length < 2) throw new Error('Type at least two letters of the place name.');
  // The service matches a bare name, so "Huntsville, AL" is searched by town and narrowed by the rest.
  const [town, ...rest] = query.split(',').map((part) => part.trim()).filter(Boolean);
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(town ?? query)}&count=20&language=en&format=json`;
  let body: unknown;
  try {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.json();
  } catch (err) {
    throw new Error(`Place search is unavailable (${err instanceof Error ? err.message : String(err)}). Enter the coordinates yourself instead.`);
  }
  const rows = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(rows)) return [];
  const found = rows.flatMap((row: Record<string, unknown>) => {
    if (typeof row.latitude !== 'number' || typeof row.longitude !== 'number' || typeof row.name !== 'string') return [];
    const parts = [row.name, row.admin1, row.country].filter((p): p is string => typeof p === 'string' && p.length > 0);
    return [{
      match: {
        label: parts.join(', '), latDeg: row.latitude, lonDeg: row.longitude,
        ...(typeof row.elevation === 'number' && Number.isFinite(row.elevation) ? { elevationM: row.elevation } : {}),
      } satisfies PlaceMatch,
      where: [row.admin1, row.country, row.country_code].filter((p): p is string => typeof p === 'string').map((p) => p.toLowerCase()),
    }];
  });
  const narrow = rest.map((part) => (US_STATES[part.toUpperCase()] ?? part).toLowerCase());
  const narrowed = found.filter(({ where }) => narrow.every((part) => where.some((w) => w.startsWith(part))));
  return (narrow.length && narrowed.length ? narrowed : found).slice(0, 6).map(({ match }) => match);
}

const US_STATES: Record<string, string> = Object.fromEntries(('AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming')
  .split('|').map((row) => [row.slice(0, 2), row.slice(3)]));

export type ThrustCurveQuery = ThrustCurveSearchQuery;

export interface ThrustCurveSearchResult {
  results: MotorSummary[];
  /** Search responses are served through the 24h ThrustCurve cache. */
  cacheNote: string;
}

function thrustError(message: string, cause: unknown): Error {
  if (cause instanceof ThrustCurveApiError && typeof cause.status === 'number') {
    // Status 0 is a transport or validation failure: there was no HTTP status to cite.
    const http = cause.status > 0 && !cause.message.includes(`HTTP ${cause.status}`) ? ` (HTTP ${cause.status})` : '';
    const wait = cause.retryAfterSeconds !== undefined ? ` ThrustCurve.org asks to wait ${cause.retryAfterSeconds} s before retrying.` : ' If the service rate-limits, wait and retry.';
    return new ThrustCurveApiError(`${message}: ${cause.message}${http}.${wait}`, cause.status, cause.retryAfterSeconds);
  }
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new Error(`${message}: ${detail}. If the service rate-limits, wait and retry.`);
}

/**
 * ThrustCurve search adapter: delegates to searchMotors with the shared 24h
 * response cache. The fetch seam is required so no global fetch shape leaks
 * into the slice (callers pass fetch explicitly).
 */
export async function searchThrustCurve(
  query: ThrustCurveSearchQuery,
  fetchImpl: ThrustFetch,
): Promise<ThrustCurveSearchResult> {
  let results: MotorSummary[];
  try {
    results = await searchMotors(query, fetchImpl);
  } catch (err) {
    throw thrustError('searchThrustCurve: motor search is unavailable', err);
  }
  return {
    results,
    cacheNote: 'Results served through the shared 24h ThrustCurve response cache.',
  };
}

/**
 * ThrustCurve search by what the user typed (designation, common name or
 * manufacturer), through the shared 24 h cache. Resolves with the merged
 * results and any partial failures; rejects only when every request failed,
 * so callers can tell "no matches" from "request failed".
 */
export async function searchThrustCurveText(
  text: string,
  fetchImpl: ThrustFetch,
  options: ThrustCurveApiOptions & { maxResults?: number } = {},
): Promise<TextSearchOutcome> {
  try {
    return await searchMotorsByText(text, fetchImpl, options);
  } catch (err) {
    throw thrustError('ThrustCurve.org motor search is unavailable', err);
  }
}

/**
 * ThrustCurve simfile adapter: delegates to downloadMotorSimfile and returns
 * raw .eng/.rse text ready for parseRaspEng/parseRseXml.
 */
export async function downloadThrustCurveFile(
  motorId: string,
  fetchImpl: ThrustFetch,
): Promise<string> {
  try {
    return await downloadMotorSimfile(motorId, fetchImpl);
  } catch (err) {
    throw thrustError(`downloadThrustCurveFile: no simfile for motor "${motorId}"`, err);
  }
}
