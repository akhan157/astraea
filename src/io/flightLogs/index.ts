/**
 * Native Flight-Computer Log Parsers with Sensor-Capability Detection &
 * Companion GPS Track Pairing (Astraea 2.2 Wave 2 + IO Hardening PR 3).
 *
 * Supported formats (auto-detected):
 * - Featherweight Blue Raven / GPS Tracker / GPS Ground Station CSV
 *   (`UNIXTIME`, `LAT`/`LON`/`ALT`, `TRACKER Lat`/`Lon`/`Alt asl`, `Baro_Altitude_AGL`)
 * - Altus Metrum TeleMetrum / EasyMega / TeleMega / TeleGPS CSV (`#time`, `altitude`, `height`, `latitude`, `longitude`)
 * - CATS Vega / EuRoC Telemetry CSV (`ts[deciseconds]`, `lat[deg/10000]`, `altitude[m]`, `ts,altitude[m],velocity[m/s],latitude,longitude`)
 * - PerfectFlite StratoLogger `.pf2` (`PerfectFlite SLCF` / `SL100` / `Pnut`)
 * - OGC KML (`<kml>`, supporting both `<gx:Track>` and `<LineString>` / `<MultiGeometry>`)
 * - Topografix GPX (`<gpx>`, `<trk><trkseg><trkpt>`)
 * - Eggtimer Quantum / Proton / GPS (CSV or NMEA `$GPGGA` sentences)
 * - Missile Works RRC3 (baro-only CSV)
 * - Jolly Logic AltimeterTwo / AltimeterThree (baro-only CSV)
 * - FlightSketch Mini / Comp CSV (`time,pressure,altitude,velocity,...`)
 *
 * Scientific honesty & fail-closed contracts:
 * - Chronologically sorts timestamped GPS/altimeter rows before detecting pad or touchdown
 *   (preventing out-of-order CSV rows from corrupting pad coordinates).
 * - Never fabricates touchdown coordinates when a log terminates airborne:
 *   `capabilities.reachedGround` stays `false` and `touchdownEnu` stays `null`.
 * - Explicitly distinguishes baro-only altimeters (RRC3, Jolly Logic, PerfectFlite, FlightSketch)
 *   from GPS-capable loggers and supports pairing a baro log with a companion GPS track.
 */

import { XMLParser } from 'fast-xml-parser';

export const MAX_FLIGHT_LOG_BYTES = 16 * 1024 * 1024;
export const MAX_FLIGHT_LOG_ROWS = 250_000;

export type AltitudeDatum = 'msl' | 'agl' | 'unknown';

/** Zero-allocation UTF-8 byte-length cap check (rejects multi-byte strings > maxBytes). */
function utf8ByteLengthExceeds(text: string, maxBytes: number): boolean {
  if (text.length > maxBytes) return true;
  if (text.length * 3 <= maxBytes) return false;
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
    if (bytes > maxBytes) return true;
  }
  return false;
}

/** Extract up to `maxLines` non-empty trimmed lines without splitting the full payload. */
function extractFirstNonEmptyLines(text: string, maxLines: number): string[] {
  const out: string[] = [];
  let start = 0;
  const n = text.length;
  while (start < n && out.length < maxLines) {
    let end = start;
    while (end < n) {
      const ch = text.charCodeAt(end);
      if (ch === 10 || ch === 13) break;
      end++;
    }
    const line = text.slice(start, end).trim();
    if (line.length > 0) out.push(line);
    if (end < n && text.charCodeAt(end) === 13 && end + 1 < n && text.charCodeAt(end + 1) === 10) {
      start = end + 2;
    } else {
      start = end + 1;
    }
  }
  return out;
}

export type FlightComputerFormat =
  | 'featherweight-blue-raven'
  | 'altus-metrum-telemetrum'
  | 'eggtimer-csv'
  | 'eggtimer-nmea'
  | 'missileworks-rrc3'
  | 'jolly-logic'
  | 'perfectflite-pf2'
  | 'cats-euroc-csv'
  | 'kml-gps'
  | 'gpx-gps'
  | 'flightsketch-csv';

export interface SensorCapabilities {
  hasBarometer: boolean;
  hasGps: boolean;
  hasAccelerometer: boolean;
  baroSampleCount: number;
  gpsFixCount: number;
  reachedGround: boolean;
  finalAltAglM: number | null;
}

export interface FlightLogSample {
  /** Elapsed time from first sample (s). */
  timeS: number;
  /** Barometric or GPS altitude above launch pad (m AGL). */
  altitudeAglM: number;
  /** Optional vertical velocity (m/s). */
  velocityMps?: number;
  /** Optional axial acceleration (m/s²). */
  accelMps2?: number;
  /** Optional 3D GPS fix (WGS-84 degrees & altitude m MSL). */
  latDeg?: number;
  lonDeg?: number;
  gpsAltMslM?: number;
}

export interface GpsTrackSummary {
  padLatDeg: number;
  padLonDeg: number;
  /** Pad elevation in m MSL when vertical datum is known MSL; null for AGL-only or unknown-datum tracks. */
  padAltMslM: number | null;
  /** Provenance of the GPS track's vertical reference datum. */
  altitudeDatum: AltitudeDatum;
  apogeeAglM: number;
  reachedGround: boolean;
  finalAltAglM: number;
  /** Touchdown offset relative to pad in ENU meters (`x = East, y = North`); null if airborne or timestamp-free. */
  touchdownEnu: { x: number; y: number; latDeg: number; lonDeg: number; altMslM: number | null } | null;
  /** Track samples in local ENU meters relative to pad. */
  enuPoints: Array<{ timeS: number; x: number; y: number; altAglM: number; latDeg: number; lonDeg: number }>;
}

export interface ParsedFlightLog {
  format: FlightComputerFormat;
  capabilities: SensorCapabilities;
  apogeeAglM: number;
  samples: FlightLogSample[];
  gpsTrack: GpsTrackSummary | null;
  /** Pad barometric elevation above sea level (m ASL) when logged by an ASL baro column. */
  padBaroAltAslM?: number;
}

const EARTH_R_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const FT_TO_M = 0.3048;

/** Strict numeric parser: empty or whitespace-only CSV cells return NaN (never 0). */
function parseStrictNum(raw: string | undefined): number {
  if (raw === undefined) return NaN;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return NaN;
  return Number(trimmed);
}

/** Accept valid WGS-84 fixes worldwide (including UK lon ~ 0 and equator lat ~ 0), rejecting only null-island (0, 0). */
function isValidLatLon(lat: number, lon: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  if (Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6) return false;
  return true;
}

export function latLonToLocalEnu(
  padLatDeg: number,
  padLonDeg: number,
  latDeg: number,
  lonDeg: number,
): { x: number; y: number } {
  return {
    x: (lonDeg - padLonDeg) * DEG_TO_RAD * EARTH_R_M * Math.cos(padLatDeg * DEG_TO_RAD),
    y: (latDeg - padLatDeg) * DEG_TO_RAD * EARTH_R_M,
  };
}

function summarizeGpsPoints(
  pts: Array<{ timeS: number; lat: number; lon: number; altM: number }>,
  hasRealTimestamps = true,
  altitudeDatum: AltitudeDatum = 'msl',
): GpsTrackSummary | null {
  if (pts.length < 3) return null;
  const baseAlt = pts[0].altM;
  let maxI = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].altM > pts[maxI].altM) maxI = i;
  }
  const padCandidates = pts.slice(0, maxI + 1).filter((p) => p.altM < baseAlt + 15);
  const pad = padCandidates.length > 0 ? padCandidates[padCandidates.length - 1] : pts[0];
  const aglOf = (p: { altM: number }) => (altitudeDatum === 'agl' ? p.altM : p.altM - pad.altM);
  const apogeeAglM = aglOf(pts[maxI]);
  const finalAltAglM = aglOf(pts[pts.length - 1]);

  // Precompute local ENU coordinates and AGL once in O(N).
  const n = pts.length;
  const enuX = new Float64Array(n);
  const enuY = new Float64Array(n);
  const agl = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const enu = latLonToLocalEnu(pad.lat, pad.lon, pts[k].lat, pts[k].lon);
    enuX[k] = enu.x;
    enuY[k] = enu.y;
    agl[k] = aglOf(pts[k]);
  }

  // Fail-closed touchdown detection in strict O(N) time using monotonic sliding-window deques:
  // - Timestamp-free tracks NEVER assert reachedGround/touchdownEnu.
  // - Timestamped tracks require a genuine flight (apogeeAglM >= 5 m) and a post-apogee
  //   window >= 1.5 s where EVERY sample is near ground (< 20 m AGL), vertical spread <= 3.0 m,
  //   vertical rate < 1.0 m/s, horizontal bounding-box span <= 5.0 m, and horizontal speed < 1.0 m/s.
  let landI: number | null = null;
  if (hasRealTimestamps && apogeeAglM >= 5 && maxI < n - 1) {
    const start = maxI + 1;
    const altMin: number[] = [];
    const altMax: number[] = [];
    const xMin: number[] = [];
    const xMax: number[] = [];
    const yMin: number[] = [];
    const yMax: number[] = [];
    let altMinH = 0;
    let altMaxH = 0;
    let xMinH = 0;
    let xMaxH = 0;
    let yMinH = 0;
    let yMaxH = 0;
    let aboveGroundCount = 0;

    const pushIdx = (k: number) => {
      if (agl[k] >= 20) aboveGroundCount++;
      const a = pts[k].altM;
      const x = enuX[k];
      const y = enuY[k];
      while (altMin.length > altMinH && pts[altMin[altMin.length - 1]].altM >= a) altMin.pop();
      altMin.push(k);
      while (altMax.length > altMaxH && pts[altMax[altMax.length - 1]].altM <= a) altMax.pop();
      altMax.push(k);
      while (xMin.length > xMinH && enuX[xMin[xMin.length - 1]] >= x) xMin.pop();
      xMin.push(k);
      while (xMax.length > xMaxH && enuX[xMax[xMax.length - 1]] <= x) xMax.pop();
      xMax.push(k);
      while (yMin.length > yMinH && enuY[yMin[yMin.length - 1]] >= y) yMin.pop();
      yMin.push(k);
      while (yMax.length > yMaxH && enuY[yMax[yMax.length - 1]] <= y) yMax.pop();
      yMax.push(k);
    };

    let j = start - 1;
    for (let i = start; i < n - 1; i++) {
      if (i > start) {
        if (agl[i - 1] >= 20) aboveGroundCount--;
        while (altMinH < altMin.length && altMin[altMinH] < i) altMinH++;
        while (altMaxH < altMax.length && altMax[altMaxH] < i) altMaxH++;
        while (xMinH < xMin.length && xMin[xMinH] < i) xMinH++;
        while (xMaxH < xMax.length && xMax[xMaxH] < i) xMaxH++;
        while (yMinH < yMin.length && yMin[yMinH] < i) yMinH++;
        while (yMaxH < yMax.length && yMax[yMaxH] < i) yMaxH++;
      }
      while (j < i) {
        j++;
        pushIdx(j);
      }
      while (j < n - 1 && pts[j].timeS - pts[i].timeS < 1.5) {
        j++;
        pushIdx(j);
      }
      const dt = pts[j].timeS - pts[i].timeS;
      if (dt < 1.5) break; // sorted timestamps: no later i can reach dt >= 1.5
      if (aboveGroundCount > 0) continue;
      if (pts[altMax[altMaxH]].altM - pts[altMin[altMinH]].altM > 3.0) continue;
      if (Math.abs(pts[j].altM - pts[i].altM) / dt >= 1.0) continue;
      const dxSpan = enuX[xMax[xMaxH]] - enuX[xMin[xMinH]];
      const dySpan = enuY[yMax[yMaxH]] - enuY[yMin[yMinH]];
      if (Math.hypot(dxSpan, dySpan) > 5.0) continue;
      if (Math.hypot(enuX[j] - enuX[i], enuY[j] - enuY[i]) / dt >= 1.0) continue;
      landI = i;
      break;
    }
  }
  const reachedGround = landI !== null;
  const touchdownEnu = reachedGround
    ? (() => {
        const idx = landI!;
        const td = pts[idx];
        return {
          x: enuX[idx],
          y: enuY[idx],
          latDeg: td.lat,
          lonDeg: td.lon,
          altMslM: altitudeDatum === 'msl' ? td.altM : null,
        };
      })()
    : null;

  const enuPoints = pts.map((p, idx) => ({
    timeS: p.timeS,
    x: enuX[idx],
    y: enuY[idx],
    altAglM: agl[idx],
    latDeg: p.lat,
    lonDeg: p.lon,
  }));

  return {
    padLatDeg: pad.lat,
    padLonDeg: pad.lon,
    padAltMslM: altitudeDatum === 'msl' ? pad.altM : null,
    altitudeDatum,
    apogeeAglM,
    reachedGround,
    finalAltAglM,
    touchdownEnu,
    enuPoints,
  };
}

function nmeaCoordToDeg(raw: string, hemi: string): number {
  const val = Number(raw);
  if (!Number.isFinite(val)) return NaN;
  const deg = Math.floor(val / 100);
  const min = val - deg * 100;
  const out = deg + min / 60;
  return hemi === 'S' || hemi === 'W' ? -out : out;
}

function parseNmeaTimeS(hhmmss: string): number {
  if (hhmmss.length < 6) return NaN;
  const h = Number(hhmmss.slice(0, 2));
  const m = Number(hhmmss.slice(2, 4));
  const s = Number(hhmmss.slice(4));
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return NaN;
  return h * 3600 + m * 60 + s;
}

function parseClockTimeS(raw: string | undefined): number {
  if (!raw) return NaN;
  const trimmed = raw.trim();
  const m = /^(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(trimmed);
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(s)) return NaN;
  if (h < 0 || h > 23 || min < 0 || min > 59 || s < 0 || s >= 60) return NaN;
  return h * 3600 + min * 60 + s;
}

/** Parse ISO `YYYY-MM-DD`, `YYYY/MM/DD`, or US `MM/DD/YYYY` date + `HH:MM:SS(.sss)` clock time into UTC epoch seconds. */
function parseDateClockEpochS(dateRaw: string | undefined, timeRaw: string | undefined): number {
  const clkS = parseClockTimeS(timeRaw);
  if (!Number.isFinite(clkS) || !dateRaw) return NaN;
  const d = dateRaw.trim();
  let y: number;
  let mo: number;
  let day: number;
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(d);
  if (iso) {
    y = Number(iso[1]);
    mo = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(d);
    if (!us) return NaN;
    mo = Number(us[1]);
    day = Number(us[2]);
    y = Number(us[3]);
  }
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return NaN;
  const baseMs = Date.UTC(y, mo - 1, day);
  const verify = new Date(baseMs);
  if (verify.getUTCFullYear() !== y || verify.getUTCMonth() !== mo - 1 || verify.getUTCDate() !== day) {
    return NaN;
  }
  return baseMs / 1000 + clkS;
}

function parseFixQuality(raw: string | undefined): number {
  if (raw === undefined) return NaN;
  const t = raw.trim().toLowerCase();
  if (t.length === 0) return NaN;
  if (t === '3d') return 3;
  if (t === '2d') return 2;
  return Number(t);
}

/** Detect the flight-computer format from raw log text. */
export function detectFlightComputerFormat(text: string): FlightComputerFormat {
  if (utf8ByteLengthExceeds(text, MAX_FLIGHT_LOG_BYTES)) {
    throw new Error(`detectFlightComputerFormat: log exceeds ${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB size limit`);
  }
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = extractFirstNonEmptyLines(clean, 15);
  if (lines.length === 0) {
    throw new Error('detectFlightComputerFormat: empty log file');
  }
  const head = lines.join('\n');
  if (/<(?:[a-z_][\w.-]*:)?kml\b/i.test(head)) return 'kml-gps';
  if (/<(?:[a-z_][\w.-]*:)?gpx\b/i.test(head)) return 'gpx-gps';
  if (/^PerfectFlite\b/im.test(lines.slice(0, 5).join('\n'))) return 'perfectflite-pf2';
  if (/^\$G[NP](GGA|GSV|RMC),/m.test(head)) return 'eggtimer-nmea';
  if (/jolly\s*logic|altimeter(two|three)/i.test(head) || (/^time\s*\(s\)/i.test(lines[0]) && /altitude\s*\((ft|m)\)/i.test(lines[0]))) {
    return 'jolly-logic';
  }
  if (/rrc3|missile\s*works/i.test(head)) {
    return 'missileworks-rrc3';
  }
  const firstNorm = lines[0].replace(/^#/, '').toLowerCase();
  const cols = firstNorm.split(',').map((c) => c.trim());
  const hasCol = (name: string) => cols.includes(name);
  // FlightSketch signature requires pressure + FlightSketch accelerometer columns so it neither
  // hijacks generic CSVs nor gets misclassified as Missile Works RRC3 when temperature is present.
  if (
    hasCol('time')
    && hasCol('pressure')
    && hasCol('altitude')
    && hasCol('velocity')
    && (hasCol('acc_tot') || (hasCol('acc_x') && hasCol('acc_y') && hasCol('acc_z')))
  ) {
    return 'flightsketch-csv';
  }
  if (/^time/i.test(lines[0]) && /altitude/i.test(lines[0]) && /events|temp/i.test(lines[0]) && !/latitude/i.test(lines[0]) && !hasCol('pressure')) {
    return 'missileworks-rrc3';
  }
  if (/eggtimer|quantum|proton/i.test(head) || (/^t\s*,\s*alt/i.test(lines[0]) && /f_alt|drogue|main/i.test(lines[0]))) {
    return 'eggtimer-csv';
  }
  if (
    firstNorm.includes('ts[deciseconds]')
    || ((hasCol('ts') || cols.some((c) => c.startsWith('ts[')))
      && cols.some((c) => c === 'altitude[m]' || c === 'altitude[ft]' || c === 'height' || c === 'height[m]' || c === 'height[ft]'))
  ) {
    return 'cats-euroc-csv';
  }
  if (
    firstNorm.includes('unixtime')
    || firstNorm.includes('baro_alt')
    || (firstNorm.includes('tracker lat') && firstNorm.includes('tracker lon'))
    || (firstNorm.includes('lat') && firstNorm.includes('lon') && firstNorm.includes('fix'))
    || firstNorm.includes('flight_time_(s)')
  ) {
    return 'featherweight-blue-raven';
  }
  if (firstNorm.includes('time') && (firstNorm.includes('height') || firstNorm.includes('latitude') || firstNorm.includes('state_name'))) {
    return 'altus-metrum-telemetrum';
  }
  throw new Error('detectFlightComputerFormat: unrecognized flight-computer log format');
}

function parseFeatherweight(lines: string[]): ParsedFlightLog {
  const hdr = lines[0].split(',').map((s) => s.trim());
  const lower = hdr.map((s) => s.toLowerCase());
  const unixI = lower.indexOf('unixtime');
  const dateI = lower.indexOf('date');
  const flightTimeI = lower.findIndex((c) => c === 'flight_time_(s)' || c === 'flight_time');
  const clockTimeI = lower.findIndex((c) => c === 'time' || c === 'utctime');
  // Prefer explicit AGL barometric column over ASL when both are present,
  // while still reading any ASL column to expose pad barometric elevation.
  const baroAglI = lower.findIndex((c) => (c.includes('baro_alt') && c.includes('agl')) || c.includes('altitude agl'));
  const baroAslI = lower.findIndex((c) => (c.includes('baro_alt') && (c.includes('asl') || c.includes('msl'))) || c.includes('altitude asl'));
  const baroI = baroAglI >= 0 ? baroAglI : lower.findIndex((c) => c.includes('baro_alt'));
  // Prefer rocket TRACKER columns on Featherweight GPS Ground Station CSVs so we never read the stationary GS coordinates.
  const trackerAltI = lower.findIndex((c) => c.startsWith('tracker alt'));
  const altI = trackerAltI >= 0 ? trackerAltI : lower.findIndex((c) => c === 'alt' || c === 'alt (ft)' || c === 'alt (m)' || c === 'gps_alt');
  const trackerLatI = lower.findIndex((c) => c === 'tracker lat' || c === 'tracker_lat');
  const trackerLonI = lower.findIndex((c) => c === 'tracker lon' || c === 'tracker_lon');
  const latI = trackerLatI >= 0 ? trackerLatI : lower.findIndex((c) => c === 'lat' || c === 'latitude');
  const lonI = trackerLonI >= 0 ? trackerLonI : lower.findIndex((c) => c === 'lon' || c === 'longitude');
  const fixI = lower.indexOf('fix');
  const velI = lower.findIndex((c) => c === 'vertv' || c.includes('vert_vel') || c.includes('vertical_vel'));
  const accI = lower.findIndex((c) => c.includes('axial_accel') || c === 'accel_x' || c.includes('accel'));

  if (baroI < 0 && altI < 0 && (latI < 0 || lonI < 0)) {
    throw new Error(
      'parseFeatherweight: Blue Raven high-rate IMU-only log has no barometer or GPS columns; import the companion Low-Rate (_LR_) or GPS log.',
    );
  }

  interface RawRow {
    sortKey: number;
    timeStr: string;
    baroRawM: number;
    baroAslRawM: number;
    gpsAltM: number;
    lat: number;
    lon: number;
    fix: number;
    velMps: number;
    acc: number;
  }
  const rows: RawRow[] = [];
  const baroIsFeet = baroI >= 0 && !/\(m\)|\[m\]/i.test(hdr[baroI]);
  const baroAslIsFeet = baroAslI >= 0 && !/\(m\)|\[m\]/i.test(hdr[baroAslI]);
  const baroIsAsl = baroI >= 0 && /\basl\b|\bmsl\b|_asl/i.test(hdr[baroI]) && !/\bagl\b|_agl/i.test(hdr[baroI]);
  const altIsFeet = altI >= 0 && !/\(m\)|\[m\]/i.test(hdr[altI]);
  const velIsFeet = velI >= 0 && !/\(m\/s\)|\[m\/s\]/i.test(hdr[velI]);

  let dayOffsetS = 0;
  let prevClockS: number | null = null;

  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const unix = unixI >= 0 ? parseStrictNum(f[unixI]) : NaN;
    const fTime = flightTimeI >= 0 ? parseStrictNum(f[flightTimeI]) : NaN;
    let sortKey: number;
    if (Number.isFinite(unix)) {
      sortKey = unix;
    } else if (Number.isFinite(fTime)) {
      sortKey = fTime;
    } else if (dateI >= 0 && clockTimeI >= 0) {
      sortKey = parseDateClockEpochS(f[dateI], f[clockTimeI]);
    } else if (clockTimeI >= 0) {
      const cNum = parseStrictNum(f[clockTimeI]);
      if (Number.isFinite(cNum)) {
        sortKey = cNum;
      } else {
        const clk = parseClockTimeS(f[clockTimeI]);
        if (Number.isFinite(clk)) {
          if (prevClockS !== null && clk < prevClockS - 43_200) dayOffsetS += 86_400;
          prevClockS = clk;
          sortKey = clk + dayOffsetS;
        } else {
          sortKey = NaN;
        }
      }
    } else {
      sortKey = i;
    }
    if (!Number.isFinite(sortKey)) continue;

    const timeStr = clockTimeI >= 0 ? (f[clockTimeI] ?? '') : '';
    const baroRaw = baroI >= 0 ? parseStrictNum(f[baroI]) : NaN;
    const baroAslRaw = baroAslI >= 0 ? parseStrictNum(f[baroAslI]) : NaN;
    const altRaw = altI >= 0 ? parseStrictNum(f[altI]) : NaN;
    const lat = latI >= 0 ? parseStrictNum(f[latI]) : NaN;
    const lon = lonI >= 0 ? parseStrictNum(f[lonI]) : NaN;
    const fix = fixI >= 0 ? parseFixQuality(f[fixI]) : 3;
    const velRaw = velI >= 0 ? parseStrictNum(f[velI]) : NaN;
    const acc = accI >= 0 ? parseStrictNum(f[accI]) : NaN;
    rows.push({
      sortKey,
      timeStr,
      baroRawM: Number.isFinite(baroRaw) ? (baroIsFeet ? baroRaw * FT_TO_M : baroRaw) : NaN,
      baroAslRawM: Number.isFinite(baroAslRaw) ? (baroAslIsFeet ? baroAslRaw * FT_TO_M : baroAslRaw) : NaN,
      gpsAltM: Number.isFinite(altRaw) ? (altIsFeet ? altRaw * FT_TO_M : altRaw) : NaN,
      lat,
      lon,
      fix,
      velMps: Number.isFinite(velRaw) ? (velIsFeet ? velRaw * FT_TO_M : velRaw) : NaN,
      acc,
    });
  }
  rows.sort((a, b) => (a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.timeStr.localeCompare(b.timeStr)));

  const t0 = rows.length > 0 ? rows[0].sortKey : 0;
  const validGps: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
  const samples: FlightLogSample[] = [];
  let hasBaro = false;
  let hasAccel = false;

  const firstBaroAlt = rows.find((r) => Number.isFinite(r.baroRawM))?.baroRawM ?? 0;
  const firstBaroAslAlt = rows.find((r) => Number.isFinite(r.baroAslRawM))?.baroAslRawM;
  const padBaroAltAslM =
    firstBaroAslAlt !== undefined && Number.isFinite(firstBaroAslAlt)
      ? firstBaroAslAlt
      : baroIsAsl && rows.some((r) => Number.isFinite(r.baroRawM))
        ? firstBaroAlt
        : undefined;
  // Collect accepted 3D fixes first so an invalid 2D/0-coord row can never contaminate the GPS AGL baseline.
  const isAcceptedGps = (r: RawRow) => r.fix >= 3 && isValidLatLon(r.lat, r.lon) && Number.isFinite(r.gpsAltM);
  for (const r of rows) {
    if (isAcceptedGps(r)) {
      validGps.push({ timeS: r.sortKey - t0, lat: r.lat, lon: r.lon, altM: r.gpsAltM });
    }
  }
  const hasRealTimestamps = unixI >= 0 || flightTimeI >= 0 || clockTimeI >= 0;
  const gpsTrack = summarizeGpsPoints(validGps, hasRealTimestamps, 'msl');
  const gpsPadAlt = gpsTrack?.padAltMslM ?? validGps[0]?.altM ?? 0;

  for (const r of rows) {
    const timeS = r.sortKey - t0;
    const goodGps = isAcceptedGps(r);
    const baroAglM = Number.isFinite(r.baroRawM) ? (baroIsAsl ? r.baroRawM - firstBaroAlt : r.baroRawM) : NaN;
    if (Number.isFinite(baroAglM)) hasBaro = true;
    if (Number.isFinite(r.acc)) hasAccel = true;
    const altAglM = Number.isFinite(baroAglM) ? baroAglM : goodGps ? r.gpsAltM - gpsPadAlt : NaN;
    if (!Number.isFinite(altAglM)) continue;
    samples.push({
      timeS,
      altitudeAglM: altAglM,
      ...(Number.isFinite(r.velMps) ? { velocityMps: r.velMps } : {}),
      ...(Number.isFinite(r.acc) ? { accelMps2: r.acc } : {}),
      ...(goodGps ? { latDeg: r.lat, lonDeg: r.lon, gpsAltMslM: r.gpsAltM } : {}),
    });
  }

  if (samples.length === 0) {
    throw new Error('parseFeatherweight: no valid timestamped altitude or GPS samples found (check DATE/TIME and FIX columns)');
  }
  const apogeeAglM = samples.reduce((mx, s) => Math.max(mx, s.altitudeAglM), 0);
  const finalAltAglM = samples.length > 0 ? samples[samples.length - 1].altitudeAglM : null;
  const reachedGround = gpsTrack ? gpsTrack.reachedGround : (finalAltAglM !== null && finalAltAglM <= 25);

  return {
    format: 'featherweight-blue-raven',
    capabilities: {
      hasBarometer: hasBaro,
      hasGps: validGps.length >= 3,
      hasAccelerometer: hasAccel,
      baroSampleCount: hasBaro ? samples.length : 0,
      gpsFixCount: validGps.length,
      reachedGround,
      finalAltAglM: gpsTrack ? gpsTrack.finalAltAglM : finalAltAglM,
    },
    apogeeAglM,
    samples,
    gpsTrack,
    ...(padBaroAltAslM !== undefined ? { padBaroAltAslM } : {}),
  };
}

function parseAltusMetrum(lines: string[]): ParsedFlightLog {
  const hdr = lines[0].replace(/^#/, '').split(',').map((s) => s.trim().toLowerCase());
  const ti = hdr.indexOf('time');
  const hi = hdr.indexOf('height');
  const altI = hdr.indexOf('altitude');
  const latI = hdr.indexOf('latitude');
  const lonI = hdr.indexOf('longitude');
  const accI = hdr.indexOf('acceleration');
  const velI = hdr.indexOf('speed');

  const rawRows: Array<{ t: number; h: number; alt: number; lat: number; lon: number; acc: number; vel: number }> = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const t = parseStrictNum(f[ti]);
    if (!Number.isFinite(t)) continue;
    rawRows.push({
      t,
      h: hi >= 0 ? parseStrictNum(f[hi]) : NaN,
      alt: altI >= 0 ? parseStrictNum(f[altI]) : NaN,
      lat: latI >= 0 ? parseStrictNum(f[latI]) : NaN,
      lon: lonI >= 0 ? parseStrictNum(f[lonI]) : NaN,
      acc: accI >= 0 ? parseStrictNum(f[accI]) : NaN,
      vel: velI >= 0 ? parseStrictNum(f[velI]) : NaN,
    });
  }
  rawRows.sort((a, b) => a.t - b.t);
  const t0 = rawRows.length > 0 ? rawRows[0].t : 0;
  const padAlt = rawRows.find((r) => Number.isFinite(r.alt))?.alt ?? 0;

  const samples: FlightLogSample[] = [];
  const validGps: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
  let hasBaro = false;
  let hasAccel = false;

  for (const r of rawRows) {
    const timeS = r.t - t0;
    const altAglM = Number.isFinite(r.h) ? r.h : Number.isFinite(r.alt) ? r.alt - padAlt : NaN;
    if (Number.isFinite(r.h) || Number.isFinite(r.alt)) hasBaro = true;
    if (Number.isFinite(r.acc)) hasAccel = true;
    const goodGps = isValidLatLon(r.lat, r.lon);
    if (goodGps) {
      validGps.push({ timeS, lat: r.lat, lon: r.lon, altM: Number.isFinite(r.alt) ? r.alt : altAglM });
    }
    if (!Number.isFinite(altAglM)) continue;
    samples.push({
      timeS,
      altitudeAglM: altAglM,
      ...(Number.isFinite(r.vel) ? { velocityMps: r.vel } : {}),
      ...(Number.isFinite(r.acc) ? { accelMps2: r.acc } : {}),
      ...(goodGps ? { latDeg: r.lat, lonDeg: r.lon, gpsAltMslM: Number.isFinite(r.alt) ? r.alt : undefined } : {}),
    });
  }

  const gpsTrack = summarizeGpsPoints(validGps, true, altI >= 0 ? 'msl' : 'agl');
  const apogeeAglM = samples.reduce((mx, s) => Math.max(mx, s.altitudeAglM), 0);
  const finalAltAglM = samples.length > 0 ? samples[samples.length - 1].altitudeAglM : null;
  const reachedGround = gpsTrack ? gpsTrack.reachedGround : (finalAltAglM !== null && finalAltAglM <= 25);

  return {
    format: 'altus-metrum-telemetrum',
    capabilities: {
      hasBarometer: hasBaro,
      hasGps: validGps.length >= 3,
      hasAccelerometer: hasAccel,
      baroSampleCount: hasBaro ? samples.length : 0,
      gpsFixCount: validGps.length,
      reachedGround,
      finalAltAglM: gpsTrack ? gpsTrack.finalAltAglM : finalAltAglM,
    },
    apogeeAglM,
    samples,
    gpsTrack,
  };
}

function parseNmea(lines: string[]): ParsedFlightLog {
  const validGps: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
  // Unwrap midnight UTC rollover monotonically in stream order (e.g., 23:59:59 -> 00:00:01)
  // rather than destructively sorting raw time-of-day.
  let dayOffsetS = 0;
  let prevRawTimeS: number | null = null;
  for (const line of lines) {
    if (!/^\$G[NP]GGA,/i.test(line)) continue;
    const f = line.split(',');
    if (f.length < 10) continue;
    const fix = parseStrictNum(f[6]);
    if (!(fix >= 1)) continue;
    const tRaw = parseNmeaTimeS(f[1]);
    const lat = nmeaCoordToDeg(f[2], f[3]);
    const lon = nmeaCoordToDeg(f[4], f[5]);
    const altM = parseStrictNum(f[9]);
    if (!Number.isFinite(tRaw) || !isValidLatLon(lat, lon) || !Number.isFinite(altM)) continue;
    if (prevRawTimeS !== null && tRaw < prevRawTimeS - 43_200) {
      dayOffsetS += 86_400;
    }
    prevRawTimeS = tRaw;
    validGps.push({ timeS: tRaw + dayOffsetS, lat, lon, altM });
  }
  const t0 = validGps.length > 0 ? validGps[0].timeS : 0;
  const normGps = validGps.map((p) => ({ ...p, timeS: p.timeS - t0 }));
  const gpsTrack = summarizeGpsPoints(normGps, true, 'msl');
  const padAlt = gpsTrack?.padAltMslM ?? (normGps[0]?.altM ?? 0);
  const samples: FlightLogSample[] = normGps.map((p) => ({
    timeS: p.timeS,
    altitudeAglM: p.altM - padAlt,
    latDeg: p.lat,
    lonDeg: p.lon,
    gpsAltMslM: p.altM,
  }));
  return {
    format: 'eggtimer-nmea',
    capabilities: {
      hasBarometer: false,
      hasGps: normGps.length >= 3,
      hasAccelerometer: false,
      baroSampleCount: 0,
      gpsFixCount: normGps.length,
      reachedGround: gpsTrack?.reachedGround ?? false,
      finalAltAglM: gpsTrack?.finalAltAglM ?? null,
    },
    apogeeAglM: gpsTrack?.apogeeAglM ?? 0,
    samples,
    gpsTrack,
  };
}

function parseBaroCsv(lines: string[], format: 'eggtimer-csv' | 'missileworks-rrc3' | 'jolly-logic'): ParsedFlightLog {
  const hdrIdx = lines.findIndex((l) => /time|^t\s*,/i.test(l) && /alt/i.test(l));
  if (hdrIdx < 0) throw new Error(`parseBaroCsv (${format}): missing header row`);
  const hdr = lines[hdrIdx].split(',').map((s) => s.trim());
  const lower = hdr.map((s) => s.toLowerCase());
  const ti = lower.findIndex((c) => c === 't' || c.includes('time'));
  const hi = lower.findIndex((c) => c.includes('alt'));
  const isMeters = /\(m\)|meters/i.test(hdr[hi] ?? '');
  const samples: FlightLogSample[] = [];
  for (let i = hdrIdx + 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const t = parseStrictNum(f[ti]);
    const h = parseStrictNum(f[hi]);
    if (!Number.isFinite(t) || !Number.isFinite(h)) continue;
    samples.push({ timeS: t, altitudeAglM: isMeters ? h : h * FT_TO_M });
  }
  samples.sort((a, b) => a.timeS - b.timeS);
  const apogeeAglM = samples.reduce((mx, s) => Math.max(mx, s.altitudeAglM), 0);
  const finalAltAglM = samples.length > 0 ? samples[samples.length - 1].altitudeAglM : null;
  const reachedGround = finalAltAglM !== null && finalAltAglM <= 25;
  return {
    format,
    capabilities: {
      hasBarometer: samples.length > 0,
      hasGps: false,
      hasAccelerometer: false,
      baroSampleCount: samples.length,
      gpsFixCount: 0,
      reachedGround,
      finalAltAglM,
    },
    apogeeAglM,
    samples,
    gpsTrack: null,
  };
}

function parsePerfectFlitePf2(lines: string[]): ParsedFlightLog {
  let altToM = FT_TO_M;
  let velToMps = FT_TO_M;
  let dataHdrIdx = -1;
  let timeCol = -1;
  let altCol = -1;
  let velCol = -1;
  let sampleRateHz = 20;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^Data\s*:/i.test(l)) {
      if (dataHdrIdx >= 0) {
        throw new Error('parsePerfectFlitePf2: duplicate Data:(...) header declaration');
      }
      const dm = /^Data\s*:\s*\((.+)\)\s*$/i.exec(l);
      if (!dm) {
        throw new Error('parsePerfectFlitePf2: malformed Data:(...) header declaration');
      }
      // Verify parentheses inside the Data:(...) declaration are balanced so truncated
      // headers like `Data: (Time, Altitude (m)` never silently fall through or corrupt units.
      let depth = 0;
      for (let ci = 0; ci < dm[1].length; ci++) {
        const ch = dm[1][ci];
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth < 0) {
            throw new Error('parsePerfectFlitePf2: unbalanced parentheses in Data:(...) header');
          }
        }
      }
      if (depth !== 0) {
        throw new Error('parsePerfectFlitePf2: unbalanced parentheses in Data:(...) header');
      }
      dataHdrIdx = i;
      const cols = dm[1].split(',').map((c) => c.trim().toLowerCase());
      timeCol = cols.findIndex((c) => c === 'time' || /^time\b/.test(c));
      altCol = cols.findIndex((c) => c === 'altitude' || /^alt(?:itude)?\b/.test(c));
      velCol = cols.findIndex((c) => c === 'velocity' || /^vel(?:ocity)?\b/.test(c));
      if (timeCol < 0 || altCol < 0) {
        throw new Error('parsePerfectFlitePf2: malformed Data:(...) header schema (requires Time and Altitude columns)');
      }
      if (/\(m(?:\s+(?:agl|msl|asl))?\)|\[m(?:\s+(?:agl|msl|asl))?\]|\bmeters?\b|\bmetres?\b|\bm\s+(?:agl|msl|asl)\b/i.test(cols[altCol])) {
        altToM = 1.0;
      } else if (/\(ft(?:\s+(?:agl|msl|asl))?\)|\[ft(?:\s+(?:agl|msl|asl))?\]|\bfeet\b|\bft\s+(?:agl|msl|asl)\b/i.test(cols[altCol])) {
        altToM = FT_TO_M;
      }
      if (velCol >= 0) {
        const vHdr = cols[velCol];
        if (/\(m\/s\)|\[m\/s\]|\bm\/s\b/i.test(vHdr)) {
          velToMps = 1.0;
        } else if (/\(ft\/s\)|\[ft\/s\]|\bft\/s\b|\bfps\b/i.test(vHdr)) {
          velToMps = FT_TO_M;
        } else if (/\bmph\b/i.test(vHdr)) {
          velToMps = 0.44704;
        } else if (/\bkm\/h\b|\bkph\b/i.test(vHdr)) {
          velToMps = 1 / 3.6;
        } else {
          velToMps = altToM;
        }
      }
      continue;
    }
    if (dataHdrIdx < 0 && i < 60) {
      const sr = /(?:sample\s*rate|rate|hz)\s*[=:]\s*([\d.]+)/i.exec(l);
      if (sr && Number(sr[1]) > 0) sampleRateHz = Number(sr[1]);
      if ((/\b(?:meters|metres|m\s+agl|metric)\b/i.test(l) || /\bunits\s*[:=]\s*m\b/i.test(l)) && !/\bfeet\b|'/i.test(l)) {
        altToM = 1.0;
        velToMps = 1.0;
      } else if (/\bfeet\b|'\s*agl\b|\bunits\s*[:=]\s*ft\b/i.test(l)) {
        altToM = FT_TO_M;
        velToMps = FT_TO_M;
      }
    }
  }

  const samples: FlightLogSample[] = [];
  const startRow = dataHdrIdx >= 0 ? dataHdrIdx + 1 : 1;
  let sampleIdx = 0;

  for (let i = startRow; i < lines.length; i++) {
    const l = lines[i];
    if (dataHdrIdx < 0 && /[A-Za-z:=]/.test(l)) continue;
    const f = l.split(',');
    if (dataHdrIdx >= 0) {
      const t = parseStrictNum(f[timeCol]);
      const a = parseStrictNum(f[altCol]);
      if (!Number.isFinite(t) || !Number.isFinite(a)) continue;
      const v = velCol >= 0 ? parseStrictNum(f[velCol]) : NaN;
      samples.push({
        timeS: t,
        altitudeAglM: a * altToM,
        ...(Number.isFinite(v) ? { velocityMps: v * velToMps } : {}),
      });
    } else {
      const nums = l.split(/[,\s]+/).map(parseStrictNum).filter(Number.isFinite);
      if (nums.length === 0) continue;
      if (nums.length > 1) {
        throw new Error('parsePerfectFlitePf2: multi-column numeric rows without a Data:(...) schema header');
      }
      samples.push({
        timeS: sampleIdx / sampleRateHz,
        altitudeAglM: nums[0] * altToM,
      });
      sampleIdx++;
    }
  }

  if (samples.length === 0) {
    throw new Error('parsePerfectFlitePf2: no valid altitude samples found in .pf2 log');
  }
  samples.sort((a, b) => a.timeS - b.timeS);
  const t0 = samples[0].timeS;
  if (t0 !== 0) {
    for (const s of samples) s.timeS -= t0;
  }
  const apogeeAglM = samples.reduce((mx, s) => Math.max(mx, s.altitudeAglM), 0);
  const finalAltAglM = samples[samples.length - 1].altitudeAglM;
  const reachedGround = finalAltAglM <= 25;

  return {
    format: 'perfectflite-pf2',
    capabilities: {
      hasBarometer: true,
      hasGps: false,
      hasAccelerometer: false,
      baroSampleCount: samples.length,
      gpsFixCount: 0,
      reachedGround,
      finalAltAglM,
    },
    apogeeAglM,
    samples,
    gpsTrack: null,
  };
}

function parseCatsEuroc(lines: string[]): ParsedFlightLog {
  const hdr = lines[0].replace(/^#/, '').split(',').map((s) => s.trim());
  const lower = hdr.map((s) => s.toLowerCase());
  const ti = lower.findIndex((c) => c === 'ts' || c.startsWith('ts['));
  // Prefer explicit AGL/height columns over generic altitude columns.
  const heightI = lower.findIndex((c) => c === 'height' || c === 'height[m]' || c === 'height[ft]' || c.startsWith('height['));
  const ai = heightI >= 0
    ? heightI
    : lower.findIndex((c) => c === 'altitude[m]' || c === 'altitude[ft]' || c === 'altitude' || c.startsWith('altitude['));
  const vi = lower.findIndex((c) => c === 'velocity[m/s]' || c === 'velocity[ft/s]' || c === 'velocity');
  const accI = lower.findIndex((c) => c === 'acceleration' || c.startsWith('acceleration['));
  const latI = lower.findIndex((c) => c === 'latitude' || c === 'lat' || c.startsWith('lat['));
  const lonI = lower.findIndex((c) => c === 'longitude' || c === 'lon' || c.startsWith('lon['));

  if (ti < 0 || ai < 0) {
    throw new Error('parseCatsEuroc: missing timestamp or altitude/height column');
  }

  const tHdr = lower[ti];
  let tScale: number;
  if (tHdr === 'ts' || tHdr === 'ts[s]') {
    tScale = 1.0;
  } else if (tHdr === 'ts[deciseconds]') {
    tScale = 0.1;
  } else if (tHdr === 'ts[ms]') {
    tScale = 0.001;
  } else {
    throw new Error(`parseCatsEuroc: unsupported timestamp unit header "${hdr[ti]}"`);
  }

  const aHdr = lower[ai];
  let aScale: number;
  if (aHdr === 'altitude' || aHdr === 'height' || aHdr.endsWith('[m]')) {
    aScale = 1.0;
  } else if (aHdr.endsWith('[ft]')) {
    aScale = FT_TO_M;
  } else {
    throw new Error(`parseCatsEuroc: unsupported altitude unit header "${hdr[ai]}"`);
  }

  const vScale = vi >= 0 && lower[vi].includes('[ft/s]') ? FT_TO_M : 1.0;
  const latScale = latI >= 0 && lower[latI].includes('/10000') ? 1e-4 : 1.0;
  const lonScale = lonI >= 0 && lower[lonI].includes('/10000') ? 1e-4 : 1.0;

  const altDatum: AltitudeDatum =
    aHdr.includes('asl') || aHdr.includes('msl')
      ? 'msl'
      : aHdr.startsWith('height') || aHdr.includes('agl')
        ? 'agl'
        : 'unknown';

  interface RawRow {
    t: number;
    altM: number;
    velMps: number;
    acc: number;
    lat: number;
    lon: number;
  }
  const rows: RawRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const tRaw = parseStrictNum(f[ti]);
    const aRaw = parseStrictNum(f[ai]);
    if (!Number.isFinite(tRaw) || !Number.isFinite(aRaw)) continue;
    const vRaw = vi >= 0 ? parseStrictNum(f[vi]) : NaN;
    const accRaw = accI >= 0 ? parseStrictNum(f[accI]) : NaN;
    const latRaw = latI >= 0 ? parseStrictNum(f[latI]) : NaN;
    const lonRaw = lonI >= 0 ? parseStrictNum(f[lonI]) : NaN;
    rows.push({
      t: tRaw * tScale,
      altM: aRaw * aScale,
      velMps: Number.isFinite(vRaw) ? vRaw * vScale : NaN,
      acc: accRaw,
      lat: Number.isFinite(latRaw) ? latRaw * latScale : NaN,
      lon: Number.isFinite(lonRaw) ? lonRaw * lonScale : NaN,
    });
  }
  if (rows.length === 0) {
    throw new Error('parseCatsEuroc: no valid telemetry rows found');
  }
  rows.sort((a, b) => a.t - b.t);
  const t0 = rows[0].t;

  const validGps: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
  for (const r of rows) {
    if (isValidLatLon(r.lat, r.lon)) {
      validGps.push({ timeS: r.t - t0, lat: r.lat, lon: r.lon, altM: r.altM });
    }
  }
  const gpsTrack = summarizeGpsPoints(validGps, true, altDatum);
  // Resolve vertical pad reference consistently once across both samples and gpsTrack:
  // - explicit 'agl' (height) uses 0 baseline directly;
  // - 'msl' or ambiguous 'unknown' subtracts the initial pad reading so samples.altitudeAglM
  //   and gpsTrack.apogeeAglM never disagree and MSL is never fabricated from baro/unknown data.
  const padRefAltM = altDatum === 'agl' ? 0 : (gpsTrack ? validGps[0].altM - gpsTrack.enuPoints[0].altAglM : rows[0].altM);

  const samples: FlightLogSample[] = [];
  let hasAccel = false;
  for (const r of rows) {
    const timeS = r.t - t0;
    if (Number.isFinite(r.acc)) hasAccel = true;
    const goodGps = isValidLatLon(r.lat, r.lon);
    samples.push({
      timeS,
      altitudeAglM: r.altM - padRefAltM,
      ...(Number.isFinite(r.velMps) ? { velocityMps: r.velMps } : {}),
      ...(Number.isFinite(r.acc) ? { accelMps2: r.acc } : {}),
      ...(goodGps ? { latDeg: r.lat, lonDeg: r.lon, ...(altDatum === 'msl' ? { gpsAltMslM: r.altM } : {}) } : {}),
    });
  }

  const apogeeAglM = samples.reduce((mx, s) => Math.max(mx, s.altitudeAglM), 0);
  const finalAltAglM = samples[samples.length - 1].altitudeAglM;
  const reachedGround = gpsTrack ? gpsTrack.reachedGround : finalAltAglM <= 25;

  return {
    format: 'cats-euroc-csv',
    capabilities: {
      hasBarometer: true,
      hasGps: validGps.length >= 3,
      hasAccelerometer: hasAccel,
      baroSampleCount: samples.length,
      gpsFixCount: validGps.length,
      reachedGround,
      finalAltAglM: gpsTrack ? gpsTrack.finalAltAglM : finalAltAglM,
    },
    apogeeAglM,
    samples,
    gpsTrack,
  };
}

function parseFlightSketch(lines: string[]): ParsedFlightLog {
  const hdr = lines[0].replace(/^#/, '').split(',').map((s) => s.trim().toLowerCase());
  const ti = hdr.indexOf('time');
  const ai = hdr.indexOf('altitude');
  const vi = hdr.indexOf('velocity');
  const accTotI = hdr.indexOf('acc_tot');
  const accXI = hdr.indexOf('acc_x');
  const accI = accTotI >= 0 ? accTotI : accXI;

  const samples: FlightLogSample[] = [];
  let hasAccel = false;
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const t = parseStrictNum(f[ti]);
    const a = parseStrictNum(f[ai]);
    if (!Number.isFinite(t) || !Number.isFinite(a)) continue;
    const v = vi >= 0 ? parseStrictNum(f[vi]) : NaN;
    const acc = accI >= 0 ? parseStrictNum(f[accI]) : NaN;
    if (Number.isFinite(acc)) hasAccel = true;
    samples.push({
      timeS: t,
      altitudeAglM: a,
      ...(Number.isFinite(v) ? { velocityMps: v } : {}),
      ...(Number.isFinite(acc) ? { accelMps2: acc } : {}),
    });
  }
  if (samples.length === 0) {
    throw new Error('parseFlightSketch: no valid samples found');
  }
  samples.sort((a, b) => a.timeS - b.timeS);
  const apogeeAglM = samples.reduce((mx, s) => Math.max(mx, s.altitudeAglM), 0);
  const finalAltAglM = samples[samples.length - 1].altitudeAglM;
  const reachedGround = finalAltAglM <= 25;

  return {
    format: 'flightsketch-csv',
    capabilities: {
      hasBarometer: true,
      hasGps: false,
      hasAccelerometer: hasAccel,
      baroSampleCount: samples.length,
      gpsFixCount: 0,
      reachedGround,
      finalAltAglM,
    },
    apogeeAglM,
    samples,
    gpsTrack: null,
  };
}

function parseXmlSafely(xmlText: string, label: string): Record<string, unknown> {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseTagValue: false,
    removeNSPrefix: true,
    processEntities: { enabled: true, maxEntityCount: 64, maxTotalExpansions: 10_000 },
  });
  try {
    const parsed = parser.parse(xmlText);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('empty XML document');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new Error(`${label}: XML parse failed (${(err as Error).message})`);
  }
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function xmlNodeText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v && typeof v === 'object' && '#text' in (v as Record<string, unknown>)) {
    return xmlNodeText((v as Record<string, unknown>)['#text']);
  }
  return '';
}

function parseKmlCoordinatesText(
  raw: string,
  budget: { totalPoints: number },
): Array<{ lat: number; lon: number; altM: number }> {
  const out: Array<{ lat: number; lon: number; altM: number }> = [];
  for (const token of raw.trim().split(/\s+/)) {
    if (!token) continue;
    // Strip optional trailing commas in linear time (no regex backtracking) and
    // support comma-chained triples (`lon,lat,alt,lon,lat,alt,...` from fw2kml).
    let end = token.length;
    while (end > 0 && token.charCodeAt(end - 1) === 44) end--;
    if (end === 0) continue;
    const parts = (end === token.length ? token : token.slice(0, end)).split(',');
    if (parts.length < 3) continue;
    const step = parts.length >= 6 && parts.length % 3 === 0 ? 3 : parts.length;
    for (let k = 0; k + 2 < parts.length; k += step) {
      const lon = parseStrictNum(parts[k]);
      const lat = parseStrictNum(parts[k + 1]);
      const altM = parseStrictNum(parts[k + 2]);
      if (!isValidLatLon(lat, lon) || !Number.isFinite(altM)) continue;
      budget.totalPoints++;
      if (budget.totalPoints > MAX_FLIGHT_LOG_ROWS) {
        throw new Error(`parseKml: coordinate count exceeds ${MAX_FLIGHT_LOG_ROWS.toLocaleString('en-US')} point limit`);
      }
      out.push({ lat, lon, altM });
    }
  }
  return out;
}

type KmlUnclampedMode = 'absolute' | 'relative-ground' | 'relative-seafloor' | 'omitted';

function classifyKmlAltitudeMode(rawMode: string): KmlUnclampedMode | 'clamped' {
  const m = rawMode.trim().toLowerCase();
  if (!m) return 'omitted';
  if (m === 'absolute') return 'absolute';
  if (m === 'relativetoground') return 'relative-ground';
  if (m === 'relativetoseafloor') return 'relative-seafloor';
  if (m === 'clamptoground' || m === 'clamptoseafloor') return 'clamped';
  return 'omitted';
}

function kmlModeToDatum(mode: KmlUnclampedMode): AltitudeDatum {
  if (mode === 'absolute') return 'msl';
  if (mode === 'relative-ground') return 'agl';
  return 'unknown';
}

function isFlatZeroAlt(pts: ReadonlyArray<{ altM: number }>): boolean {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    if (p.altM < lo) lo = p.altM;
    if (p.altM > hi) hi = p.altM;
  }
  return hi - lo < 1e-3 && Math.abs(hi) < 1e-3;
}

function horizontalDistM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const enu = latLonToLocalEnu(a.lat, a.lon, b.lat, b.lon);
  return Math.hypot(enu.x, enu.y);
}

function altExcursionM(pts: ReadonlyArray<{ altM: number }>): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    if (p.altM < lo) lo = p.altM;
    if (p.altM > hi) hi = p.altM;
  }
  return Number.isFinite(hi - lo) ? hi - lo : 0;
}

function parseKml(cleanXml: string): ParsedFlightLog {
  const doc = parseXmlSafely(cleanXml, 'parseKml');
  const kmlRoot = doc.kml;
  if (!kmlRoot || typeof kmlRoot !== 'object') {
    throw new Error('parseKml: missing root <kml> element');
  }

  interface KmlCandidate<P> {
    pts: P[];
    datum: AltitudeDatum;
  }
  const gxTracks: Array<KmlCandidate<{ timeS: number; lat: number; lon: number; altM: number }>> = [];
  const lineTracks: Array<KmlCandidate<{ lat: number; lon: number; altM: number }>> = [];
  const budget = { totalPoints: 0 };
  let sawClampedOnly = false;

  const parseTrackNode = (tr: unknown): void => {
    if (!tr || typeof tr !== 'object') return;
    const trRec = tr as Record<string, unknown>;
    const mode = classifyKmlAltitudeMode(xmlNodeText(trRec.altitudeMode));
    if (mode === 'clamped') {
      sawClampedOnly = true;
      return;
    }
    const whens = asArray(trRec.when).map(xmlNodeText);
    const coords = asArray(trRec.coord).map(xmlNodeText);
    const n = Math.min(whens.length, coords.length);
    if (budget.totalPoints + n > MAX_FLIGHT_LOG_ROWS) {
      throw new Error(`parseKml: Track exceeds ${MAX_FLIGHT_LOG_ROWS.toLocaleString('en-US')} point limit`);
    }
    const pts: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
    for (let i = 0; i < n; i++) {
      const ms = Date.parse(whens[i].trim());
      const cp = coords[i].trim().split(/\s+/);
      if (!Number.isFinite(ms) || cp.length < 3) continue;
      const lon = parseStrictNum(cp[0]);
      const lat = parseStrictNum(cp[1]);
      const altM = parseStrictNum(cp[2]);
      if (!isValidLatLon(lat, lon) || !Number.isFinite(altM)) continue;
      budget.totalPoints++;
      if (budget.totalPoints > MAX_FLIGHT_LOG_ROWS) {
        throw new Error(`parseKml: Track exceeds ${MAX_FLIGHT_LOG_ROWS.toLocaleString('en-US')} point limit`);
      }
      pts.push({ timeS: ms / 1000, lat, lon, altM });
    }
    if (pts.length >= 3) {
      if (mode === 'omitted' && isFlatZeroAlt(pts)) {
        sawClampedOnly = true;
        return;
      }
      pts.sort((a, b) => a.timeS - b.timeS);
      const t0 = pts[0].timeS;
      gxTracks.push({
        pts: pts.map((p) => ({ ...p, timeS: p.timeS - t0 })),
        datum: kmlModeToDatum(mode),
      });
    }
  };

  const collectLineSegmentsAndTracks = (
    node: unknown,
    segments: Array<{ pts: Array<{ lat: number; lon: number; altM: number }>; mode: KmlUnclampedMode }>,
  ): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collectLineSegmentsAndTracks(item, segments);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (rec.Track !== undefined) {
      for (const tr of asArray(rec.Track)) parseTrackNode(tr);
    }
    if (rec.LineString !== undefined) {
      for (const ls of asArray(rec.LineString)) {
        if (!ls || typeof ls !== 'object') continue;
        const lsRec = ls as Record<string, unknown>;
        const mode = classifyKmlAltitudeMode(xmlNodeText(lsRec.altitudeMode));
        if (mode === 'clamped') {
          sawClampedOnly = true;
          continue;
        }
        const coords = parseKmlCoordinatesText(xmlNodeText(lsRec.coordinates), budget);
        if (coords.length === 0) continue;
        if (mode === 'omitted' && isFlatZeroAlt(coords)) {
          sawClampedOnly = true;
          continue;
        }
        segments.push({ pts: coords, mode });
      }
    }
    for (const [k, v] of Object.entries(rec)) {
      if (k === 'LineString' || k === 'Track' || k.startsWith('@_') || k === '#text') continue;
      if (v && typeof v === 'object') collectLineSegmentsAndTracks(v, segments);
    }
  };

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (rec.Track !== undefined) {
      for (const tr of asArray(rec.Track)) parseTrackNode(tr);
    }
    if (rec.MultiGeometry !== undefined) {
      for (const mg of asArray(rec.MultiGeometry)) {
        const segs: Array<{ pts: Array<{ lat: number; lon: number; altM: number }>; mode: KmlUnclampedMode }> = [];
        collectLineSegmentsAndTracks(mg, segs);
        // Only merge consecutive LineStrings inside MultiGeometry when spatially continuous and sharing altitudeMode.
        let curPts: Array<{ lat: number; lon: number; altM: number }> = [];
        let curMode: KmlUnclampedMode | null = null;
        for (const seg of segs) {
          const prev = curPts.length > 0 ? curPts[curPts.length - 1] : null;
          const first = seg.pts[0];
          const continuous =
            prev !== null
            && curMode === seg.mode
            && horizontalDistM(prev, first) <= 50
            && Math.abs(prev.altM - first.altM) <= 50;
          if (!continuous) {
            if (curPts.length >= 3 && curMode !== null) {
              lineTracks.push({ pts: curPts, datum: kmlModeToDatum(curMode) });
            }
            curPts = [...seg.pts];
            curMode = seg.mode;
          } else {
            for (let ci = 0; ci < seg.pts.length; ci++) {
              const pt = seg.pts[ci];
              if (ci === 0 && Math.abs(prev!.lat - pt.lat) < 1e-9 && Math.abs(prev!.lon - pt.lon) < 1e-9 && Math.abs(prev!.altM - pt.altM) < 1e-6) {
                continue;
              }
              curPts.push(pt);
            }
          }
        }
        if (curPts.length >= 3 && curMode !== null) {
          lineTracks.push({ pts: curPts, datum: kmlModeToDatum(curMode) });
        }
      }
    }
    if (rec.LineString !== undefined) {
      for (const ls of asArray(rec.LineString)) {
        if (!ls || typeof ls !== 'object') continue;
        const lsRec = ls as Record<string, unknown>;
        const mode = classifyKmlAltitudeMode(xmlNodeText(lsRec.altitudeMode));
        if (mode === 'clamped') {
          sawClampedOnly = true;
          continue;
        }
        const pts = parseKmlCoordinatesText(xmlNodeText(lsRec.coordinates), budget);
        if (pts.length >= 3) {
          if (mode === 'omitted' && isFlatZeroAlt(pts)) {
            sawClampedOnly = true;
            continue;
          }
          lineTracks.push({ pts, datum: kmlModeToDatum(mode) });
        }
      }
    }
    for (const [k, v] of Object.entries(rec)) {
      if (k === 'Track' || k === 'MultiGeometry' || k === 'LineString' || k.startsWith('@_') || k === '#text') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(kmlRoot);

  let chosen: Array<{ timeS: number; lat: number; lon: number; altM: number }> | null = null;
  let chosenDatum: AltitudeDatum = 'unknown';
  let hasRealTimestamps = false;
  if (gxTracks.length > 0) {
    gxTracks.sort((a, b) => altExcursionM(b.pts) - altExcursionM(a.pts) || b.pts.length - a.pts.length);
    chosen = gxTracks[0].pts;
    chosenDatum = gxTracks[0].datum;
    hasRealTimestamps = true;
  } else if (lineTracks.length > 0) {
    lineTracks.sort((a, b) => altExcursionM(b.pts) - altExcursionM(a.pts) || b.pts.length - a.pts.length);
    chosen = lineTracks[0].pts.map((p, idx) => ({ timeS: idx, lat: p.lat, lon: p.lon, altM: p.altM }));
    chosenDatum = lineTracks[0].datum;
    hasRealTimestamps = false;
  }

  if (!chosen || chosen.length < 3) {
    if (sawClampedOnly) {
      throw new Error('parseKml: KML geometry is clamped to ground (no 3D flight altitude data)');
    }
    throw new Error('parseKml: KML contains fewer than 3 valid 3D GPS fixes (lon,lat,alt)');
  }

  const gpsTrack = summarizeGpsPoints(chosen, hasRealTimestamps, chosenDatum);
  const samples: FlightLogSample[] = chosen.map((p, idx) => ({
    timeS: p.timeS,
    altitudeAglM: gpsTrack ? gpsTrack.enuPoints[idx].altAglM : (chosenDatum === 'agl' ? p.altM : p.altM - chosen![0].altM),
    latDeg: p.lat,
    lonDeg: p.lon,
    ...(chosenDatum === 'msl' ? { gpsAltMslM: p.altM } : {}),
  }));

  return {
    format: 'kml-gps',
    capabilities: {
      hasBarometer: false,
      hasGps: true,
      hasAccelerometer: false,
      baroSampleCount: 0,
      gpsFixCount: chosen.length,
      reachedGround: gpsTrack?.reachedGround ?? false,
      finalAltAglM: gpsTrack?.finalAltAglM ?? null,
    },
    apogeeAglM: gpsTrack?.apogeeAglM ?? 0,
    samples,
    gpsTrack,
  };
}

function parseGpx(cleanXml: string): ParsedFlightLog {
  const doc = parseXmlSafely(cleanXml, 'parseGpx');
  const gpx = doc.gpx as Record<string, unknown> | undefined;
  if (!gpx || typeof gpx !== 'object') {
    throw new Error('parseGpx: missing root <gpx> element');
  }
  type RawGpxPt = { epochS: number | null; lat: number; lon: number; altM: number };
  const candidateTracks: RawGpxPt[][] = [];
  let totalPoints = 0;

  for (const trk of asArray(gpx.trk)) {
    if (!trk || typeof trk !== 'object') continue;
    // Keep <trk> boundaries strictly separate; only merge consecutive <trkseg> within the same <trk> when continuous.
    let curSeg: RawGpxPt[] = [];
    for (const seg of asArray((trk as Record<string, unknown>).trkseg)) {
      if (!seg || typeof seg !== 'object') continue;
      const segPts: RawGpxPt[] = [];
      for (const pt of asArray((seg as Record<string, unknown>).trkpt)) {
        if (!pt || typeof pt !== 'object') continue;
        totalPoints++;
        if (totalPoints > MAX_FLIGHT_LOG_ROWS) {
          throw new Error(`parseGpx: GPX track exceeds ${MAX_FLIGHT_LOG_ROWS.toLocaleString('en-US')} point limit`);
        }
        const rec = pt as Record<string, unknown>;
        const lat = parseStrictNum(String(rec['@_lat'] ?? ''));
        const lon = parseStrictNum(String(rec['@_lon'] ?? ''));
        const altM = parseStrictNum(xmlNodeText(rec.ele));
        if (!isValidLatLon(lat, lon) || !Number.isFinite(altM)) continue;
        const timeStr = xmlNodeText(rec.time).trim();
        const ms = timeStr ? Date.parse(timeStr) : NaN;
        segPts.push({ epochS: Number.isFinite(ms) ? ms / 1000 : null, lat, lon, altM });
      }
      if (segPts.length === 0) continue;
      if (curSeg.length === 0) {
        curSeg = segPts;
      } else {
        const prev = curSeg[curSeg.length - 1];
        const first = segPts[0];
        const timeOk =
          prev.epochS === null || first.epochS === null
            ? true
            : first.epochS >= prev.epochS && first.epochS - prev.epochS <= 300;
        const continuous =
          timeOk && horizontalDistM(prev, first) <= 250 && Math.abs(prev.altM - first.altM) <= 100;
        if (continuous) {
          for (const p of segPts) curSeg.push(p);
        } else {
          if (curSeg.length >= 3) candidateTracks.push(curSeg);
          curSeg = segPts;
        }
      }
    }
    if (curSeg.length >= 3) candidateTracks.push(curSeg);
  }

  if (candidateTracks.length === 0) {
    throw new Error('parseGpx: GPX track contains fewer than 3 valid 3D GPS fixes');
  }
  candidateTracks.sort((a, b) => altExcursionM(b) - altExcursionM(a) || b.length - a.length);
  const rawPts = candidateTracks[0];

  const hasRealTimestamps = rawPts.every((p) => p.epochS !== null);
  let pts: Array<{ timeS: number; lat: number; lon: number; altM: number }>;
  if (hasRealTimestamps) {
    const sorted = [...rawPts].sort((a, b) => a.epochS! - b.epochS!);
    const t0 = sorted[0].epochS!;
    pts = sorted.map((p) => ({ timeS: p.epochS! - t0, lat: p.lat, lon: p.lon, altM: p.altM }));
  } else {
    pts = rawPts.map((p, idx) => ({ timeS: idx, lat: p.lat, lon: p.lon, altM: p.altM }));
  }

  const gpsTrack = summarizeGpsPoints(pts, hasRealTimestamps, 'msl');
  const padAlt = gpsTrack?.padAltMslM ?? pts[0].altM;
  const samples: FlightLogSample[] = pts.map((p) => ({
    timeS: p.timeS,
    altitudeAglM: p.altM - padAlt,
    latDeg: p.lat,
    lonDeg: p.lon,
    gpsAltMslM: p.altM,
  }));

  return {
    format: 'gpx-gps',
    capabilities: {
      hasBarometer: false,
      hasGps: true,
      hasAccelerometer: false,
      baroSampleCount: 0,
      gpsFixCount: pts.length,
      reachedGround: gpsTrack?.reachedGround ?? false,
      finalAltAglM: gpsTrack?.finalAltAglM ?? null,
    },
    apogeeAglM: gpsTrack?.apogeeAglM ?? 0,
    samples,
    gpsTrack,
  };
}

/** Auto-detect and parse any supported flight-computer log file. */
export function parseFlightComputerLog(text: string): ParsedFlightLog {
  if (utf8ByteLengthExceeds(text, MAX_FLIGHT_LOG_BYTES)) {
    throw new Error(`parseFlightComputerLog: log exceeds ${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB size limit`);
  }
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const format = detectFlightComputerFormat(clean);
  if (format === 'kml-gps') return parseKml(clean);
  if (format === 'gpx-gps') return parseGpx(clean);
  const lines = clean.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > MAX_FLIGHT_LOG_ROWS) {
    throw new Error(`parseFlightComputerLog: log exceeds ${MAX_FLIGHT_LOG_ROWS.toLocaleString('en-US')} row limit`);
  }
  switch (format) {
    case 'featherweight-blue-raven':
      return parseFeatherweight(lines);
    case 'altus-metrum-telemetrum':
      return parseAltusMetrum(lines);
    case 'perfectflite-pf2':
      return parsePerfectFlitePf2(lines);
    case 'cats-euroc-csv':
      return parseCatsEuroc(lines);
    case 'flightsketch-csv':
      return parseFlightSketch(lines);
    case 'eggtimer-nmea':
      return parseNmea(lines);
    case 'eggtimer-csv':
    case 'missileworks-rrc3':
    case 'jolly-logic':
      return parseBaroCsv(lines, format);
  }
}

/**
 * Pair a barometric altimeter log (e.g., RRC3, Jolly Logic, Eggtimer Quantum,
 * or Raven) with a standalone companion GPS tracker log (e.g., TeleGPS,
 * Featherweight GPS, Eggtimer GPS NMEA). Fails closed if the companion log has
 * no valid GPS fixes.
 */
export function pairCompanionGpsTrack(
  primaryBaroLog: ParsedFlightLog,
  companionGpsLog: ParsedFlightLog,
): ParsedFlightLog {
  if (!companionGpsLog.capabilities.hasGps || !companionGpsLog.gpsTrack) {
    throw new Error('pairCompanionGpsTrack: companion log does not contain a valid GPS track');
  }
  return {
    format: primaryBaroLog.format,
    capabilities: {
      hasBarometer: primaryBaroLog.capabilities.hasBarometer || companionGpsLog.capabilities.hasBarometer,
      hasGps: true,
      hasAccelerometer: primaryBaroLog.capabilities.hasAccelerometer || companionGpsLog.capabilities.hasAccelerometer,
      baroSampleCount: primaryBaroLog.capabilities.baroSampleCount,
      gpsFixCount: companionGpsLog.capabilities.gpsFixCount,
      reachedGround: companionGpsLog.gpsTrack.reachedGround,
      finalAltAglM: companionGpsLog.gpsTrack.finalAltAglM,
    },
    apogeeAglM: primaryBaroLog.apogeeAglM > 0 ? primaryBaroLog.apogeeAglM : companionGpsLog.apogeeAglM,
    samples: primaryBaroLog.samples,
    gpsTrack: companionGpsLog.gpsTrack,
  };
}
