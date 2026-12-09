/**
 * B7–B14 frozen blind predictions (run record RUN-RECORD-B7-B14-blind.md).
 * Reads ONLY the quarantined design inputs (.ork / .eng / .rse) in
 * /tmp/astraea-b7-b14-inputs (or B714_INPUTS); NEVER opens any sealed
 * outcome file. Writes docs/internal/collegiate-1.0/B7-B14-PREDICTIONS.json,
 * which is committed BEFORE unsealing.
 *
 * Run:
 *   ./node_modules/.bin/vitest run --config scripts/blind-cohort/b7-b14.vitest.config.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import JSZip from 'jszip';
import { it } from 'vitest';
import { instantiateEngine } from '../../src/engine/core';
import { setTestEngine, type EngineInvoke } from '../../src/engine';
import { parseOrkFileWithReport } from '../../src/formats/orkParser';
import { parseRaspEng, parseRseXml } from '../../src/formats/engParser';
import { aggregateVehicleMass } from '../../src/core/mass';
import { simulateFlight } from '../../src/tauri/bridge';
import { predictionInterval } from '../../src/console/data/predictionInterval.generated';
import type { RocketVehicle } from '../../src/core/types';
import type { SixDofSimulationResult } from '../../src/sim/sixDofSimulator';

const INPUTS = process.env.B714_INPUTS ?? '/tmp/astraea-b7-b14-inputs';

type XmlPreprocess =
  | 'none'
  | 'drop-camera-shroud'
  | 'close-camera-shroud'
  | 'fix-zero-shockcord';

interface RunVariant {
  designRel: string;
  motorRel: string;
  xmlPreprocess?: XmlPreprocess;
  fixK1620DupTime?: boolean;
  widenMotorBoreM?: number;
  measuredDryMassKg?: number;
  nozzleExitDiameterM?: number;
  smoothSubCmTransitions?: boolean;
  siteAltitudeM?: number;
  railLengthM?: number;
  railElevationDeg?: number;
  siteTemperatureC?: number;
  note?: string;
}

interface CaseSpec {
  id: string;
  vehicleId: string;
  source: string;
  siteAltitudeM: number;
  railLengthM: number;
  railElevationDeg: number;
  primary: RunVariant;
  sensitivity?: RunVariant;
}

const CASES: CaseSpec[] = [
  {
    id: 'B7-NCSU-Subscale',
    vehicleId: 'B7-NCSU-SLI-2024-Subscale',
    source: 'matthewsimpsonaero/High-Powered-Rocketry',
    siteAltitudeM: 10,
    railLengthM: 2.44,
    railElevationDeg: 85,
    primary: {
      designRel: 'B7-NCSU-SLI-2024-Subscale/SubScale_v3_2.ork',
      motorRel: 'B7-NCSU-SLI-2024-Subscale/AeroTech_J500G.eng',
      widenMotorBoreM: 0.0381,
      note: 'Motor Tube bore widened 35.29->38.1mm (38mm entered as OD in .ork); burnout 6.476 kg matches SubScale_Data_Processing.m 6.486 kg (0.15%).',
    },
  },
  {
    id: 'B8-NCSU-VDF',
    vehicleId: 'B8-NCSU-SLI-2024-Full',
    source: 'matthewsimpsonaero/High-Powered-Rocketry',
    siteAltitudeM: 10,
    railLengthM: 3.66,
    railElevationDeg: 85,
    primary: {
      designRel: 'B8-NCSU-SLI-2024-Full/FullScale_v4_1_as_built.ork',
      motorRel: 'motors/AeroTech_L1940X.eng',
      // VDF_Drag_Processing.m L83: burnout mass = 20.897 kg; L1940X empty case = 3.855515 - 1.823432 = 2.032083 kg => dry = 18.8649 kg
      measuredDryMassKg: 18.8649,
      note: 'Dry mass overridden to 18.865 kg to match documented VDF burnout mass 20.897 kg (VDF_Drag_Processing.m L83).',
    },
    sensitivity: {
      designRel: 'B8-NCSU-SLI-2024-Full/FullScale_v4_1_as_built.ork',
      motorRel: 'motors/AeroTech_L1940X.eng',
      note: 'Unadjusted FullScale_v4_1_as_built.ork dry mass (19.203 kg; burnout 21.235 kg).',
    },
  },
  {
    id: 'B8-NCSU-Huntsville',
    vehicleId: 'B8-NCSU-SLI-2024-Full',
    source: 'matthewsimpsonaero/High-Powered-Rocketry',
    siteAltitudeM: 177,
    railLengthM: 3.66,
    railElevationDeg: 85,
    primary: {
      designRel: 'B8-NCSU-SLI-2024-Full/FullScale_v4_1_as_built.ork',
      motorRel: 'motors/AeroTech_L1940X.eng',
      note: 'FullScale_v4_1_as_built.ork verbatim mass (dry 19.203 kg, pad 23.058 kg) at Huntsville AL 177 m.',
    },
    sensitivity: {
      designRel: 'B8-NCSU-SLI-2024-Full/FullScale_v4_1.ork',
      motorRel: 'motors/AeroTech_L1940X.eng',
      note: 'Pre-as-built FullScale_v4_1.ork (dry 18.627 kg).',
    },
  },
  {
    id: 'B9-Reserve-FS1',
    vehicleId: 'B9-NASA-SLI-2026-Reserve',
    source: 'saividyud/NASA_25-26_Rocket_Simulations',
    siteAltitudeM: 193,
    railLengthM: 3.66,
    railElevationDeg: 82.5,
    primary: {
      designRel: 'B10-Reserve-NASA-SLI-2026/Full_Scale_Test_Flight.ork',
      motorRel: 'B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng',
      xmlPreprocess: 'fix-zero-shockcord',
      note: 'Swapped in pre-seal for excluded Rose-Hulman B9. Flight 1 design (committed 2026-03-08 with FRR Analysis); 31 weighed overrides; 4-pt freeform fins -> equiv trapezoid calibrated drag.',
    },
    sensitivity: {
      designRel: 'B10-Reserve-NASA-SLI-2026/NASA_25-26_FRR_Rocket_FINAL_1.444lbs_Ballast_.ork',
      motorRel: 'B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng',
      xmlPreprocess: 'fix-zero-shockcord',
      note: 'FRR FINAL 1.444 lb ballast configuration sensitivity.',
    },
  },
  {
    id: 'B9-Reserve-FS2',
    vehicleId: 'B9-NASA-SLI-2026-Reserve',
    source: 'saividyud/NASA_25-26_Rocket_Simulations',
    siteAltitudeM: 193,
    railLengthM: 3.66,
    railElevationDeg: 82.5,
    primary: {
      designRel: 'B10-Reserve-NASA-SLI-2026/NASA_25-26_March_29th_FINALIZED_0.584lbs_Ballast_.ork',
      motorRel: 'B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng',
      xmlPreprocess: 'fix-zero-shockcord',
      note: 'March 29th FINALIZED (0.584 lb ballast) design for Full Scale Flight 2.',
    },
    sensitivity: {
      designRel: 'B10-Reserve-NASA-SLI-2026/NASA_25-26_FRR_Rocket_FINAL_1.444lbs_Ballast_.ork',
      motorRel: 'B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng',
      xmlPreprocess: 'fix-zero-shockcord',
    },
  },
  {
    id: 'B9-Reserve-FS3',
    vehicleId: 'B9-NASA-SLI-2026-Reserve',
    source: 'saividyud/NASA_25-26_Rocket_Simulations',
    siteAltitudeM: 193,
    railLengthM: 3.66,
    railElevationDeg: 82.5,
    primary: {
      designRel: 'B10-Reserve-NASA-SLI-2026/NASA_25-26_FRR_Rocket_FINAL_1.444lbs_Ballast_.ork',
      motorRel: 'B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng',
      xmlPreprocess: 'fix-zero-shockcord',
      note: 'FRR FINAL (1.444 lb ballast) design updated in 2026-04-07 FRR addendum analysis.',
    },
    sensitivity: {
      designRel: 'B10-Reserve-NASA-SLI-2026/NASA_25-26_THE_FINAL_OPENROCKET_1.34bs_Ballast_.ork',
      motorRel: 'B10-Reserve-NASA-SLI-2026/AeroTech_L1940X.eng',
      xmlPreprocess: 'fix-zero-shockcord',
      note: '1.34 lb ballast + paint update (2026-04-22).',
    },
  },
  {
    id: 'B10-NUSTARS-FT1',
    vehicleId: 'B10-NUSTARS-IREC-2026',
    source: 'NUSTARS/launch-vehicle',
    siteAltitudeM: 244,
    railLengthM: 3.66,
    railElevationDeg: 85,
    primary: {
      designRel: 'B10-NUSTARS-IREC-2026/FT1.ork',
      motorRel: 'motors/AeroTech_L1940X.eng',
      xmlPreprocess: 'drop-camera-shroud',
      // FT1_properties.txt: weight = 33.5 lb = 15.19534 kg pad; L1940X total = 3.855515 kg => dry = 11.3398 kg
      measuredDryMassKg: 11.3398,
      note: 'Documented pad weight 33.5 lb (15.195 kg) from FT1_properties.txt applied as dry override 11.340 kg; zero-mass 19mm camera shroud dropped so calibrated built-up drag runs.',
    },
    sensitivity: {
      designRel: 'B10-NUSTARS-IREC-2026/FT1.ork',
      motorRel: 'motors/AeroTech_L1940X.eng',
      xmlPreprocess: 'close-camera-shroud',
      measuredDryMassKg: 11.3398,
      note: 'Closed 7-pt camera shroud sensitivity: triggers legacy drag fallback in frozen 1.0 engine.',
    },
  },
  {
    id: 'B10-NUSTARS-Midland',
    vehicleId: 'B10-NUSTARS-IREC-2026',
    source: 'NUSTARS/launch-vehicle',
    siteAltitudeM: 890,
    railLengthM: 4.94,
    railElevationDeg: 86,
    primary: {
      designRel: 'B10-NUSTARS-IREC-2026/84_ORK_PR3.ork',
      motorRel: 'motors/AeroTech_M1315W.eng',
      xmlPreprocess: 'drop-camera-shroud',
      note: '84_ORK_PR3.ork + M1315W at Midland TX 890 m; zero-mass 19mm camera shroud dropped so calibrated built-up drag runs.',
    },
    sensitivity: {
      designRel: 'B10-NUSTARS-IREC-2026/84_ORK_PR3.ork',
      motorRel: 'motors/AeroTech_M1315W.eng',
      xmlPreprocess: 'close-camera-shroud',
      note: 'Closed 7-pt camera shroud sensitivity: triggers legacy drag fallback in frozen 1.0 engine.',
    },
  },
  {
    id: 'B11-RIT-OTIS',
    vehicleId: 'B11-RIT-OTIS-IREC-2025',
    source: 'RIT-Launch-Initiative/irec-2025-analysis',
    siteAltitudeM: 893,
    railLengthM: 3.76,
    railElevationDeg: 82,
    primary: {
      designRel: 'B11-RIT-OTIS-IREC-2025/otis.ork',
      motorRel: 'B11-RIT-OTIS-IREC-2025/AeroTech_M6000ST.eng',
      note: 'otis.ork (pad 32.979 kg vs otis.CDX1 32.934 kg, 0.14%) + standard AeroTech M6000ST at Midland TX 893 m, 8 deg rail tilt, ISA.',
    },
    sensitivity: {
      designRel: 'B11-RIT-OTIS-IREC-2025/IREC_2025_M6000ST-0.ork',
      motorRel: 'B11-RIT-OTIS-IREC-2025/AeroTech_M6000ST.eng',
      railElevationDeg: 84,
      siteTemperatureC: 36,
      note: 'Prelaunch IREC_2025_M6000ST-0.ork at 6 deg rail tilt and 36 C Midland June typical launch temperature.',
    },
  },
  {
    id: 'B12-RIT-OMEN',
    vehicleId: 'B12-RIT-OMEN-IREC-2024',
    source: 'RIT-Launch-Initiative/irec-2025-analysis',
    siteAltitudeM: 1400.6,
    railLengthM: 3.76,
    railElevationDeg: 84,
    primary: {
      designRel: 'B12-RIT-OMEN-IREC-2024/omen_2025_analysis.ork',
      motorRel: 'motors/Cesaroni_M3400.eng',
      note: 'omen.ork default Spaceport America motor (Cesaroni 9994M3400-P across all 25 Spaceport America sims); transonic boattail M=0.95 (R6 scope boundary).',
    },
    sensitivity: {
      designRel: 'B12-RIT-OMEN-IREC-2024/omen_postflight.ork',
      motorRel: 'motors/AeroTech_M6000ST.eng',
      note: 'AeroTech M6000ST sensitivity (matches omen.CDX1 66.165 lb launch weight; predicts within 1.9% of M3400).',
    },
  },
  {
    id: 'B13-Stanford-L2a',
    vehicleId: 'B13-Stanford-SSI-4in',
    source: 'stanford-ssi/rockets-irec',
    siteAltitudeM: 610,
    railLengthM: 2.44,
    railElevationDeg: 90,
    primary: {
      designRel: 'B13-Stanford-SSI-4in/IREC_30K_4in_Launch2a.ork',
      motorRel: 'motors/Cesaroni_K1620_raw.txt',
      fixK1620DupTime: true,
      note: 'Launch 2a at FAR Mojave (610 m MSL) on Cesaroni K1620-Vmax (duplicate t=0.08 in ThrustCurve RSE nudged to 0.0801).',
    },
    sensitivity: {
      designRel: 'B13-Stanford-SSI-4in/IREC_30K_4in_Launch2a.ork',
      motorRel: 'motors/Cesaroni_K1620_raw.txt',
      fixK1620DupTime: true,
      siteAltitudeM: 183,
      note: '.ork raw launchaltitude (183 m) sensitivity.',
    },
  },
  {
    id: 'B13-Stanford-L3b',
    vehicleId: 'B13-Stanford-SSI-4in',
    source: 'stanford-ssi/rockets-irec',
    siteAltitudeM: 610,
    railLengthM: 2.44,
    railElevationDeg: 90,
    primary: {
      designRel: 'B13-Stanford-SSI-4in/IREC_30K_4in_Launch3b_M2500.ork',
      motorRel: 'B13-Stanford-SSI-4in/AeroTech_M2500.eng',
      note: 'Launch 3b supersonic test (M=1.24) at FAR Mojave (610 m MSL) on AeroTech M2500T (pad 20.784 kg vs 21.047 kg CDX1). SA_2017-6-22 strictly excluded.',
    },
    sensitivity: {
      designRel: 'B13-Stanford-SSI-4in/IREC_30K_4in_Launch3b_M2500.ork',
      motorRel: 'B13-Stanford-SSI-4in/AeroTech_M2500.eng',
      // 46.4 lb = 21.0467 kg pad - 8.064 kg M2500T = 12.9827 kg dry
      measuredDryMassKg: 12.9827,
      note: 'RASAero .CDX1 pad weight (46.4 lb = 21.05 kg) sensitivity.',
    },
  },
  {
    id: 'B14-EPFL-Wildhorn',
    vehicleId: 'B14-EPFL-Wildhorn-2022',
    source: 'M0WW0M/European-FlightData',
    siteAltitudeM: 154,
    railLengthM: 12.0,
    railElevationDeg: 85,
    primary: {
      designRel: 'B14-EPFL-Wildhorn-2022/Simulations_OpenRocket-Beta_EPFL_ROCKET_TEAM_12.ork',
      motorRel: 'motors/Cesaroni_N1560.eng',
      nozzleExitDiameterM: 0.062, // 2.44 in
      smoothSubCmTransitions: true,
      note: 'Calibrated built-up drag: 3 tiny 2-5mm step transitions smoothed to match EPFL RASAero .CDX1 cylinder + 69mm boattail + 62mm (2.44 in) nozzle exit; pad 26.766 kg vs 26.79 kg CDX1 (0.08%).',
    },
    sensitivity: {
      designRel: 'B14-EPFL-Wildhorn-2022/Simulations_OpenRocket-Beta_EPFL_ROCKET_TEAM_12.ork',
      motorRel: 'motors/Cesaroni_N1560.eng',
      nozzleExitDiameterM: 0.062,
      smoothSubCmTransitions: false,
      note: 'Verbatim .ork sensitivity: 3 tiny 2-5mm step transitions trigger legacy drag fallback in frozen 1.0 engine.',
    },
  },
];

function readOrkXml(filePath: string): string {
  const b = readFileSync(filePath);
  if (b[0] === 0x50 && b[1] === 0x4b) {
    return execFileSync('unzip', ['-p', filePath, 'rocket.ork'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  }
  return b.toString('utf8');
}

async function zipXml(xml: string): Promise<Uint8Array> {
  const z = new JSZip();
  z.file('rocket.ork', xml);
  return z.generateAsync({ type: 'uint8array' });
}

function sanitizeVehicle(raw: RocketVehicle, v: RunVariant): { vehicle: RocketVehicle; adjustments: string[] } {
  const adjustments: string[] = [];
  let seenMain = false;
  let seenDrogue = false;
  let components = raw.components.map((c: any) => {
    if (c.type === 'masscomponent' && !(c.mass > 0)) {
      adjustments.push(`zero-mass masscomponent '${c.name}' -> 1e-6 kg`);
      return { ...c, mass: 1e-6 };
    }
    if (c.type === 'parachute') {
      const out = !(c.mass > 0) ? { ...c, mass: 1e-6 } : { ...c };
      if (!(c.mass > 0)) adjustments.push(`zero-mass parachute '${c.name}' -> 1e-6 kg`);
      if (out.deployRole === 'main') {
        if (!seenMain) seenMain = true;
        else {
          adjustments.push(`secondary main parachute '${c.name}' role unset`);
          out.deployRole = undefined;
        }
      } else if (out.deployRole === 'drogue') {
        if (!seenDrogue) seenDrogue = true;
        else {
          adjustments.push(`secondary drogue parachute '${c.name}' role unset`);
          out.deployRole = undefined;
        }
      }
      return out;
    }
    if (c.type === 'internal') {
      let out = { ...c };
      if (out.massOverride !== undefined && !(out.massOverride > 0)) {
        adjustments.push(`zero-mass internal '${c.name}' override -> 1e-6 kg`);
        out.massOverride = 1e-6;
      }
      if ((out.part === 'shockcord' || out.part === 'streamer') && !(out.mass > 0)) {
        adjustments.push(`zero-mass ${out.part} '${c.name}' -> 1e-6 kg`);
        out.mass = 1e-6;
      }
      if (v.widenMotorBoreM && out.isMotorMount && out.innerDiameter < v.widenMotorBoreM) {
        adjustments.push(`motor mount '${c.name}' bore ${(out.innerDiameter * 1000).toFixed(2)} -> ${(v.widenMotorBoreM * 1000).toFixed(1)} mm`);
        out.innerDiameter = v.widenMotorBoreM;
        out.outerDiameter = Math.max(out.outerDiameter, v.widenMotorBoreM + 0.003);
      }
      return out;
    }
    if (v.smoothSubCmTransitions && c.type === 'transition' && c.length < 0.01) {
      adjustments.push(`sub-cm step transition '${c.name}' (${(c.length * 1000).toFixed(1)}mm) smoothed to masscomponent`);
      return {
        id: c.id,
        name: c.name,
        type: 'masscomponent',
        mass: 0.005,
        length: c.length,
        axialOffset: 0,
        materialId: c.materialId,
      };
    }
    return c;
  });

  let vehicle: RocketVehicle = { ...raw, components };
  if (v.nozzleExitDiameterM !== undefined) {
    vehicle = { ...vehicle, nozzleExitDiameter: v.nozzleExitDiameterM };
    adjustments.push(`nozzleExitDiameter = ${(v.nozzleExitDiameterM * 1000).toFixed(1)} mm`);
  }
  if (v.measuredDryMassKg !== undefined) {
    const baseMass = aggregateVehicleMass(vehicle);
    vehicle = {
      ...vehicle,
      measuredMass: [
        {
          id: 'pre-seal-measured-dry',
          label: 'Documented as-flown dry mass',
          massKg: v.measuredDryMassKg,
          cgFromFrontM: baseMass.cg,
        },
      ],
    };
    adjustments.push(`measuredMass dry override = ${v.measuredDryMassKg.toFixed(4)} kg (raw ${baseMass.totalMass.toFixed(4)} kg)`);
  }
  return { vehicle, adjustments };
}

function descentRate(r: SixDofSimulationResult): number {
  const apex = r.telemetry.findIndex((p) => p.time >= r.apogeeTime);
  const pts = r.telemetry.slice(Math.max(0, apex)).filter((p) => p.position.z <= 120 && p.position.z >= 30);
  if (pts.length < 2) return NaN;
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.time, 0) / n;
  const mz = pts.reduce((a, p) => a + p.position.z, 0) / n;
  const denom = pts.reduce((a, p) => a + (p.time - mt) ** 2, 0);
  if (denom <= 0) return NaN;
  const slope = pts.reduce((a, p) => a + (p.time - mt) * (p.position.z - mz), 0) / denom;
  return -slope;
}

function landingDrift(r: SixDofSimulationResult): number {
  const last = r.telemetry[r.telemetry.length - 1];
  if (!last) return NaN;
  return Math.hypot(last.position.x, last.position.y);
}

const sha = (b: Buffer | string | Uint8Array) => createHash('sha256').update(b).digest('hex');

async function runVariant(v: RunVariant, c: CaseSpec) {
  const rawBytes = readFileSync(join(INPUTS, v.designRel));
  let parseBytes: Uint8Array = new Uint8Array(rawBytes);
  const preNotes: string[] = [];

  if (v.xmlPreprocess && v.xmlPreprocess !== 'none') {
    let xml = readOrkXml(join(INPUTS, v.designRel));
    if (v.xmlPreprocess === 'drop-camera-shroud') {
      xml = xml.replace(/<freeformfinset>[\s\S]*?<\/freeformfinset>/g, '');
      preNotes.push('dropped 7-pt zero-mass Camera Housing freeform shroud (y_end=2.99mm) for calibrated drag');
    } else if (v.xmlPreprocess === 'close-camera-shroud') {
      xml = xml.replace(
        '<point x="0.07772884306987393" y="0.0029882594034282284"/>',
        '<point x="0.07772884306987393" y="0.0029882594034282284"/><point x="0.07772884306987393" y="0.0"/>'
      );
      preNotes.push('closed 7-pt Camera Housing trailing point y=2.99mm -> y=0');
    } else if (v.xmlPreprocess === 'fix-zero-shockcord') {
      xml = xml.replace(/(<shockcord>[\s\S]*?)<overridemass>0\.0<\/overridemass>/g, '$1<overridemass>0.000001</overridemass>');
      preNotes.push('sanitized zero-mass shockcord overridemass 0.0 -> 1e-6 kg');
    }
    parseBytes = await zipXml(xml);
  }

  let motorText = readFileSync(join(INPUTS, v.motorRel), 'utf8');
  const motorSha = sha(motorText);
  if (v.fixK1620DupTime) {
    let seen08 = false;
    motorText = motorText.replace(/t="0\.08"/g, (m) => {
      if (!seen08) {
        seen08 = true;
        return m;
      }
      return 't="0.0801"';
    });
    preNotes.push('nudged duplicate ThrustCurve RSE timestamp t=0.08 -> 0.0801');
  }
  const motor = v.motorRel.endsWith('.rse') || motorText.trimStart().startsWith('<')
    ? parseRseXml(motorText)
    : parseRaspEng(motorText);

  const { vehicle: parsedVehicle, losses } = await parseOrkFileWithReport(parseBytes);
  const { vehicle: sanitized, adjustments } = sanitizeVehicle(parsedVehicle, v);

  const siteAltitudeM = v.siteAltitudeM ?? c.siteAltitudeM;
  const railLengthM = v.railLengthM ?? c.railLengthM;
  const railElevationDeg = v.railElevationDeg ?? c.railElevationDeg;
  const mainAlt = Number(/deploys at ([\d.]+) m/.exec(losses.defaulted.join(' '))?.[1] ?? NaN);

  const vehicle: RocketVehicle = {
    ...sanitized,
    launchSite: {
      altitudeM: siteAltitudeM,
      ...(v.siteTemperatureC !== undefined ? { temperatureC: v.siteTemperatureC } : {}),
    },
  };
  const massRollup = aggregateVehicleMass(vehicle);

  const base = {
    railLength: railLengthM,
    railElevationDeg,
    railAzimuthDeg: 0,
    windAzimuthDeg: 0,
    finCantAngleDeg: 0,
    mainDeployAltitudeAGL: Number.isFinite(mainAlt) ? mainAlt : 300,
    ...(v.siteTemperatureC !== undefined ? { launchSiteTemperatureC: v.siteTemperatureC } : {}),
  };

  const winds: Record<number, SixDofSimulationResult> = {};
  for (const w of [3, 0, 6]) {
    winds[w] = await simulateFlight(vehicle, motor, { ...base, windSpeedSurface: w });
  }
  const r = winds[3];
  const axialDrag = (r as unknown as { runManifest?: { axialDrag?: string }; manifest?: { axialDrag?: string } }).runManifest?.axialDrag
    ?? (r as unknown as { manifest?: { axialDrag?: string } }).manifest?.axialDrag
    ?? null;

  return {
    designFile: v.designRel,
    designSha256: sha(rawBytes),
    motorFile: v.motorRel,
    motorSha256: motorSha,
    motorDesignation: motor.designation,
    totalImpulseNs: motor.totalImpulse,
    dryMassKg: massRollup.totalMass,
    motorTotalMassKg: motor.totalMass,
    motorPropMassKg: motor.propellantMass,
    padMassKg: massRollup.totalMass + motor.totalMass,
    burnoutMassKg: massRollup.totalMass + (motor.totalMass - motor.propellantMass),
    siteAltitudeM,
    railLengthM,
    railElevationDeg,
    siteTemperatureC: v.siteTemperatureC ?? null,
    mainDeployM: base.mainDeployAltitudeAGL,
    preSealNotes: [...preNotes, ...adjustments, ...(v.note ? [v.note] : [])],
    skippedParts: losses.skippedParts,
    importNotes: losses.defaulted,
    apogeeM: r.apogeeAltitude,
    apogeeTimeS: r.apogeeTime,
    maxMach: r.maxMach,
    railExitMps: r.railExitVelocity,
    mainDescentMps: descentRate(r),
    landingDriftM: landingDrift(r),
    axialDrag,
    apogeeWind0M: winds[0].apogeeAltitude,
    apogeeWind6M: winds[6].apogeeAltitude,
    interval90M: [
      r.apogeeAltitude / (1 + predictionInterval.q95Pct / 100),
      r.apogeeAltitude / (1 + predictionInterval.q05Pct / 100),
    ],
  };
}

it('B7-B14 frozen blind predictions', async () => {
  const wasmPath = fileURLToPath(new URL('../../src/engine/astraea_engine.wasm', import.meta.url));
  const wasm = readFileSync(wasmPath);
  const engine = await instantiateEngine(wasm);
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);

  const out: Record<string, unknown>[] = [];
  for (const c of CASES) {
    const row: Record<string, unknown> = {
      id: c.id,
      vehicleId: c.vehicleId,
      source: c.source,
      siteAltitudeM: c.siteAltitudeM,
      railLengthM: c.railLengthM,
      railElevationDeg: c.railElevationDeg,
    };
    try {
      row.primary = await runVariant(c.primary, c);
    } catch (err) {
      row.primary = { failure: (err as Error).message };
    }
    if (c.sensitivity) {
      try {
        row.sensitivity = await runVariant(c.sensitivity, c);
      } catch (err) {
        row.sensitivity = { failure: (err as Error).message };
      }
    }
    out.push(row);
  }

  const doc = {
    runRecord: 'docs/internal/collegiate-1.0/RUN-RECORD-B7-B14-blind.md',
    engineSha256: sha(wasm),
    predictedAt: new Date().toISOString(),
    excludedPreSeal: [
      {
        candidate: 'B9-Rose-Hulman-2024-USLI',
        source: 'Rose-Rocketry/2024-USLI-Vehicle@885c080af2',
        reason: 'Ambiguous 2024-02-11 motor/design linkage (13.5% dry-mass spread between As-Built 15.10 kg and Flight-Config 13.30 kg, multiple L-motors, no README/commit flight-motor record) plus verbatim .ork crash on side GPS parallelstage cone (0.01778->0.0) and legacy drag refusal from body tube aft of boattail. Swapped pre-seal with B10-Reserve (saividyud/NASA_25-26_Rocket_Simulations); Rose-Hulman telemetry never unsealed.',
      },
      {
        candidate: 'B13-Stanford-SA_2017-6-22',
        source: 'stanford-ssi/rockets-irec@336746a748',
        reason: 'Explicitly excluded per pre-curated catalog (only FAR_2017-4-15 Launch 2a and FAR_2017-5-20 Launch 3b admitted).',
      },
    ],
    cases: out,
  };
  writeFileSync('docs/internal/collegiate-1.0/B7-B14-PREDICTIONS.json', JSON.stringify(doc, null, 2));
  setTestEngine(null);
}, 300_000);
