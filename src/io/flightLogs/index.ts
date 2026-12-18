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
  padAltMslM: number;
  apogeeAglM: number;
  reachedGround: boolean;
  finalAltAglM: number;
  /** Touchdown offset relative to pad in ENU meters (`x = East, y = North`); null if airborne at log end. */
  touchdownEnu: { x: number; y: number; latDeg: number; lonDeg: number; altMslM: number } | null;
  /** Track samples in local ENU meters relative to pad. */
  enuPoints: Array<{ timeS: number; x: number; y: number; altAglM: number; latDeg: number; lonDeg: number }>;
}

export interface ParsedFlightLog {
  format: FlightComputerFormat;
  capabilities: SensorCapabilities;
  apogeeAglM: number;
  samples: FlightLogSample[];
  gpsTrack: GpsTrackSummary | null;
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
): GpsTrackSummary | null {
  if (pts.length < 3) return null;
  const baseAlt = pts[0].altM;
  let maxI = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].altM > pts[maxI].altM) maxI = i;
  }
  const padCandidates = pts.slice(0, maxI + 1).filter((p) => p.altM < baseAlt + 15);
  const pad = padCandidates.length > 0 ? padCandidates[padCandidates.length - 1] : pts[0];
  // Fail-closed touchdown detection: require a post-apogee stable ground plateau
  // (near pad altitude < pad + 20 m with low vertical rate < 1.5 m/s over >= 1.5 s
  // when real timestamps exist, or a flat >= 3-point altitude plateau within 3 m
  // for timestamp-less KML/GPX paths) rather than treating an airborne truncated
  // drop (e.g. 0 -> 100 -> 20 m) as landed.
  let landI: number | null = null;
  if (hasRealTimestamps) {
    for (let i = maxI + 1; i < pts.length - 1; i++) {
      if (pts[i].altM >= pad.altM + 20) continue;
      let j = i + 1;
      while (j < pts.length - 1 && pts[j].timeS - pts[i].timeS < 1.5) j++;
      const dt = pts[j].timeS - pts[i].timeS;
      if (dt >= 1.5) {
        const vz = Math.abs((pts[j].altM - pts[i].altM) / dt);
        if (vz < 1.5 && pts[j].altM < pad.altM + 20) {
          landI = i;
          break;
        }
      }
    }
  } else {
    for (let i = maxI + 1; i <= pts.length - 3; i++) {
      const w0 = pts[i].altM;
      const w1 = pts[i + 1].altM;
      const w2 = pts[i + 2].altM;
      const hi = Math.max(w0, w1, w2);
      const lo = Math.min(w0, w1, w2);
      if (hi < pad.altM + 20 && hi - lo <= 3.0) {
        landI = i;
        break;
      }
    }
  }
  const finalAltAglM = pts[pts.length - 1].altM - pad.altM;
  if (landI === null && pts.length >= 2 && finalAltAglM <= 5 && maxI < pts.length - 1) {
    const prev = pts[pts.length - 2];
    const last = pts[pts.length - 1];
    if (hasRealTimestamps) {
      const dt = last.timeS - prev.timeS;
      if (dt > 0 && Math.abs((last.altM - prev.altM) / dt) < 2.0) {
        landI = pts.length - 1;
      }
    } else if (Math.abs(last.altM - prev.altM) <= 2.0) {
      landI = pts.length - 1;
    }
  }
  const reachedGround = landI !== null;
  const touchdownEnu = reachedGround
    ? (() => {
        const td = pts[landI!];
        const enu = latLonToLocalEnu(pad.lat, pad.lon, td.lat, td.lon);
        return { x: enu.x, y: enu.y, latDeg: td.lat, lonDeg: td.lon, altMslM: td.altM };
      })()
    : null;

  const enuPoints = pts.map((p) => {
    const enu = latLonToLocalEnu(pad.lat, pad.lon, p.lat, p.lon);
    return {
      timeS: p.timeS,
      x: enu.x,
      y: enu.y,
      altAglM: p.altM - pad.altM,
      latDeg: p.lat,
      lonDeg: p.lon,
    };
  });

  return {
    padLatDeg: pad.lat,
    padLonDeg: pad.lon,
    padAltMslM: pad.altM,
    apogeeAglM: pts[maxI].altM - pad.altM,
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
  return h * 3600 + min * 60 + s;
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
  if (text.length > MAX_FLIGHT_LOG_BYTES) {
    throw new Error(`detectFlightComputerFormat: log exceeds ${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB size limit`);
  }
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new Error('detectFlightComputerFormat: empty log file');
  }
  const head = lines.slice(0, 15).join('\n');
  if (/<kml\b/i.test(head)) return 'kml-gps';
  if (/<gpx\b/i.test(head)) return 'gpx-gps';
  if (/^PerfectFlite\b/im.test(lines.slice(0, 5).join('\n'))) return 'perfectflite-pf2';
  if (/^\$G[NP](GGA|GSV|RMC),/m.test(head)) return 'eggtimer-nmea';
  if (/jolly\s*logic|altimeter(two|three)/i.test(head) || (/^time\s*\(s\)/i.test(lines[0]) && /altitude\s*\((ft|m)\)/i.test(lines[0]))) {
    return 'jolly-logic';
  }
  if (/rrc3|missile\s*works/i.test(head) || (/^time/i.test(lines[0]) && /altitude/i.test(lines[0]) && /events|temp/i.test(lines[0]) && !/latitude/i.test(lines[0]))) {
    return 'missileworks-rrc3';
  }
  if (/eggtimer|quantum|proton/i.test(head) || (/^t\s*,\s*alt/i.test(lines[0]) && /f_alt|drogue|main/i.test(lines[0]))) {
    return 'eggtimer-csv';
  }
  const firstNorm = lines[0].replace(/^#/, '').toLowerCase();
  const cols = firstNorm.split(',').map((c) => c.trim());
  const hasCol = (name: string) => cols.includes(name);
  if (
    firstNorm.includes('ts[deciseconds]')
    || ((hasCol('ts') || cols.some((c) => c.startsWith('ts[')))
      && cols.some((c) => c === 'altitude[m]' || c === 'altitude[ft]' || c === 'height' || c === 'height[m]'))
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
  if (hasCol('time') && hasCol('pressure') && hasCol('altitude') && hasCol('velocity')) {
    return 'flightsketch-csv';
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
  const baroI = lower.findIndex((c) => c.includes('baro_alt') || c.includes('altitude agl'));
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
    gpsAltM: number;
    lat: number;
    lon: number;
    fix: number;
    velMps: number;
    acc: number;
  }
  const rows: RawRow[] = [];
  const baroIsFeet = baroI >= 0 && !/\(m\)|\[m\]/i.test(hdr[baroI]);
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
      const dStr = (f[dateI] ?? '').trim();
      const tStr = (f[clockTimeI] ?? '').trim();
      const ms = dStr && tStr ? Date.parse(`${dStr}T${tStr}Z`) : NaN;
      sortKey = Number.isFinite(ms) ? ms / 1000 : NaN;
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
  const firstGpsAlt = rows.find((r) => Number.isFinite(r.gpsAltM))?.gpsAltM ?? 0;

  for (const r of rows) {
    const timeS = r.sortKey - t0;
    const goodGps = r.fix >= 3 && isValidLatLon(r.lat, r.lon) && Number.isFinite(r.gpsAltM);
    if (goodGps) {
      validGps.push({ timeS, lat: r.lat, lon: r.lon, altM: r.gpsAltM });
    }
    const baroAglM = Number.isFinite(r.baroRawM) ? (baroIsAsl ? r.baroRawM - firstBaroAlt : r.baroRawM) : NaN;
    if (Number.isFinite(baroAglM)) hasBaro = true;
    if (Number.isFinite(r.acc)) hasAccel = true;
    const altAglM = Number.isFinite(baroAglM) ? baroAglM : goodGps ? r.gpsAltM - firstGpsAlt : NaN;
    if (!Number.isFinite(altAglM)) continue;
    samples.push({
      timeS,
      altitudeAglM: altAglM,
      ...(Number.isFinite(r.velMps) ? { velocityMps: r.velMps } : {}),
      ...(Number.isFinite(r.acc) ? { accelMps2: r.acc } : {}),
      ...(goodGps ? { latDeg: r.lat, lonDeg: r.lon, gpsAltMslM: r.gpsAltM } : {}),
    });
  }

  const gpsTrack = summarizeGpsPoints(validGps, true);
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

  const gpsTrack = summarizeGpsPoints(validGps);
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
  const gpsTrack = summarizeGpsPoints(normGps);
  const padAlt = gpsTrack ? gpsTrack.padAltMslM : (normGps[0]?.altM ?? 0);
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
  let toM = FT_TO_M;
  let sampleRateHz = 20;
  let dataHdrIdx = -1;
  let timeCol = -1;
  let altCol = -1;
  let velCol = -1;

  for (let i = 0; i < Math.min(lines.length, 60); i++) {
    const l = lines[i];
    const sr = /(?:sample\s*rate|rate|hz)\s*[=:]\s*([\d.]+)/i.exec(l);
    if (sr && Number(sr[1]) > 0) sampleRateHz = Number(sr[1]);
    if (/\b(?:meters|metres|m\s+agl)\b/i.test(l) && !/\bfeet\b|'/i.test(l)) {
      toM = 1.0;
    } else if (/\bfeet\b|'\s*agl\b/i.test(l)) {
      toM = FT_TO_M;
    }
    const dm = /^Data\s*:\s*\(([^)]+)\)/i.exec(l);
    if (dm) {
      dataHdrIdx = i;
      const cols = dm[1].split(',').map((c) => c.trim().toLowerCase());
      timeCol = cols.findIndex((c) => c === 'time' || c.startsWith('time'));
      altCol = cols.findIndex((c) => c === 'altitude' || c.startsWith('alt'));
      velCol = cols.findIndex((c) => c === 'velocity' || c.startsWith('vel'));
      if (altCol >= 0 && /\(m\)|meters/i.test(cols[altCol])) toM = 1.0;
      break;
    }
  }

  const samples: FlightLogSample[] = [];
  const startRow = dataHdrIdx >= 0 ? dataHdrIdx + 1 : 1;
  let sampleIdx = 0;

  for (let i = startRow; i < lines.length; i++) {
    const l = lines[i];
    if (dataHdrIdx < 0 && /[A-Za-z:=]/.test(l)) continue;
    const f = l.split(',');
    if (timeCol >= 0 && altCol >= 0) {
      const t = parseStrictNum(f[timeCol]);
      const a = parseStrictNum(f[altCol]);
      if (!Number.isFinite(t) || !Number.isFinite(a)) continue;
      const v = velCol >= 0 ? parseStrictNum(f[velCol]) : NaN;
      samples.push({
        timeS: t,
        altitudeAglM: a * toM,
        ...(Number.isFinite(v) ? { velocityMps: v * toM } : {}),
      });
    } else {
      const nums = l.split(/[,\s]+/).map(parseStrictNum).filter(Number.isFinite);
      if (nums.length === 0) continue;
      samples.push({
        timeS: sampleIdx / sampleRateHz,
        altitudeAglM: nums[0] * toM,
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
  const ai = lower.findIndex((c) => c === 'altitude[m]' || c === 'altitude[ft]' || c === 'height' || c === 'height[m]' || c === 'height[ft]' || c === 'altitude');
  const vi = lower.findIndex((c) => c === 'velocity[m/s]' || c === 'velocity[ft/s]' || c === 'velocity');
  const accI = lower.findIndex((c) => c === 'acceleration' || c.startsWith('acceleration['));
  const latI = lower.findIndex((c) => c === 'latitude' || c === 'lat' || c.startsWith('lat['));
  const lonI = lower.findIndex((c) => c === 'longitude' || c === 'lon' || c.startsWith('lon['));

  if (ti < 0 || ai < 0) {
    throw new Error('parseCatsEuroc: missing timestamp or altitude/height column');
  }

  const tHdr = lower[ti];
  const tScale = tHdr.includes('deciseconds') ? 0.1 : tHdr.includes('[ms]') ? 0.001 : 1.0;
  const aScale = lower[ai].includes('[ft]') ? FT_TO_M : 1.0;
  const vScale = vi >= 0 && lower[vi].includes('[ft/s]') ? FT_TO_M : 1.0;
  const latScale = latI >= 0 && lower[latI].includes('/10000') ? 1e-4 : 1.0;
  const lonScale = lonI >= 0 && lower[lonI].includes('/10000') ? 1e-4 : 1.0;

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

  const samples: FlightLogSample[] = [];
  const validGps: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
  let hasAccel = false;

  for (const r of rows) {
    const timeS = r.t - t0;
    if (Number.isFinite(r.acc)) hasAccel = true;
    const goodGps = isValidLatLon(r.lat, r.lon);
    if (goodGps) {
      validGps.push({ timeS, lat: r.lat, lon: r.lon, altM: r.altM });
    }
    samples.push({
      timeS,
      altitudeAglM: r.altM,
      ...(Number.isFinite(r.velMps) ? { velocityMps: r.velMps } : {}),
      ...(Number.isFinite(r.acc) ? { accelMps2: r.acc } : {}),
      ...(goodGps ? { latDeg: r.lat, lonDeg: r.lon, gpsAltMslM: r.altM } : {}),
    });
  }

  const gpsTrack = summarizeGpsPoints(validGps, true);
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
  const hdr = lines[0].split(',').map((s) => s.trim().toLowerCase());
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

function parseKmlCoordinatesText(raw: string): Array<{ lat: number; lon: number; altM: number }> {
  const out: Array<{ lat: number; lon: number; altM: number }> = [];
  for (const token of raw.trim().split(/\s+/)) {
    if (!token) continue;
    // Strip optional trailing comma (some exporters write `lon,lat,alt,` per line)
    // and support comma-chained triples (`lon,lat,alt,lon,lat,alt,...` from fw2kml).
    const parts = token.replace(/,+$/, '').split(',');
    if (parts.length < 3) continue;
    const step = parts.length >= 6 && parts.length % 3 === 0 ? 3 : parts.length;
    for (let k = 0; k + 2 < parts.length; k += step) {
      const lon = parseStrictNum(parts[k]);
      const lat = parseStrictNum(parts[k + 1]);
      const altM = parseStrictNum(parts[k + 2]);
      if (!isValidLatLon(lat, lon) || !Number.isFinite(altM)) continue;
      out.push({ lat, lon, altM });
    }
  }
  return out;
}

function parseKml(cleanXml: string): ParsedFlightLog {
  const doc = parseXmlSafely(cleanXml, 'parseKml');
  const kmlRoot = doc.kml;
  if (!kmlRoot || typeof kmlRoot !== 'object') {
    throw new Error('parseKml: missing root <kml> element');
  }

  const gxTracks: Array<Array<{ timeS: number; lat: number; lon: number; altM: number }>> = [];
  const lineTracks: Array<Array<{ lat: number; lon: number; altM: number }>> = [];

  const collectLineStrings = (node: unknown, target: Array<{ lat: number; lon: number; altM: number }>): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collectLineStrings(item, target);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (rec.LineString !== undefined) {
      for (const ls of asArray(rec.LineString)) {
        if (!ls || typeof ls !== 'object') continue;
        const coords = parseKmlCoordinatesText(xmlNodeText((ls as Record<string, unknown>).coordinates));
        for (let ci = 0; ci < coords.length; ci++) {
          const pt = coords[ci];
          // Deduplicate only the shared join vertex between consecutive segments,
          // preserving stationary ground-plateau vertices within a segment.
          if (ci === 0 && target.length > 0) {
            const prev = target[target.length - 1];
            if (Math.abs(prev.lat - pt.lat) < 1e-9 && Math.abs(prev.lon - pt.lon) < 1e-9 && Math.abs(prev.altM - pt.altM) < 1e-6) {
              continue;
            }
          }
          target.push(pt);
        }
      }
    }
    for (const [k, v] of Object.entries(rec)) {
      if (k === 'LineString' || k.startsWith('@_') || k === '#text') continue;
      if (v && typeof v === 'object') collectLineStrings(v, target);
    }
  };

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    for (const trackKey of ['gx:Track', 'Track']) {
      if (rec[trackKey] !== undefined) {
        for (const tr of asArray(rec[trackKey])) {
          if (!tr || typeof tr !== 'object') continue;
          const trRec = tr as Record<string, unknown>;
          const whens = asArray(trRec.when).map(xmlNodeText);
          const coords = asArray(trRec['gx:coord'] ?? trRec.coord).map(xmlNodeText);
          const n = Math.min(whens.length, coords.length);
          const pts: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
          for (let i = 0; i < n; i++) {
            const ms = Date.parse(whens[i].trim());
            const cp = coords[i].trim().split(/\s+/);
            if (!Number.isFinite(ms) || cp.length < 3) continue;
            const lon = parseStrictNum(cp[0]);
            const lat = parseStrictNum(cp[1]);
            const altM = parseStrictNum(cp[2]);
            if (!isValidLatLon(lat, lon) || !Number.isFinite(altM)) continue;
            pts.push({ timeS: ms / 1000, lat, lon, altM });
          }
          if (pts.length >= 3) {
            pts.sort((a, b) => a.timeS - b.timeS);
            const t0 = pts[0].timeS;
            gxTracks.push(pts.map((p) => ({ ...p, timeS: p.timeS - t0 })));
          }
        }
      }
    }
    if (rec.MultiGeometry !== undefined) {
      for (const mg of asArray(rec.MultiGeometry)) {
        const merged: Array<{ lat: number; lon: number; altM: number }> = [];
        collectLineStrings(mg, merged);
        if (merged.length >= 3) lineTracks.push(merged);
      }
    }
    if (rec.LineString !== undefined) {
      for (const ls of asArray(rec.LineString)) {
        if (!ls || typeof ls !== 'object') continue;
        const pts = parseKmlCoordinatesText(xmlNodeText((ls as Record<string, unknown>).coordinates));
        if (pts.length >= 3) lineTracks.push(pts);
      }
    }
    for (const [k, v] of Object.entries(rec)) {
      if (k === 'gx:Track' || k === 'Track' || k === 'MultiGeometry' || k === 'LineString' || k.startsWith('@_') || k === '#text') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(kmlRoot);

  let chosen: Array<{ timeS: number; lat: number; lon: number; altM: number }> | null = null;
  let hasRealTimestamps = false;
  if (gxTracks.length > 0) {
    gxTracks.sort((a, b) => b.length - a.length);
    chosen = gxTracks[0];
    hasRealTimestamps = true;
  } else if (lineTracks.length > 0) {
    lineTracks.sort((a, b) => b.length - a.length);
    chosen = lineTracks[0].map((p, idx) => ({ timeS: idx, lat: p.lat, lon: p.lon, altM: p.altM }));
    hasRealTimestamps = false;
  }

  if (!chosen || chosen.length < 3) {
    throw new Error('parseKml: KML contains fewer than 3 valid 3D GPS fixes (lon,lat,alt)');
  }

  const gpsTrack = summarizeGpsPoints(chosen, hasRealTimestamps);
  const padAlt = gpsTrack ? gpsTrack.padAltMslM : chosen[0].altM;
  const samples: FlightLogSample[] = chosen.map((p) => ({
    timeS: p.timeS,
    altitudeAglM: p.altM - padAlt,
    latDeg: p.lat,
    lonDeg: p.lon,
    gpsAltMslM: p.altM,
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
  const rawPts: Array<{ epochS: number | null; lat: number; lon: number; altM: number }> = [];
  for (const trk of asArray(gpx.trk)) {
    if (!trk || typeof trk !== 'object') continue;
    for (const seg of asArray((trk as Record<string, unknown>).trkseg)) {
      if (!seg || typeof seg !== 'object') continue;
      for (const pt of asArray((seg as Record<string, unknown>).trkpt)) {
        if (!pt || typeof pt !== 'object') continue;
        const rec = pt as Record<string, unknown>;
        const lat = parseStrictNum(String(rec['@_lat'] ?? ''));
        const lon = parseStrictNum(String(rec['@_lon'] ?? ''));
        const altM = parseStrictNum(xmlNodeText(rec.ele));
        if (!isValidLatLon(lat, lon) || !Number.isFinite(altM)) continue;
        const timeStr = xmlNodeText(rec.time).trim();
        const ms = timeStr ? Date.parse(timeStr) : NaN;
        rawPts.push({ epochS: Number.isFinite(ms) ? ms / 1000 : null, lat, lon, altM });
      }
    }
  }
  if (rawPts.length < 3) {
    throw new Error('parseGpx: GPX track contains fewer than 3 valid 3D GPS fixes');
  }
  const hasRealTimestamps = rawPts.every((p) => p.epochS !== null);
  let pts: Array<{ timeS: number; lat: number; lon: number; altM: number }>;
  if (hasRealTimestamps) {
    const sorted = [...rawPts].sort((a, b) => a.epochS! - b.epochS!);
    const t0 = sorted[0].epochS!;
    pts = sorted.map((p) => ({ timeS: p.epochS! - t0, lat: p.lat, lon: p.lon, altM: p.altM }));
  } else {
    pts = rawPts.map((p, idx) => ({ timeS: idx, lat: p.lat, lon: p.lon, altM: p.altM }));
  }

  const gpsTrack = summarizeGpsPoints(pts, hasRealTimestamps);
  const padAlt = gpsTrack ? gpsTrack.padAltMslM : pts[0].altM;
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
  if (text.length > MAX_FLIGHT_LOG_BYTES) {
    throw new Error(`parseFlightComputerLog: log exceeds ${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB size limit`);
  }
  const clean = text.replace(/^\uFEFF/, '');
  const format = detectFlightComputerFormat(clean);
  if (format === 'kml-gps') return parseKml(clean);
  if (format === 'gpx-gps') return parseGpx(clean);
  const lines = clean.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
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
