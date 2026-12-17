import { describe, expect, it } from 'vitest';
import {
  detectFlightComputerFormat,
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
});
