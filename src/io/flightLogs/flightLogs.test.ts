import { describe, expect, it } from 'vitest';
import {
  detectFlightComputerFormat,
  MAX_FLIGHT_LOG_BYTES,
  pairCompanionGpsTrack,
  parseFlightComputerLog,
} from './index';

describe('Wave 2 native flight-computer parsers & companion GPS pairing', () => {
  it('parses Featherweight GPS chronologically even with out-of-order rows and detects airborne end fail-closed', () => {
    const csv = [
      'UNIXTIME,UTCTIME,FIX,LAT,LON,ALT',
      // Deliberately out-of-order late row placed first!
      '1700000120,12:02:00,3,35.0050,-117.0050,2000',
      '1700000000,12:00:00,3,35.0000,-117.0000,2000',
      '1700000010,12:00:10,3,35.0002,-117.0001,5000',
      '1700000060,12:01:00,3,35.0030,-117.0020,2500',
      '1700000110,12:01:50,3,35.0049,-117.0049,2005',
      '1700000115,12:01:55,3,35.0050,-117.0050,2001',
    ].join('\n');

    expect(detectFlightComputerFormat(csv)).toBe('featherweight-blue-raven');
    const parsed = parseFlightComputerLog(csv);
    expect(parsed.capabilities.hasGps).toBe(true);
    expect(parsed.capabilities.reachedGround).toBe(true);
    expect(parsed.gpsTrack!.padLatDeg).toBeCloseTo(35.0, 6);
    expect(parsed.gpsTrack!.padLonDeg).toBeCloseTo(-117.0, 6);
    expect(parsed.gpsTrack!.apogeeAglM).toBeCloseTo(3000 * 0.3048, 1);
    expect(parsed.gpsTrack!.touchdownEnu!.x).toBeLessThan(-400); // west drift
    expect(parsed.gpsTrack!.touchdownEnu!.y).toBeGreaterThan(500); // north drift

    // Airborne-truncated log must fail closed (reachedGround = false, touchdownEnu = null)
    const airborne = [
      'UNIXTIME,UTCTIME,FIX,LAT,LON,ALT',
      '1700000000,12:00:00,3,35.0000,-117.0000,2000',
      '1700000010,12:00:10,3,35.0002,-117.0001,5000',
      '1700000040,12:00:40,3,35.0020,-117.0015,2400',
    ].join('\n');
    const pAir = parseFlightComputerLog(airborne);
    expect(pAir.capabilities.reachedGround).toBe(false);
    expect(pAir.gpsTrack!.touchdownEnu).toBeNull();
    expect(pAir.gpsTrack!.finalAltAglM).toBeGreaterThan(100);
  });

  it('parses Altus Metrum TeleMega CSV with # header and full baro+GPS+accel capabilities', () => {
    const csv = [
      '#time,altitude,height,speed,acceleration,latitude,longitude',
      '0.0,300.0,0.0,0.0,0.0,34.8800,-86.6200',
      '10.0,1500.0,1200.0,2.0,-9.8,34.8810,-86.6190',
      '50.0,305.0,5.0,-5.0,0.0,34.8830,-86.6170',
      '55.0,300.5,0.5,0.0,0.0,34.8830,-86.6170',
      '60.0,300.5,0.5,0.0,0.0,34.8830,-86.6170',
      '65.0,300.5,0.5,0.0,0.0,34.8830,-86.6170',
    ].join('\n');
    const parsed = parseFlightComputerLog(csv);
    expect(parsed.format).toBe('altus-metrum-telemetrum');
    expect(parsed.capabilities.hasBarometer).toBe(true);
    expect(parsed.capabilities.hasGps).toBe(true);
    expect(parsed.capabilities.hasAccelerometer).toBe(true);
    expect(parsed.capabilities.reachedGround).toBe(true);
    expect(parsed.apogeeAglM).toBeCloseTo(1200, 1);
  });

  it('distinguishes baro-only RRC3 / Jolly Logic logs and pairs them with Eggtimer NMEA GPS', () => {
    const rrc3 = [
      'Time,Altitude,Velocity,Temperature,Events',
      '0.0,0,0,72,',
      '12.0,3280.84,0,65,Apogee',
      '80.0,2.0,-15,72,Landing',
    ].join('\n');
    const jolly = [
      'Time (s),Altitude (ft)',
      '0.0,0',
      '8.0,1000',
      '45.0,0',
    ].join('\n');
    const nmea = [
      '$GPGGA,120000,3500.0000,N,11700.0000,W,1,08,1.0,600.0,M,0.0,M,,*00',
      '$GPGGA,120015,3500.1000,N,11659.8000,W,1,08,1.0,1600.0,M,0.0,M,,*00',
      '$GPGGA,120120,3500.2000,N,11659.6000,W,1,08,1.0,602.0,M,0.0,M,,*00',
      '$GPGGA,120125,3500.2000,N,11659.6000,W,1,08,1.0,601.0,M,0.0,M,,*00',
      '$GPGGA,120130,3500.2000,N,11659.6000,W,1,08,1.0,601.0,M,0.0,M,,*00',
    ].join('\n');

    const pRrc = parseFlightComputerLog(rrc3);
    expect(pRrc.format).toBe('missileworks-rrc3');
    expect(pRrc.capabilities.hasBarometer).toBe(true);
    expect(pRrc.capabilities.hasGps).toBe(false);
    expect(pRrc.apogeeAglM).toBeCloseTo(1000, 1);

    const pJolly = parseFlightComputerLog(jolly);
    expect(pJolly.format).toBe('jolly-logic');
    expect(pJolly.capabilities.hasGps).toBe(false);

    const pNmea = parseFlightComputerLog(nmea);
    expect(pNmea.format).toBe('eggtimer-nmea');
    expect(pNmea.capabilities.hasGps).toBe(true);
    expect(pNmea.capabilities.hasBarometer).toBe(false);

    // Pair baro-only RRC3 with Eggtimer NMEA GPS track
    const paired = pairCompanionGpsTrack(pRrc, pNmea);
    expect(paired.capabilities.hasBarometer).toBe(true);
    expect(paired.capabilities.hasGps).toBe(true);
    expect(paired.gpsTrack!.touchdownEnu!.x).toBeGreaterThan(500); // east drift
    expect(paired.gpsTrack!.touchdownEnu!.y).toBeGreaterThan(300); // north drift

    // Pairing with another baro-only log fails closed
    expect(() => pairCompanionGpsTrack(pRrc, pJolly)).toThrow();
  });

  it('handles prime-meridian UK fixes, NMEA midnight UTC rollover, blank CSV cells, and 3-fix airborne truncation fail-closed', () => {
    // 1. 3-fix 0 -> 100 -> 20 m drop has no ground plateau: must NOT claim reachedGround!
    const truncated = [
      'UNIXTIME,UTCTIME,FIX,LAT,LON,ALT',
      '1700000000,12:00:00,3,51.5000,-0.1200,100',
      '1700000005,12:00:05,3,51.5001,-0.1201,428',
      '1700000010,12:00:10,3,51.5002,-0.1202,165',
      // Blank cell row must be ignored, not parsed as 0!
      '1700000015,12:00:15,3,51.5002,-0.1202,',
    ].join('\n');
    const pUk = parseFlightComputerLog(truncated);
    expect(pUk.capabilities.hasGps).toBe(true);
    expect(pUk.capabilities.gpsFixCount).toBe(3); // UK lon = -0.12 accepted; blank ALT rejected
    expect(pUk.capabilities.reachedGround).toBe(false);
    expect(pUk.gpsTrack!.touchdownEnu).toBeNull();

    // 2. NMEA crossing 00:00:00 UTC must preserve monotonic flight order!
    const midnightNmea = [
      '$GPGGA,235950,3500.0000,N,11700.0000,W,1,08,1.0,500.0,M,0.0,M,,*00',
      '$GPGGA,235958,3500.1000,N,11659.9000,W,1,08,1.0,1200.0,M,0.0,M,,*00',
      '$GPGGA,000030,3500.3000,N,11659.7000,W,1,08,1.0,502.0,M,0.0,M,,*00',
      '$GPGGA,000035,3500.3000,N,11659.7000,W,1,08,1.0,501.0,M,0.0,M,,*00',
    ].join('\n');
    const pMid = parseFlightComputerLog(midnightNmea);
    expect(pMid.capabilities.reachedGround).toBe(true);
    expect(pMid.samples[0].timeS).toBe(0);
    expect(pMid.samples[pMid.samples.length - 1].timeS).toBeCloseTo(45, 6);
    expect(pMid.gpsTrack!.padLatDeg).toBeCloseTo(35.0, 4);
    expect(pMid.gpsTrack!.apogeeAglM).toBeCloseTo(700, 1);
  });

  it('parses Featherweight GPS Ground Station CSV using TRACKER columns (not GS), parses 3D FIX, and fails closed on Blue Raven IMU-only HR logs', () => {
    const gsCsv = [
      'TRACKER,DATE,TIME,GS Lat,GS Lon,GS Alt asl,TRACKER Lat,TRACKER Lon,TRACKER Alt asl,FIX,HORZV,VERTV',
      'GPSTrk01,2026-01-18,10:32:45.000,34.0000,-118.0000,1000.0,35.0000,-117.0000,2000.0,3D,0,0',
      'GPSTrk01,2026-01-18,10:32:55.000,34.0000,-118.0000,1000.0,35.0005,-117.0002,5280.84,3D,10,328.084',
      'GPSTrk01,2026-01-18,10:33:55.000,34.0000,-118.0000,1000.0,35.0040,-116.9960,2002.0,3D,1,-2',
      'GPSTrk01,2026-01-18,10:34:00.000,34.0000,-118.0000,1000.0,35.0040,-116.9960,2001.0,3D,0,0',
    ].join('\n');
    expect(detectFlightComputerFormat(gsCsv)).toBe('featherweight-blue-raven');
    const parsed = parseFlightComputerLog(gsCsv);
    expect(parsed.capabilities.hasGps).toBe(true);
    expect(parsed.capabilities.reachedGround).toBe(true);
    // Must use TRACKER lat/lon (35, -117), NOT stationary GS (34, -118)
    expect(parsed.gpsTrack!.padLatDeg).toBeCloseTo(35.0, 5);
    expect(parsed.gpsTrack!.padLonDeg).toBeCloseTo(-117.0, 5);
    expect(parsed.gpsTrack!.apogeeAglM).toBeCloseTo(1000, 1);
    expect(parsed.samples[1].velocityMps).toBeCloseTo(100, 1);

    // Blue Raven ASL baro subtracts pad baseline to yield AGL
    const aslCsv = [
      'Flight_Time_(s),Baro_Altitude_ASL_(feet),Accel_X',
      '0.0,2000.0,1.0',
      '10.0,5280.84,-0.5',
      '60.0,2001.0,1.0',
    ].join('\n');
    const pAsl = parseFlightComputerLog(aslCsv);
    expect(pAsl.capabilities.hasBarometer).toBe(true);
    expect(pAsl.apogeeAglM).toBeCloseTo(1000, 1);

    // Invalid 2D fix must NOT contaminate the GPS AGL baseline
    const badFixFirst = [
      'TIME,TRACKER Lat,TRACKER Lon,TRACKER Alt asl (m),FIX',
      '0,0,0,0,2D',
      '1,35.0,-117.0,600,3D',
      '2,35.0,-117.0,1600,3D',
      '3,35.0,-117.0,600,3D',
      '5,35.0,-117.0,600,3D',
    ].join('\n');
    const pBadFix = parseFlightComputerLog(badFixFirst);
    expect(pBadFix.apogeeAglM).toBeCloseTo(1000, 3);
    expect(pBadFix.gpsTrack!.apogeeAglM).toBeCloseTo(1000, 3);
    expect(pBadFix.gpsTrack!.padAltMslM).toBeCloseTo(600, 3);

    // US MM/DD/YYYY date format works; completely invalid dates fail closed instead of returning empty success
    const usDateGs = [
      'DATE,TIME,TRACKER Lat,TRACKER Lon,TRACKER Alt asl (m),FIX',
      '01/18/2026,10:32:45,35.0,-117.0,600,3D',
      '01/18/2026,10:32:55,35.0,-117.0,1600,3D',
      '01/18/2026,10:33:55,35.0,-117.0,600,3D',
      '01/18/2026,10:34:00,35.0,-117.0,600,3D',
    ].join('\n');
    expect(parseFlightComputerLog(usDateGs).apogeeAglM).toBeCloseTo(1000, 3);

    const badDateGs = [
      'DATE,TIME,TRACKER Lat,TRACKER Lon,TRACKER Alt asl (m),FIX',
      'not-a-date,99:99:99,35.0,-117.0,600,3D',
    ].join('\n');
    expect(() => parseFlightComputerLog(badDateGs)).toThrow(/no valid timestamped/);

    // Prefer explicit AGL baro column over ASL when both are present
    const bothBaro = [
      'Flight_Time_(s),Baro_Altitude_ASL_(feet),Baro_Altitude_AGL_(feet)',
      '0.0,2000.0,0.0',
      '10.0,5280.84,3280.84',
      '60.0,2000.0,0.0',
    ].join('\n');
    expect(parseFlightComputerLog(bothBaro).apogeeAglM).toBeCloseTo(1000, 1);

    // Timestamp-free Featherweight lat/lon/alt/fix stream must fail closed on touchdown
    const fwNoTime = [
      'lat,lon,alt (m),fix',
      '35.0,-117.0,0,3',
      '35.0,-117.0,100,3',
      '35.0,-117.0,0,3',
      '35.0,-117.0,0,3',
    ].join('\n');
    const pNoTime = parseFlightComputerLog(fwNoTime);
    expect(pNoTime.capabilities.hasGps).toBe(true);
    expect(pNoTime.capabilities.reachedGround).toBe(false);
    expect(pNoTime.gpsTrack!.touchdownEnu).toBeNull();

    // Blue Raven High-Rate IMU-only log fails closed instead of fabricating altitude
    const hrImu = [
      'Year,Month,Day,Time,Flight_Time_(s),Sync,Gyro_X,Gyro_Y,Gyro_Z,Accel_X,Accel_Y,Accel_Z',
      '2025,4,6,09:42:02.000,0.000,100,0.1,0.2,0.3,1.0,0.0,0.0',
    ].join('\n');
    expect(detectFlightComputerFormat(hrImu)).toBe('featherweight-blue-raven');
    expect(() => parseFlightComputerLog(hrImu)).toThrow(/IMU-only/);
  });

  it('parses PerfectFlite StratoLogger .pf2 logs (feet and metric nested-unit headers) and refuses ambiguous schemas', () => {
    const pf2Feet = [
      'PerfectFlite SLCF',
      'Firmware: 1.5',
      'Software: 2.02',
      'Apogee: 3281\' AGL',
      'Ground Elevation: 650\' MSL',
      'NumSamps: 4',
      '',
      'Data: (Time, Altitude, Velocity, Temperature (F), Voltage)',
      '0.00, 0, 0, 72.5, 9.10',
      '12.50, 3280.84, 0, 66.0, 9.05',
      '80.00, 10, -20, 71.0, 9.00',
      '85.00, 2, 0, 71.5, 9.00',
    ].join('\n');
    expect(detectFlightComputerFormat(pf2Feet)).toBe('perfectflite-pf2');
    const parsed = parseFlightComputerLog(pf2Feet);
    expect(parsed.format).toBe('perfectflite-pf2');
    expect(parsed.capabilities.hasBarometer).toBe(true);
    expect(parsed.capabilities.hasGps).toBe(false);
    expect(parsed.capabilities.reachedGround).toBe(true);
    expect(parsed.apogeeAglM).toBeCloseTo(1000, 1);
    expect(parsed.samples[2].velocityMps).toBeCloseTo(-20 * 0.3048, 3);

    // Metric nested-parentheses Data headers must parse altitude & velocity in SI meters / m/s
    const pf2MetricA = [
      'PerfectFlite SLCF',
      'Data: (Time, Altitude (m), Velocity (m/s))',
      '0,0,0',
      '10,1000,20',
    ].join('\n');
    const pMetA = parseFlightComputerLog(pf2MetricA);
    expect(pMetA.apogeeAglM).toBeCloseTo(1000, 6);
    expect(pMetA.samples[1].velocityMps).toBeCloseTo(20, 6);

    const pf2MetricB = [
      'PerfectFlite SLCF',
      'Data: (Time (s), Altitude (m), Velocity (m/s))',
      '0,0,0',
      '10,1000,20',
    ].join('\n');
    const pMetB = parseFlightComputerLog(pf2MetricB);
    expect(pMetB.apogeeAglM).toBeCloseTo(1000, 6);
    expect(pMetB.samples[1].timeS).toBeCloseTo(10, 6);
    expect(pMetB.samples[1].velocityMps).toBeCloseTo(20, 6);

    const pf2MetricAgl = ['PerfectFlite SLCF', 'Data: (Time, Altitude (m AGL))', '0,0', '10,100'].join('\n');
    expect(parseFlightComputerLog(pf2MetricAgl).apogeeAglM).toBeCloseTo(100, 6);

    // Headerless multi-column .pf2 and malformed/unbalanced Data: declarations must fail closed
    const pf2Ambiguous = ['PerfectFlite SL100', 'Apogee 1000', '0.00,0', '0.05,3', '0.10,8'].join('\n');
    expect(() => parseFlightComputerLog(pf2Ambiguous)).toThrow(/multi-column/);
    const pf2Unbalanced = ['PerfectFlite SLCF', 'Data: (Time, Altitude (m)', '0,0', '10,100'].join('\n');
    expect(() => parseFlightComputerLog(pf2Unbalanced)).toThrow(/malformed|unbalanced/);
    const pf2NoParens = ['PerfectFlite SLCF', 'Data: Time, Altitude', '0,0', '10,100'].join('\n');
    expect(() => parseFlightComputerLog(pf2NoParens)).toThrow(/malformed/);
    const pf2Duplicate = ['PerfectFlite SLCF', 'Data: (Time, Altitude)', '0,0', 'Data: Time, Altitude', '10,100'].join('\n');
    expect(() => parseFlightComputerLog(pf2Duplicate)).toThrow(/duplicate/);
    const pf2LateMalformed = ['PerfectFlite SLCF', ...Array.from({ length: 65 }, (_, i) => `Note ${i}: info`), 'Data: (Time, Altitude (m)', '0,100'].join('\n');
    expect(() => parseFlightComputerLog(pf2LateMalformed)).toThrow(/malformed|unbalanced/);

    // Units: m single-column stream parses in meters
    const pf2SingleMetric = ['PerfectFlite SL100', 'Units: m', 'Sample Rate: 10', '0', '150', '300'].join('\n');
    const pSingle = parseFlightComputerLog(pf2SingleMetric);
    expect(pSingle.apogeeAglM).toBeCloseTo(300, 6);
    expect(pSingle.samples[2].timeS).toBeCloseTo(0.2, 6);
  });

  it('parses CATS Ground Station CSV (deciseconds & deg/10000), EuRoC bracket-unit CSV, and maintains consistent vertical datum', () => {
    const cats = [
      'link,ts[deciseconds],state,errors,lat[deg/10000],lon[deg/10000],altitude[m],velocity[m/s]',
      '1,100,1,0,394000,-83000,0.0,0.0',
      '1,220,3,0,394010,-82990,1500.0,12.5',
      '1,900,6,0,394050,-82950,2.0,-0.2',
      '1,930,7,0,394050,-82950,1.5,0.0',
    ].join('\n');
    expect(detectFlightComputerFormat(cats)).toBe('cats-euroc-csv');
    const pCats = parseFlightComputerLog(cats);
    expect(pCats.capabilities.hasBarometer).toBe(true);
    expect(pCats.capabilities.hasGps).toBe(true);
    expect(pCats.capabilities.reachedGround).toBe(true);
    expect(pCats.samples[1].timeS).toBeCloseTo(12.0, 6);
    expect(pCats.apogeeAglM).toBeCloseTo(1500, 1);
    expect(pCats.gpsTrack!.altitudeDatum).toBe('unknown');
    expect(pCats.gpsTrack!.padAltMslM).toBeNull();
    expect(pCats.samples[0].gpsAltMslM).toBeUndefined();
    expect(pCats.gpsTrack!.padLatDeg).toBeCloseTo(39.4, 5);
    expect(pCats.gpsTrack!.padLonDeg).toBeCloseTo(-8.3, 5);
    expect(pCats.gpsTrack!.touchdownEnu!.x).toBeGreaterThan(300);

    // Non-zero baseline in bare altitude[m] resolves consistently across samples & gpsTrack without inventing MSL
    const offsetCats = [
      'ts,altitude[m],latitude,longitude',
      '0,600,35.0,-117.0',
      '10,1600,35.0,-117.0',
      '60,600,35.0,-117.0',
      '65,600,35.0,-117.0',
    ].join('\n');
    const pOffset = parseFlightComputerLog(offsetCats);
    expect(pOffset.apogeeAglM).toBeCloseTo(1000, 3);
    expect(pOffset.gpsTrack!.apogeeAglM).toBeCloseTo(1000, 3);
    expect(pOffset.gpsTrack!.padAltMslM).toBeNull();
    expect(pOffset.samples[0].gpsAltMslM).toBeUndefined();

    // Large descent between last two samples (99 m in 100 s) must NOT falsely confirm touchdown
    const catsLargeDrop = [
      'ts,height[m],latitude,longitude',
      '0,0,35.0,-117.0',
      '1,100,35.0,-117.0',
      '101,1,35.0,-117.0',
    ].join('\n');
    const pDrop = parseFlightComputerLog(catsLargeDrop);
    expect(pDrop.capabilities.reachedGround).toBe(false);
    expect(pDrop.gpsTrack!.touchdownEnu).toBeNull();

    // height[ft] detected & unsupported ts[us] refused fail-closed
    expect(detectFlightComputerFormat('ts,height[ft]\n0,0\n1,100\n')).toBe('cats-euroc-csv');
    expect(() => parseFlightComputerLog('ts[us],altitude[m]\n0,0\n1000,100\n')).toThrow(/unsupported timestamp unit/);

    const euroc = [
      'ts,altitude[m],velocity[m/s],latitude,longitude',
      '0.0,0.0,0.0,39.4000,-8.3000',
      '15.0,2100.0,0.0,39.4020,-8.2980',
      '110.0,1.0,-0.1,39.4060,-8.2940',
      '115.0,1.0,0.0,39.4060,-8.2940',
    ].join('\n');
    const pEu = parseFlightComputerLog(euroc);
    expect(pEu.format).toBe('cats-euroc-csv');
    expect(pEu.capabilities.hasGps).toBe(true);
    expect(pEu.apogeeAglM).toBeCloseTo(2100, 1);
  });

  it('parses OGC KML (gx:Track, altitudeMode, MultiGeometry continuity, prefixed NS) and GPX tracks fail-closed', () => {
    // Timestamp-free KML LineString (MultiGeometry continuous join): extracts full track & apogee,
    // deduplicates join vertex, but NEVER asserts reachedGround/touchdownEnu without timestamps.
    const kmlMulti = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><MultiGeometry>
  <LineString><altitudeMode>absolute</altitudeMode><coordinates>-117.0000,35.0000,600 -116.9990,35.0010,1600</coordinates></LineString>
  <LineString><altitudeMode>absolute</altitudeMode><coordinates>-116.9990,35.0010,1600 -116.9950,35.0040,602 -116.9950,35.0040,601 -116.9950,35.0040,601</coordinates></LineString>
</MultiGeometry></Placemark></Document></kml>`;
    expect(detectFlightComputerFormat(kmlMulti)).toBe('kml-gps');
    const pKml = parseFlightComputerLog(kmlMulti);
    expect(pKml.capabilities.hasGps).toBe(true);
    expect(pKml.capabilities.gpsFixCount).toBe(5); // boundary point deduplicated
    expect(pKml.capabilities.reachedGround).toBe(false); // timestamp-free fails closed
    expect(pKml.gpsTrack!.touchdownEnu).toBeNull();
    expect(pKml.gpsTrack!.altitudeDatum).toBe('msl');
    expect(pKml.gpsTrack!.padAltMslM).toBeCloseTo(600, 3);
    expect(pKml.apogeeAglM).toBeCloseTo(1000, 1);

    // Comma-chained fw2kml LineString coordinates (`lon,lat,alt,lon,lat,alt,...`)
    const kmlCommaChained = `<?xml version="1.0"?><kml><Placemark><LineString><coordinates>-117.0,35.0,600,-116.999,35.001,1600,-116.996,35.003,601,-116.996,35.003,601,-116.996,35.003,601,</coordinates></LineString></Placemark></kml>`;
    const pChained = parseFlightComputerLog(kmlCommaChained);
    expect(pChained.capabilities.gpsFixCount).toBe(5);
    expect(pChained.capabilities.reachedGround).toBe(false); // timestamp-free fails closed
    expect(pChained.gpsTrack!.altitudeDatum).toBe('unknown'); // omitted altitudeMode -> unknown datum
    expect(pChained.gpsTrack!.padAltMslM).toBeNull();
    expect(pChained.apogeeAglM).toBeCloseTo(1000, 1);

    // KML relativeToGround preserves AGL directly without subtracting pad or claiming MSL
    const kmlRelative = `<?xml version="1.0"?><kml><Placemark><LineString><altitudeMode>relativeToGround</altitudeMode><coordinates>-117.0,35.0,100 -116.999,35.001,1100 -116.998,35.002,100</coordinates></LineString></Placemark></kml>`;
    const pRel = parseFlightComputerLog(kmlRelative);
    expect(pRel.gpsTrack!.altitudeDatum).toBe('agl');
    expect(pRel.gpsTrack!.padAltMslM).toBeNull();
    expect(pRel.apogeeAglM).toBeCloseTo(1100, 3);
    expect(pRel.gpsTrack!.finalAltAglM).toBeCloseTo(100, 3);
    expect(pRel.samples[0].gpsAltMslM).toBeUndefined();

    // KML clampToGround is rejected (no 3D flight altitude data)
    const kmlClamped = `<?xml version="1.0"?><kml><Placemark><LineString><altitudeMode>clampToGround</altitudeMode><coordinates>-117.0,35.0,0 -116.999,35.0,0 -116.998,35.0,0</coordinates></LineString></Placemark></kml>`;
    expect(() => parseFlightComputerLog(kmlClamped)).toThrow(/clamped to ground/);

    // Airborne-moving track (even with small altitude steps) must NOT claim reachedGround
    const kmlAirMoving = `<?xml version="1.0"?><kml><Placemark><LineString><altitudeMode>absolute</altitudeMode><coordinates>-117,35,0 -117,35,100 -117,35,19 -117,35.001,18 -117,35.002,17</coordinates></LineString></Placemark></kml>`;
    const pKmlAir = parseFlightComputerLog(kmlAirMoving);
    expect(pKmlAir.capabilities.reachedGround).toBe(false);
    expect(pKmlAir.gpsTrack!.touchdownEnu).toBeNull();

    // KML gx:Track with real ISO timestamps and prefixed root namespace (<k:kml>)
    const kmlGx = `<?xml version="1.0"?><k:kml xmlns:k="http://www.opengis.net/kml/2.2" xmlns:gext="http://www.google.com/kml/ext/2.2"><k:Document><k:Placemark><gext:Track>
      <k:altitudeMode>absolute</k:altitudeMode>
      <k:when>2026-06-01T12:00:00Z</k:when><gext:coord>-117.0000 35.0000 500</gext:coord>
      <k:when>2026-06-01T12:00:10Z</k:when><gext:coord>-116.9990 35.0010 1300</gext:coord>
      <k:when>2026-06-01T12:01:00Z</k:when><gext:coord>-116.9970 35.0030 502</gext:coord>
      <k:when>2026-06-01T12:01:05Z</k:when><gext:coord>-116.9970 35.0030 501</gext:coord>
    </gext:Track></k:Placemark></k:Document></k:kml>`;
    expect(detectFlightComputerFormat(kmlGx)).toBe('kml-gps');
    const pGx = parseFlightComputerLog(kmlGx);
    expect(pGx.capabilities.reachedGround).toBe(true);
    expect(pGx.gpsTrack!.altitudeDatum).toBe('msl');
    expect(pGx.apogeeAglM).toBeCloseTo(800, 1);
    expect(pGx.samples[3].timeS).toBeCloseTo(65, 6);

    // Timestamped track still drifting horizontally near ground must NOT claim reachedGround
    const kmlDrifting = `<?xml version="1.0"?><kml xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><Placemark><gx:Track>
      <altitudeMode>absolute</altitudeMode>
      <when>2026-06-01T12:00:00Z</when><gx:coord>-117.0000 35.0000 500</gx:coord>
      <when>2026-06-01T12:00:10Z</when><gx:coord>-117.0000 35.0000 1300</gx:coord>
      <when>2026-06-01T12:01:00Z</when><gx:coord>-117.0000 35.0000 519</gx:coord>
      <when>2026-06-01T12:01:02Z</when><gx:coord>-117.0000 35.0010 518</gx:coord>
      <when>2026-06-01T12:01:04Z</when><gx:coord>-117.0000 35.0020 517</gx:coord>
    </gx:Track></Placemark></Document></kml>`;
    const pDrift = parseFlightComputerLog(kmlDrifting);
    expect(pDrift.capabilities.reachedGround).toBe(false);
    expect(pDrift.gpsTrack!.touchdownEnu).toBeNull();

    // gx:Track nested inside MultiGeometry parses cleanly
    const kmlMgGx = `<?xml version="1.0"?><kml xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><Placemark><MultiGeometry><gx:Track>
      <altitudeMode>absolute</altitudeMode>
      <when>2026-06-01T12:00:00Z</when><gx:coord>-117.0000 35.0000 500</gx:coord>
      <when>2026-06-01T12:00:10Z</when><gx:coord>-116.9990 35.0010 1300</gx:coord>
      <when>2026-06-01T12:01:00Z</when><gx:coord>-116.9970 35.0030 501</gx:coord>
      <when>2026-06-01T12:01:05Z</when><gx:coord>-116.9970 35.0030 501</gx:coord>
    </gx:Track></MultiGeometry></Placemark></Document></kml>`;
    const pMgGx = parseFlightComputerLog(kmlMgGx);
    expect(pMgGx.capabilities.reachedGround).toBe(true);
    expect(pMgGx.apogeeAglM).toBeCloseTo(800, 1);

    // relativeToGround and relativeToSeaFloor segments inside MultiGeometry must NOT merge
    const kmlMixedRel = `<?xml version="1.0"?><kml><Document><Placemark><MultiGeometry>
      <LineString><altitudeMode>relativeToGround</altitudeMode><coordinates>-117.0,35.0,0 -117.0,35.0,100</coordinates></LineString>
      <LineString><altitudeMode>relativeToSeaFloor</altitudeMode><coordinates>-117.0,35.0,100 -117.0,35.0,0</coordinates></LineString>
    </MultiGeometry></Placemark></Document></kml>`;
    expect(() => parseFlightComputerLog(kmlMixedRel)).toThrow(/fewer than 3/);

    // GPX track (single valid flight track)
    const gpx = `<?xml version="1.0"?><g:gpx xmlns:g="http://www.topografix.com/GPX/1/1" version="1.1"><g:trk><g:trkseg>
      <g:trkpt lat="40.0000" lon="-105.0000"><g:ele>1600</g:ele><g:time>2026-09-01T12:00:00Z</g:time></g:trkpt>
      <g:trkpt lat="40.0010" lon="-104.9990"><g:ele>2400</g:ele><g:time>2026-09-01T12:00:12Z</g:time></g:trkpt>
      <g:trkpt lat="40.0020" lon="-104.9980"><g:ele>1601</g:ele><g:time>2026-09-01T12:01:10Z</g:time></g:trkpt>
      <g:trkpt lat="40.0020" lon="-104.9980"><g:ele>1601</g:ele><g:time>2026-09-01T12:01:15Z</g:time></g:trkpt>
    </g:trkseg></g:trk></g:gpx>`;
    expect(detectFlightComputerFormat(gpx)).toBe('gpx-gps');
    const pGpx = parseFlightComputerLog(gpx);
    expect(pGpx.capabilities.hasGps).toBe(true);
    expect(pGpx.capabilities.reachedGround).toBe(true);
    expect(pGpx.apogeeAglM).toBeCloseTo(800, 1);

    // Two unrelated GPX <trk> elements must NEVER merge to fabricate a distant touchdown
    const gpxTwoTracks = `<?xml version="1.0"?><gpx version="1.1">
      <trk><trkseg>
        <trkpt lat="35.0" lon="-117.0"><ele>600</ele><time>2026-09-01T12:00:00Z</time></trkpt>
        <trkpt lat="35.0" lon="-117.0"><ele>1600</ele><time>2026-09-01T12:00:10Z</time></trkpt>
        <trkpt lat="35.0" lon="-117.0"><ele>1200</ele><time>2026-09-01T12:00:30Z</time></trkpt>
      </trkseg></trk>
      <trk><trkseg>
        <trkpt lat="40.0" lon="-117.0"><ele>601</ele><time>2026-09-01T12:05:00Z</time></trkpt>
        <trkpt lat="40.0" lon="-117.0"><ele>601</ele><time>2026-09-01T12:05:05Z</time></trkpt>
        <trkpt lat="40.0" lon="-117.0"><ele>601</ele><time>2026-09-01T12:05:10Z</time></trkpt>
      </trkseg></trk>
    </gpx>`;
    const pTwo = parseFlightComputerLog(gpxTwoTracks);
    expect(pTwo.capabilities.reachedGround).toBe(false);
    expect(pTwo.gpsTrack!.touchdownEnu).toBeNull();
    expect(pTwo.gpsTrack!.padLatDeg).toBeCloseTo(35.0, 5);
  });

  it('parses FlightSketch CSV without RRC3 collision, rejects generic CSV, and enforces UTF-8 byte cap', () => {
    const fsCsv = [
      'time,pressure,altitude,velocity,acc_x,acc_y,acc_z,acc_tot',
      '0.00,1013.2,0.0,0.0,0.0,0.0,9.8,9.8',
      '5.00,980.0,280.5,0.2,-9.8,0.0,0.0,9.8',
      '35.00,1013.1,0.5,-4.5,0.0,0.0,9.8,9.8',
    ].join('\n');
    expect(detectFlightComputerFormat(fsCsv)).toBe('flightsketch-csv');
    const parsed = parseFlightComputerLog(fsCsv);
    expect(parsed.capabilities.hasBarometer).toBe(true);
    expect(parsed.capabilities.hasAccelerometer).toBe(true);
    expect(parsed.capabilities.hasGps).toBe(false);
    expect(parsed.apogeeAglM).toBeCloseTo(280.5, 3);

    // Adding temperature column or leading `#` to FlightSketch must parse cleanly in SI meters
    const fsWithTemp = [
      '#time,pressure,altitude,velocity,temperature,acc_x,acc_y,acc_z,acc_tot',
      '0.00,1013.2,0.0,0.0,20.0,0.0,0.0,9.8,9.8',
      '5.00,950.0,1000.0,0.0,15.0,0.0,0.0,9.8,9.8',
    ].join('\n');
    expect(detectFlightComputerFormat(fsWithTemp)).toBe('flightsketch-csv');
    expect(parseFlightComputerLog(fsWithTemp).apogeeAglM).toBeCloseTo(1000, 3);

    // Generic CSV without FlightSketch accelerometer columns must not be misclassified as FlightSketch
    expect(() => detectFlightComputerFormat('time,pressure,altitude,velocity\n0,1013,0,0\n')).toThrow(/unrecognized/);

    // UTF-8 byte limit rejects both ASCII > 16 MiB and 3-byte UTF-8 > 16 MiB (even when text.length < 16M)
    expect(() => detectFlightComputerFormat('a'.repeat(MAX_FLIGHT_LOG_BYTES + 1))).toThrow(/size limit/);
    expect(() => detectFlightComputerFormat('界'.repeat(6 * 1024 * 1024))).toThrow(/size limit/);
  });
});
