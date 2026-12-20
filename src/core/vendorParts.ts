/**
 * Apache-2.0 clean-room commercial rocketry parts library.
 *
 * Dimensions are published manufacturer nominal catalog specifications converted
 * to SI (meters, kilograms). No proprietary CAD files, databases, or third-party
 * copyrighted catalogs are bundled; every entry is an independently compiled
 * nominal reference specification that users can override after insertion.
 */
import type {
  BodyTubeComponent,
  NoseconeComponent,
  ParachuteComponent,
  RocketComponent,
} from './types';
import type { CanopyDiameterBasis, CanopyPresetId } from '../recovery/canopyPresets';
import { nextComponentId } from '../state/componentOps';

export type VendorPartCategory = 'bodytube' | 'nosecone' | 'parachute';

export interface VendorPartSpecBase {
  readonly sku: string;
  readonly manufacturer: string;
  readonly name: string;
  readonly category: VendorPartCategory;
  readonly summary: string;
  readonly tags: readonly string[];
}

export interface VendorBodyTubeSpec extends VendorPartSpecBase {
  readonly category: 'bodytube';
  readonly outerDiameterM: number;
  readonly innerDiameterM: number;
  readonly lengthM: number;
  readonly materialId: string;
  readonly isMotorMount?: boolean;
}

export interface VendorNoseconeSpec extends VendorPartSpecBase {
  readonly category: 'nosecone';
  readonly shape: NoseconeComponent['shape'];
  readonly baseDiameterM: number;
  readonly lengthM: number;
  readonly wallThicknessM: number;
  readonly isHollow: boolean;
  readonly materialId: string;
  readonly massOverrideKg?: number;
}

export interface VendorParachuteSpec extends VendorPartSpecBase {
  readonly category: 'parachute';
  /** Reference diameter (m) matching `diameterBasis` (`D_p` for projected-inflated, `D_0` for nominal-flat). */
  readonly diameterM: number;
  /** Drag coefficient referenced to `pi/4 * diameterM^2` on the SAME `diameterBasis` (so `Cd·A` is invariant). */
  readonly cd: number;
  readonly diameterBasis: CanopyDiameterBasis;
  readonly canopyPresetId: CanopyPresetId;
  readonly massKg: number;
  readonly deployRole?: ParachuteComponent['deployRole'];
  readonly deployAltitudeM?: number;
  readonly packedLengthM?: number;
  readonly packedDiameterM?: number;
}

export type VendorPartSpec =
  | VendorBodyTubeSpec
  | VendorNoseconeSpec
  | VendorParachuteSpec;

const INCH_M = 0.0254;
const OZ_KG = 0.028349523125;

/**
 * Curated nominal catalog spanning LPR (Estes), MPR/HPR kraft & Blue Tube
 * (LOC Precision, Always Ready Rocketry), high-power fiberglass (Wildman,
 * Madcow), and recovery parachutes (Fruity Chutes, SkyAngle).
 */
export const VENDOR_PARTS_CATALOG: readonly VendorPartSpec[] = [
  // ── Estes LPR Body Tubes ────────────────────────────────────────────────
  {
    sku: 'EST-BT20-18',
    manufacturer: 'Estes',
    name: 'BT-20 Body Tube (18 mm)',
    category: 'bodytube',
    outerDiameterM: 0.736 * INCH_M,
    innerDiameterM: 0.710 * INCH_M,
    lengthM: 18 * INCH_M,
    materialId: 'cardboard',
    summary: '18.7 mm OD × 457 mm kraft LPR tube (18 mm motor mount compatible)',
    tags: ['lpr', '18mm', 'bt-20', 'kraft'],
  },
  {
    sku: 'EST-BT50-18',
    manufacturer: 'Estes',
    name: 'BT-50 Body Tube (24 mm)',
    category: 'bodytube',
    outerDiameterM: 0.976 * INCH_M,
    innerDiameterM: 0.950 * INCH_M,
    lengthM: 18 * INCH_M,
    materialId: 'cardboard',
    summary: '24.8 mm OD × 457 mm kraft LPR tube (24 mm motor mount compatible)',
    tags: ['lpr', '24mm', 'bt-50', 'kraft'],
  },
  {
    sku: 'EST-BT60-18',
    manufacturer: 'Estes',
    name: 'BT-60 Body Tube (41.6 mm)',
    category: 'bodytube',
    outerDiameterM: 1.637 * INCH_M,
    innerDiameterM: 1.595 * INCH_M,
    lengthM: 18 * INCH_M,
    materialId: 'cardboard',
    summary: '41.6 mm OD × 457 mm kraft LPR/MPR airframe tube',
    tags: ['lpr', 'mpr', 'bt-60', 'kraft'],
  },
  {
    sku: 'EST-BT80-14',
    manufacturer: 'Estes',
    name: 'BT-80 Body Tube (66 mm)',
    category: 'bodytube',
    outerDiameterM: 2.600 * INCH_M,
    innerDiameterM: 2.558 * INCH_M,
    lengthM: 14.2 * INCH_M,
    materialId: 'cardboard',
    summary: '66.0 mm OD × 361 mm kraft airframe tube',
    tags: ['mpr', 'bt-80', 'kraft'],
  },

  // ── LOC Precision Kraft Airframes ───────────────────────────────────────
  {
    sku: 'LOC-BT152-34',
    manufacturer: 'LOC Precision',
    name: 'LOC 1.52" (38 mm) Airframe Tube',
    category: 'bodytube',
    outerDiameterM: 1.635 * INCH_M,
    innerDiameterM: 1.525 * INCH_M,
    lengthM: 34 * INCH_M,
    materialId: 'cardboard',
    summary: '41.5 mm OD × 864 mm heavy-wall spiral kraft tube',
    tags: ['mpr', 'hpr', '38mm', '1.52in', 'kraft'],
  },
  {
    sku: 'LOC-BT214-34',
    manufacturer: 'LOC Precision',
    name: 'LOC 2.14" (54 mm) Airframe Tube',
    category: 'bodytube',
    outerDiameterM: 2.260 * INCH_M,
    innerDiameterM: 2.140 * INCH_M,
    lengthM: 34 * INCH_M,
    materialId: 'cardboard',
    summary: '57.4 mm OD × 864 mm heavy-wall spiral kraft tube',
    tags: ['hpr', '54mm', '2.14in', 'kraft'],
  },
  {
    sku: 'LOC-BT300-34',
    manufacturer: 'LOC Precision',
    name: 'LOC 3.00" (75 mm) Airframe Tube',
    category: 'bodytube',
    outerDiameterM: 3.100 * INCH_M,
    innerDiameterM: 3.000 * INCH_M,
    lengthM: 34 * INCH_M,
    materialId: 'cardboard',
    summary: '78.7 mm OD × 864 mm heavy-wall spiral kraft tube (L1/L2)',
    tags: ['hpr', '75mm', '3in', 'kraft', 'l1', 'l2'],
  },
  {
    sku: 'LOC-BT390-34',
    manufacturer: 'LOC Precision',
    name: 'LOC 3.90" (98 mm) Airframe Tube',
    category: 'bodytube',
    outerDiameterM: 4.000 * INCH_M,
    innerDiameterM: 3.900 * INCH_M,
    lengthM: 34 * INCH_M,
    materialId: 'cardboard',
    summary: '101.6 mm OD × 864 mm heavy-wall spiral kraft tube (L2)',
    tags: ['hpr', '98mm', '4in', 'kraft', 'l2'],
  },

  // ── Always Ready Rocketry Blue Tube 2.0 ─────────────────────────────────
  {
    sku: 'ARR-BT2-54-48',
    manufacturer: 'Always Ready Rocketry',
    name: 'Blue Tube 2.0 — 54 mm (2.15")',
    category: 'bodytube',
    outerDiameterM: 2.280 * INCH_M,
    innerDiameterM: 2.152 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'plywood',
    summary: '57.9 mm OD × 1219 mm vulcanized cellulose phenolic composite',
    tags: ['hpr', '54mm', 'blue-tube', 'phenolic'],
  },
  {
    sku: 'ARR-BT2-75-48',
    manufacturer: 'Always Ready Rocketry',
    name: 'Blue Tube 2.0 — 75 mm (3.00")',
    category: 'bodytube',
    outerDiameterM: 3.124 * INCH_M,
    innerDiameterM: 3.000 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'plywood',
    summary: '79.3 mm OD × 1219 mm vulcanized cellulose composite',
    tags: ['hpr', '75mm', '3in', 'blue-tube'],
  },
  {
    sku: 'ARR-BT2-98-48',
    manufacturer: 'Always Ready Rocketry',
    name: 'Blue Tube 2.0 — 98 mm (3.90")',
    category: 'bodytube',
    outerDiameterM: 4.024 * INCH_M,
    innerDiameterM: 3.900 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'plywood',
    summary: '102.2 mm OD × 1219 mm vulcanized cellulose composite',
    tags: ['hpr', '98mm', '4in', 'blue-tube'],
  },

  // ── Wildman / Madcow Filament-Wound G10 Fiberglass Tubes ────────────────
  {
    sku: 'WM-FWFG-38-48',
    manufacturer: 'Wildman',
    name: 'FWFG 38 mm (1.5") Fiberglass Tube',
    category: 'bodytube',
    outerDiameterM: 1.640 * INCH_M,
    innerDiameterM: 1.525 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'fiberglass',
    summary: '41.7 mm OD × 1219 mm filament-wound G10 fiberglass airframe',
    tags: ['hpr', '38mm', 'fiberglass', 'g10', 'supersonic'],
  },
  {
    sku: 'WM-FWFG-54-48',
    manufacturer: 'Wildman',
    name: 'FWFG 54 mm (2.1") Fiberglass Tube',
    category: 'bodytube',
    outerDiameterM: 2.280 * INCH_M,
    innerDiameterM: 2.152 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'fiberglass',
    summary: '57.9 mm OD × 1219 mm filament-wound G10 fiberglass airframe',
    tags: ['hpr', '54mm', 'fiberglass', 'g10', 'supersonic'],
  },
  {
    sku: 'WM-FWFG-75-48',
    manufacturer: 'Wildman',
    name: 'FWFG 75 mm (3.0") Fiberglass Tube',
    category: 'bodytube',
    outerDiameterM: 3.124 * INCH_M,
    innerDiameterM: 3.000 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'fiberglass',
    summary: '79.3 mm OD × 1219 mm filament-wound G10 fiberglass airframe',
    tags: ['hpr', '75mm', '3in', 'fiberglass', 'g10', 'supersonic'],
  },
  {
    sku: 'WM-FWFG-98-48',
    manufacturer: 'Wildman',
    name: 'FWFG 98 mm (4.0") Fiberglass Tube',
    category: 'bodytube',
    outerDiameterM: 4.024 * INCH_M,
    innerDiameterM: 3.900 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'fiberglass',
    summary: '102.2 mm OD × 1219 mm filament-wound G10 fiberglass airframe (L3/IREC)',
    tags: ['hpr', '98mm', '4in', 'fiberglass', 'g10', 'irec'],
  },
  {
    sku: 'MC-FWFG-152-48',
    manufacturer: 'Madcow',
    name: 'FWFG 6.0" (152 mm) Fiberglass Tube',
    category: 'bodytube',
    outerDiameterM: 6.170 * INCH_M,
    innerDiameterM: 6.000 * INCH_M,
    lengthM: 48 * INCH_M,
    materialId: 'fiberglass',
    summary: '156.7 mm OD × 1219 mm filament-wound fiberglass (L3/IREC 10k-30k)',
    tags: ['hpr', '152mm', '6in', 'fiberglass', 'l3', 'irec'],
  },

  // ── Commercial Nose Cones ───────────────────────────────────────────────
  {
    sku: 'EST-NC50-OG',
    manufacturer: 'Estes',
    name: 'PNC-50 Ogive Nose Cone (24 mm)',
    category: 'nosecone',
    shape: 'ogive',
    baseDiameterM: 0.976 * INCH_M,
    lengthM: 3.5 * INCH_M,
    wallThicknessM: 0.0012,
    isHollow: true,
    materialId: 'abs_3dprint',
    massOverrideKg: 0.007,
    summary: '24.8 mm base × 89 mm blow-molded styrene ogive (BT-50)',
    tags: ['lpr', 'bt-50', 'ogive'],
  },
  {
    sku: 'EST-NC60-OG',
    manufacturer: 'Estes',
    name: 'PNC-60AH Ogive Nose Cone (41.6 mm)',
    category: 'nosecone',
    shape: 'ogive',
    baseDiameterM: 1.637 * INCH_M,
    lengthM: 6.5 * INCH_M,
    wallThicknessM: 0.0016,
    isHollow: true,
    materialId: 'abs_3dprint',
    massOverrideKg: 0.024,
    summary: '41.6 mm base × 165 mm blow-molded ogive (BT-60)',
    tags: ['lpr', 'mpr', 'bt-60', 'ogive'],
  },
  {
    sku: 'LOC-PNC-300',
    manufacturer: 'LOC Precision',
    name: 'LOC 3.00" Ogive Nose Cone',
    category: 'nosecone',
    shape: 'ogive',
    baseDiameterM: 3.100 * INCH_M,
    lengthM: 11.25 * INCH_M,
    wallThicknessM: 0.0025,
    isHollow: true,
    materialId: 'abs_3dprint',
    massOverrideKg: 4.5 * OZ_KG,
    summary: '78.7 mm base × 286 mm blow-molded poly ogive (3.6:1)',
    tags: ['hpr', '75mm', '3in', 'ogive'],
  },
  {
    sku: 'LOC-PNC-390',
    manufacturer: 'LOC Precision',
    name: 'LOC 3.90" Ogive Nose Cone',
    category: 'nosecone',
    shape: 'ogive',
    baseDiameterM: 4.000 * INCH_M,
    lengthM: 12.25 * INCH_M,
    wallThicknessM: 0.003,
    isHollow: true,
    materialId: 'abs_3dprint',
    massOverrideKg: 7.5 * OZ_KG,
    summary: '101.6 mm base × 311 mm blow-molded poly ogive (3.1:1)',
    tags: ['hpr', '98mm', '4in', 'ogive'],
  },
  {
    sku: 'WM-FGNC-54-5VK',
    manufacturer: 'Wildman',
    name: 'FWFG 54 mm 5:1 Von Kármán Nose Cone',
    category: 'nosecone',
    shape: 'vonkarman',
    baseDiameterM: 2.280 * INCH_M,
    lengthM: 11.4 * INCH_M,
    wallThicknessM: 0.0018,
    isHollow: true,
    materialId: 'fiberglass',
    massOverrideKg: 0.145,
    summary: '57.9 mm base × 290 mm 5:1 filament-wound fiberglass Von Kármán',
    tags: ['hpr', '54mm', 'vonkarman', 'fiberglass', 'supersonic'],
  },
  {
    sku: 'WM-FGNC-75-5VK',
    manufacturer: 'Wildman',
    name: 'FWFG 75 mm 5:1 Von Kármán Nose Cone',
    category: 'nosecone',
    shape: 'vonkarman',
    baseDiameterM: 3.124 * INCH_M,
    lengthM: 15.6 * INCH_M,
    wallThicknessM: 0.0022,
    isHollow: true,
    materialId: 'fiberglass',
    massOverrideKg: 0.285,
    summary: '79.3 mm base × 396 mm 5:1 filament-wound fiberglass Von Kármán',
    tags: ['hpr', '75mm', '3in', 'vonkarman', 'fiberglass', 'supersonic'],
  },
  {
    sku: 'WM-FGNC-98-5VK',
    manufacturer: 'Wildman',
    name: 'FWFG 98 mm 5:1 Von Kármán Nose Cone',
    category: 'nosecone',
    shape: 'vonkarman',
    baseDiameterM: 4.024 * INCH_M,
    lengthM: 20.1 * INCH_M,
    wallThicknessM: 0.0025,
    isHollow: true,
    materialId: 'fiberglass',
    massOverrideKg: 0.51,
    summary: '102.2 mm base × 511 mm 5:1 filament-wound fiberglass Von Kármán',
    tags: ['hpr', '98mm', '4in', 'vonkarman', 'fiberglass', 'supersonic', 'irec'],
  },
  {
    sku: 'MC-FGNC-152-5VK',
    manufacturer: 'Madcow',
    name: 'FWFG 6.0" 5:1 Von Kármán Nose Cone',
    category: 'nosecone',
    shape: 'vonkarman',
    baseDiameterM: 6.170 * INCH_M,
    lengthM: 30.85 * INCH_M,
    wallThicknessM: 0.0032,
    isHollow: true,
    materialId: 'fiberglass',
    massOverrideKg: 1.32,
    summary: '156.7 mm base × 784 mm 5:1 filament-wound fiberglass Von Kármán',
    tags: ['hpr', '152mm', '6in', 'vonkarman', 'fiberglass', 'l3', 'irec'],
  },

  // ── Recovery Parachutes (Fruity Chutes & SkyAngle) ──────────────────────
  // Published Fruity Chutes sizes (e.g., Iris Ultra 36"/60"/96", CFC 18") are
  // inflated/projected diameters D_p paired with projected drag coefficients
  // Cd_p (2.2 toroidal, 1.5 elliptical) on S_p = pi/4 * D_p^2, preserving
  // invariant drag area Cd*A = Cd_p*S_p = Cd_0*S_0 (see canopyPresets.ts).
  // SkyAngle CERT-3 sizes likewise reference effective Cd to the circular cap
  // reference area rather than total laid-flat gore area.
  {
    sku: 'FC-CFCD-18',
    manufacturer: 'Fruity Chutes',
    name: 'CFC 18" Drogue Parachute',
    category: 'parachute',
    diameterM: 18 * INCH_M,
    cd: 1.5,
    diameterBasis: 'projected-inflated',
    canopyPresetId: 'elliptical',
    massKg: 1.4 * OZ_KG,
    deployRole: 'drogue',
    packedLengthM: 0.09,
    packedDiameterM: 0.045,
    summary: '457 mm projected elliptical drogue · projected Cd 1.5 · 40 g',
    tags: ['drogue', 'recovery', 'hpr', 'fruity-chutes'],
  },
  {
    sku: 'FC-IRIS-36',
    manufacturer: 'Fruity Chutes',
    name: 'Iris Ultra 36" Parachute',
    category: 'parachute',
    diameterM: 36 * INCH_M,
    cd: 2.2,
    diameterBasis: 'projected-inflated',
    canopyPresetId: 'toroidal-iris',
    massKg: 3.1 * OZ_KG,
    deployRole: 'main',
    packedLengthM: 0.12,
    packedDiameterM: 0.065,
    summary: '914 mm projected toroidal main · projected Cd 2.2 · 88 g',
    tags: ['main', 'recovery', 'hpr', 'fruity-chutes', 'toroidal'],
  },
  {
    sku: 'FC-IRIS-60',
    manufacturer: 'Fruity Chutes',
    name: 'Iris Ultra 60" Parachute',
    category: 'parachute',
    diameterM: 60 * INCH_M,
    cd: 2.2,
    diameterBasis: 'projected-inflated',
    canopyPresetId: 'toroidal-iris',
    massKg: 9.2 * OZ_KG,
    deployRole: 'main',
    packedLengthM: 0.16,
    packedDiameterM: 0.09,
    summary: '1524 mm projected toroidal main · projected Cd 2.2 · 261 g (L2/L3)',
    tags: ['main', 'recovery', 'hpr', 'fruity-chutes', 'toroidal'],
  },
  {
    sku: 'FC-IRIS-96',
    manufacturer: 'Fruity Chutes',
    name: 'Iris Ultra 96" Parachute',
    category: 'parachute',
    diameterM: 96 * INCH_M,
    cd: 2.2,
    diameterBasis: 'projected-inflated',
    canopyPresetId: 'toroidal-iris',
    massKg: 21.0 * OZ_KG,
    deployRole: 'main',
    packedLengthM: 0.24,
    packedDiameterM: 0.125,
    summary: '2438 mm projected toroidal main · projected Cd 2.2 · 595 g (L3/IREC)',
    tags: ['main', 'recovery', 'hpr', 'fruity-chutes', 'irec'],
  },
  {
    sku: 'SA-CERT3-L',
    manufacturer: 'SkyAngle',
    name: 'SkyAngle Cert-3 Large (78")',
    category: 'parachute',
    diameterM: 78 * INCH_M,
    cd: 1.36,
    diameterBasis: 'projected-inflated',
    canopyPresetId: 'cruciform',
    massKg: 24.0 * OZ_KG,
    deployRole: 'main',
    packedLengthM: 0.22,
    packedDiameterM: 0.115,
    summary: '1981 mm projected cruciform-elliptical main · projected Cd 1.36 · 680 g',
    tags: ['main', 'recovery', 'hpr', 'skyangle', 'l3'],
  },
  {
    sku: 'SA-CERT3-XXL',
    manufacturer: 'SkyAngle',
    name: 'SkyAngle Cert-3 XXL (120")',
    category: 'parachute',
    diameterM: 120 * INCH_M,
    cd: 1.36,
    diameterBasis: 'projected-inflated',
    canopyPresetId: 'cruciform',
    massKg: 54.0 * OZ_KG,
    deployRole: 'main',
    packedLengthM: 0.30,
    packedDiameterM: 0.145,
    summary: '3048 mm projected heavy-duty main · projected Cd 1.36 · 1.53 kg (IREC 30k / L3)',
    tags: ['main', 'recovery', 'hpr', 'skyangle', 'l3', 'irec'],
  },
];

/** Filter the vendor parts catalog by free-text query and optional category. */
export function searchVendorParts(
  query: string,
  category?: VendorPartCategory | 'all',
): readonly VendorPartSpec[] {
  const q = query.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  return VENDOR_PARTS_CATALOG.filter((part) => {
    if (category && category !== 'all' && part.category !== category) {
      return false;
    }
    if (tokens.length === 0) return true;
    const haystack = `${part.sku} ${part.manufacturer} ${part.name} ${part.summary} ${part.tags.join(' ')}`.toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * Instantiate an editable `RocketComponent` from a catalog spec.
 *
 * When `existing` is supplied, the generated id avoids collisions and internal
 * recovery parts position themselves inside the aft-most body tube.
 */
export function createComponentFromVendorPart(
  part: VendorPartSpec,
  existing: readonly RocketComponent[] = [],
  explicitId?: string,
): RocketComponent {
  const id = explicitId ?? nextComponentId(existing, part.category);
  switch (part.category) {
    case 'bodytube': {
      const comp: BodyTubeComponent = {
        id,
        name: part.name,
        type: 'bodytube',
        outerDiameter: part.outerDiameterM,
        innerDiameter: part.innerDiameterM,
        length: part.lengthM,
        materialId: part.materialId,
        isMotorMount: part.isMotorMount,
        color: part.materialId === 'fiberglass' ? '#e2e8f0' : '#ffffff',
        comment: `${part.manufacturer} ${part.sku}`,
      };
      return comp;
    }
    case 'nosecone': {
      const comp: NoseconeComponent = {
        id,
        name: part.name,
        type: 'nosecone',
        shape: part.shape,
        baseDiameter: part.baseDiameterM,
        length: part.lengthM,
        wallThickness: part.wallThicknessM,
        isHollow: part.isHollow,
        materialId: part.materialId,
        massOverride: part.massOverrideKg,
        color: part.materialId === 'fiberglass' ? '#cbd5e1' : '#38bdf8',
        comment: `${part.manufacturer} ${part.sku}`,
      };
      return comp;
    }
    case 'parachute': {
      let parentTube: BodyTubeComponent | null = null;
      for (let i = existing.length - 1; i >= 0; i -= 1) {
        const c = existing[i];
        if (c.type === 'bodytube') {
          parentTube = c;
          break;
        }
      }
      const extent = part.packedLengthM ?? 0.05;
      const axialOffset = parentTube
        ? Math.max(0, Math.min(0.05, parentTube.length - extent))
        : 0.05;
      const comp: ParachuteComponent = {
        id,
        name: part.name,
        type: 'parachute',
        diameter: part.diameterM,
        cd: part.cd,
        mass: part.massKg,
        axialOffset,
        materialId: 'cardboard',
        deployRole: part.deployRole,
        ...(part.deployAltitudeM !== undefined ? { deployAltitudeM: part.deployAltitudeM } : {}),
        packedLengthM: part.packedLengthM,
        packedDiameterM: part.packedDiameterM,
        comment: `${part.manufacturer} ${part.sku} (${part.diameterBasis})`,
      };
      return comp;
    }
  }
}
