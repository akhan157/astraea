/**
 * Native Flight-Computer Log Parsers with Sensor-Capability Detection &
 * Companion GPS Track Pairing (Astraea 2.2 Wave 2).
 *
 * Supported formats (auto-detected):
 * - Featherweight Blue Raven / GPS Tracker CSV (`UNIXTIME`, `LAT`, `LON`, `ALT`, `Baro_Altitude_AGL`)
 * - Altus Metrum TeleMetrum / EasyMega / TeleMega / TeleGPS CSV (`#time`, `altitude`, `height`, `latitude`, `longitude`)
 * - Eggtimer Quantum / Proton / GPS (CSV or NMEA `$GPGGA` sentences)
 * - Missile Works RRC3 (baro-only CSV)
 * - Jolly Logic AltimeterTwo / AltimeterThree (baro-only CSV)
 *
 * Scientific honesty & fail-closed contracts:
 * - Chronologically sorts GPS/altimeter rows before detecting pad or touchdown
 *   (preventing out-of-order CSV rows from corrupting pad coordinates).
 * - Never fabricates touchdown coordinates when a log terminates airborne:
 *   `capabilities.reachedGround` stays `false` and `touchdownEnu` stays `null`.
 * - Explicitly distinguishes baro-only altimeters (RRC3, Jolly Logic) from
 *   GPS-capable loggers and supports pairing a baro log with a companion GPS track.
 */

export type FlightComputerFormat =
  | 'featherweight-blue-raven'
  | 'altus-metrum-telemetrum'
  | 'eggtimer-csv'
  | 'eggtimer-nmea'
  | 'missileworks-rrc3'
  | 'jolly-logic';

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
): GpsTrackSummary | null {
  if (pts.length < 3) return null;
  const baseAlt = pts[0].altM;
  let maxI = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].altM > pts[maxI].altM) maxI = i;
  }
  const padCandidates = pts.slice(0, maxI + 1).filter((p) => p.altM < baseAlt + 15);
  const pad = padCandidates.length > 0 ? padCandidates[padCandidates.length - 1] : pts[0];
  let landI: number | null = null;
  for (let i = maxI + 3; i < pts.length - 3; i++) {
    if (pts[i].altM < pad.altM + 25 && Math.abs(pts[i + 3].altM - pts[i].altM) < 3) {
      landI = i;
      break;
    }
  }
  const finalAltAglM = pts[pts.length - 1].altM - pad.altM;
  if (landI === null && finalAltAglM <= 25) {
    landI = pts.length - 1;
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

/** Detect the flight-computer format from raw log text. */
export function detectFlightComputerFormat(text: string): FlightComputerFormat {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new Error('detectFlightComputerFormat: empty log file');
  }
  const head = lines.slice(0, 15).join('\n');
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
  if (firstNorm.includes('unixtime') || firstNorm.includes('baro_alt') || (firstNorm.includes('lat') && firstNorm.includes('lon') && firstNorm.includes('fix'))) {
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
  const timeI = lower.findIndex((c) => c === 'flight_time_(s)' || c === 'flight_time' || c === 'time' || c === 'utctime');
  const baroI = lower.findIndex((c) => c.includes('baro_alt') || c.includes('altitude agl'));
  const altI = lower.indexOf('alt');
  const latI = lower.indexOf('lat');
  const lonI = lower.indexOf('lon');
  const fixI = lower.indexOf('fix');
  const accI = lower.findIndex((c) => c.includes('accel') || c.includes('axial_accel'));

  interface RawRow {
    sortKey: number;
    timeStr: string;
    baroAglM: number;
    gpsAltM: number;
    lat: number;
    lon: number;
    fix: number;
    acc: number;
  }
  const rows: RawRow[] = [];
  const baroIsFeet = baroI >= 0 && !/\(m\)/i.test(hdr[baroI]);
  const altIsFeet = altI >= 0 && !/\(m\)/i.test(hdr[altI]);

  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(',');
    const unix = unixI >= 0 ? Number(f[unixI]) : NaN;
    const tNum = timeI >= 0 ? Number(f[timeI]) : NaN;
    const sortKey = Number.isFinite(unix) ? unix : Number.isFinite(tNum) ? tNum : i;
    const timeStr = timeI >= 0 ? (f[timeI] ?? '') : '';
    const baroRaw = baroI >= 0 ? Number(f[baroI]) : NaN;
    const altRaw = altI >= 0 ? Number(f[altI]) : NaN;
    const lat = latI >= 0 ? Number(f[latI]) : NaN;
    const lon = lonI >= 0 ? Number(f[lonI]) : NaN;
    const fix = fixI >= 0 ? Number(f[fixI]) : 3;
    const acc = accI >= 0 ? Number(f[accI]) : NaN;
    rows.push({
      sortKey,
      timeStr,
      baroAglM: Number.isFinite(baroRaw) ? (baroIsFeet ? baroRaw * FT_TO_M : baroRaw) : NaN,
      gpsAltM: Number.isFinite(altRaw) ? (altIsFeet ? altRaw * FT_TO_M : altRaw) : NaN,
      lat,
      lon,
      fix,
      acc,
    });
  }
  rows.sort((a, b) => (a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.timeStr.localeCompare(b.timeStr)));

  const t0 = rows.length > 0 ? rows[0].sortKey : 0;
  const validGps: Array<{ timeS: number; lat: number; lon: number; altM: number }> = [];
  const samples: FlightLogSample[] = [];
  let hasBaro = false;
  let hasAccel = false;

  const firstGpsAlt = rows.find((r) => Number.isFinite(r.gpsAltM))?.gpsAltM ?? 0;

  for (const r of rows) {
    const timeS = r.sortKey - t0;
    const goodGps = r.fix >= 3 && Number.isFinite(r.lat) && Number.isFinite(r.lon) && Math.abs(r.lat) >= 1 && Math.abs(r.lon) >= 1 && Number.isFinite(r.gpsAltM);
    if (goodGps) {
      validGps.push({ timeS, lat: r.lat, lon: r.lon, altM: r.gpsAltM });
    }
    if (Number.isFinite(r.baroAglM)) hasBaro = true;
    if (Number.isFinite(r.acc)) hasAccel = true;
    const altAglM = Number.isFinite(r.baroAglM) ? r.baroAglM : goodGps ? r.gpsAltM - firstGpsAlt : NaN;
    if (!Number.isFinite(altAglM)) continue;
    samples.push({
      timeS,
      altitudeAglM: altAglM,
      ...(Number.isFinite(r.acc) ? { accelMps2: r.acc } : {}),
      ...(goodGps ? { latDeg: r.lat, lonDeg: r.lon, gpsAltMslM: r.gpsAltM } : {}),
    });
  }

  const gpsTrack = summarizeGpsPoints(validGps);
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
    const t = Number(f[ti]);
    if (!Number.isFinite(t)) continue;
    rawRows.push({
      t,
      h: hi >= 0 ? Number(f[hi]) : NaN,
      alt: altI >= 0 ? Number(f[altI]) : NaN,
      lat: latI >= 0 ? Number(f[latI]) : NaN,
      lon: lonI >= 0 ? Number(f[lonI]) : NaN,
      acc: accI >= 0 ? Number(f[accI]) : NaN,
      vel: velI >= 0 ? Number(f[velI]) : NaN,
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
    const goodGps = Number.isFinite(r.lat) && Number.isFinite(r.lon) && Math.abs(r.lat) >= 1 && Math.abs(r.lon) >= 1;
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
  for (const line of lines) {
    if (!/^\$G[NP]GGA,/i.test(line)) continue;
    const f = line.split(',');
    if (f.length < 10) continue;
    const fix = Number(f[6]);
    if (!(fix >= 1)) continue;
    const tRaw = parseNmeaTimeS(f[1]);
    const lat = nmeaCoordToDeg(f[2], f[3]);
    const lon = nmeaCoordToDeg(f[4], f[5]);
    const altM = Number(f[9]);
    if (!Number.isFinite(tRaw) || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(altM)) continue;
    validGps.push({ timeS: tRaw, lat, lon, altM });
  }
  validGps.sort((a, b) => a.timeS - b.timeS);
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
    const t = Number(f[ti]);
    const h = Number(f[hi]);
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

/** Auto-detect and parse any supported flight-computer log file. */
export function parseFlightComputerLog(text: string): ParsedFlightLog {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
  const format = detectFlightComputerFormat(clean);
  switch (format) {
    case 'featherweight-blue-raven':
      return parseFeatherweight(lines);
    case 'altus-metrum-telemetrum':
      return parseAltusMetrum(lines);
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
