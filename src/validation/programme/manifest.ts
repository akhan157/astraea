/**
 * Coverage-10pct criterion-2 flight manifest (frozen with
 * docs/internal/accuracy-research/coverage-10pct/METRICS-AND-TOLERANCES.md).
 *
 * Inputs are the DOFPro page's documented values (mass and CG "with
 * avionics, no motor", site temperature and wind) and the published ORK
 * geometry. Nothing here is taken from a flight outcome. Paths are relative
 * to the external data root (`~/rocketry-data/dofpro-mirror`).
 *
 * Launch convention (assumption, fixed before any run): rail 1.83 m at 88°
 * elevation, tilted into the documented surface wind (wind from the rail
 * azimuth), as in the existing DOFPro development benchmark. Launch-site
 * elevation is the pressure altitude of the logged pad pressure.
 */
export type DataStatus = 'D' | 'E' | 'U';
export type LogFormat = 'raven-fip' | 'ms5-txt';

export interface Airframe {
  id: string;
  name: string;
  ork: string;
  /** Documented mass without motor (kg) and CG from the nose tip (m). */
  massKg: number;
  cgM: number;
}

export interface ProgrammeFlight {
  id: string;
  airframe: string;
  status: DataStatus;
  log: string;
  format: LogFormat;
  /** Motor key resolved by `programme.ts`. */
  motor: string;
  /** Documented site temperature; undefined = the app default (ISA), per METRICS §1. */
  tempC?: number;
  windMs: number;
  /** Source note marking the flight anomalous (METRICS A4), if any. */
  anomaly?: string;
}

const inch = 0.0254;
const mph = 0.44704;
const f2c = (f: number) => (f - 32) / 1.8;

export const AIRFRAMES: Airframe[] = [
  { id: 'minidx3-mod', name: 'Madcow Mini DX3 Modified', ork: 'SimModels/MiniDX3MinDiamWAvionics.ork', massKg: 0.34471, cgM: 20 * inch },
  { id: 'minidx3-std', name: 'Madcow Mini DX3 (standard)', ork: 'SimModels/StandardMiniDX3WAvionics.ork', massKg: 0.33355, cgM: 19 * inch },
  { id: 'top-shot', name: 'Estes Top Shot (avionics)', ork: 'SimModels/Estes_Top_Shot_Avionics.ork', massKg: 0.1955, cgM: 26 * inch },
  { id: 'adventurer', name: 'Madcow Adventurer', ork: 'SimModels/ClassAdventurer.ork', massKg: 2.04, cgM: 36.25 * inch },
  { id: 'emerald-streak', name: 'Estes Emerald Streak', ork: 'SimModels/Estes_Emerald_Streak.ork', massKg: 0.07061, cgM: 12.4 * inch },
  { id: 'vulcanite-std', name: 'LOC Precision Vulcanite', ork: 'SimModels/StandardVulcaniteWAvionics.ork', massKg: 0.802, cgM: 30.5 * inch },
];

const g69 = (date: '30JUN2017' | '22OCT2018', n: number): ProgrammeFlight => ({
  id: `g69n-${date}-${n}`, airframe: 'minidx3-mod',
  status: date === '30JUN2017' && n === 1 ? 'D' : 'E',
  log: `G69_Rocket/G69_${date}_G69N-P_${n}_FIP${date === '22OCT2018' ? 'a' : ''}.csv`, format: 'raven-fip', motor: 'G69N',
  // Oct-2018 conditions are not documented: app defaults (ISA, calm) per METRICS §1.
  tempC: date === '30JUN2017' ? f2c(68) : undefined, windMs: 0,
});

const es = (motor: string, file: string, n: number): ProgrammeFlight => ({
  id: `emerald-${file}-${n}`, airframe: 'emerald-streak', status: 'E',
  log: `Emerald_Streak/Emerald_Streak_9MAR2017_${file}_${n}.csv`, format: 'raven-fip', motor,
  // 9 Mar 2017 conditions are not documented: app defaults (ISA, calm) per METRICS §1.
  tempC: undefined, windMs: 0,
});

export const FLIGHTS: ProgrammeFlight[] = [
  ...[1, 2, 3, 4, 5, 6].map((n) => g69('30JUN2017', n)),
  ...[1, 2, 3, 4, 5].map((n) => g69('22OCT2018', n)),
  { id: 'dx3std-g77r', airframe: 'minidx3-std', status: 'E', log: 'First_Flight_DX3/20210205_MiniDX3_G77-10R-L_trimmed.TXT', format: 'ms5-txt', motor: 'G77RL', tempC: f2c(66), windMs: 0 },
  { id: 'dx3std-g79w', airframe: 'minidx3-std', status: 'E', log: 'First_Flight_DX3/20210205_MiniDX3_G79-10W-L_trimmed.TXT', format: 'ms5-txt', motor: 'G79WL', tempC: f2c(66), windMs: 0 },
  { id: 'dx3std-h128w', airframe: 'minidx3-std', status: 'E', log: 'First_Flight_DX3/20210410_MiniDX3_H128W-14_Trimmed.TXT', format: 'ms5-txt', motor: 'H128W', tempC: f2c(67), windMs: 9 * mph },
  ...[1, 2, 3, 4, 5, 6].map((n): ProgrammeFlight => ({
    id: `topshot-e12-${n}`, airframe: 'top-shot', status: n === 1 ? 'D' : 'E',
    log: `Top_Shot/TopShot_14DEC2017_E12-6_${n}.csv`, format: 'raven-fip', motor: 'E12', tempC: f2c(40), windMs: 3 * mph,
  })),
  { id: 'topshot-e9-7', airframe: 'top-shot', status: 'E', log: 'Top_Shot/TopShot_14DEC2017_E9-6_7_cato..csv', format: 'raven-fip', motor: 'E12', tempC: f2c(40), windMs: 3 * mph, anomaly: 'file name marks a CATO' },
  { id: 'adventurer-j510w', airframe: 'adventurer', status: 'D', log: 'Adventurer/20210417_Adventurer_J510W_1_Raven.csv', format: 'raven-fip', motor: 'J510W', tempC: f2c(70), windMs: 9 * mph },
  { id: 'adventurer-j530', airframe: 'adventurer', status: 'E', log: 'Adventurer/20210417_Adventurer_J530_1_Raven.csv', format: 'raven-fip', motor: 'J530', tempC: f2c(70), windMs: 9 * mph },
  ...[1, 2, 3].map((n) => es('C6', 'C6-5', n)),
  ...[1, 2, 3].map((n) => es('C6', 'C6-7', n)),
  es('D13W', 'D13-10W', 1),
  ...[1, 2, 3].map((n) => es('QC6', 'QC6-5', n)),
];

/**
 * Untouched flights (status U). Outcome logs are NOT opened before
 * PREDICTIONS-FROZEN.json is committed; names come from the DOFPro page only.
 * Format is assumed from the file names (same "Trimmed.TXT" logger as the
 * Mini DX3 standard flights); a parser fix after opening touches measurement
 * only and is disclosed.
 */
export const UNTOUCHED: ProgrammeFlight[] = [
  { id: 'u-adventurer-j825r', airframe: 'adventurer', status: 'U', log: 'Adventurer/22020609_Adv_J825R_F1_Trimmed.TXT', format: 'ms5-txt', motor: 'J825R', windMs: 0 },
  { id: 'u-adventurer-j570w', airframe: 'adventurer', status: 'U', log: 'Adventurer/20220610_ADV_J570_Trimmed.TXT', format: 'ms5-txt', motor: 'J570W', windMs: 0 },
  { id: 'u-adventurer-j530', airframe: 'adventurer', status: 'U', log: 'Adventurer/20220611_Adv_J530_Trimmed.TXT', format: 'ms5-txt', motor: 'J530', windMs: 0 },
  { id: 'u-vulcanite-g78g', airframe: 'vulcanite-std', status: 'U', log: 'Vulcanite/20210205_Vulcanite_G78-10G-L_trimmed.TXT', format: 'ms5-txt', motor: 'G78G', tempC: f2c(48), windMs: 1 * mph },
  { id: 'u-vulcanite-j270w', airframe: 'vulcanite-std', status: 'U', log: 'Vulcanite/20210410_Vulcanite_J270W-14A_Trimmed.TXT', format: 'ms5-txt', motor: 'J270W', tempC: f2c(61), windMs: 18 * mph },
  { id: 'u-vulcanite-h128w', airframe: 'vulcanite-std', status: 'U', log: 'Vulcanite/20210410_Vulcanite_H128W-10_Trimmed.TXT', format: 'ms5-txt', motor: 'H128W', tempC: f2c(69), windMs: 8 * mph },
  { id: 'u-dx3std-g138t', airframe: 'minidx3-std', status: 'U', log: 'First_Flight_DX3/20210410_MiniDX3_G138T-14_Trimmed.TXT', format: 'ms5-txt', motor: 'G138T', tempC: f2c(67), windMs: 9 * mph },
];

/** Motor files under the data root, pinned by SHA-256 (openrocket/motor-database @ d1b19596). */
export const MOTOR_FILES: Record<string, { path: string; sha256Prefix: string } | 'bundled'> = {
  E12: { path: 'motors/Estes_E12_5f4294d20002e900000007ad.rasp', sha256Prefix: '63f972703ce5' },
  J510W: { path: 'motors/AeroTech_J510W_5f4294d20002e900000006d2.rasp', sha256Prefix: '8534e030098e' },
  J530: { path: 'motors/Cesaroni_J530_0635.eng', sha256Prefix: '85245ae19f9b' },
  D13W: { path: 'motors/AeroTech_D13_027c.eng', sha256Prefix: '1940ce3c4154' },
  QC6: { path: 'motors/Quest_C6_041c.eng', sha256Prefix: '08d25d4fd977' },
  J825R: { path: 'motors/AeroTech_J825_5f4294d20002e90000000879.eng', sha256Prefix: '2718a305f10f' },
  J570W: { path: 'motors/AeroTech_J570_5f4294d20002e9000000005d.eng', sha256Prefix: '3b98113247f1' },
  G78G: { path: 'motors/AeroTech_G78_5f4294d20002e90000000513.eng', sha256Prefix: '1d23e8c2f278' },
  J270W: { path: 'motors/AeroTech_J270_07e4.eng', sha256Prefix: '602eda393747' },
  G138T: { path: 'motors/AeroTech_G138_5f4294d20002e90000000768.eng', sha256Prefix: 'e8aa7cce155c' },
  C6: 'bundled',
  G69N: 'bundled',
  G77RL: 'bundled',
  G79WL: 'bundled',
  H128W: 'bundled',
};
